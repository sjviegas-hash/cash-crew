import { CASES, CASE_IDS, DEMO_START, isCaseId, BUSINESS, type CaseDef } from "../domain/cases";
import type { DealEvent } from "../domain/contract";
import { actionable, applyGroupBuy, economics, stillNeeded, totalCases, unitPrice, type GroupBuyAction } from "../domain/groupBuy";
import { summarise, type HistoryEntry, type RelationshipSummary } from "../domain/history";
import {
  acceptCounter, actByView, completeTask, declineCounter, importLedgerEvents, nextAction, parseContext, propose, recordReply, toDealEvent, validateTerms,
  type ActByView, type CaseState, type OpResult,
} from "../domain/negotiation";
import { buyerView, borrowerView, counterpartyCaseView, participantView, type CounterpartyCaseView } from "../domain/privacy";
import { interpretReply, type Overrides } from "../domain/replyParser";
import { applyIou, availableToLend, iouStatus, outstanding, type IouAction } from "../domain/stockIou";
import { applySurplus, explainBest, featured, heldKg, rankCandidates, surplusKg, type SurplusAction } from "../domain/surplus";
import { VINE_TOMATO_BENCHMARK } from "../domain/benchmark";
import { formatInstant, isAfter, isBefore, londonClock, londonDate, londonInstant, maxInstant, parseClock, zoneLabel, type Instant } from "../domain/time";
import { clearDemoLedger, listDemoEvents } from "./demoLedger";
import { flushCase, forgetProbe, ledgerHeaders, resolveTarget, type FaultMode, type OutboxEntry, type Target, type WriterConfig } from "./eventWriter";
import type { JsonResult } from "./http";
import { getStore, resetStore } from "./store";

export interface RequestContext {
  origin: string;
  fetchImpl?: typeof fetch;
}

const LATEST_CLOCK = londonInstant("2026-12-11", "23:59");

export function writerConfig(ctx: RequestContext): WriterConfig {
  const mode = process.env.NETWORK_LEDGER;
  return {
    liveUrl: process.env.DEAL_EVENTS_URL ?? new URL("/api/deal-events", ctx.origin).toString(),
    demoUrl: new URL("/network/api/demo-ledger", ctx.origin).toString(),
    mode: mode === "live" || mode === "demo" ? mode : "auto",
    timeoutMs: Number(process.env.NETWORK_LEDGER_TIMEOUT_MS ?? 4_000),
    fetchImpl: ctx.fetchImpl,
    takeFault: () => {
      const store = getStore();
      const fault = store.fault;
      store.fault = "none";
      return fault;
    },
  };
}

/** Pull events other screens wrote (e.g. Today) into the threads, so both screens show one history. */
async function syncFromLedger(cfg: WriterConfig): Promise<boolean> {
  const { target, url } = await resolveTarget(cfg);
  let events: DealEvent[];
  if (target === "demo") events = listDemoEvents();
  else {
    try {
      const res = await (cfg.fetchImpl ?? fetch)(url, { headers: ledgerHeaders(), cache: "no-store", signal: AbortSignal.timeout(1_500) });
      const body = (await res.json()) as { events?: DealEvent[] };
      if (!Array.isArray(body.events)) return false;
      events = body.events;
    } catch {
      return false;
    }
  }
  const store = getStore();
  for (const id of CASE_IDS) store.cases[id] = importLedgerEvents(store.cases[id], CASES[id], events);
  return true;
}

export interface EventView extends OutboxEntry {
  label: string;
  tone: "good" | "warn" | "bad" | "info" | "neutral";
}

function eventView(e: OutboxEntry): EventView {
  const label =
    e.state === "acknowledged"
      ? e.target === "live"
        ? e.duplicate ? "Saved to briefing · identical replay acknowledged once" : "Saved to briefing"
        : "Recorded in the demo ledger · briefing display check pending"
      : e.state === "failed"
        ? "Not saved · retry with the same event ID"
        : e.state === "rejected"
          ? "Rejected by the ledger"
          : e.state === "sending"
            ? "Sending…"
            : "Queued behind an earlier event";
  const tone = e.state === "acknowledged" ? (e.target === "live" ? "good" : "info") : e.state === "failed" ? "warn" : e.state === "rejected" ? "bad" : "neutral";
  return { ...e, label, tone };
}

export interface CaseView {
  caseId: CaseDef["caseId"];
  title: string;
  kind: CaseDef["kind"];
  counterparty: CaseDef["counterparty"];
  source: CaseDef["source"];
  outstandingMinor: number;
  ask: CaseDef["ask"];
  presets: CaseDef["presets"];
  proposalText: string;
  internalNote: string;
  state: CaseState;
  actBy: ActByView;
  nextAction: string;
  events: EventView[];
  relationship?: RelationshipSummary;
  counterpartyPreview: CounterpartyCaseView;
}

