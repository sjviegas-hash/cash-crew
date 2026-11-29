import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => undefined }));

const { GET, POST } = await import("./route");
const { listDealEvents, resetDemo } = await import("@/cash/server/service");

const post = (body: unknown) => POST(new Request("http://test/api/agents", { method: "POST", body: JSON.stringify(body) }));
const view = async (query: string) => (await GET(new Request(`http://test/api/agents?${query}`))).json();

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "cash-crew-agents-"));
  process.env.CASH_CREW_DATA_DIR = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.CASH_CREW_DATA_DIR;
});

describe("/api/agents", () => {
  it("runs a round, records it in the deal-event ledger, and a second round has nothing left to do", async () => {
    const first = await post({ action: "negotiate", at: "2026-12-04T08:00" });
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.messages).toHaveLength(5);
    expect(body.messages.every((m: { ledger?: { status: number } }) => !m.ledger || m.ledger.status === 201)).toBe(true);
    expect(body.clock).toBe("2026-12-04T08:00:04Z");
    expect((await listDealEvents()).map((e) => e.status)).toEqual(["proposed", "proposed", "countered", "agreed", "agreed"]);

    const again = await (await post({ action: "negotiate", at: body.clock })).json();
    expect(again.messages).toEqual([]);
    expect(await listDealEvents()).toHaveLength(5);
  });

  it("gives each store its own view and hides messages after the demo clock", async () => {
    await post({ action: "negotiate", at: "2026-12-04T08:00" });
    const riverside = await view("store=riverside-cafe&at=2026-12-04T08:00:04Z");
    expect(riverside.plan.name).toBe("Riverside Café");
    expect(riverside.messages.map((m: { intent: string }) => m.intent)).toEqual(["request", "counter", "accept"]);
    expect(JSON.stringify(riverside)).not.toContain("£10,000");
    expect((await view("at=2026-12-04T08:00")).messages).toHaveLength(1);
    expect((await GET(new Request("http://test/api/agents?store=nobody"))).status).toBe(404);
  });

  it("rejects other actions and is cleared by the demo reset", async () => {
    expect((await post({ action: "chat" })).status).toBe(400);
    await post({ action: "negotiate" });
    expect((await resetDemo()).agentMessages).toBe(5);
    expect((await view("at=2026-12-11T23:00")).messages).toEqual([]);
  });
});
