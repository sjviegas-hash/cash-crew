import { foldCases } from "./deals";
import { FRIDAY_BOOK } from "./fixtures/friday-grocer";
import type { BankLine, CashBook, DealEvent } from "./types";

export const book = FRIDAY_BOOK;

export function event(overrides: Partial<DealEvent> = {}): DealEvent {
  return {
    eventId: "evt-1",
    caseId: "collect-riverside",
    sourceId: "RIV-1042",
    kind: "collection",
    status: "proposed",
    amountMinor: 180_000,
    effectiveDate: "2026-12-07",
    recordedAt: "2026-12-04T08:12:00Z",
    evidence: "Owner asked Riverside Café to include £1,800 in Monday's run.",
    ...overrides,
  };
}

export const packagingAgreed = event({
  eventId: "pkg-agree",
  caseId: "extend-packaging",
  sourceId: "PKG-209",
  kind: "supplier_extension",
  status: "agreed",
  amountMinor: 150_000,
  effectiveDate: "2026-12-11",
  recordedAt: "2026-12-04T08:45:00Z",
  evidence: "Cherwell Packaging: Friday 11th is fine.",
});

export const riversideCounter = event({
  eventId: "demo-riv-counter-01",
  status: "countered",
  amountMinor: 100_000,
  recordedAt: "2026-12-04T09:05:00Z",
  evidence: "We can send £1,000 on Monday and pay the rest Wednesday.",
});

export function cases(events: DealEvent[], bankLines: BankLine[] = [...book.bankLines], b: CashBook = book) {
  return foldCases(b, events, bankLines);
}

/** Deep copy of the fixture for "change an input, the result changes" tests. */
export function cloneBook(): CashBook {
  return structuredClone(FRIDAY_BOOK);
}
