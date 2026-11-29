import { asOfDate, caseRegistry, findCase, findSource, outstandingMinor, settledMinor, type CaseDef } from "./book";
import { formatGBP, isPence, type Pence } from "./money";
import { isISODate, isInstant, isWorkingDay, sameInstant } from "./time";
import type { BankLine, CashBook, DealEvent, DealStatus, NegotiationKind, Terms } from "./types";

export const DEAL_EVENT_FIELDS = [
  "eventId",
  "caseId",
  "sourceId",
  "kind",
  "status",
  "amountMinor",
  "effectiveDate",
  "recordedAt",
  "evidence",
] as const;
export const DEAL_STATUSES: readonly DealStatus[] = ["proposed", "countered", "agreed", "declined"];
export const DEAL_KINDS: readonly NegotiationKind[] = ["collection", "supplier_extension"];

export type Rejection = { ok: false; status: 400 | 409 | 422; error: string };
export type Parsed = { ok: true; event: DealEvent } | Rejection;

const reject = (status: Rejection["status"], error: string): Rejection => ({ ok: false, status, error });

/** Shape and type checks for one event object (HTTP 400 on failure). */
export function parseDealEvent(input: unknown): Parsed {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return reject(400, "Send one JSON object per event.");
  }
  const body = input as Record<string, unknown>;
  const unknown = Object.keys(body).filter((k) => !(DEAL_EVENT_FIELDS as readonly string[]).includes(k));
  if (unknown.length) return reject(400, `Unknown field(s): ${unknown.join(", ")}. Allowed: ${DEAL_EVENT_FIELDS.join(", ")}.`);
  const missing = DEAL_EVENT_FIELDS.filter((k) => body[k] === undefined || body[k] === null);
  if (missing.length) return reject(400, `Missing field(s): ${missing.join(", ")}.`);

  for (const key of ["eventId", "caseId", "sourceId", "evidence"] as const) {
    if (typeof body[key] !== "string" || !(body[key] as string).trim()) return reject(400, `${key} must be a non-empty string.`);
  }
  const eventId = body.eventId as string;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(eventId)) {
    return reject(400, "eventId must be 1-100 characters: letters, digits, '.', '_', ':' or '-'.");
  }
  if ((body.evidence as string).length > 1_000) return reject(400, "evidence must be 1,000 characters or fewer.");
  if (body.status === "settled") {
    return reject(400, "Only bank data can settle an invoice; deal events can be proposed, countered, agreed or declined.");
  }
  if (!DEAL_STATUSES.includes(body.status as DealStatus)) return reject(400, `status must be one of ${DEAL_STATUSES.join(", ")}.`);
  if (!DEAL_KINDS.includes(body.kind as NegotiationKind)) return reject(400, `kind must be one of ${DEAL_KINDS.join(", ")}.`);
  if (!isPence(body.amountMinor) || (body.amountMinor as number) <= 0) {
    return reject(400, "amountMinor must be a positive integer number of pence (for example 180000 for £1,800).");
  }
  if (!isISODate(body.effectiveDate)) return reject(400, "effectiveDate must be a calendar date in YYYY-MM-DD format.");
  if (!isInstant(body.recordedAt)) return reject(400, "recordedAt must be an ISO-8601 timestamp with a time zone, e.g. 2026-12-04T09:05:00Z.");

  return {
    ok: true,
    event: {
      eventId,
      caseId: body.caseId as string,
      sourceId: body.sourceId as string,
      kind: body.kind as NegotiationKind,
      status: body.status as DealStatus,
      amountMinor: body.amountMinor as Pence,
      effectiveDate: body.effectiveDate as string,
      recordedAt: body.recordedAt as string,
      evidence: body.evidence as string,
    },
  };
}

/** Identical replay = same content; timestamps compare as instants. */
export function sameDealEvent(a: DealEvent, b: DealEvent): boolean {
  return DEAL_EVENT_FIELDS.every((k) => (k === "recordedAt" ? sameInstant(a.recordedAt, b.recordedAt) : a[k] === b[k]));
}

export interface CheckContext {
  book: CashBook;
  bankLines: readonly BankLine[];
  existing: readonly DealEvent[];
}

