import { buildForecast, closeAt } from "./forecast";
import type { Pence } from "./money";
import type { ISODate } from "./time";
import type { BankLine, CashBook, Terms } from "./types";

export interface WhatIfItem {
  id: string;
  label: string;
  terms: Terms;
  on: boolean;
}

export interface DayBreakdown {
  date: ISODate;
  /** Close with agreed terms only: the current forecast. */
  baseMinor: Pence;
  /** In item order. On: the change it makes. Off: what it would add if switched on. */
  rows: { id: string; label: string; on: boolean; changeMinor: Pence }[];
  finalMinor: Pence;
  minimumMinor: Pence;
  /** final − minimum: negative means below the buffer. */
  versusBufferMinor: Pence;
}

/**
 * Exactly how the selected actions change one day's closing balance. Every amount comes from the
 * forecast engine; switched-on changes are applied in order, so base + changes = final to the penny.
 */
export function dayBreakdown(
  book: CashBook,
  input: { date: ISODate; agreedTerms: readonly Terms[]; items: readonly WhatIfItem[]; bankLines: readonly BankLine[] },
): DayBreakdown {
  const close = (terms: readonly Terms[]) => closeAt(buildForecast(book, { view: "preview", terms, bankLines: input.bankLines }), input.date);
  let terms = [...input.agreedTerms];
  const baseMinor = close(terms);
  let previous = baseMinor;
  const changes = new Map<string, Pence>();
  for (const item of input.items.filter((i) => i.on)) {
    terms = [...terms, item.terms];
    const next = close(terms);
    changes.set(item.id, next - previous);
    previous = next;
  }
  for (const item of input.items.filter((i) => !i.on)) changes.set(item.id, close([...terms, item.terms]) - previous);
  return {
    date: input.date,
    baseMinor,
    rows: input.items.map((i) => ({ id: i.id, label: i.label, on: i.on, changeMinor: changes.get(i.id)! })),
    finalMinor: previous,
    minimumMinor: book.minimumBalanceMinor,
    versusBufferMinor: previous - book.minimumBalanceMinor,
  };
}
