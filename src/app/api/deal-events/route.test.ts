import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => undefined }));

const { GET, POST, DELETE } = await import("./route");
const { fileStore } = await import("@/cash/server/store");
const { loadBriefing, recordDemoBankLine } = await import("@/cash/server/service");

const counter = {
  eventId: "demo-riv-counter-01",
  caseId: "collect-riverside",
  sourceId: "RIV-1042",
  kind: "collection",
  status: "countered",
  amountMinor: 100000,
  effectiveDate: "2026-12-07",
  recordedAt: "2026-12-04T09:05:00Z",
  evidence: "We can send £1,000 on Monday and pay the rest Wednesday.",
};
const packaging = {
  eventId: "demo-pkg-agree-01",
  caseId: "extend-packaging",
  sourceId: "PKG-209",
  kind: "supplier_extension",
  status: "agreed",
  amountMinor: 150000,
  effectiveDate: "2026-12-11",
  recordedAt: "2026-12-04T08:45:00Z",
  evidence: "Cherwell Packaging: Friday 11th is fine.",
};

const post = (body: unknown) =>
  POST(new Request("http://test/api/deal-events", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const events = async () => ((await (await GET()).json()) as { events: unknown[] }).events;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "cash-crew-"));
  process.env.CASH_CREW_DATA_DIR = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.CASH_CREW_DATA_DIR;
});

describe("POST/GET /api/deal-events", () => {
  it("records a new event, acknowledges an identical replay, and lists events in recorded order", async () => {
    const first = await post(packaging);
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({ eventId: "demo-pkg-agree-01", duplicate: false });
    expect((await post(counter)).status).toBe(201);

    const replay = await post(counter);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ eventId: "demo-riv-counter-01", duplicate: true });
    expect(await events()).toEqual([packaging, counter]);
  });

  it("treats reusing an eventId with different content as a conflict", async () => {
    await post(counter);
    const res = await post({ ...counter, amountMinor: 90000 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/already recorded with different content/);
  });

  it("rejects invalid events with a 4xx and an error message", async () => {
    const cases: [unknown, number, RegExp][] = [
      ["{not json", 400, /valid JSON/],
      [{ ...counter, amountMinor: 1000.5 }, 400, /positive integer number of pence/],
      [{ ...counter, status: "settled" }, 400, /Only bank data/],
      [{ ...counter, sourceId: "PKG-209" }, 422, /is for RIV-1042/],
      [{ ...counter, amountMinor: 460000 }, 422, /outstanding balance/],
      [{ ...counter, effectiveDate: "2026-12-10" }, 422, /before RIV-1042's expected date/],
    ];
    for (const [body, status, message] of cases) {
      const res = await post(body);
      expect(res.status).toBe(status);
      expect((await res.json()).error).toMatch(message);
    }
    expect(await events()).toEqual([]);
  });

  it("rejects a stale reply recorded before the case's latest event", async () => {
    await post(counter);
    const res = await post({ ...counter, eventId: "late-agree", status: "agreed", amountMinor: 180000, recordedAt: "2026-12-04T09:00:00Z" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Stale event/);
  });

  it("writes concurrent duplicates exactly once", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => post(counter)));
    const bodies = await Promise.all(results.map((r) => r.json()));
    expect(bodies.filter((b) => b.duplicate === false)).toHaveLength(1);
    expect(bodies.filter((b) => b.duplicate === true)).toHaveLength(19);
    expect(readFileSync(path.join(dir, "deal-events.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("persists across a restart and replays safely afterwards", async () => {
    await post(packaging);
    await post(counter);
    const fresh = fileStore<typeof counter>("deal-events.jsonl");
    expect((await fresh.list()).map((e) => e.eventId)).toEqual(["demo-pkg-agree-01", "demo-riv-counter-01"]);
    expect((await post(counter)).status).toBe(200);
    expect(await events()).toHaveLength(2);
  });

  it("feeds agreements into the briefing: preview-only counter, accepted counter, Friday £5,000", async () => {
    await post(packaging);
    await post(counter);
    let briefing = await loadBriefing("2026-12-04T09:10");
    const tuesday = (f: { days: { date: string; closingMinor: number }[] }) => f.days.find((d) => d.date === "2026-12-08")!.closingMinor;
    expect(tuesday(briefing.forecasts.agreed)).toBe(50000);
    await post({ ...counter, eventId: "owner-accept-01", status: "agreed", recordedAt: "2026-12-04T09:20:00Z", evidence: "Owner accepted." });
    briefing = await loadBriefing("2026-12-04T09:30");
    expect(tuesday(briefing.forecasts.agreed)).toBe(150000);
    expect(briefing.forecasts.agreed.finalClosingMinor).toBe(500000);
    expect(briefing.kpis[0].value).toBe("£10,000");
  });

  it("only bank data settles: after a simulated £1,000 receipt the next collection is capped at £3,500", async () => {
    await post(packaging);
    await post({ ...counter, eventId: "agree", status: "agreed", recordedAt: "2026-12-04T09:20:00Z" });
    const bank = await recordDemoBankLine({ id: "bank-1", bookedOn: "2026-12-07", amountMinor: 100000, sourceId: "RIV-1042", description: "Riverside Café: payment" });
    expect(bank.status).toBe(201);
    const briefing = await loadBriefing("2026-12-04T09:30");
    expect(briefing.cases.find((c) => c.caseId === "collect-riverside")).toMatchObject({ settledMinor: 100000, outstandingMinor: 350000 });
    const tooMuch = await post({ ...counter, eventId: "more", status: "agreed", amountMinor: 360000, effectiveDate: "2026-12-08", recordedAt: "2026-12-04T09:40:00Z" });
    expect(tooMuch.status).toBe(422);
    expect((await tooMuch.json()).error).toMatch(/350000 pence/);
  });

  it("resets the demo only with explicit confirmation", async () => {
    await post(counter);
    expect((await DELETE(new Request("http://test/api/deal-events", { method: "DELETE" }))).status).toBe(400);
    const res = await DELETE(new Request("http://test/api/deal-events?confirm=reset-demo", { method: "DELETE" }));
    expect(await res.json()).toEqual({ cleared: { dealEvents: 1, demoBankLines: 0, agentMessages: 0 } });
    expect(await events()).toEqual([]);
  });
});

describe("DELETE /api/deal-events also resets the Network screen", () => {
  it("returns the Network threads to their starting state", async () => {
    const { getStore } = await import("@/network/server/store");
    getStore().cases["collect-riverside"].status = "agreed";
    await DELETE(new Request("http://test/api/deal-events?confirm=reset-demo", { method: "DELETE" }));
    expect(getStore().cases["collect-riverside"].status).toBe("draft");
  });
});
