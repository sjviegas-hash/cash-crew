import { collectionRoutes, nextOpenRun, type RunSlot } from "../actBy";
import { asOfDate, findBuyer, outstandingMinor, party, settledMinor, settlingLines } from "../book";
import { diagnoseAll, paymentPattern, type Diagnosis } from "../diagnosis";
import { formatGBP } from "../money";
import { dayName, formatDay, maxDate, previousWorkingDay, weekdayName, type ISODate } from "../time";
import type { CollectionOption, PlanningContext } from "./types";

/** Asks below this estimated chance of agreement aren't worth making. */
const MIN_WORTH_ASKING_PCT = 30;

export interface MissedRoute {
  caseId: string;
  sourceId: string;
  counterpartyName: string;
  landingDate: ISODate;
  closedAt: string;
  label: string;
  nextRun?: RunSlot;
}

export interface ReceivablesReport {
  /** Money must land by this date so it is in the bank before the shortfall day's payments. */
  landBy: ISODate | null;
  options: CollectionOption[];
  missedRoutes: MissedRoute[];
  notChased: { sourceId: string; counterpartyName: string; reason: string }[];
  diagnoses: Diagnosis[];
}

/**
 * Receivables agent: which buyers can pay before the shortfall, how (payment run or payment link),
 * by when the owner must ask, and why each late invoice is late.
 */
export function runReceivablesAgent(ctx: PlanningContext, shortfallDate: ISODate | null): ReceivablesReport {
  const { book, bankLines, now } = ctx;
  const today = asOfDate(book);
  const diagnoses = diagnoseAll(book, bankLines, now);
  if (!shortfallDate) return { landBy: null, options: [], missedRoutes: [], notChased: [], diagnoses };

  const landBy = maxDate(today, previousWorkingDay(shortfallDate));
  const options: CollectionOption[] = [];
  const missedRoutes: MissedRoute[] = [];
  const notChased: ReceivablesReport["notChased"] = [];

  for (const r of book.receivables) {
    const outstanding = outstandingMinor(book, r.id, bankLines);
    if (!outstanding || !r.expectedDate || r.expectedDate <= landBy) continue;
    const name = party(book, r.counterpartyId).name;
    if (r.kind === "card_settlement") {
      notChased.push({ sourceId: r.id, counterpartyName: name, reason: "Card settlements follow the card provider's payout schedule and can't be brought forward." });
      continue;
    }
    if (!r.accepted || r.issue) {
      const d = diagnoses.find((x) => x.sourceId === r.id);
      notChased.push({ sourceId: r.id, counterpartyName: name, reason: `On hold (${d?.title.toLowerCase() ?? "issue"}); fix that first rather than asking for early payment.` });
      continue;
    }
    const buyer = findBuyer(book, r.counterpartyId)!;
    const routes = collectionRoutes(buyer, today, landBy, now);
    const viable = routes.filter((x) => x.open && x.likelihoodPct >= MIN_WORTH_ASKING_PCT);

    for (const closed of routes.filter((x) => !x.open && x.route === "payment_run")) {
      if (!r.caseId) continue;
      missedRoutes.push({
        caseId: r.caseId,
        sourceId: r.id,
        counterpartyName: name,
        landingDate: closed.landingDate,
        closedAt: closed.actBy,
        label: closed.actByLabel.replace(" closes ", " closed "),
        nextRun: nextOpenRun(buyer, today, now),
      });
    }

    if (!r.caseId || viable.length === 0) {
      const pattern = paymentPattern(buyer);
      const parts: string[] = [];
      if (!routes.some((x) => x.route === "payment_run" && x.open)) {
        parts.push(
          buyer.paymentRuns.length
            ? `${name} only pays on ${buyer.paymentRuns.map((p) => `${weekdayName(p.weekday)}s`).join(" and ")}, and no open run lands by ${formatDay(landBy)}`
            : `${name} doesn't pay in runs`,
        );
      }
      const link = routes.find((x) => x.route === "payment_link");
      if (link && link.likelihoodPct < MIN_WORTH_ASKING_PCT) parts.push(`it has ${link.likelihoodBasis}`);
      if (pattern.total && pattern.late * 3 >= pattern.total * 2) parts.push(`it paid late on ${pattern.late} of its last ${pattern.total} invoices`);
      notChased.push({ sourceId: r.id, counterpartyName: name, reason: `${parts.join("; ") || "No viable way to collect early"}.` });
      continue;
    }

    const best = viable[0];
    const paid = settledMinor(book, r.id, bankLines);
    const pattern = paymentPattern(buyer);
    options.push({
      kind: "collection",
      route: best.route,
      caseId: r.caseId,
      sourceId: r.id,
      counterpartyId: buyer.id,
      counterpartyName: name,
      fromDate: r.expectedDate,
      toDate: best.landingDate,
      maxMinor: outstanding,
      actBy: best.actBy,
      actByLabel: best.actByLabel,
      open: true,
      likelihoodPct: best.likelihoodPct,
      likelihoodBasis: best.likelihoodBasis,
      severity: "none",
      consequences: [],
      reason:
        best.route === "payment_run"
          ? `Accepted, undisputed invoice. ${name}'s ${dayName(best.landingDate)} payment run lands before the shortfall, and it has ${best.likelihoodBasis}.`
          : `${name} can pay the same day by payment link. It has ${best.likelihoodBasis}${pattern.total ? ` and paid ${pattern.total - pattern.late} of its last ${pattern.total} invoices on time` : ""}.`,
      evidence: [
        {
          label: "Invoice",
          detail: `${r.id}: ${formatGBP(outstanding)} outstanding${paid ? ` of ${formatGBP(r.amountMinor)} (${formatGBP(paid)} already paid per bank)` : ""}`,
          sourceIds: [r.id, ...settlingLines(book, r.id, bankLines).map((l) => l.id)],
        },
        { label: "Due vs expected", detail: `Contractually due ${formatDay(r.dueDate!)}; expected ${formatDay(r.expectedDate)} (${r.expectedBasis})`, sourceIds: [r.id] },
        { label: "Deadline", detail: best.actByLabel },
        { label: "Track record", detail: `${best.likelihoodBasis} (estimated ${best.likelihoodPct}% chance, illustrative)` },
      ],
    });
  }

  return { landBy, options, missedRoutes, notChased, diagnoses };
}
