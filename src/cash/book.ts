import type { Pence } from "./money";
import { londonDate } from "./time";
import type { BankLine, Buyer, CashBook, NegotiationKind, Payable, Receivable, RequestHistory, Supplier } from "./types";

export type Source =
  | { side: "receivable"; item: Receivable }
  | { side: "payable"; item: Payable };

export interface CaseDef {
  caseId: string;
  sourceId: string;
  kind: NegotiationKind;
  counterpartyId: string;
}

export function asOfDate(book: CashBook) {
  return londonDate(book.asOf);
}

export function findBuyer(book: CashBook, id: string): Buyer | undefined {
  return book.buyers.find((b) => b.id === id);
}

export function findSupplier(book: CashBook, id: string): Supplier | undefined {
  return book.suppliers.find((s) => s.id === id);
}

export function party(book: CashBook, id: string): { name: string; industry: string; shortName?: string } {
  return findBuyer(book, id) ?? findSupplier(book, id) ?? book.others.find((o) => o.id === id) ?? { name: id, industry: "Other" };
}

export function shortName(book: CashBook, id: string): string {
  const p = party(book, id);
  return p.shortName ?? p.name;
}

export function findSource(book: CashBook, sourceId: string): Source | undefined {
  const receivable = book.receivables.find((r) => r.id === sourceId);
  if (receivable) return { side: "receivable", item: receivable };
  const payable = book.payables.find((p) => p.id === sourceId);
  return payable ? { side: "payable", item: payable } : undefined;
}

/** Negotiation cases come from the books: one case per negotiable invoice or bill. */
export function caseRegistry(book: CashBook): CaseDef[] {
  return [
    ...book.receivables
      .filter((r) => r.caseId)
      .map((r) => ({ caseId: r.caseId!, sourceId: r.id, kind: "collection" as const, counterpartyId: r.counterpartyId })),
    ...book.payables
      .filter((p) => p.caseId)
      .map((p) => ({ caseId: p.caseId!, sourceId: p.id, kind: "supplier_extension" as const, counterpartyId: p.counterpartyId })),
  ];
}

export function findCase(book: CashBook, caseId: string): CaseDef | undefined {
  return caseRegistry(book).find((c) => c.caseId === caseId);
}

/** Bank lines that settle a source: receipts for invoices, payments for bills. */
export function settlingLines(book: CashBook, sourceId: string, bankLines: readonly BankLine[]): BankLine[] {
  const source = findSource(book, sourceId);
  if (!source) return [];
  const sign = source.side === "receivable" ? 1 : -1;
  return bankLines.filter((l) => l.sourceId === sourceId && Math.sign(l.amountMinor) === sign);
}

/** Paid so far according to bank data (absolute pence). */
export function settledMinor(book: CashBook, sourceId: string, bankLines: readonly BankLine[], opts: { since?: string } = {}): Pence {
  return settlingLines(book, sourceId, bankLines)
    .filter((l) => (opts.since ? l.bookedOn >= opts.since : true))
    .reduce((total, l) => total + Math.abs(l.amountMinor), 0);
}

/** Balance still owed on an invoice or bill. Only bank data reduces it; promises never do. */
export function outstandingMinor(book: CashBook, sourceId: string, bankLines: readonly BankLine[]): Pence {
  const source = findSource(book, sourceId);
  if (!source) return 0;
  return Math.max(0, source.item.amountMinor - settledMinor(book, sourceId, bankLines));
}

/** Laplace-smoothed agreement rate from past requests (illustrative estimate). */
export function likelihoodPct(history: RequestHistory): number {
  return Math.round((100 * (history.agreed + 1)) / (history.asked + 2));
}

export function describeHistory(history: RequestHistory, noun: string): string {
  if (history.asked === 0) return `never asked for ${noun} before`;
  return `agreed ${history.agreed} of ${history.asked} past ${noun} requests`;
}
