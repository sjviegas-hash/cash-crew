import { asOfDate, party } from "./book";
import { applyBps, type Pence } from "./money";
import { dateRange, formatDay, maxDate, type ISODate } from "./time";
import type { BankLine, CashBook, Projection, Terms } from "./types";

export type ForecastView = "baseline" | "preview" | "agreed" | "plan";

export interface ForecastLine {
  key: string;
  sourceId: string;
  side: "receivable" | "payable";
  itemKind: string;
  counterpartyId: string;
  counterpartyName: string;
  industry: string;
  project: string;
  description: string;
  direction: "in" | "out";
  amountMinor: Pence;
  date: ISODate;
  /** expected/scheduled = from the books; moved = by negotiated terms; settled = bank data; fee = cost of a move; projected = recurring flow past the books */
  basis: "expected" | "scheduled" | "moved" | "settled" | "fee" | "projected";
  termsBasis?: Terms["basis"];
  caseId?: string;
  dueDate?: ISODate;
  /** Where the books had this money before any move. */
  originalDate?: ISODate | null;
  note?: string;
}

export interface ForecastDay {
  date: ISODate;
  openingMinor: Pence;
  inMinor: Pence;
  outMinor: Pence;
  closingMinor: Pence;
  /** How far the closing balance is below the owner's minimum (0 when at or above it). */
  gapToBufferMinor: Pence;
  lines: ForecastLine[];
}

export interface Forecast {
  view: ForecastView;
  startDate: ISODate;
  endDate: ISODate;
  openingMinor: Pence;
  minimumMinor: Pence;
  days: ForecastDay[];
  lowest: { date: ISODate; closingMinor: Pence };
  firstBreach: { date: ISODate; closingMinor: Pence; gapMinor: Pence } | null;
  finalClosingMinor: Pence;
  extended: { to: ISODate; reason: string } | null;
  terms: Terms[];
  notForecast: { sourceId: string; counterpartyName: string; amountMinor: Pence; reason: string }[];
}

export interface ForecastInput {
  view: ForecastView;
  terms?: readonly Terms[];
  bankLines?: readonly BankLine[];
  /** Run the forecast at least to this date (e.g. 28 days ahead), instead of stopping at the books' horizon. */
  through?: ISODate;
  /** Recurring flows past the books, added on their dates within the forecast window. */
  projections?: readonly Projection[];
}

/**
 * Daily cash forecast from the opening bank balance.
 * Negotiated terms move part of an invoice or bill to a new date; the same amount leaves the
 * original date, so moves can never create or destroy cash. Bank lines dated on or after the
 * books date are actual cash and take precedence over forecasts and agreements.
 */
