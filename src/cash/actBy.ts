import { describeHistory, likelihoodPct } from "./book";
import { addDays, addWorkingDays, dateRange, dayName, formatInstant, isBefore, isWorkingDay, londonInstant, weekday, type ISODate, type Instant } from "./time";
import type { Buyer, Cutoff } from "./types";

/** "Monday's run closes at 12:00 one working day before" → the actual timestamp. */
export function cutoffInstant(paymentDate: ISODate, cutoff: Cutoff): Instant {
  return londonInstant(addWorkingDays(paymentDate, -cutoff.workingDaysBefore), cutoff.time);
}

export interface RunSlot {
  date: ISODate;
  cutoff: Instant;
  open: boolean;
}

/** A buyer's payment-run dates between two dates, with each run's cutoff evaluated at `now`. */
export function runSlots(buyer: Buyer, from: ISODate, to: ISODate, now: Instant): RunSlot[] {
  return dateRange(from, to)
    .filter(isWorkingDay)
    .flatMap((date) =>
      buyer.paymentRuns.filter((r) => r.weekday === weekday(date)).map((r) => ({ date, cutoff: cutoffInstant(date, r.cutoff) })),
    )
    .map((slot) => ({ ...slot, open: isBefore(now, slot.cutoff) }));
}

export function nextOpenRun(buyer: Buyer, from: ISODate, now: Instant): RunSlot | undefined {
  return runSlots(buyer, from, addDays(from, 21), now).find((s) => s.open);
}

export interface CollectionRoute {
  route: "payment_run" | "payment_link";
  landingDate: ISODate;
  actBy: Instant;
  open: boolean;
  likelihoodPct: number;
  likelihoodBasis: string;
  actByLabel: string;
}

/**
 * Ways a buyer's money can land on or before `landBy`, each with the latest time the owner can act:
 * the cutoff of a payment run, or the latest collection time for a same-day payment link.
 */
export function collectionRoutes(buyer: Buyer, from: ISODate, landBy: ISODate, now: Instant): CollectionRoute[] {
  const runs: CollectionRoute[] = runSlots(buyer, from, landBy, now).map((slot) => ({
    route: "payment_run",
    landingDate: slot.date,
    actBy: slot.cutoff,
    open: slot.open,
    likelihoodPct: likelihoodPct(buyer.earlyPaymentHistory),
    likelihoodBasis: describeHistory(buyer.earlyPaymentHistory, "early-payment"),
    actByLabel: `${buyer.name}'s ${dayName(slot.date)} payment run closes ${formatInstant(slot.cutoff)}`,
  }));
  const link = buyer.paymentLink;
  const links: CollectionRoute[] =
    link && isWorkingDay(landBy)
      ? [
          {
            route: "payment_link",
            landingDate: landBy,
            actBy: londonInstant(landBy, link.latestTime),
            open: isBefore(now, londonInstant(landBy, link.latestTime)),
            likelihoodPct: likelihoodPct(link.history),
            likelihoodBasis: describeHistory(link.history, "payment-link"),
            actByLabel: `Latest collection time for same-day money by payment link: ${formatInstant(londonInstant(landBy, link.latestTime))}`,
          },
        ]
      : [];
  return [...runs, ...links].sort(
    (a, b) => Number(b.open) - Number(a.open) || b.likelihoodPct - a.likelihoodPct || (a.landingDate < b.landingDate ? 1 : -1),
  );
}

/** Route by which money promised for `date` can still arrive, evaluated at `now`. */
export function routeForDate(buyer: Buyer, date: ISODate, now: Instant): CollectionRoute | undefined {
  return collectionRoutes(buyer, date, date, now).find((r) => r.open && r.landingDate === date);
}
