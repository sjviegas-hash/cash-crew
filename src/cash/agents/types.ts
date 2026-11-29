import type { CaseState } from "../deals";
import type { Pence } from "../money";
import type { ISODate, Instant } from "../time";
import type { BankLine, CashBook, Evidence, NegotiationKind } from "../types";

export interface PlanningContext {
  book: CashBook;
  bankLines: readonly BankLine[];
  /** Demo clock. */
  now: Instant;
  cases: Map<string, CaseState>;
}

/** none = no cost or risk; low = fee or lost discount; high = supply or delivery at risk. */
export type Severity = "none" | "low" | "high";

interface CandidateBase {
  kind: NegotiationKind;
  caseId: string;
  sourceId: string;
  counterpartyId: string;
  counterpartyName: string;
  /** Where the money sits in the books today. */
  fromDate: ISODate;
  /** Where the action would move it. */
  toDate: ISODate;
  maxMinor: Pence;
  actBy: Instant;
  actByLabel: string;
  open: boolean;
  likelihoodPct: number;
  likelihoodBasis: string;
  severity: Severity;
  consequences: string[];
  reason: string;
  evidence: Evidence[];
}

export interface CollectionOption extends CandidateBase {
  kind: "collection";
  route: "payment_run" | "payment_link";
}

export interface ExtensionOption extends CandidateBase {
  kind: "supplier_extension";
  lateFeeBps: number;
  latestDate: ISODate;
}

export type Candidate = CollectionOption | ExtensionOption;
