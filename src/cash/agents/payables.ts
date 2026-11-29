import { cutoffInstant } from "../actBy";
import { asOfDate, findSupplier, likelihoodPct, describeHistory, outstandingMinor, party } from "../book";
import { applyBps, formatGBP, type Pence } from "../money";
import { addDays, dateRange, formatDay, formatInstant, isBefore, isWorkingDay, londonInstant, previousWorkingDay, weekday, type ISODate } from "../time";
import type { CashBook } from "../types";
import type { ExtensionOption, PlanningContext, Severity } from "./types";

export interface PayablesReport {
  options: ExtensionOption[];
  fixed: { sourceId: string; counterpartyName: string; amountMinor: Pence; date: ISODate; reason: string }[];
  discounts: { sourceId: string; counterpartyName: string; savingMinor: Pence; note: string }[];
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** Next normal supplier payment day after the shortfall, within what the supplier allows. */
function proposedDate(book: CashBook, after: ISODate, latest: ISODate): ISODate | null {
  const day = dateRange(addDays(after, 1), latest).find((d) => isWorkingDay(d) && weekday(d) === book.policy.supplierPaymentWeekday);
  return day ?? (latest > after && isWorkingDay(latest) ? latest : null);
}

/**
 * Payables agent: which payments due on or before the shortfall could move, to when, at what cost
 * (fees, lost discounts) and with what consequences (critical suppliers, shipment dependencies).
 */
export function runPayablesAgent(ctx: PlanningContext, shortfallDate: ISODate | null): PayablesReport {
  const { book, bankLines, now } = ctx;
  const today = asOfDate(book);
  const options: ExtensionOption[] = [];
  const fixed: PayablesReport["fixed"] = [];
  const discounts: PayablesReport["discounts"] = [];

  for (const p of book.payables) {
    const supplier = findSupplier(book, p.counterpartyId);
    const name = party(book, p.counterpartyId).name;
    const outstanding = outstandingMinor(book, p.id, bankLines);
    if (p.promptPaymentDiscount) {
      discounts.push({ sourceId: p.id, counterpartyName: name, savingMinor: applyBps(p.amountMinor, p.promptPaymentDiscount.bps), note: `${p.promptPaymentDiscount.note}; keep paying it on time.` });
    }
    if (!shortfallDate || !outstanding || p.scheduledDate > shortfallDate || p.scheduledDate < today) continue;

    if (p.firm) {
      fixed.push({ sourceId: p.id, counterpartyName: name, amountMinor: outstanding, date: p.scheduledDate, reason: p.firmReason ?? "Firm commitment" });
      continue;
    }
    if (!p.negotiable) {
      fixed.push({
        sourceId: p.id,
        counterpartyName: name,
        amountMinor: outstanding,
        date: p.scheduledDate,
        reason: supplier?.critical ? `${supplier.criticalReason}; not open to a new date` : "Not open to a new date",
      });
      continue;
    }

    const toDate = proposedDate(book, shortfallDate, p.negotiable.latestDate);
    if (!toDate) {
      fixed.push({ sourceId: p.id, counterpartyName: name, amountMinor: outstanding, date: p.scheduledDate, reason: "Can't move past the shortfall within the supplier's limit" });
      continue;
    }
    const fee = applyBps(outstanding, p.negotiable.lateFeeBps);
    const consequences = [
      supplier?.critical ? supplier.criticalReason! : null,
      p.shipmentDependency ? p.shipmentDependency.description : null,
      fee > 0 ? `${formatGBP(fee)} late fee (${p.negotiable.lateFeeBps / 100}%)` : "No fee",
      p.promptPaymentDiscount ? `Loses the ${p.promptPaymentDiscount.bps / 100}% prompt-payment discount` : null,
      supplier?.note ?? null,
    ].filter((c): c is string => Boolean(c));
    const severity: Severity = supplier?.critical || p.shipmentDependency ? "high" : fee > 0 || p.promptPaymentDiscount ? "low" : "none";
    const actBy = supplier?.changeRequestCutoff
      ? cutoffInstant(p.scheduledDate, supplier.changeRequestCutoff)
      : londonInstant(previousWorkingDay(p.scheduledDate), book.policy.closeOfBusiness);
    const history = supplier?.extensionHistory ?? { asked: 0, agreed: 0 };

    options.push({
      kind: "supplier_extension",
      caseId: p.caseId ?? `extend-${p.id.toLowerCase()}`,
      sourceId: p.id,
      counterpartyId: p.counterpartyId,
      counterpartyName: name,
      fromDate: p.scheduledDate,
      toDate,
      maxMinor: outstanding,
      latestDate: p.negotiable.latestDate,
      lateFeeBps: p.negotiable.lateFeeBps,
      actBy,
      actByLabel: `${name} needs date changes agreed by ${formatInstant(actBy)} (12:00 the working day before payment)`,
      open: isBefore(now, actBy),
      likelihoodPct: likelihoodPct(history),
      likelihoodBasis: describeHistory(history, "date-change"),
      severity,
      consequences,
      reason:
        severity === "none"
          ? `Moving it costs nothing: ${consequences.map(lowerFirst).join(", and ")}. ${name} has ${describeHistory(history, "date-change")}.`
          : `Possible, but ${consequences.slice(0, 2).map(lowerFirst).join(", and ")}.`,
      evidence: [
        { label: "Bill", detail: `${p.id}: ${formatGBP(outstanding)} due ${formatDay(p.dueDate)}, scheduled ${formatDay(p.scheduledDate)}`, sourceIds: [p.id] },
        { label: "New date", detail: `${formatDay(toDate)}: next supplier payment day after the shortfall (supplier allows up to ${formatDay(p.negotiable.latestDate)})` },
        { label: "Consequences", detail: consequences.join("; ") },
        { label: "Track record", detail: `${describeHistory(history, "date-change")} (estimated ${likelihoodPct(history)}% chance, illustrative)` },
      ],
    });
  }
  return { options, fixed, discounts };
}
