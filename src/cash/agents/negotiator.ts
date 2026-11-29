import { findSource, outstandingMinor, party } from "../book";
import type { CaseState } from "../deals";
import { askText } from "../drafts";
import { buildForecast, type ForecastDay } from "../forecast";
import { formatGBP, type Pence } from "../money";
import { agentName, findStore, type Store } from "../stores";
import { formatDay, formatInstant, type ISODate, type Instant } from "../time";
import type { CashBook, DealEvent, DealStatus, NegotiationKind, Terms } from "../types";
import type { CashflowReport } from "./cashflow";

export type AgentIntent = "request" | "accept" | "counter" | "decline" | "escalate";

/** A message between two stores' agents, or from an agent to its own owner (`from === to`). */
export interface AgentMessage {
  messageId: string;
  caseId: string;
  sourceId: string;
  from: string;
  to: string;
  sentAt: Instant;
  intent: AgentIntent;
  terms?: { amountMinor: Pence; effectiveDate: ISODate };
  /** What the other side reads: terms and the shared document, never balances. */
  text: string;
  /** The author's reasoning. Only the author's own store sees it. */
  privateNote?: string;
  /** Deal event this message answers. */
  inReplyTo?: string;
  eventId?: string;
  /** Result of writing the deal event to the owner's ledger. Only the ledger owner sees it. */
  ledger?: { status: number; duplicate?: boolean; error?: string };
}

export interface AgentStep {
  message: Omit<AgentMessage, "messageId" | "sentAt" | "eventId" | "ledger">;
  event?: Omit<DealEvent, "recordedAt">;
}

const money = (p: Pence) => formatGBP(p);

/** Same decision, same terms → same eventId, so a repeated round is acknowledged as a duplicate. */
export const agentEventId = (caseId: string, status: DealStatus, amountMinor: Pence, effectiveDate: ISODate) =>
  `agent-${caseId}-${status}-${amountMinor}-${effectiveDate}`;

/** The shared document as the counterparty books it: our invoice is its bill, our bill is its invoice. */
function mirror(store: Store, sourceId: string, kind: NegotiationKind, requesterId: string) {
  const source = findSource(store.book, sourceId);
  const side = kind === "collection" ? "payable" : "receivable";
  if (!source || source.side !== side || source.item.counterpartyId !== requesterId) return undefined;
  const date = source.side === "payable" ? source.item.scheduledDate : source.item.expectedDate;
  return date ? { side: source.side, date } : undefined;
}

/**
 * Deals already agreed with the requester, applied to the counterparty's own books. A collection for the
 * requester moves the counterparty's payment earlier; an extension moves its receipt later. The forecast
 * engine moves amounts in either direction, so `kind` only names the side being moved.
 */
export function counterpartyTerms(store: Store, requesterId: string, cases: Map<string, CaseState>, exceptCaseId?: string): Terms[] {
  return [...cases.values()].flatMap((s): Terms[] => {
    if (!s.agreement || s.def.counterpartyId !== store.id || s.def.caseId === exceptCaseId) return [];
    const m = mirror(store, s.def.sourceId, s.def.kind, requesterId);
    if (!m) return [];
    return [{ caseId: s.def.caseId, sourceId: s.def.sourceId, kind: m.side === "payable" ? "supplier_extension" : "collection", amountMinor: s.agreement.amountMinor, effectiveDate: s.agreement.effectiveDate, basis: "agreed", label: `Agreed (${s.agreement.eventId})` }];
  });
}

export interface CounterpartyDecision {
  status: Extract<DealStatus, "agreed" | "countered" | "declined">;
  amountMinor: Pence;
  text: string;
  privateNote: string;
}

/**
 * A counterparty's agent answers from its own forecast: it takes on as much of the ask as it can without any
 * day between the two dates closing below its own buffer, rounded down to its usual step.
 */
