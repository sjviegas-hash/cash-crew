import type { Briefing } from "@/cash/briefing";
import { DECEMBER_PROJECTIONS, FORECAST_THROUGH, SHORT_TERM_DEBTS, TOMATO_SUPPLY, type ShortTermDebt } from "@/cash/fixtures/projections";
import { buildForecast, type Forecast } from "@/cash/forecast";
import type { Pence } from "@/cash/money";
import { addDays, formatDay, isWorkingDay, type ISODate } from "@/cash/time";
import type { Projection } from "@/cash/types";
import defra from "@/network/data/defra-vine-tomatoes.json";
import { formatPerKg } from "@/network/domain/money";
import type { ItemEvent, Terms } from "./types";

/**
 * Items whose whole story lives in the recorded item events: supplier price renegotiations and short-term debt
 * extensions. Their effect on cash shows up in the 28-day forecast as changed projections.
 */
export type Effect = { id: string } & ({ kind: "debt"; date: ISODate } | { kind: "price"; pricePerKgPence: Pence; from: ISODate });

export function debtLines(d: ShortTermDebt, date: ISODate): Projection[] {
  const base = { counterparty: d.lender, project: "Company", direction: "out" as const, note: "loan" };
  const moved = date !== d.dueDate;
  return [
    { ...base, id: `${d.id}-repay`, date, amountMinor: d.amountMinor, description: `${d.id} · ${d.description}${moved ? ` (moved from ${formatDay(d.dueDate)})` : ""}` },
    ...(moved ? [{ ...base, id: `${d.id}-fee`, date, amountMinor: d.extension.feeMinor, description: `${d.id} · repayment change fee` }] : []),
  ];
}

export function applyEffects(base: readonly Projection[], effects: readonly Effect[]): Projection[] {
  let out = [...base];
  for (const e of effects) {
    if (e.kind === "price") {
      out = out.map((p) =>
        p.id.startsWith(TOMATO_SUPPLY.projectionPrefix) && p.date >= e.from && e.pricePerKgPence !== TOMATO_SUPPLY.pricePerKgPence
          ? { ...p, amountMinor: TOMATO_SUPPLY.weeklyKg * e.pricePerKgPence, description: `${p.description} at ${formatPerKg(e.pricePerKgPence)}`, note: "new price" }
          : p,
      );
    } else {
      const d = SHORT_TERM_DEBTS.find((x) => x.id === e.id);
      if (d) out.push(...debtLines(d, e.date));
    }
  }
  return out;
}

export interface LocalState {
  status: "draft" | "sent" | "countered" | "agreed" | "declined" | "closed";
  sent?: Terms;
  counter?: Terms;
  agreed?: Terms;
  reply?: string;
}

const byTime = (a: ItemEvent, b: ItemEvent) => Date.parse(a.at) - Date.parse(b.at) || a.seq - b.seq;

export function foldLocal(events: readonly ItemEvent[]): LocalState {
  const s: LocalState = { status: "draft" };
  for (const e of [...events].sort(byTime)) {
    if (e.kind === "sent") {
      s.status = "sent";
      if (e.terms) s.sent = e.terms;
    } else if (e.kind === "reply") {
      s.reply = e.text;
      if (e.status === "Counteroffer") Object.assign(s, { status: "countered", counter: e.terms });
      else if (e.status === "Agreed") Object.assign(s, { status: "agreed", agreed: e.terms ?? s.sent });
      else if (e.status === "Declined") s.status = "declined";
    } else if (e.kind === "accepted") Object.assign(s, { status: "agreed", agreed: s.counter ?? s.sent });
    else if (e.kind === "note" && e.status === "Agreed") Object.assign(s, { status: "agreed", agreed: e.terms ?? s.counter ?? s.sent });
    else if (e.kind === "note" && e.status === "Declined") s.status = "declined";
    else if (e.kind === "note" && e.status === "Closed") s.status = "closed";
  }
  return s;
}

