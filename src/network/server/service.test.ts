import { beforeEach, describe, expect, it } from "vitest";
import { DEAL_EVENT_FIELDS, type DealEvent } from "../domain/contract";
import { clearDemoLedger, listDemoEvents, recordDemoEvent } from "./demoLedger";
import { forgetProbe } from "./eventWriter";
import { negotiationAction, demoAction, counterpartyCase, historyEntries, type NetworkSnapshot } from "./service";
import { getStore, resetStore } from "./store";
import { toCsv } from "../domain/history";

/** In-process stand-in for the cash ledger: same contract semantics as /api/deal-events. */
const posted: Record<string, unknown>[] = [];
let mode: "normal" | "hang-after-write" | "down" = "normal";
const ledgerFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === "POST") {
    if (mode === "down") throw new TypeError("fetch failed");
    const body = JSON.parse(String(init.body));
    posted.push(body);
    const result = recordDemoEvent(body);
    if (mode === "hang-after-write") {
      mode = "normal";
      await new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
    }
    return Response.json(result.body, { status: result.status });
  }
  if (init?.method === "DELETE") return Response.json({ cleared: clearDemoLedger() });
  return Response.json({ events: listDemoEvents() });
}) as typeof fetch;

const ctx = { origin: "http://test", fetchImpl: ledgerFetch };
const act = async (body: Record<string, unknown>) => {
  const res = await negotiationAction(ctx, body);
  return res as { status: number; body: { error?: string; message?: string; snapshot: NetworkSnapshot; interpretation?: { intent: string } } };
};
const riv = (body: Record<string, unknown>) => act({ caseId: "collect-riverside", ...body });
const pkg = (body: Record<string, unknown>) => act({ caseId: "extend-packaging", ...body });
const clock = (at: string) => demoAction(ctx, { action: "clock", at });
const fault = (m: string) => demoAction(ctx, { action: "fault", mode: m });
const ledger = () => listDemoEvents();
const caseView = (snap: NetworkSnapshot, id: string) => snap.cases.find((c) => c.caseId === id)!;
const COUNTER = "We can send £1,000 Monday and pay the rest Wednesday.";

beforeEach(() => {
  resetStore();
  clearDemoLedger();
  forgetProbe();
  posted.length = 0;
  mode = "normal";
  process.env.NETWORK_LEDGER_TIMEOUT_MS = "200";
});

describe("Riverside counteroffer → owner acceptance → cash ledger", () => {
  it("records the counter as a preview, then publishes a separate agreed £1,000 event only on acceptance", async () => {
    await riv({ action: "propose" });
    const counter = await riv({ action: "reply", text: COUNTER });
    expect(counter.status).toBe(200);
    expect(ledger().map((e) => [e.status, e.amountMinor, e.effectiveDate])).toEqual([
      ["proposed", 180000, "2026-12-07"],
      ["countered", 100000, "2026-12-07"],
    ]);
    const countered = ledger()[1];
    expect(countered).toMatchObject({ caseId: "collect-riverside", sourceId: "RIV-1042", kind: "collection", evidence: COUNTER });
    const view = caseView(counter.body.snapshot, "collect-riverside");
    expect(view.state.status).toBe("countered");
    expect(view.state.agreement).toBeUndefined();
    expect(view.state.thread.find((e) => e.author === "counterparty")?.text).toBe(COUNTER);

    const accepted = await riv({ action: "accept" });
    expect(accepted.status).toBe(200);
    const agreed = ledger().at(-1)!;
    expect(agreed).toMatchObject({ status: "agreed", amountMinor: 100000, effectiveDate: "2026-12-07", sourceId: "RIV-1042" });
    expect(agreed.eventId).not.toBe(countered.eventId);
    expect(agreed.eventId).toMatch(/^net-riv-agree-01-[0-9a-f]{8}$/);
    expect(caseView(accepted.body.snapshot, "collect-riverside").events.every((e) => e.state === "acknowledged")).toBe(true);
  });

  it("records the packaging supplier's agreement to move PKG-209 to Friday", async () => {
    await pkg({ action: "propose" });
    await pkg({ action: "reply", text: "Friday 11th is fine for PKG-209." });
    expect(ledger().at(-1)).toMatchObject({ caseId: "extend-packaging", sourceId: "PKG-209", kind: "supplier_extension", status: "agreed", amountMinor: 150000, effectiveDate: "2026-12-11" });
  });

  it("sends exactly the nine contract fields and only negotiation statuses", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: "We've already paid this one." });
    await riv({ action: "reply", text: COUNTER });
    await riv({ action: "accept" });
    for (const body of posted) expect(Object.keys(body)).toEqual([...DEAL_EVENT_FIELDS]);
    expect(new Set(ledger().map((e) => e.status))).toEqual(new Set(["proposed", "countered", "agreed"]));
    expect(ledger()).toHaveLength(3);
  });
});