export function counterpartyDecision(store: Store, requester: Store, ask: Pick<DealEvent, "caseId" | "kind" | "sourceId" | "amountMinor" | "effectiveDate">, cases: Map<string, CaseState>): CounterpartyDecision {
  const book = store.book;
  const m = mirror(store, ask.sourceId, ask.kind, requester.id);
  if (!m) {
    return { status: "declined", amountMinor: ask.amountMinor, text: `We can't find ${ask.sourceId} from ${requester.name} in our books, so we can't change it.`, privateNote: `${ask.sourceId} isn't on our books as a ${ask.kind === "collection" ? "bill" : "invoice"} with ${requester.name}.` };
  }
  const forecast = buildForecast(book, { view: "agreed", terms: counterpartyTerms(store, requester.id, cases, ask.caseId), bankLines: book.bankLines });
  const [from, to] = ask.kind === "collection" ? [ask.effectiveDate, m.date] : [m.date, ask.effectiveDate];
  const tightest = forecast.days.filter((d) => d.date >= from && d.date < to).reduce<ForecastDay | undefined>((low, d) => (!low || d.closingMinor < low.closingMinor ? d : low), undefined);
  const outstanding = outstandingMinor(book, ask.sourceId, book.bankLines);
  const headroom = tightest ? tightest.closingMinor - book.minimumBalanceMinor : outstanding;
  const step = book.policy.askStepMinor;
  const affordable = Math.min(ask.amountMinor, outstanding, Math.max(0, Math.floor(headroom / step) * step));
  const status = affordable >= ask.amountMinor ? "agreed" : affordable >= step ? "countered" : "declined";
  const amountMinor = status === "declined" ? ask.amountMinor : affordable;
  const privateNote =
    (tightest
      ? `Our tightest day in that window is ${formatDay(tightest.date)} at ${money(tightest.closingMinor)} against our ${money(book.minimumBalanceMinor)} buffer, so we can take on up to ${money(Math.max(0, headroom))}.`
      : "It doesn't change any day in our forecast.") + ` ${status === "agreed" ? "Agreed in full." : status === "countered" ? `Offered ${money(affordable)} of the ${money(ask.amountMinor)} asked.` : "Not affordable this week."}`;
  const day = formatDay(ask.effectiveDate);
  const original = formatDay(m.date);
  const text =
    ask.kind === "collection"
      ? status === "agreed"
        ? `Yes, we'll pay ${money(amountMinor)} of ${ask.sourceId} on ${day}.${outstanding > amountMinor ? ` The rest stays due on ${original} as invoiced.` : ""}`
        : status === "countered"
          ? `We can bring forward ${money(amountMinor)} of ${ask.sourceId} to ${day}; the rest stays due on ${original}. That's as much as we can move this week.`
          : `Sorry, we can't bring ${ask.sourceId} forward this week. It will be paid on ${original} as invoiced.`
      : status === "agreed"
        ? `${day} is fine for ${ask.sourceId} (${money(amountMinor)}).`
        : status === "countered"
          ? `We can move ${money(amountMinor)} of ${ask.sourceId} to ${day}; the remaining ${money(ask.amountMinor - amountMinor)} is still due on ${original}.`
          : `Sorry, we need ${ask.sourceId} paid on ${original} as agreed.`;
  return { status, amountMinor, text, privateNote };
}

export interface StepContext {
  /** The owner's books: the store whose ledger records the deals. */
  book: CashBook;
  cases: Map<string, CaseState>;
  report: CashflowReport;
  /** Accept counteroffers that keep the owner's buffer without asking. */
  autopilot: boolean;
  /** Deal events an agent has already answered. */
  handled: ReadonlySet<string>;
  /** Cases to leave alone for the rest of this round (e.g. the ledger rejected a write). */
  skip: ReadonlySet<string>;
}

