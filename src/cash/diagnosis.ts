import { cutoffInstant, nextOpenRun } from "./actBy";
import { asOfDate, findBuyer, outstandingMinor } from "./book";
import { applyBps, formatGBP, roundUpTo, type Pence } from "./money";
import { addWorkingDays, dayName, daysBetween, formatDay, formatInstant, isBefore, londonInstant, weekday, weekdayName, type ISODate, type Instant } from "./time";
import type { BankLine, Buyer, CashBook, Evidence, PaymentRecord, Receivable } from "./types";

export type LateReason = "dispute" | "missing_paperwork" | "repeat_late_payment" | "payment_run_timing" | "unknown";

export interface DiagnosisAction {
  kind: "send_document" | "resolve_dispute" | "review_terms" | "confirm_reason";
  label: string;
  detail: string;
  actBy: Instant;
  actByLabel: string;
  /** Effect on this week's cash. Terms reviews change future orders only, so they are zero. */
  immediateCashImpactMinor: Pence;
  impactNote: string;
}

export interface PaymentPattern {
  total: number;
  late: number;
  averageDaysLate: number;
  extensionRequests: number;
  records: (PaymentRecord & { daysLate: number })[];
}

export interface Diagnosis {
  sourceId: string;
  buyerId: string;
  buyerName: string;
  outstandingMinor: Pence;
  dueDate: ISODate;
  expectedDate: ISODate | null;
  daysLate: number;
  late: boolean;
  primary: LateReason | "on_time";
  reasons: LateReason[];
  title: string;
  explanation: string;
  needsConfirmation: boolean;
  action?: DiagnosisAction;
  pattern: PaymentPattern;
  termsReview?: { exposureMinor: Pence; options: { label: string; detail: string }[] };
  evidence: Evidence[];
}

export function paymentPattern(buyer: Buyer): PaymentPattern {
  const records = buyer.paymentHistory.map((r) => ({ ...r, daysLate: Math.max(0, daysBetween(r.dueDate, r.paidDate)) }));
  const lateOnes = records.filter((r) => r.daysLate > 0);
  return {
    total: records.length,
    late: lateOnes.length,
    averageDaysLate: lateOnes.length ? Math.round(lateOnes.reduce((t, r) => t + r.daysLate, 0) / lateOnes.length) : 0,
    extensionRequests: buyer.extensionRequests.length,
    records,
  };
}

/** Late on at least two thirds of four or more recent invoices. */
function isRepeatLatePayer(p: PaymentPattern) {
  return p.total >= 4 && p.late * 3 >= p.total * 2;
}

const RUN_DAY = (buyer: Buyer) => buyer.paymentRuns.map((r) => `${weekdayName(r.weekday)}s`).join(" and ");

function closeOfBusiness(book: CashBook, now: Instant): Instant {
  const today = asOfDate(book);
  const todayClose = londonInstant(today, book.policy.closeOfBusiness);
  return isBefore(now, todayClose) ? todayClose : londonInstant(addWorkingDays(today, 1), book.policy.closeOfBusiness);
}

