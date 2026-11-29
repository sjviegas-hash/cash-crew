import { checkShape, sameEvent, type DealEvent } from "../domain/contract";
import { BOOKS_DATE, CASES, isCaseId } from "../domain/cases";
import { validateTerms } from "../domain/negotiation";

/**
 * Test adapter for the cash ledger contract while /api/deal-events lives on another branch.
 * Same semantics: 201 new, 200 identical replay (duplicate:true), 409 conflict or stale, 4xx invalid.
 * In-memory and labelled as a demo ledger everywhere it is shown.
 */
const g = globalThis as typeof globalThis & { __networkDemoLedger?: DealEvent[] };
const ledger = () => (g.__networkDemoLedger ??= []);

export type LedgerWrite = { status: 200 | 201; body: { eventId: string; duplicate: boolean } } | { status: 400 | 409 | 422; body: { error: string } };

export function listDemoEvents(): DealEvent[] {
  return [...ledger()];
}

export function recordDemoEvent(input: unknown): LedgerWrite {
  const parsed = checkShape(input);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const event = parsed.event;
  const events = ledger();
  const prior = events.find((e) => e.eventId === event.eventId);
  if (prior) {
    return sameEvent(prior, event)
      ? { status: 200, body: { eventId: event.eventId, duplicate: true } }
      : { status: 409, body: { error: `eventId '${event.eventId}' was already recorded with different content. Use a fresh eventId for a new decision.` } };
  }
  if (!isCaseId(event.caseId)) return { status: 422, body: { error: `Unknown caseId '${event.caseId}'.` } };
  const def = CASES[event.caseId];
  if (def.source.id !== event.sourceId) return { status: 422, body: { error: `caseId '${event.caseId}' is for ${def.source.id}, not ${event.sourceId}.` } };
  if (def.kind !== event.kind) return { status: 422, body: { error: `caseId '${event.caseId}' is a ${def.kind} case.` } };
  const errors = validateTerms(def, event, BOOKS_DATE);
  if (errors.length) return { status: 422, body: { error: errors.join(" ") } };
  const newer = events.filter((e) => e.caseId === event.caseId && Date.parse(e.recordedAt) > Date.parse(event.recordedAt)).at(-1);
  if (newer) return { status: 409, body: { error: `Stale event: case '${event.caseId}' already has a newer event (${newer.eventId}).` } };
  events.push(event);
  return { status: 201, body: { eventId: event.eventId, duplicate: false } };
}

export function clearDemoLedger(): number {
  const count = ledger().length;
  g.__networkDemoLedger = [];
  return count;
}