/**
 * The next thing any agent does, in a fixed order:
 * 1. the owner's agent sends the plan's asks to counterparties that run Cash Crew (never last-resort moves);
 * 2. their agents answer open asks from their own books;
 * 3. the owner's agent accepts counteroffers that keep the owner's buffer (autopilot) or hands them to the owner.
 */
export function nextAgentStep(ctx: StepContext): AgentStep | null {
  const me = findStore(ctx.book.business.id);
  if (!me) return null;

  for (const s of ctx.report.steps) {
    const c = s.candidate;
    const other = findStore(c.counterpartyId);
    if (!other || s.lastResort || ctx.skip.has(c.caseId)) continue;
    const text = askText(c, s.amountMinor);
    return {
      message: {
        caseId: c.caseId,
        sourceId: c.sourceId,
        from: me.id,
        to: other.id,
        intent: "request",
        terms: { amountMinor: s.amountMinor, effectiveDate: c.toDate },
        text,
        privateNote: `From your plan: lifts your lowest balance from ${money(s.lowestBeforeMinor)} to ${money(s.lowestAfterMinor)}. Deadline ${formatInstant(c.actBy)}.`,
      },
      event: { eventId: agentEventId(c.caseId, "proposed", s.amountMinor, c.toDate), caseId: c.caseId, sourceId: c.sourceId, kind: c.kind, status: "proposed", amountMinor: s.amountMinor, effectiveDate: c.toDate, evidence: `Owner's agent asked ${agentName(other)}: ${text}` },
    };
  }

  const open = (status: DealStatus) =>
    [...ctx.cases.values()].flatMap((state) => {
      const other = findStore(state.def.counterpartyId);
      const e = state.latest;
      return other && e?.status === status && !ctx.handled.has(e.eventId) && !ctx.skip.has(state.def.caseId) ? [{ state, other, e }] : [];
    });

  for (const { other, e } of open("proposed")) {
    const d = counterpartyDecision(other, me, e, ctx.cases);
    return {
      message: { caseId: e.caseId, sourceId: e.sourceId, from: other.id, to: me.id, intent: d.status === "agreed" ? "accept" : d.status === "countered" ? "counter" : "decline", terms: { amountMinor: d.amountMinor, effectiveDate: e.effectiveDate }, text: d.text, privateNote: d.privateNote, inReplyTo: e.eventId },
      // One reply per ask: a repeated answer to a new ask (e.g. the same counteroffer) gets its own eventId.
      event: { eventId: `${agentEventId(e.caseId, d.status, d.amountMinor, e.effectiveDate)}-re-${e.eventId.replace(/[^A-Za-z0-9]/g, "").slice(-8)}`, caseId: e.caseId, sourceId: e.sourceId, kind: e.kind, status: d.status, amountMinor: d.amountMinor, effectiveDate: e.effectiveDate, evidence: `${agentName(other)}: ${d.text}` },
    };
  }

  for (const { state, other, e } of open("countered")) {
    const live = ctx.report.liveCases.find((a) => a.state.def.caseId === state.def.caseId);
    const keepsBuffer = !!live?.feasible && live.remainingGapIfAcceptedMinor === 0;
    const terms = { amountMinor: e.amountMinor, effectiveDate: e.effectiveDate };
    const what = `${money(e.amountMinor)} of ${e.sourceId} on ${formatDay(e.effectiveDate)}`;
    const base = { caseId: e.caseId, sourceId: e.sourceId, terms, inReplyTo: e.eventId };
    if (ctx.autopilot && keepsBuffer) {
      return {
        message: { ...base, from: me.id, to: other.id, intent: "accept", text: `Thanks, ${what} works for us.`, privateNote: `Accepted on autopilot: your lowest balance becomes ${money(live!.lowestWithMinor)}, at or above your ${money(ctx.book.minimumBalanceMinor)} buffer.` },
        event: { eventId: agentEventId(e.caseId, "agreed", e.amountMinor, e.effectiveDate), caseId: e.caseId, sourceId: e.sourceId, kind: e.kind, status: "agreed", amountMinor: e.amountMinor, effectiveDate: e.effectiveDate, evidence: `Owner's agent accepted ${other.name}'s counteroffer of ${what} under the owner's autopilot rule.` },
      };
    }
    const asked = state.lastProposal?.amountMinor;
    const why = !live?.feasible ? "It can no longer land in time" : `It would leave you ${money(live.remainingGapIfAcceptedMinor)} below your buffer`;
    return {
      message: {
        ...base,
        from: me.id,
        to: me.id,
        intent: "escalate",
        text: keepsBuffer
          ? `${party(ctx.book, state.def.counterpartyId).name} offered ${what}. It keeps your buffer, but autopilot is off, so it's waiting for you under Negotiations.`
          : `${party(ctx.book, state.def.counterpartyId).name} offered ${what}${asked ? ` instead of the ${money(asked)} asked` : ""}. ${why}, so I haven't accepted it. Accept or decline it under Negotiations.`,
      },
    };
  }
  return null;
}