export async function buildSnapshot(ctx: RequestContext) {
  const cfg = writerConfig(ctx);
  const target = await resolveTarget(cfg);
  const store = getStore();
  const now = store.clock;
  const summaries = summarise(store.history, londonDate(now));
  const cases: CaseView[] = CASE_IDS.map((id) => {
    const def = CASES[id];
    const state = store.cases[id];
    return {
      caseId: id,
      title: def.title,
      kind: def.kind,
      counterparty: def.counterparty,
      source: def.source,
      outstandingMinor: def.outstandingMinor,
      ask: def.ask,
      presets: def.presets,
      proposalText: def.proposalText,
      internalNote: def.internalNote,
      state,
      actBy: actByView(def, state, now),
      nextAction: nextAction(def, state),
      events: store.outbox.filter((e) => e.caseId === id).map(eventView),
      relationship: summaries.find((s) => s.relationshipId === def.counterparty.id),
      counterpartyPreview: counterpartyCaseView(def, state),
    };
  });
  const s = store.surplus;
  const ranked = rankCandidates(s);
  const gb = store.groupBuy;
  return {
    business: { name: BUSINESS.name, location: BUSINESS.location },
    clock: { now, label: formatInstant(now), zone: zoneLabel(now), param: londonClock(now) },
    ledger: {
      target: target.target as Target,
      url: target.url,
      reason: target.reason,
      displayCheck: target.target === "live" ? "Open Today to check the briefing numbers." : "Pending: the cash ledger isn't reachable from this build, so events go to the labelled in-memory demo ledger.",
    },
    fault: store.fault as FaultMode,
    todayHref: `/?at=${encodeURIComponent(londonClock(now))}`,
    cases,
    history: { entries: store.history, summaries },
    surplus: {
      state: s,
      available: surplusKg(s.lot),
      held: heldKg(s),
      ranked,
      best: explainBest(s, ranked[0]),
      featured: featured(s),
      benchmark: VINE_TOMATO_BENCHMARK,
      buyerPreview: buyerView(s, s.match?.candidateId ?? ranked[0].candidate.id),
    },
    groupBuy: {
      state: gb,
      totalCases: totalCases(gb),
      unitPence: unitPrice(gb),
      stillNeeded: stillNeeded(gb),
      actionable: actionable(gb, now),
      parties: gb.participants.map((p) => ({ id: p.id, name: p.name, owner: p.owner, status: p.status, cases: p.cases, accepted: p.acceptedVersion === gb.termsVersion, economics: economics(gb, p) })),
      partnerPreview: participantView(gb, "kiln-hearth"),
    },
    iou: {
      state: store.iou,
      available: availableToLend(store.iou),
      rows: store.iou.ious.map((i) => ({ id: i.id, status: iouStatus(i, now), outstanding: outstanding(i) })),
      borrowerPreview: borrowerView(store.iou, store.iou.ious[0].id),
    },
  };
}

export type NetworkSnapshot = Awaited<ReturnType<typeof buildSnapshot>>;

const lastDecisionAt = (state: CaseState): Instant | undefined => state.decisions.map((d) => d.recordedAt).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : undefined);

export async function negotiationAction(ctx: RequestContext, body: Record<string, unknown>): Promise<JsonResult> {
  const caseId = body.caseId;
  if (!isCaseId(caseId)) return { status: 400, body: { error: `caseId must be one of ${CASE_IDS.join(", ")}.` } };
  const cfg = writerConfig(ctx);
  await syncFromLedger(cfg);
  const store = getStore();
  const def = CASES[caseId];
  const state = store.cases[caseId];
  const op = { now: store.clock, floor: lastDecisionAt(state) };
  const overrides: Overrides = { amountMinor: int(body.amountMinor), effectiveDate: str(body.effectiveDate) };

  let result: OpResult;
  switch (body.action) {
    case "interpret": {
      const interpretation = interpretReply(str(body.text) ?? "", parseContext(def, state, store.clock), overrides);
      const termsIntent = interpretation.intent === "accept" || interpretation.intent === "counter";
      const errors = termsIntent ? validateTerms(def, interpretation, londonDate(store.clock)) : [];
      return { status: 200, body: { interpretation, errors } };
    }
    case "propose":
      result = propose(state, def, { amountMinor: int(body.amountMinor), effectiveDate: str(body.effectiveDate), message: str(body.message) }, op);
      break;
    case "reply": {
      const channel = str(body.channel);
      const channels = ["demo_inbox", "email", "phone", "in_person"] as const;
      result = recordReply(state, def, { text: str(body.text) ?? "", channel: channels.find((c) => c === channel) ?? "demo_inbox", overrides, confirmed: body.confirmed === true }, op);
      break;
    }
    case "accept":
      result = acceptCounter(state, def, op);
      break;
    case "decline":
      result = declineCounter(state, def, op);
      break;
    case "complete-task":
      result = completeTask(state, def, str(body.taskId) ?? "", { message: str(body.message), reference: str(body.reference) }, op);
      break;
    case "retry": {
      const entry = store.outbox.find((e) => e.event.eventId === body.eventId && e.caseId === caseId);
      if (!entry) return { status: 404, body: { error: "Unknown event." } };
      await flushCase(store.outbox, caseId, cfg);
      const after = store.outbox.find((e) => e.event.eventId === body.eventId)!;
      return { status: 200, body: { message: eventView(after).label, snapshot: await buildSnapshot(ctx) } };
    }
    default:
      return { status: 400, body: { error: "Unknown action." } };
  }
  if (!result.ok) return { status: result.status, body: { error: result.error, interpretation: result.interpretation, errors: result.errors } };
  store.cases[caseId] = result.state;
  const last = result.state.thread.at(-1)?.at;
  if (last) store.clock = maxInstant(store.clock, last);
  store.history.push(...result.effects.history.filter((h) => !store.history.some((x) => x.id === h.id)));
  for (const d of result.effects.decisions) store.outbox.push({ event: toDealEvent(d), caseId, state: "queued", attempts: [] });
  await flushCase(store.outbox, caseId, cfg);
  return { status: 200, body: { message: result.message, snapshot: await buildSnapshot(ctx) } };
}