/** Business rules: case/source pairing, applicable dates, outstanding balance, stale replies. */
export function checkDealEvent(event: DealEvent, ctx: CheckContext): { ok: true } | Rejection {
  const { book } = ctx;
  const def = findCase(book, event.caseId);
  if (!def) {
    const known = caseRegistry(book).map((c) => `${c.caseId} (${c.sourceId})`).join(", ");
    return reject(422, `Unknown caseId '${event.caseId}'. Known cases: ${known}.`);
  }
  if (def.sourceId !== event.sourceId) {
    return reject(422, `caseId '${event.caseId}' is for ${def.sourceId}, not ${event.sourceId}.`);
  }
  if (def.kind !== event.kind) {
    return reject(422, `caseId '${event.caseId}' is a ${def.kind} case, so kind must be '${def.kind}'.`);
  }

  const source = findSource(book, event.sourceId)!;
  const today = asOfDate(book);
  if (event.effectiveDate < today) return reject(422, `effectiveDate ${event.effectiveDate} is before the books date ${today}.`);
  if (!isWorkingDay(event.effectiveDate)) return reject(422, `effectiveDate ${event.effectiveDate} is not a bank working day.`);
  if (source.side === "receivable") {
    const expected = source.item.expectedDate;
    if (!expected) return reject(422, `${event.sourceId} has no expected date to bring forward.`);
    if (event.effectiveDate >= expected) {
      return reject(422, `A collection must land before ${event.sourceId}'s expected date (${expected}).`);
    }
  } else {
    const item = source.item;
    if (event.effectiveDate <= item.scheduledDate) {
      return reject(422, `An extension must move ${event.sourceId} after its scheduled date (${item.scheduledDate}).`);
    }
    if (!item.negotiable) return reject(422, `${event.sourceId} cannot be moved.`);
    if (event.effectiveDate > item.negotiable.latestDate) {
      return reject(422, `${event.sourceId} can move to ${item.negotiable.latestDate} at the latest.`);
    }
  }

  const outstanding = outstandingMinor(book, event.sourceId, ctx.bankLines);
  if (event.amountMinor > outstanding) {
    const paid = settledMinor(book, event.sourceId, ctx.bankLines);
    return reject(
      422,
      `amountMinor ${event.amountMinor} exceeds the outstanding balance of ${event.sourceId}: ${outstanding} pence (${formatGBP(outstanding)}` +
        (paid ? `; ${formatGBP(paid)} already settled by bank data).` : ")."),
    );
  }

  const newer = ctx.existing
    .filter((e) => e.caseId === event.caseId && Date.parse(e.recordedAt) > Date.parse(event.recordedAt))
    .at(-1);
  if (newer) {
    return reject(409, `Stale event: case '${event.caseId}' already has a newer event (${newer.eventId}, ${newer.status} at ${newer.recordedAt}).`);
  }
  return { ok: true };
}

export interface CaseState {
  def: CaseDef;
  events: DealEvent[];
  latest?: DealEvent;
  status: "not_started" | DealStatus;
  lastProposal?: DealEvent;
  lastCounter?: DealEvent;
  /** Latest agreement not withdrawn by a later decline. Sets the agreed terms. */
  agreement?: DealEvent;
  /** Terms shown in the what-if preview: the latest live position. */
  previewEvent?: DealEvent;
  /** Awaiting the other side (proposed) or the owner (countered). */
  inFlight?: DealEvent;
  settledSinceAsOfMinor: Pence;
}

/** Fold events (in recorded order) into one state per case. Amounts are set, never added. */
export function foldCases(book: CashBook, events: readonly DealEvent[], bankLines: readonly BankLine[]): Map<string, CaseState> {
  const states = new Map<string, CaseState>();
  for (const def of caseRegistry(book)) {
    states.set(def.caseId, {
      def,
      events: [],
      status: "not_started",
      settledSinceAsOfMinor: settledMinor(book, def.sourceId, bankLines, { since: asOfDate(book) }),
    });
  }
  for (const e of events) {
    const state = states.get(e.caseId);
    if (!state) continue;
    state.events.push(e);
    state.latest = e;
    state.status = e.status;
    if (e.status === "proposed") state.lastProposal = e;
    if (e.status === "countered") state.lastCounter = e;
    if (e.status === "agreed") state.agreement = e;
    if (e.status === "declined") state.agreement = undefined;
  }
  for (const state of states.values()) {
    const latest = state.latest;
    state.previewEvent = latest && latest.status !== "declined" ? latest : undefined;
    state.inFlight = latest && (latest.status === "proposed" || latest.status === "countered") ? latest : undefined;
  }
  return states;
}

export function termsFromEvent(e: DealEvent, basis: Terms["basis"], label: string): Terms {
  return { caseId: e.caseId, sourceId: e.sourceId, kind: e.kind, amountMinor: e.amountMinor, effectiveDate: e.effectiveDate, basis, label };
}

export function agreedTerms(cases: Map<string, CaseState>): Terms[] {
  return [...cases.values()]
    .filter((c) => c.agreement)
    .map((c) => termsFromEvent(c.agreement!, "agreed", `Agreed (${c.agreement!.eventId})`));
}

/** Agreed terms plus live proposals and counteroffers: what happens if the open positions stand. */
export function previewTerms(cases: Map<string, CaseState>): Terms[] {
  return [...cases.values()]
    .filter((c) => c.previewEvent)
    .map((c) =>
      termsFromEvent(
        c.previewEvent!,
        c.previewEvent!.status === "agreed" ? "agreed" : "preview",
        `${c.previewEvent!.status === "countered" ? "Counteroffer" : c.previewEvent!.status === "agreed" ? "Agreed" : "Proposed"} (${c.previewEvent!.eventId})`,
      ),
    );
}
