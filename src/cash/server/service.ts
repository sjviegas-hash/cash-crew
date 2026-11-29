import type { AgentMessage } from "../agents/negotiator";
import { asOfDate, findSource, outstandingMinor } from "../book";
import { buildBriefing, type Briefing } from "../briefing";
import { checkDealEvent, parseDealEvent, sameDealEvent } from "../deals";
import { FRIDAY_BOOK } from "../fixtures/friday-grocer";
import { formatGBP, isPence } from "../money";
import { isAfter, isBefore, isISODate, isInstant, isWorkingDay, londonInstant, type Instant } from "../time";
import type { BankLine, CashBook, DealEvent } from "../types";
import { eventStore, storageInfo, withLock } from "./store";

const LOCK = "cash-crew-store";
export const dealEventStore = eventStore<DealEvent>("deal-events");
export const demoBankStore = eventStore<BankLine>("demo-bank-lines");
export const agentMailbox = eventStore<AgentMessage>("agent-messages");

/** The books in use. Replace the fixture with a real ledger adapter here. */
export function activeBook(): CashBook {
  return FRIDAY_BOOK;
}

export type WriteResult =
  | { status: 200 | 201; body: { eventId: string; duplicate: boolean } }
  | { status: 400 | 409 | 422; body: { error: string } };

export async function listDealEvents(): Promise<DealEvent[]> {
  return dealEventStore.list();
}

async function allBankLines(book: CashBook) {
  return [...book.bankLines, ...(await demoBankStore.list())];
}

/** Validate and append one deal event. Identical replays are acknowledged without a second write. */
export async function recordDealEvent(input: unknown): Promise<WriteResult> {
  const parsed = parseDealEvent(input);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };
  const event = parsed.event;
  const book = activeBook();
  return withLock(LOCK, async () => {
    const existing = await dealEventStore.list();
    const prior = existing.find((e) => e.eventId === event.eventId);
    if (prior) {
      return sameDealEvent(prior, event)
        ? { status: 200, body: { eventId: event.eventId, duplicate: true } }
        : { status: 409, body: { error: `eventId '${event.eventId}' was already recorded with different content. Use a fresh eventId for a new decision.` } };
    }
    const check = checkDealEvent(event, { book, bankLines: await allBankLines(book), existing });
    if (!check.ok) return { status: check.status, body: { error: check.error } };
    // Another instance may have written the same eventId since we read the list.
    if (!(await dealEventStore.claim!(event.eventId))) {
      const winner = (await dealEventStore.list()).find((e) => e.eventId === event.eventId);
      return winner && !sameDealEvent(winner, event)
        ? { status: 409, body: { error: `eventId '${event.eventId}' was already recorded with different content. Use a fresh eventId for a new decision.` } }
        : { status: 200, body: { eventId: event.eventId, duplicate: true } };
    }
    await dealEventStore.append(event);
    return { status: 201, body: { eventId: event.eventId, duplicate: false } };
  });
}

export type BankWriteResult =
  | { status: 200 | 201; body: { id: string; duplicate: boolean } }
  | { status: 400 | 409 | 422; body: { error: string } };

/** Demo-only: simulate a line arriving on the bank feed. This is the only way to settle an invoice. */
export async function recordDemoBankLine(input: unknown): Promise<BankWriteResult> {
  const book = activeBook();
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { status: 400, body: { error: "Send one JSON object." } };
  const body = input as Record<string, unknown>;
  const { id, bookedOn, amountMinor, sourceId, description } = body;
  if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(id)) return { status: 400, body: { error: "id must be 1-100 letters, digits, '.', '_', ':' or '-'." } };
  if (!isISODate(bookedOn)) return { status: 400, body: { error: "bookedOn must be YYYY-MM-DD." } };
  if (!isPence(amountMinor) || amountMinor === 0) return { status: 400, body: { error: "amountMinor must be a non-zero integer number of pence (+ in, − out)." } };
  if (typeof sourceId !== "string" || typeof description !== "string" || !description.trim()) {
    return { status: 400, body: { error: "sourceId and description are required." } };
  }
  const line: BankLine = { id, bookedOn, amountMinor, sourceId, description, origin: "demo_bank_feed" };
  return withLock(LOCK, async () => {
    const existing = await demoBankStore.list();
    const prior = existing.find((l) => l.id === id);
    if (prior) {
      const same = prior.bookedOn === line.bookedOn && prior.amountMinor === line.amountMinor && prior.sourceId === line.sourceId && prior.description === line.description;
      return same ? { status: 200, body: { id, duplicate: true } } : { status: 409, body: { error: `Bank line '${id}' already exists with different content.` } };
    }
    const source = findSource(book, sourceId);
    if (!source) return { status: 422, body: { error: `Unknown sourceId '${sourceId}'.` } };
    if ((source.side === "receivable") !== amountMinor > 0) {
      return { status: 422, body: { error: `${sourceId} is ${source.side === "receivable" ? "an invoice: use a positive amount" : "a bill: use a negative amount"}.` } };
    }
    if (bookedOn < asOfDate(book) || !isWorkingDay(bookedOn)) return { status: 422, body: { error: "bookedOn must be a working day on or after the books date." } };
    const outstanding = outstandingMinor(book, sourceId, [...book.bankLines, ...existing]);
    if (Math.abs(amountMinor) > outstanding) {
      return { status: 422, body: { error: `${formatGBP(Math.abs(amountMinor))} is more than the ${formatGBP(outstanding)} outstanding on ${sourceId}.` } };
    }
    if (!(await demoBankStore.claim!(id))) return { status: 200, body: { id, duplicate: true } };
    await demoBankStore.append(line);
    return { status: 201, body: { id, duplicate: false } };
  });
}

export async function resetDemo() {
  return withLock(LOCK, async () => ({ dealEvents: await dealEventStore.clear(), demoBankLines: await demoBankStore.clear(), agentMessages: await agentMailbox.clear() }));
}

/** Demo clock: London local "2026-12-04T12:01" or an ISO instant, kept within the briefing week. */
export function parseDemoClock(at: unknown, book: CashBook = activeBook()): Instant {
  if (typeof at !== "string") return book.asOf;
  const local = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(at);
  const instant = local && isISODate(local[1]) ? londonInstant(local[1], local[2]) : isInstant(at) ? new Date(at).toISOString().replace(".000Z", "Z") : null;
  if (!instant) return book.asOf;
  const latest = londonInstant(book.horizonEnd, "23:59");
  return isBefore(instant, book.asOf) || isAfter(instant, latest) ? book.asOf : instant;
}

export async function loadBriefing(at: unknown): Promise<Briefing> {
  const book = activeBook();
  const [events, demoBankLines] = await Promise.all([dealEventStore.list(), demoBankStore.list()]);
  // Without an explicit time, "now" is the latest recorded activity, so replies are never hidden as future events.
  const latest = events.reduce((t, e) => Math.max(t, Date.parse(e.recordedAt)), Date.parse(book.asOf));
  const now = at ? parseDemoClock(at, book) : new Date(latest).toISOString().replace(".000Z", "Z");
  return { ...buildBriefing({ book, events, demoBankLines, now }), storage: storageInfo() };
}
