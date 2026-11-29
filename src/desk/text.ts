import { letter } from "@/cash/drafts";
import { applyBps, formatGBP, type Pence } from "@/cash/money";
import { dayName, formatDay, formatInstant, londonDate, londonTime, type ISODate, type Instant } from "@/cash/time";
import type { CashBook } from "@/cash/types";
import type { Diagnosis } from "@/cash/diagnosis";
import { adviceDraft } from "@/cash/drafts";
import { formatPerKg } from "@/network/domain/money";
import type { Impact, Proposal } from "./types";

export const money = (p: Pence) => formatGBP(p);
export const lowerFirst = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
export const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** "Monday", or "Mon 14 Dec" beyond the coming week. */
export const weekdayOf = (date: ISODate, today: ISODate) => (date > today && date <= addWeek(today) ? dayName(date) : formatDay(date));
const addWeek = (d: ISODate) => new Date(Date.parse(`${d}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);

/** "08:04" today, "Mon 09:00" on another day. */
export function clockLabel(at: Instant, now: Instant): string {
  const date = londonDate(at);
  return date === londonDate(now) ? londonTime(at) : `${formatDay(date).split(" ")[0]} ${londonTime(at)}`;
}

export function impactText(p: Pick<Proposal, "impact" | "impactNote">): string | undefined {
  if (p.impact) return impactLine(p.impact);
  return p.impactNote;
}

export const impactLine = (i: Impact) => `Lowest balance ${money(i.beforeMinor)} → ${money(i.afterMinor)} (${formatDay(i.date)})`;

export function collectionMessage(book: CashBook, to: string, input: { sourceId: string; amountMinor: Pence; date: ISODate; outstandingMinor: Pence; dueDate: ISODate; route: "payment_run" | "payment_link" }): string {
  const remaining = input.outstandingMinor - input.amountMinor;
  const how = input.route === "payment_run" ? `in your ${dayName(input.date)} payment run (${formatDay(input.date)})` : `by payment link on ${formatDay(input.date)}`;
  return letter(
    book,
    to,
    `Could you include ${money(input.amountMinor)} of invoice ${input.sourceId} ${how}?` + (remaining > 0 ? ` The remaining ${money(remaining)} would stay due on ${formatDay(input.dueDate)} as invoiced.` : ""),
  );
}

export function extensionMessage(book: CashBook, to: string, input: { sourceId: string; amountMinor: Pence; from: ISODate; to: ISODate; outstandingMinor: Pence }): string {
  const remaining = input.outstandingMinor - input.amountMinor;
  return letter(
    book,
    to,
    `Could we move payment of bill ${input.sourceId} (${money(input.amountMinor)}) from ${formatDay(input.from)} to ${formatDay(input.to)}?` +
      (remaining > 0 ? ` The remaining ${money(remaining)} would still be paid on ${formatDay(input.from)}.` : ""),
  );
}

export function acceptMessage(book: CashBook, to: string, sourceId: string, amountMinor: Pence, date: ISODate): string {
  return letter(book, to, `Thanks, ${money(amountMinor)} of ${sourceId} on ${formatDay(date)} works for us.`);
}

export function declineMessage(book: CashBook, to: string, sourceId: string, date: ISODate, kind: "collection" | "supplier_extension"): string {
  return letter(book, to, kind === "collection" ? `Thanks for coming back to us. We'll leave ${sourceId} due on ${formatDay(date)} as invoiced.` : `Thanks for coming back to us. We'll pay ${sourceId} on ${formatDay(date)} as agreed.`);
}

export function offerMessage(book: CashBook, to: string, input: { quantityKg: number; lotId: string; use: string; pricePerKgPence: Pence; pickup: string; payment: string }): string {
  return letter(
    book,
    to,
    `We have ${input.quantityKg} kg of ripe vine tomatoes (lot ${input.lotId}) that would suit your ${input.use}: ${formatPerKg(input.pricePerKgPence)}, ${money(input.quantityKg * input.pricePerKgPence)} in total. Collection ${input.pickup}; ${lowerFirst(input.payment)}. Shall we hold them for you?`,
  );
}

/** The follow-up for a late invoice, as the customer reads it. */
export function adviceMessage(book: CashBook, d: Diagnosis): string {
  const draft = adviceDraft(book, d);
  if (draft) return draft;
  const buyer = book.buyers.find((b) => b.id === d.buyerId);
  const order = buyer?.nextOrder;
  if (d.action?.kind === "review_terms" && order) {
    const deposit = applyBps(order.valueMinor, book.policy.suggestedDepositBps);
    return letter(
      book,
      d.buyerName,
      `Thank you for your ${order.reference} (${money(order.valueMinor)}). Before we confirm it, we'd like to take a ${book.policy.suggestedDepositBps / 100}% deposit (${money(deposit)}) upfront and make invoices due on Fridays to match your payment run. Could you let us know by ${formatInstant(order.confirmBy)}?`,
    );
  }
  return letter(book, d.buyerName, `${d.action?.detail ?? `Could you let us know when ${d.sourceId} will be paid?`}`);
}

export function repriceMessage(book: CashBook, to: string, i: { market: Pence; marketDate: ISODate; current: Pence; ask: Pence; weeklyKg: number; from: ISODate }): string {
  return letter(
    book,
    to,
    `We've been reviewing our produce prices. Vine tomatoes are trading at around ${formatPerKg(i.market)} wholesale (Defra, ${formatDay(i.marketDate)}), and our standing order of ${i.weeklyKg} kg a week is still at ${formatPerKg(i.current)}. Could you do ${formatPerKg(i.ask)} from our order for the week of ${formatDay(i.from)}?`,
  );
}

export function debtMessage(book: CashBook, to: string, i: { id: string; description: string; amountMinor: Pence; from: ISODate; to: ISODate; feeMinor: Pence }): string {
  return letter(book, to, `Could we use the repayment holiday on loan ${i.id} to move the ${money(i.amountMinor)} repayment due ${formatDay(i.from)} to ${formatDay(i.to)}? We're happy to pay the ${money(i.feeMinor)} change fee.`);
}