describe("delivery: duplicates, failures and retries", () => {
  it("records a re-submitted agreed event once (duplicate:true)", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: COUNTER });
    await riv({ action: "accept" });
    const agreed = ledger().at(-1)!;
    const replay = recordDemoEvent({ ...agreed });
    expect(replay).toEqual({ status: 200, body: { eventId: agreed.eventId, duplicate: true } });
    const retried = await riv({ action: "retry", eventId: agreed.eventId });
    expect(retried.status).toBe(200);
    expect(ledger().filter((e) => e.eventId === agreed.eventId)).toHaveLength(1);
    expect(recordDemoEvent({ ...agreed, amountMinor: 90000 }).status).toBe(409);
  });

  it("keeps a failed submission retryable with its original event ID", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: COUNTER });
    await fault("outage");
    const res = await riv({ action: "accept" });
    const entry = caseView(res.body.snapshot, "collect-riverside").events.at(-1)!;
    expect(entry).toMatchObject({ state: "failed", label: expect.stringMatching(/Not saved/) });
    expect(entry.attempts[0]).toMatchObject({ simulated: true, outcome: "failed" });
    expect(ledger().some((e) => e.status === "agreed")).toBe(false);

    const retry = await riv({ action: "retry", eventId: entry.event.eventId });
    const after = caseView(retry.body.snapshot, "collect-riverside").events.at(-1)!;
    expect(after.state).toBe("acknowledged");
    expect(ledger().filter((e) => e.status === "agreed").map((e) => e.eventId)).toEqual([entry.event.eventId]);
  });

  it("turns a timeout after the write plus a retry into a single ledger update (real timeout)", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: COUNTER });
    mode = "hang-after-write";
    const res = await riv({ action: "accept" });
    const entry = caseView(res.body.snapshot, "collect-riverside").events.at(-1)!;
    expect(entry).toMatchObject({ state: "failed" });
    expect(entry.attempts[0].outcome).toBe("timeout");
    expect(ledger().filter((e) => e.status === "agreed")).toHaveLength(1);

    const retry = await riv({ action: "retry", eventId: entry.event.eventId });
    const after = caseView(retry.body.snapshot, "collect-riverside").events.at(-1)!;
    expect(after).toMatchObject({ state: "acknowledged", duplicate: true });
    expect(ledger().filter((e) => e.status === "agreed")).toHaveLength(1);
  });

  it("does the same for the simulated lost acknowledgement", async () => {
    await pkg({ action: "propose" });
    await fault("lost-ack");
    const res = await pkg({ action: "reply", text: "Friday 11th is fine for PKG-209." });
    const entry = caseView(res.body.snapshot, "extend-packaging").events.at(-1)!;
    expect(entry.attempts[0]).toMatchObject({ outcome: "timeout", simulated: true });
    await pkg({ action: "retry", eventId: entry.event.eventId });
    expect(ledger().filter((e) => e.eventId === entry.event.eventId)).toHaveLength(1);
  });

  it("holds later events behind a failed earlier one so the ledger never sees them out of order", async () => {
    mode = "down";
    await riv({ action: "propose" });
    const res = await riv({ action: "reply", text: COUNTER });
    mode = "normal";
    expect(caseView(res.body.snapshot, "collect-riverside").events.map((e) => e.state)).toEqual(["failed", "queued"]);
    expect(ledger()).toHaveLength(0);
    const first = caseView(res.body.snapshot, "collect-riverside").events[0];
    const retry = await riv({ action: "retry", eventId: first.event.eventId });
    expect(caseView(retry.body.snapshot, "collect-riverside").events.map((e) => e.state)).toEqual(["acknowledged", "acknowledged"]);
    expect(ledger().map((e) => e.status)).toEqual(["proposed", "countered"]);
  });
});