/** A store's own week as its agents see it. Private to that store. */
export interface StorePlanView {
  storeId: string;
  name: string;
  description: string;
  minimumMinor: Pence;
  lowest: { date: ISODate; closingMinor: Pence };
  firstBreach: { date: ISODate; gapMinor: Pence } | null;
  finalClosingMinor: Pence;
  headline: string;
  lines: string[];
}

export function storePlan(store: Store, owner: CashBook, cases: Map<string, CaseState>, report: CashflowReport): StorePlanView {
  const isOwner = store.id === owner.business.id;
  const terms = isOwner ? [] : counterpartyTerms(store, owner.business.id, cases);
  const f = isOwner ? report.agreed : buildForecast(store.book, { view: "agreed", terms, bankLines: store.book.bankLines });
  const min = store.book.minimumBalanceMinor;
  const lines = isOwner
    ? [
        ...[...cases.values()].filter((s) => s.agreement).map((s) => `Agreed with ${party(owner, s.def.counterpartyId).name}: ${money(s.agreement!.amountMinor)} of ${s.def.sourceId} on ${formatDay(s.agreement!.effectiveDate)}`),
        ...report.steps.map((s) => `Plan: ${s.candidate.counterpartyName}, ${money(s.amountMinor)} of ${s.candidate.sourceId} on ${formatDay(s.candidate.toDate)} (${findStore(s.candidate.counterpartyId) ? (s.lastResort ? "last resort, needs you" : "their agent can answer") : "you ask"})`),
      ]
    : terms.map((t) => `Agreed with ${owner.business.name}: ${money(t.amountMinor)} of ${t.sourceId} on ${formatDay(t.effectiveDate)}`);
  return {
    storeId: store.id,
    name: store.name,
    description: store.book.business.description,
    minimumMinor: min,
    lowest: f.lowest,
    firstBreach: f.firstBreach && { date: f.firstBreach.date, gapMinor: f.firstBreach.gapMinor },
    finalClosingMinor: f.finalClosingMinor,
    headline: f.firstBreach
      ? `${formatDay(f.firstBreach.date)} closes ${money(f.firstBreach.gapMinor)} below the ${money(min)} buffer`
      : `No shortfall: lowest ${money(f.lowest.closingMinor)} on ${formatDay(f.lowest.date)} (buffer ${money(min)})`,
    lines: lines.length ? lines : ["Nothing agreed or planned with other stores yet."],
  };
}

/** A store sees only its own threads; other agents' private notes and the owner's ledger results are removed. */
export function visibleTo(messages: readonly AgentMessage[], storeId: string, ledgerOwnerId: string): AgentMessage[] {
  return messages
    .filter((m) => m.from === storeId || m.to === storeId)
    .map((m) => ({ ...m, privateNote: m.from === storeId ? m.privateNote : undefined, ledger: storeId === ledgerOwnerId ? m.ledger : undefined }));
}