export function counterpartyCase(caseId: unknown): JsonResult {
  if (!isCaseId(caseId)) return { status: 400, body: { error: `case must be one of ${CASE_IDS.join(", ")}.` } };
  return { status: 200, body: counterpartyCaseView(CASES[caseId], getStore().cases[caseId]) };
}

export function historyEntries(relationship?: string | null): HistoryEntry[] {
  const all = getStore().history;
  return relationship ? all.filter((e) => e.relationshipId === relationship) : all;
}

export async function workflowAction(ctx: RequestContext, body: Record<string, unknown>): Promise<JsonResult> {
  const store = getStore();
  const now = store.clock;
  let result: { ok: true; message: string } | { ok: false; error: string };
  switch (body.workflow) {
    case "surplus": {
      const r = applySurplus(store.surplus, body as unknown as SurplusAction, now);
      if (r.ok) store.surplus = r.state;
      result = r;
      break;
    }
    case "group-buy": {
      const r = applyGroupBuy(store.groupBuy, body as unknown as GroupBuyAction, now);
      if (r.ok) store.groupBuy = r.state;
      result = r;
      break;
    }
    case "iou": {
      const r = applyIou(store.iou, { ...(body as unknown as IouAction), quantity: int(body.quantity) ?? 0 } as IouAction, now);
      if (r.ok) store.iou = r.state;
      result = r;
      break;
    }
    default:
      return { status: 400, body: { error: "workflow must be surplus, group-buy or iou." } };
  }
  if (!result.ok) return { status: 422, body: { error: result.error } };
  return { status: 200, body: { message: result.message, snapshot: await buildSnapshot(ctx) } };
}

export async function demoAction(ctx: RequestContext, body: Record<string, unknown>): Promise<JsonResult> {
  const store = getStore();
  switch (body.action) {
    case "clock": {
      const at = parseClock(body.at);
      if (!at) return { status: 400, body: { error: "at must be London time YYYY-MM-DDTHH:MM or an ISO instant." } };
      store.clock = isBefore(at, DEMO_START) ? DEMO_START : isAfter(at, LATEST_CLOCK) ? LATEST_CLOCK : at;
      return { status: 200, body: { message: `Demo clock: ${formatInstant(store.clock)}`, snapshot: await buildSnapshot(ctx) } };
    }
    case "fault": {
      const mode = body.mode;
      if (mode !== "none" && mode !== "outage" && mode !== "lost-ack") return { status: 400, body: { error: "mode must be none, outage or lost-ack." } };
      store.fault = mode;
      const label = { none: "Fault injection off", outage: "Next submission: simulated endpoint outage", "lost-ack": "Next submission: simulated lost acknowledgement (timeout)" }[mode];
      return { status: 200, body: { message: label, snapshot: await buildSnapshot(ctx) } };
    }
    case "reset": {
      const cfg = writerConfig(ctx);
      const target = await resolveTarget(cfg);
      resetStore();
      const demo = clearDemoLedger();
      let cashLedger = "not touched";
      if (target.target === "live") {
        const res = await (cfg.fetchImpl ?? fetch)(`${cfg.liveUrl}?confirm=reset-demo`, { method: "DELETE", headers: ledgerHeaders(), signal: AbortSignal.timeout(2_000) }).catch(() => null);
        cashLedger = res?.ok ? "demo events cleared" : "could not be cleared";
      }
      forgetProbe();
      return { status: 200, body: { message: `Demo reset (network state, ${demo} demo-ledger events; cash ledger ${cashLedger}).`, snapshot: await buildSnapshot(ctx) } };
    }
    default:
      return { status: 400, body: { error: "Unknown demo action." } };
  }
}