describe("deadlines, blockers and incomplete replies", () => {
  it("shows the Friday-noon act-by and requires fresh confirmation once Riverside's Monday run has closed", async () => {
    await riv({ action: "propose" });
    const counter = await riv({ action: "reply", text: COUNTER });
    expect(caseView(counter.body.snapshot, "collect-riverside").actBy).toMatchObject({ at: "2026-12-04T12:00:00Z", state: "open", countdown: "4h 0m left" });
    await clock("2026-12-04T12:05");
    const late = await riv({ action: "accept" });
    const view = caseView(late.body.snapshot, "collect-riverside");
    expect(view.actBy.state).toBe("closed");
    expect(view.actBy.text).toMatch(/Monday now needs fresh confirmation from Riverside/);
    expect(view.state.pendingReconfirm).toMatchObject({ amountMinor: 100000, effectiveDate: "2026-12-07" });
    expect(ledger().some((e) => e.status === "agreed")).toBe(false);

    await riv({ action: "reply", text: "Yes, Monday still works for the £1,000." });
    expect(ledger().at(-1)).toMatchObject({ status: "agreed", amountMinor: 100000, effectiveDate: "2026-12-07", recordedAt: "2026-12-04T12:05:00Z" });
  });

  it("treats a counteroffer sent after the cutoff as fresh confirmation", async () => {
    await riv({ action: "propose" });
    await clock("2026-12-04T12:30");
    await riv({ action: "reply", text: "We can do a thousand Monday." });
    await riv({ action: "accept" });
    expect(ledger().at(-1)).toMatchObject({ status: "agreed", amountMinor: 100000 });
  });

  it("turns a missing-PO reply into a blocker, a document follow-up with a deadline and a history entry", async () => {
    await riv({ action: "propose" });
    const res = await riv({ action: "reply", text: "We need the purchase order before we can pay." });
    const view = caseView(res.body.snapshot, "collect-riverside");
    expect(view.state.status).toBe("blocked");
    expect(view.state.blockers[0]).toMatchObject({ type: "missing_po" });
    expect(view.state.tasks[0]).toMatchObject({ kind: "send_po", status: "open", dueAt: "2026-12-04T12:00:00Z" });
    expect(view.state.tasks[0].title).toMatch(/Document follow-up/);
    expect(view.nextAction).toMatch(/due Fri 4 Dec, 12:00/);
    expect(historyEntries("riverside-cafe")).toEqual([expect.objectContaining({ type: "payment_blocker", caseId: "collect-riverside", sourceId: "RIV-1042", reasonCategory: "missing_document" })]);
    expect(ledger().map((e) => e.status)).toEqual(["proposed"]);

    const done = await riv({ action: "complete-task", taskId: view.state.tasks[0].id, reference: "PO RC-7781" });
    const after = caseView(done.body.snapshot, "collect-riverside");
    expect(after.state.status).toBe("proposed");
    expect(after.state.blockers[0].resolvedAt).toBeDefined();
    expect(after.state.thread.at(-1)?.text).toMatch(/PO RC-7781/);
  });

  it("dates the PO follow-up to the next open run once Monday's cutoff has passed", async () => {
    await riv({ action: "propose" });
    await clock("2026-12-04T13:00");
    const res = await riv({ action: "reply", text: "We need the purchase order before we can pay." });
    expect(caseView(res.body.snapshot, "collect-riverside").state.tasks[0].dueAt).toBe("2026-12-08T12:00:00Z");
  });

  it("asks for the missing amount and date on an ambiguous reply and publishes nothing", async () => {
    await riv({ action: "propose" });
    const res = await riv({ action: "reply", text: "We can do something next week." });
    const view = caseView(res.body.snapshot, "collect-riverside");
    expect(view.state.status).toBe("needs_info");
    expect(view.state.thread.at(-1)).toMatchObject({ kind: "prompt", text: expect.stringMatching(/amount and date/) });
    expect(view.state.tasks[0]).toMatchObject({ kind: "clarify", dueAt: "2026-12-04T12:00:00Z" });
    expect(ledger().map((e) => e.status)).toEqual(["proposed"]);
  });

  it("asks the owner to confirm assumed terms before recording them", async () => {
    await riv({ action: "propose" });
    const first = await riv({ action: "reply", text: "We can only do £1,000" });
    expect(first.status).toBe(428);
    expect(ledger()).toHaveLength(1);
    const confirmed = await riv({ action: "reply", text: "We can only do £1,000", confirmed: true });
    expect(confirmed.status).toBe(200);
    expect(ledger().at(-1)).toMatchObject({ status: "countered", amountMinor: 100000, effectiveDate: "2026-12-07" });
  });

  it("rejects terms the source invoice can't support before anything is sent", async () => {
    const tooMuch = await riv({ action: "propose", amountMinor: 500000 });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toMatch(/more than the £4,500 outstanding/);
    const weekend = await riv({ action: "propose", effectiveDate: "2026-12-05" });
    expect(weekend.body.error).toMatch(/not a bank working day/);
    expect(ledger()).toHaveLength(0);
  });

  it("publishes a declined event when Riverside says no", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: "Sorry, we can't pay early this time. It'll go out on Wednesday as invoiced." });
    expect(ledger().at(-1)).toMatchObject({ status: "declined", amountMinor: 180000, effectiveDate: "2026-12-07" });
  });
});

