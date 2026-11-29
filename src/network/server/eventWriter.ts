import { toWire, type DealEvent } from "../domain/contract";
import { recordDemoEvent } from "./demoLedger";

/**
 * Posts negotiation decisions to the cash ledger with fetch. Each decision keeps its eventId for every
 * retry, so a timeout followed by a retry produces one ledger entry (the ledger answers duplicate:true).
 * Events for one case are delivered strictly in order so the ledger never sees a stale reply.
 * The labelled demo ledger is called in-process (no self-request), which also works behind
 * Vercel deployment protection; the live ledger is always reached with fetch.
 */
export type FaultMode = "none" | "outage" | "lost-ack";
export type Target = "live" | "demo";

export interface Attempt {
  at: string;
  target: Target | "none";
  outcome: "acknowledged" | "duplicate" | "failed" | "timeout" | "rejected";
  httpStatus?: number;
  message: string;
  simulated?: boolean;
}

export interface OutboxEntry {
  event: DealEvent;
  caseId: string;
  state: "queued" | "sending" | "acknowledged" | "failed" | "rejected";
  duplicate?: boolean;
  target?: Target;
  error?: string;
  attempts: Attempt[];
  acknowledgedAt?: string;
}

export interface WriterConfig {
  liveUrl: string;
  /** Where the in-process demo ledger can also be inspected over HTTP. */
  demoUrl: string;
  mode: "auto" | Target;
  timeoutMs: number;
  takeFault: () => FaultMode;
  fetchImpl?: typeof fetch;
  clock?: () => string;
}

export interface TargetInfo {
  target: Target;
  url: string;
  reason: string;
}

const g = globalThis as typeof globalThis & {
  __networkProbe?: Map<string, { at: number; info: TargetInfo }>;
  __networkFlushes?: Map<string, Promise<void>>;
};
const probes = (g.__networkProbe ??= new Map());
const flushes = (g.__networkFlushes ??= new Map());
const PROBE_TTL_MS = 3_000;

/** Lets server-side calls through Vercel deployment protection when the project provides the bypass secret. */
export function ledgerHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  return bypass ? { ...extra, "x-vercel-protection-bypass": bypass } : extra;
}

export function forgetProbe(): void {
  probes.clear();
}

/** Live = the cash ledger's GET answers {"events":[...]}; otherwise use the labelled demo ledger. */
export async function resolveTarget(cfg: WriterConfig): Promise<TargetInfo> {
  if (cfg.mode === "live") return { target: "live", url: cfg.liveUrl, reason: "NETWORK_LEDGER=live" };
  if (cfg.mode === "demo") return { target: "demo", url: cfg.demoUrl, reason: "NETWORK_LEDGER=demo" };
  const cached = probes.get(cfg.liveUrl);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.info;
  let info: TargetInfo;
  try {
    const res = await (cfg.fetchImpl ?? fetch)(cfg.liveUrl, { method: "GET", headers: ledgerHeaders(), cache: "no-store", signal: AbortSignal.timeout(1_500) });
    const body = (await res.json().catch(() => null)) as { events?: unknown } | null;
    info = res.ok && Array.isArray(body?.events)
      ? { target: "live", url: cfg.liveUrl, reason: "Cash ledger /api/deal-events is answering" }
      : { target: "demo", url: cfg.demoUrl, reason: `/api/deal-events answered ${res.status} on this build` };
  } catch (error) {
    info = { target: "demo", url: cfg.demoUrl, reason: `/api/deal-events unreachable (${(error as Error).name})` };
  }
  probes.set(cfg.liveUrl, { at: Date.now(), info });
  return info;
}

async function deliver(entry: OutboxEntry, cfg: WriterConfig): Promise<void> {
  const at = (cfg.clock ?? (() => new Date().toISOString()))();
  const fault = cfg.takeFault();
  const fail = (attempt: Omit<Attempt, "at">, state: OutboxEntry["state"] = "failed") => {
    entry.attempts.push({ at, ...attempt });
    entry.state = state;
    entry.error = attempt.message;
  };
  if (fault === "outage") return fail({ target: "none", outcome: "failed", message: "Simulated outage: the ledger endpoint could not be reached. Nothing was recorded.", simulated: true });

  const { target, url } = await resolveTarget(cfg);
  entry.state = "sending";
  entry.target = target;
  let status: number;
  let isJson = true;
  let body: { eventId?: string; duplicate?: boolean; error?: string } | null;
  if (target === "demo") {
    const result = recordDemoEvent(toWire(entry.event));
    status = result.status;
    body = result.body;
  } else {
    try {
      const res = await (cfg.fetchImpl ?? fetch)(url, {
        method: "POST",
        headers: ledgerHeaders({ "content-type": "application/json" }),
        body: JSON.stringify(toWire(entry.event)),
        cache: "no-store",
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      status = res.status;
      isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
      body = (isJson ? await res.json().catch(() => null) : null) as typeof body;
    } catch (error) {
      const timedOut = (error as Error).name === "TimeoutError" || (error as Error).name === "AbortError";
      return fail({ target, outcome: timedOut ? "timeout" : "failed", message: timedOut ? `No acknowledgement within ${cfg.timeoutMs / 1000}s. Retry with the same event ID.` : `Network error: ${(error as Error).message}` });
    }
  }
  if (fault === "lost-ack") {
    return fail({ target, outcome: "timeout", httpStatus: status, message: "Simulated timeout: the request reached the ledger but the acknowledgement was lost. Retry with the same event ID.", simulated: true });
  }
  if ((status === 200 || status === 201) && body?.eventId === entry.event.eventId) {
    entry.attempts.push({ at, target, outcome: body.duplicate ? "duplicate" : "acknowledged", httpStatus: status, message: body.duplicate ? "Already recorded: the ledger acknowledged an identical replay." : "Acknowledged by the ledger." });
    entry.state = "acknowledged";
    entry.duplicate = entry.duplicate || body.duplicate === true;
    entry.acknowledgedAt = at;
    entry.error = undefined;
    return;
  }
  if (status === 404 && !isJson) {
    forgetProbe();
    return fail({ target, outcome: "failed", httpStatus: 404, message: "Ledger endpoint not found on this build." });
  }
  if (status >= 400 && status < 500) return fail({ target, outcome: "rejected", httpStatus: status, message: body?.error ?? `Rejected with HTTP ${status}.` }, "rejected");
  return fail({ target, outcome: "failed", httpStatus: status, message: body?.error ?? `Ledger answered HTTP ${status}.` });
}

const settled = (e: OutboxEntry) => e.state === "acknowledged" || e.state === "rejected";

/** Deliver a case's pending events in order; stop at the first failure so later events wait their turn. */
export function flushCase(outbox: OutboxEntry[], caseId: string, cfg: WriterConfig): Promise<void> {
  const previous = flushes.get(caseId) ?? Promise.resolve();
  const run = previous.then(async () => {
    for (const entry of outbox.filter((e) => e.caseId === caseId)) {
      if (settled(entry)) continue;
      await deliver(entry, cfg);
      if (!settled(entry)) break;
    }
  });
  flushes.set(caseId, run.catch(() => undefined));
  return run;
}
