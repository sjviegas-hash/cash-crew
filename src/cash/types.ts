import type { Pence } from "./money";
import type { HHMM, ISODate, Instant } from "./time";

/** Deadline relative to a payment date, e.g. Monday's run closes at 12:00 one working day before. */
export interface Cutoff {
  workingDaysBefore: number;
  time: HHMM;
}

/** 1 = Monday … 5 = Friday */
export type Weekday = 1 | 2 | 3 | 4 | 5;

export interface PaymentRun {
  weekday: Weekday;
  cutoff: Cutoff;
}

/** Past requests of a given kind and how many were agreed. */
export interface RequestHistory {
  asked: number;
  agreed: number;
}

export interface PaymentRecord {
  invoiceId: string;
  amountMinor: Pence;
  dueDate: ISODate;
  paidDate: ISODate;
}

export interface ExtensionRequest {
  invoiceId: string;
  requestedOn: ISODate;
  extraDays: number;
}

export interface Buyer {
  id: string;
  name: string;
  /** How the owner refers to them in a sentence, e.g. "Cherwell". Defaults to name. */
  shortName?: string;
  industry: string;
  contact: string;
  /** Batched payment runs. Empty when the buyer pays individually. */
  paymentRuns: PaymentRun[];
  /** Pay-by-bank link: money lands the same working day if paid by `latestTime`. */
  paymentLink?: { latestTime: HHMM; history: RequestHistory };
  /** Past requests to pay part of an invoice early through a payment run. */
  earlyPaymentHistory: RequestHistory;
  paymentHistory: PaymentRecord[];
  extensionRequests: ExtensionRequest[];
  nextOrder?: { reference: string; valueMinor: Pence; deliveryDate: ISODate; confirmBy: Instant };
}

export interface Supplier {
  id: string;
  name: string;
  shortName?: string;
  industry: string;
  contact: string;
  critical: boolean;
  criticalReason?: string;
  /** Latest time a date change must be agreed, relative to the scheduled payment date. */
  changeRequestCutoff?: Cutoff;
  extensionHistory: RequestHistory;
  note?: string;
}

/** Payroll, card acquirer and other parties that are neither buyers nor suppliers. */
export interface OtherParty {
  id: string;
  name: string;
  industry: string;
  contact: string;
}

export type InvoiceIssue =
  | { type: "dispute"; detail: string; raisedOn: ISODate }
  | { type: "missing_po"; detail: string; document: string; slipsTo: ISODate }
  | { type: "missing_delivery_proof"; detail: string; document: string; slipsTo: ISODate }
  | { type: "unknown"; detail: string };

export type NegotiationKind = "collection" | "supplier_extension";

export interface Receivable {
  id: string;
  kind: "invoice" | "card_settlement";
  counterpartyId: string;
  description: string;
  project: string;
  issuedOn?: ISODate;
  /** Invoice total; part payments come from bank lines. */
  amountMinor: Pence;
  /** Contractual due date (invoices only). */
  dueDate?: ISODate;
  /** When we expect the money to land. Null = not forecast until resolved. */
  expectedDate: ISODate | null;
  expectedBasis: string;
  accepted: boolean;
  issue?: InvoiceIssue;
  card?: { takingsFrom: ISODate; takingsTo: ISODate; certainty: "batched" | "forecast"; varianceBps: number };
  /** Negotiation case for deal events (collection). */
  caseId?: string;
}

export interface Payable {
  id: string;
  kind: "bill" | "payroll" | "order_cost";
  counterpartyId: string;
  description: string;
  project: string;
  amountMinor: Pence;
  dueDate: ISODate;
  scheduledDate: ISODate;
  /** Firm commitments are never moved (payroll, booked deliveries). */
  firm: boolean;
  firmReason?: string;
  negotiable?: { latestDate: ISODate; lateFeeBps: number };
  promptPaymentDiscount?: { bps: number; note: string };
  shipmentDependency?: { description: string; date: ISODate };
  caseId?: string;
}

export interface BankLine {
  id: string;
  bookedOn: ISODate;
  /** Signed: + money in, − money out. */
  amountMinor: Pence;
  sourceId?: string;
  description: string;
  origin: "bank_feed" | "demo_bank_feed";
}

export interface CashPolicy {
  /** Day suppliers are normally paid; deferred bills move to the next one after the shortfall. */
  supplierPaymentWeekday: Weekday;
  /** Customer asks are rounded up to this step. */
  askStepMinor: Pence;
  /** Likelihood at or above which an ask is treated as likely (no backup needed). */
  likelyThresholdPct: number;
  /** Suggested deposit for repeat late payers, in basis points of the order value. */
  suggestedDepositBps: number;
  /** End of the owner's working day, used for same-day follow-ups. */
  closeOfBusiness: HHMM;
}

export interface CashBook {
  business: { id: string; name: string; location: string; description: string };
  /** Bank balance and books as at this instant. */
  asOf: Instant;
  openingBalanceMinor: Pence;
  minimumBalanceMinor: Pence;
  /** Default forecast end; extended when a payment is moved later. */
  horizonEnd: ISODate;
  buyers: Buyer[];
  suppliers: Supplier[];
  others: OtherParty[];
  receivables: Receivable[];
  payables: Payable[];
  bankLines: BankLine[];
  policy: CashPolicy;
  fictional: true;
}

export type DealStatus = "proposed" | "countered" | "agreed" | "declined";

/** One JSON object per negotiation event, shared with the Network branch. */
export interface DealEvent {
  eventId: string;
  caseId: string;
  sourceId: string;
  kind: NegotiationKind;
  status: DealStatus;
  amountMinor: Pence;
  effectiveDate: ISODate;
  recordedAt: Instant;
  evidence: string;
}

/**
 * A recurring flow projected past the books (payroll, card takings, regular supplier runs), so the forecast
 * can look 28 days ahead. Forecast only: it is never negotiated or settled, and the agents don't plan with it.
 */
export interface Projection {
  id: string;
  date: ISODate;
  direction: "in" | "out";
  amountMinor: Pence;
  counterparty: string;
  description: string;
  project: string;
  /** Short tag shown beside the line, e.g. "loan". */
  note?: string;
}

/** Terms applied to a forecast: move `amountMinor` of `sourceId` to `effectiveDate`. */
export interface Terms {
  caseId: string;
  sourceId: string;
  kind: NegotiationKind;
  amountMinor: Pence;
  effectiveDate: ISODate;
  basis: "agreed" | "preview" | "plan";
  label: string;
}

export interface Evidence {
  label: string;
  detail: string;
  sourceIds?: string[];
}