/** "Why is this late?" for one invoice, from the books, the buyer's runs and its payment history. */
export function diagnoseInvoice(book: CashBook, invoice: Receivable, bankLines: readonly BankLine[], now: Instant): Diagnosis | null {
  if (invoice.kind !== "invoice" || !invoice.dueDate) return null;
  const buyer = findBuyer(book, invoice.counterpartyId);
  if (!buyer) return null;
  const outstanding = outstandingMinor(book, invoice.id, bankLines);
  if (outstanding === 0) return null;

  const today = asOfDate(book);
  const due = invoice.dueDate;
  const expected = invoice.expectedDate;
  const daysLate = Math.max(0, daysBetween(due, expected ?? today));
  const late = daysLate > 0;
  const pattern = paymentPattern(buyer);
  const reasons: LateReason[] = [];
  const evidence: Evidence[] = [
    { label: "Contractual due date", detail: formatDay(due), sourceIds: [invoice.id] },
    { label: "Expected settlement", detail: expected ? `${formatDay(expected)}: ${invoice.expectedBasis}` : invoice.expectedBasis, sourceIds: [invoice.id] },
  ];

  const issue = invoice.issue;
  if (issue?.type === "dispute") reasons.push("dispute");
  if (issue?.type === "missing_po" || issue?.type === "missing_delivery_proof") reasons.push("missing_paperwork");
  if (late && isRepeatLatePayer(pattern)) reasons.push("repeat_late_payment");
  const runDays = new Set<number>(buyer.paymentRuns.map((r) => r.weekday));
  if (!issue && late && expected && runDays.size && !runDays.has(weekday(due)) && runDays.has(weekday(expected))) {
    reasons.push("payment_run_timing");
  }
  if (issue?.type === "unknown" || (late && reasons.length === 0)) reasons.push("unknown");

  if (pattern.total) {
    evidence.push({
      label: "Payment history",
      detail: `Late on ${pattern.late} of the last ${pattern.total} invoices${pattern.late ? `, ${pattern.averageDaysLate} days late on average` : ""}`,
      sourceIds: pattern.records.map((r) => r.invoiceId),
    });
  }
  if (pattern.extensionRequests) {
    evidence.push({
      label: "Extension requests",
      detail: buyer.extensionRequests.map((e) => `${e.invoiceId} on ${formatDay(e.requestedOn)} (+${e.extraDays} days)`).join("; "),
      sourceIds: buyer.extensionRequests.map((e) => e.invoiceId),
    });
  }

  const base = {
    sourceId: invoice.id,
    buyerId: buyer.id,
    buyerName: buyer.name,
    outstandingMinor: outstanding,
    dueDate: due,
    expectedDate: expected,
    daysLate,
    late,
    reasons,
    pattern,
    evidence,
  };

  if (issue?.type === "dispute") {
    const run = nextOpenRun(buyer, today, now);
    const actBy = run?.cutoff ?? closeOfBusiness(book, now);
    evidence.push({ label: "Dispute", detail: `Raised ${formatDay(issue.raisedOn)}: ${issue.detail}`, sourceIds: [invoice.id] });
    return {
      ...base,
      primary: "dispute",
      title: "Disputed by the buyer",
      explanation: `${buyer.name} won't pay until the dispute is settled: ${issue.detail}.`,
      needsConfirmation: false,
      action: {
        kind: "resolve_dispute",
        label: "Resolve the dispute",
        detail: `Send ${buyer.name} the signed delivery note or agree a credit for the affected items.`,
        actBy,
        actByLabel: run ? `${buyer.name}'s ${dayName(run.date)} payment run closes ${formatInstant(run.cutoff)}` : `Close of business ${formatInstant(actBy)}`,
        immediateCashImpactMinor: 0,
        impactNote: `${formatGBP(outstanding)} stays out of the forecast until the dispute is resolved.`,
      },
    };
  }

  if (issue?.type === "missing_po" || issue?.type === "missing_delivery_proof") {
    const runDate = expected ?? today;
    const run = buyer.paymentRuns.find((r) => r.weekday === weekday(runDate));
    const actBy = run ? cutoffInstant(runDate, run.cutoff) : closeOfBusiness(book, now);
    const paperwork = issue.type === "missing_po" ? "purchase order" : "proof of delivery";
    const missed = !isBefore(now, actBy);
    return {
      ...base,
      primary: "missing_paperwork",
      title: issue.type === "missing_po" ? "Missing purchase order" : "Missing proof of delivery",
      explanation: `${issue.detail}. Nothing is wrong with the goods or the amount; the invoice is just on hold until they have the ${paperwork}.`,
      needsConfirmation: false,
      action: {
        kind: "send_document",
        label: issue.type === "missing_po" ? "Send the PO before the cutoff" : "Send the proof of delivery before the cutoff",
        detail: `Email ${issue.document} to ${buyer.contact}.`,
        actBy,
        actByLabel: run ? `${buyer.name}'s ${dayName(runDate)} payment run closes ${formatInstant(actBy)}` : `Close of business ${formatInstant(actBy)}`,
        immediateCashImpactMinor: 0,
        impactNote: missed
          ? `Cutoff passed: ${formatGBP(outstanding)} now slips to ${formatDay(issue.slipsTo)}.`
          : `Keeps ${formatGBP(outstanding)} on ${expected ? formatDay(expected) : "its run"}. Miss the cutoff and it slips to ${formatDay(issue.slipsTo)}.`,
      },
    };
  }

  if (reasons.includes("repeat_late_payment")) {
    const exposure = book.receivables
      .filter((r) => r.counterpartyId === buyer.id)
      .reduce((t, r) => t + outstandingMinor(book, r.id, bankLines), 0);
    const order = buyer.nextOrder;
    const averageInvoice = Math.round(pattern.records.reduce((t, r) => t + r.amountMinor, 0) / Math.max(1, pattern.total));
    const limit = roundUpTo(averageInvoice, 50_000);
    const deposit = order ? applyBps(order.valueMinor, book.policy.suggestedDepositBps) : 0;
    const options = [
      order && {
        label: "Deposit",
        detail: `Ask for ${book.policy.suggestedDepositBps / 100}% (${formatGBP(deposit)}) upfront on the ${formatGBP(order.valueMinor)} ${order.reference}.`,
      },
      {
        label: "Exposure limit",
        detail: `Cap what ${buyer.name} owes at ${formatGBP(limit)} (about one average invoice). It owes ${formatGBP(exposure)} now${order ? ` and the next order would take that to ${formatGBP(exposure + order.valueMinor)}` : ""}.`,
      },
      buyer.paymentRuns.length > 0 && {
        label: "Payment terms",
        detail: `Make invoices due on ${RUN_DAY(buyer)} to match its payment run, or shorten terms to 14 days.`,
      },
    ].filter(Boolean) as { label: string; detail: string }[];
    const actBy = order?.confirmBy ?? closeOfBusiness(book, now);
    return {
      ...base,
      primary: "repeat_late_payment",
      title: pattern.extensionRequests >= 2 ? "Repeat late payer that keeps asking for more time" : "Repeat late payer",
      explanation:
        `Due ${formatDay(due)}, but ${buyer.name} only pays on ${RUN_DAY(buyer)}` +
        `, and it paid late on ${pattern.late} of its last ${pattern.total} invoices (${pattern.averageDaysLate} days late on average)` +
        (pattern.extensionRequests ? `, asking for more time ${pattern.extensionRequests} times.` : ".") +
        " Chasing harder won't change this week; the fix is the terms on future orders.",
      needsConfirmation: false,
      termsReview: { exposureMinor: exposure, options },
      action: {
        kind: "review_terms",
        label: "Review terms before the next order",
        detail: options.map((o) => `${o.label}: ${o.detail}`).join(" "),
        actBy,
        actByLabel: order ? `Confirm ${order.reference} by ${formatInstant(order.confirmBy)}` : `Close of business ${formatInstant(actBy)}`,
        immediateCashImpactMinor: 0,
        impactNote: "No change to this week's cash: it only affects future orders.",
      },
    };
  }

  if (reasons.includes("payment_run_timing")) {
    return {
      ...base,
      primary: "payment_run_timing",
      title: "Payment-run timing",
      explanation: `Due ${formatDay(due)}, but ${buyer.name} pays on ${RUN_DAY(buyer)}, so the money arrives on ${formatDay(expected!)}.`,
      needsConfirmation: false,
      action: {
        kind: "review_terms",
        label: "Match due dates to their payment run",
        detail: `Set ${buyer.name}'s due dates on ${RUN_DAY(buyer)} so the forecast and the contract agree.`,
        actBy: closeOfBusiness(book, now),
        actByLabel: "Before the next invoice is sent",
        immediateCashImpactMinor: 0,
        impactNote: "No change to this week's cash.",
      },
    };
  }

  if (reasons.includes("unknown")) {
    const actBy = closeOfBusiness(book, now);
    return {
      ...base,
      primary: "unknown",
      title: "Reason unknown: confirm with the buyer",
      explanation: `${daysLate} days overdue with no reason on file${issue?.type === "unknown" ? ` (${issue.detail})` : ""}. Don't guess: confirm before counting on it.`,
      needsConfirmation: true,
      action: {
        kind: "confirm_reason",
        label: "Confirm why it's late",
        detail: `Call ${buyer.name} (${buyer.contact}) and record the reason and a payment date.`,
        actBy,
        actByLabel: `Close of business ${formatInstant(actBy)}`,
        immediateCashImpactMinor: 0,
        impactNote: expected ? "Forecast keeps the current expected date until confirmed." : `${formatGBP(outstanding)} stays out of the forecast until confirmed.`,
      },
    };
  }

  return {
    ...base,
    primary: "on_time",
    title: "On time",
    explanation: expected === due ? `Expected on its due date, ${formatDay(due)}.` : `Expected ${expected ? formatDay(expected) : "on time"}.`,
    needsConfirmation: false,
  };
}

export function diagnoseAll(book: CashBook, bankLines: readonly BankLine[], now: Instant): Diagnosis[] {
  return book.receivables.map((r) => diagnoseInvoice(book, r, bankLines, now)).filter((d): d is Diagnosis => d !== null);
}