/** What each obligation looks like today: agreed changes count, proposals don't. */
export function currentEffects(events: readonly ItemEvent[]): Effect[] {
  const of = (id: string) => foldLocal(events.filter((e) => e.itemId === id));
  const price = of(TOMATO_SUPPLY.id);
  return [
    { id: TOMATO_SUPPLY.id, kind: "price", pricePerKgPence: price.status === "agreed" ? (price.agreed?.pricePerKgPence ?? TOMATO_SUPPLY.pricePerKgPence) : TOMATO_SUPPLY.pricePerKgPence, from: TOMATO_SUPPLY.effectiveFrom },
    ...SHORT_TERM_DEBTS.map((d): Effect => {
      const st = of(d.id);
      return { id: d.id, kind: "debt", date: st.status === "agreed" ? (st.agreed?.effectiveDate ?? d.dueDate) : d.dueDate };
    }),
  ];
}

export const replaceEffect = (effects: readonly Effect[], next: Effect) => effects.map((e) => (e.id === next.id ? next : e));

export function longForecast(briefing: Pick<Briefing, "book" | "agreedTerms" | "bankLines">, effects: readonly Effect[], terms = briefing.agreedTerms): Forecast {
  return buildForecast(briefing.book, { view: "plan", terms, bankLines: briefing.bankLines, through: FORECAST_THROUGH, projections: applyEffects(DECEMBER_PROJECTIONS, effects) });
}

/** The current market price from the latest Defra reports, and where it stood when the supplier's price was set. */
export function marketView() {
  const series = [...defra.series].sort((a, b) => b.date.localeCompare(a.date));
  const latest = series[0];
  let streak = 0;
  while (streak < series.length && series[streak].pencePerKg === latest.pencePerKg) streak++;
  const atSet = series.find((x) => x.date <= TOMATO_SUPPLY.priceSetOn) ?? series[series.length - 1];
  return { latest: latest.pencePerKg as Pence, date: latest.date, sameSince: series.slice(0, streak).map((x) => x.date).reverse(), atSet: atSet.pencePerKg as Pence, series, source: defra.source };
}

/** Lowest close from a debt's due date to the end of the forecast. */
function lowFrom(f: Forecast, from: ISODate) {
  return f.days.filter((d) => d.date >= from).reduce((low, d) => (d.closingMinor < low.closingMinor ? d : low));
}

/** The earliest date the repayment can move to that keeps every day from the due date at or above the buffer. */
export function safestDebtDate(briefing: Pick<Briefing, "book" | "agreedTerms" | "bankLines">, effects: readonly Effect[], d: ShortTermDebt) {
  const minimum = briefing.book.minimumBalanceMinor;
  const at = (date: ISODate) => {
    const f = longForecast(briefing, replaceEffect(effects, { id: d.id, kind: "debt", date }));
    const low = lowFrom(f, d.dueDate);
    return { date, lowMinor: low.closingMinor, lowDate: low.date, inflow: f.days.find((x) => x.date === date)?.lines.filter((l) => l.direction === "in").sort((a, b) => b.amountMinor - a.amountMinor)[0] };
  };
  const before = at(d.dueDate);
  let best = before;
  for (let date = addDays(d.dueDate, 1); date <= d.extension.latestDate; date = addDays(date, 1)) {
    if (!isWorkingDay(date)) continue;
    const option = at(date);
    if (option.lowMinor >= minimum) return { before, after: option, needed: before.lowMinor < minimum };
    if (option.lowMinor > best.lowMinor) best = option;
  }
  return { before, after: best, needed: before.lowMinor < minimum };
}

export const debtAt = (d: ShortTermDebt, briefing: Pick<Briefing, "book" | "agreedTerms" | "bankLines">, effects: readonly Effect[], date: ISODate) => {
  const f = longForecast(briefing, replaceEffect(effects, { id: d.id, kind: "debt", date }));
  const low = lowFrom(f, d.dueDate);
  return { lowMinor: low.closingMinor, lowDate: low.date };
};

export const savingPerWeek = (pricePerKgPence: Pence) => (TOMATO_SUPPLY.pricePerKgPence - pricePerKgPence) * TOMATO_SUPPLY.weeklyKg;
export const weeksInForecast = () => DECEMBER_PROJECTIONS.filter((p) => p.id.startsWith(TOMATO_SUPPLY.projectionPrefix) && p.date >= TOMATO_SUPPLY.effectiveFrom).length;
export { FORECAST_THROUGH, SHORT_TERM_DEBTS, TOMATO_SUPPLY };
