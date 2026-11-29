import { toWire, type DealEvent } from "../domain/contract";

/**
 * Posts negotiation decisions to the cash ledger with fetch. Each decision keeps its eventId for every
 * retry, so a timeout followed by a retry produces one ledger entry (the ledger answers duplicate:true).
 * Events for one case are delivered strictly in order so the ledger never sees a stale reply.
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
    const res = await (cfg.fetchImpl ?? fetch)(cfg.liveUrl, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(1_500) });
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
  let res: Response;
  try {
    res = await (cfg.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(toWire(entry.event)),
      cache: "no-store",
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (error) {
    const timedOut = (error as Error).name === "TimeoutError" || (error as Error).name === "AbortError";
    return fail({ target, outcome: timedOut ? "timeout" : "failed", message: timedOut ? `No acknowledgement within ${cfg.timeoutMs / 1000}s. Retry with the same event ID.` : `Network error: ${(error as Error).message}` });
  }
  const isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
  const body = (isJson ? await res.json().catch(() => null) : null) as { eventId?: string; duplicate?: boolean; error?: string } | null;
  if (fault === "lost-ack") {
    return fail({ target, outcome: "timeout", httpStatus: res.status, message: "Simulated timeout: the request reached the ledger but the acknowledgement was lost. Retry with the same event ID.", simulated: true });
  }
  if ((res.status === 200 || res.status === 201) && body?.eventId === entry.event.eventId) {
    entry.attempts.push({ at, target, outcome: body.duplicate ? "duplicate" : "acknowledged", httpStatus: res.status, message: body.duplicate ? "Already recorded: the ledger acknowledged an identical replay." : "Acknowledged by the ledger." });
    entry.state = "acknowledged";
    entry.duplicate = entry.duplicate || body.duplicate === true;
    entry.acknowledgedAt = at;
    entry.error = undefined;
    return;
  }
  if (res.status === 404 && !isJson) {
    forgetProbe();
    return fail({ target, outcome: "failed", httpStatus: 404, message: "Ledger endpoint not found on this build." });
  }
  if (res.status >= 400 && res.status < 500) return fail({ target, outcome: "rejected", httpStatus: res.status, message: body?.error ?? `Rejected with HTTP ${res.status}.` }, "rejected");
  return fail({ target, outcome: "failed", httpStatus: res.status, message: body?.error ?? `Ledger answered HTTP ${res.status}.` });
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
