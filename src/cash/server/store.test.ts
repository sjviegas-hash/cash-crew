import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventStore, storageInfo } from "./store";

/** Tiny in-memory stand-in for the Upstash/KV REST API. */
function fakeRedis() {
  const lists = new Map<string, string[]>();
  const sets = new Map<string, Set<string>>();
  return vi.fn(async (_url: string, init: { body: string }) => {
    const [cmd, key, ...args] = JSON.parse(init.body) as [string, string, ...(string | number)[]];
    let result: unknown;
    if (cmd === "RPUSH") result = (lists.get(key) ?? lists.set(key, []).get(key)!).push(String(args[0]));
    else if (cmd === "LRANGE") result = lists.get(key) ?? [];
    else if (cmd === "LLEN") result = lists.get(key)?.length ?? 0;
    else if (cmd === "DEL") result = [key, ...args].filter((k) => lists.delete(String(k)) || sets.delete(String(k))).length;
    else if (cmd === "SADD") {
      const set = sets.get(key) ?? sets.set(key, new Set()).get(key)!;
      result = set.has(String(args[0])) ? 0 : (set.add(String(args[0])), 1);
    }
    return new Response(JSON.stringify({ result }), { status: 200 });
  });
}

describe("Redis-backed store (Vercel)", () => {
  beforeEach(() => {
    vi.stubEnv("KV_REST_API_URL", "https://example-redis.test");
    vi.stubEnv("KV_REST_API_TOKEN", "test-token");
    vi.stubGlobal("fetch", fakeRedis());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is persistent and keeps events in recorded order", async () => {
    expect(storageInfo()).toEqual({ kind: "redis", persistent: true });
    const store = eventStore<{ id: number }>("deal-events");
    await store.append({ id: 1 });
    await store.append({ id: 2 });
    expect(await store.list()).toEqual([{ id: 1 }, { id: 2 }]);
    expect(await store.clear()).toBe(2);
    expect(await store.list()).toEqual([]);
  });

  it("lets only one instance claim an eventId", async () => {
    const store = eventStore("deal-events");
    const claims = await Promise.all([store.claim!("demo-riv-counter-01"), store.claim!("demo-riv-counter-01")]);
    expect(claims.sort()).toEqual([false, true]);
  });

  it("records a deal event once through the service even when replayed", async () => {
    vi.resetModules();
    const { recordDealEvent, listDealEvents } = await import("./service");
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
    expect((await recordDealEvent(counter)).status).toBe(201);
    expect(await recordDealEvent(counter)).toEqual({ status: 200, body: { eventId: "demo-riv-counter-01", duplicate: true } });
    expect(await listDealEvents()).toHaveLength(1);
  });
});

describe("file store on Vercel without Redis", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("is flagged as temporary", () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    expect(storageInfo()).toEqual({ kind: "file", persistent: false });
  });
});