export function buildForecast(book: CashBook, input: ForecastInput): Forecast {
  const start = asOfDate(book);
  const bank = input.bankLines ?? book.bankLines;
  const terms = [...(input.terms ?? [])];
  const termsBySource = new Map<string, Terms>();
  for (const t of terms) {
    if (termsBySource.has(t.sourceId)) throw new Error(`Two sets of terms for ${t.sourceId}`);
    termsBySource.set(t.sourceId, t);
  }

  const lines: ForecastLine[] = [];
  const notForecast: Forecast["notForecast"] = [];

  const add = (line: Omit<ForecastLine, "key">) => {
    if (line.amountMinor <= 0) return;
    lines.push({ ...line, date: line.date < start ? start : line.date, key: `${line.sourceId}:${line.basis}:${lines.length}` });
  };

  const sides = [
    ...book.receivables.map((item) => ({ side: "receivable" as const, item, date: item.expectedDate, due: item.dueDate, sign: 1 })),
    ...book.payables.map((item) => ({ side: "payable" as const, item, date: item.scheduledDate as ISODate | null, due: item.dueDate, sign: -1 })),
  ];

  for (const { side, item, date, due, sign } of sides) {
    const who = party(book, item.counterpartyId);
    const base = {
      sourceId: item.id,
      side,
      itemKind: item.kind,
      counterpartyId: item.counterpartyId,
      counterpartyName: who.name,
      industry: who.industry,
      project: item.project,
      description: item.description,
      direction: side === "receivable" ? ("in" as const) : ("out" as const),
      dueDate: due,
      originalDate: date,
    };
    const matching = bank.filter((l) => l.sourceId === item.id && Math.sign(l.amountMinor) === sign);
    const paidBefore = matching.filter((l) => l.bookedOn < start).reduce((t, l) => t + Math.abs(l.amountMinor), 0);
    let remaining = Math.max(0, item.amountMinor - paidBefore);

    let settledSince = 0;
    for (const l of matching.filter((x) => x.bookedOn >= start)) {
      const amount = Math.min(Math.abs(l.amountMinor), remaining);
      remaining -= amount;
      settledSince += amount;
      add({ ...base, amountMinor: amount, date: l.bookedOn, basis: "settled", note: l.description });
    }

    const t = termsBySource.get(item.id);
    const expectedKind = side === "receivable" ? "collection" : "supplier_extension";
    if (t && t.kind === expectedKind && remaining > 0) {
      const moved = Math.min(Math.max(0, t.amountMinor - settledSince), remaining);
      remaining -= moved;
      add({ ...base, amountMinor: moved, date: t.effectiveDate, basis: "moved", termsBasis: t.basis, caseId: t.caseId, note: t.label });
      if (side === "payable" && "negotiable" in item && item.negotiable?.lateFeeBps && t.effectiveDate > item.dueDate) {
        add({
          ...base,
          description: `Late fee on ${item.id}`,
          amountMinor: applyBps(moved, item.negotiable.lateFeeBps),
          date: t.effectiveDate,
          basis: "fee",
          termsBasis: t.basis,
          caseId: t.caseId,
        });
      }
    }

    if (remaining > 0) {
      if (date === null) {
        notForecast.push({ sourceId: item.id, counterpartyName: who.name, amountMinor: remaining, reason: item.kind === "invoice" && "expectedBasis" in item ? item.expectedBasis : "No date" });
      } else {
        add({ ...base, amountMinor: remaining, date, basis: side === "receivable" ? "expected" : "scheduled" });
      }
    }
  }

  // Forecast through the last changed payment date so a moved bill can't drop out of view.
  const movedDates = lines.filter((l) => l.basis !== "expected" && l.basis !== "scheduled").map((l) => l.date);
  const end = maxDate(book.horizonEnd, ...movedDates, ...(input.through ? [input.through] : []));
  const latestMove = lines.filter((l) => l.date === end && l.basis === "moved")[0];
  const extended =
    end > book.horizonEnd
      ? { to: end, reason: latestMove ? `${latestMove.sourceId} moved to ${formatDay(end)}` : input.through === end ? `Projected to ${formatDay(end)}` : `Bank data dated ${formatDay(end)}` }
      : null;

  for (const p of input.projections ?? []) {
    if (p.date < start || p.date > end) continue;
    add({
      sourceId: p.id,
      side: p.direction === "in" ? "receivable" : "payable",
      itemKind: "projection",
      counterpartyId: p.counterparty,
      counterpartyName: p.counterparty,
      industry: "Projected",
      project: p.project,
      description: p.description,
      direction: p.direction,
      amountMinor: p.amountMinor,
      date: p.date,
      basis: "projected",
      note: p.note,
    });
  }

  let balance = book.openingBalanceMinor;
  const days: ForecastDay[] = dateRange(start, end).map((date) => {
    const dayLines = lines.filter((l) => l.date === date).sort((a, b) => (a.direction === b.direction ? b.amountMinor - a.amountMinor : a.direction === "in" ? -1 : 1));
    const inMinor = dayLines.filter((l) => l.direction === "in").reduce((t, l) => t + l.amountMinor, 0);
    const outMinor = dayLines.filter((l) => l.direction === "out").reduce((t, l) => t + l.amountMinor, 0);
    const openingMinor = balance;
    balance = openingMinor + inMinor - outMinor;
    return {
      date,
      openingMinor,
      inMinor,
      outMinor,
      closingMinor: balance,
      gapToBufferMinor: Math.max(0, book.minimumBalanceMinor - balance),
      lines: dayLines,
    };
  });

  const lowestDay = days.reduce((low, d) => (d.closingMinor < low.closingMinor ? d : low), days[0]);
  const breach = days.find((d) => d.closingMinor < book.minimumBalanceMinor);

  return {
    view: input.view,
    startDate: start,
    endDate: end,
    openingMinor: book.openingBalanceMinor,
    minimumMinor: book.minimumBalanceMinor,
    days,
    lowest: { date: lowestDay.date, closingMinor: lowestDay.closingMinor },
    firstBreach: breach ? { date: breach.date, closingMinor: breach.closingMinor, gapMinor: book.minimumBalanceMinor - breach.closingMinor } : null,
    finalClosingMinor: balance,
    extended,
    terms,
    notForecast,
  };
}

/** Closing balance on a date; after the forecast's last day the balance stays at its final close. */
export function closeAt(forecast: Forecast, date: ISODate): Pence {
  return forecast.days.find((d) => d.date === date)?.closingMinor ?? forecast.finalClosingMinor;
}

export function dayOf(forecast: Forecast, date: ISODate): ForecastDay | undefined {
  return forecast.days.find((d) => d.date === date);
}

export function closingOn(forecast: Forecast, date: ISODate): Pence {
  const day = dayOf(forecast, date);
  if (!day) throw new Error(`${date} is outside the forecast`);
  return day.closingMinor;
}

/** Amount of a source still expected on its original date (after any moves). */
export function remainingOnOriginalDate(forecast: Forecast, sourceId: string): Pence {
  return forecast.days
    .flatMap((d) => d.lines)
    .filter((l) => l.sourceId === sourceId && (l.basis === "expected" || l.basis === "scheduled"))
    .reduce((t, l) => t + l.amountMinor, 0);
}

/**
 * How much of an expected receipt could slip past the forecast window before any day from its
 * date onwards closes below the owner's minimum.
 */
export function slipHeadroom(forecast: Forecast, line: ForecastLine): { headroomMinor: Pence; tightestDate: ISODate } {
  const after = forecast.days.filter((d) => d.date >= line.date);
  const tightest = after.reduce((low, d) => (d.closingMinor < low.closingMinor ? d : low), after[0]);
  return {
    headroomMinor: Math.max(0, Math.min(line.amountMinor, tightest.closingMinor - forecast.minimumMinor)),
    tightestDate: tightest.date,
  };
}
