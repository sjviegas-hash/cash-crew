import type { Briefing } from "./briefing";
import { buildForecast } from "./forecast";
import { applyBps, type Pence } from "./money";
import type { CashBook } from "./types";

/** Bad case: every forecast card settlement lands at the bottom of its stated range (e.g. ±15% → −15%). */
export function badCaseBook(book: CashBook): { book: CashBook; shortfallMinor: Pence } {
  let shortfallMinor = 0;
  const receivables = book.receivables.map((r) => {
    if (r.card?.certainty !== "forecast" || !r.card.varianceBps) return r;
    const cut = applyBps(r.amountMinor, r.card.varianceBps);
    shortfallMinor += cut;
    return { ...r, amountMinor: r.amountMinor - cut, expectedBasis: `${r.expectedBasis} (bad case: ${r.card.varianceBps / 100}% lower)` };
  });
  return { book: { ...book, receivables }, shortfallMinor };
}

/** The Today screen's forecasts recomputed on the bad-case books, with the same agreed terms and bank data. */
export function badCaseForecasts(briefing: Pick<Briefing, "book" | "forecasts" | "agreedTerms" | "bankLines">) {
  const { book, shortfallMinor } = badCaseBook(briefing.book);
  const bankLines = briefing.bankLines;
  return {
    book,
    shortfallMinor,
    forecasts: {
      ...briefing.forecasts,
      baseline: buildForecast(book, { view: "baseline", bankLines }),
      agreed: buildForecast(book, { view: "agreed", terms: briefing.agreedTerms, bankLines }),
    },
  };
}