describe("relationship history for the terms review", () => {
  it("keeps repeated extension requests with reasons, exportable with case and source IDs", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: "Could we pay on Friday 18th instead? Cash is tight until our Christmas bookings pay." });
    await clock("2026-12-04T10:00");
    await riv({ action: "reply", text: "Can we move it to 15 December? Waiting for our catering client to pay." });
    const entries = historyEntries("riverside-cafe");
    expect(entries.map((e) => [e.type, e.requestedDate, e.extraDays, e.reasonCategory])).toEqual([
      ["extension_request", "2026-12-18", 9, "cash_flow"],
      ["extension_request", "2026-12-15", 6, "cash_flow"],
    ]);
    const snap = (await riv({ action: "interpret", text: "" })).body;
    expect(snap).toBeDefined();
    const csv = toCsv(entries);
    expect(csv.split("\n")[0]).toContain("caseId,sourceId");
    expect(csv).toContain("collect-riverside,RIV-1042");
    expect(historyEntries("northgate-hotels")).toHaveLength(3);
    expect(ledger().map((e) => e.status)).toEqual(["proposed"]);
  });
});

describe("integration with events written by Today", () => {
  it("imports Today's events into the thread and never writes a stale event", async () => {
    const today: DealEvent[] = [
      { eventId: "demo-riv-propose-01", caseId: "collect-riverside", sourceId: "RIV-1042", kind: "collection", status: "proposed", amountMinor: 180000, effectiveDate: "2026-12-07", recordedAt: "2026-12-04T08:12:00Z", evidence: "Owner asked Riverside Café to include £1,800 of RIV-1042 in Monday's payment run." },
      { eventId: "demo-riv-counter-01", caseId: "collect-riverside", sourceId: "RIV-1042", kind: "collection", status: "countered", amountMinor: 100000, effectiveDate: "2026-12-07", recordedAt: "2026-12-04T09:05:00Z", evidence: "We can send £1,000 on Monday and pay the rest Wednesday." },
    ];
    for (const e of today) expect(recordDemoEvent(e).status).toBe(201);
    const res = await riv({ action: "accept" });
    expect(res.status).toBe(200);
    const view = caseView(res.body.snapshot, "collect-riverside");
    expect(view.state.thread.filter((e) => e.kind === "imported")).toHaveLength(2);
    expect(ledger().at(-1)).toMatchObject({ status: "agreed", amountMinor: 100000, recordedAt: "2026-12-04T09:05:00Z" });
    expect(getStore().clock).toBe("2026-12-04T09:05:00Z");
  });
});

describe("counterparty view", () => {
  it("shows Riverside its own invoice, our request and the messages, and nothing internal", async () => {
    await riv({ action: "propose" });
    await riv({ action: "reply", text: COUNTER });
    const view = counterpartyCase("collect-riverside").body as Record<string, unknown>;
    const json = JSON.stringify(view);
    expect(view).toMatchObject({ viewer: "Riverside Café", document: { id: "RIV-1042", outstandingMinor: 450000 }, counteroffer: { amountMinor: 100000 } });
    for (const secret of ["minimum", "balance", "payroll", "Northgate", "PKG-209", "Cherwell", "briefing", "eventId", "interpretation", "terms review"]) {
      expect(json.toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });
});

describe("demo ledger fallback (cash ledger not on this build)", () => {
  const notFound = (async () => new Response("<html>404</html>", { status: 404, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
  const demoCtx = { origin: "http://test", fetchImpl: notFound };

  it("records in the labelled in-process demo ledger and never claims the briefing was updated", async () => {
    await negotiationAction(demoCtx, { caseId: "collect-riverside", action: "propose" });
    const res = (await negotiationAction(demoCtx, { caseId: "collect-riverside", action: "reply", text: COUNTER })) as { body: { snapshot: NetworkSnapshot } };
    expect(res.body.snapshot.ledger.target).toBe("demo");
    const events = caseView(res.body.snapshot, "collect-riverside").events;
    expect(events.map((e) => [e.state, e.target])).toEqual([
      ["acknowledged", "demo"],
      ["acknowledged", "demo"],
    ]);
    expect(events.every((e) => !/Saved to briefing/.test(e.label) && /demo ledger/.test(e.label))).toBe(true);
    expect(listDemoEvents().map((e) => e.status)).toEqual(["proposed", "countered"]);
  });

  it("simulates a lost acknowledgement on the demo ledger too, and the retry is recorded once", async () => {
    await negotiationAction(demoCtx, { caseId: "extend-packaging", action: "propose" });
    await demoAction(demoCtx, { action: "fault", mode: "lost-ack" });
    const res = (await negotiationAction(demoCtx, { caseId: "extend-packaging", action: "reply", text: "Friday 11th is fine for PKG-209." })) as { body: { snapshot: NetworkSnapshot } };
    const entry = caseView(res.body.snapshot, "extend-packaging").events.at(-1)!;
    expect(entry.state).toBe("failed");
    await negotiationAction(demoCtx, { caseId: "extend-packaging", action: "retry", eventId: entry.event.eventId });
    expect(listDemoEvents().filter((e) => e.eventId === entry.event.eventId)).toHaveLength(1);
  });
});
