import type { DealKind } from "./contract";
import { gbp, type Pence } from "./money";
import { londonInstant, type ISODate, type Instant } from "./time";
import { crewParty, HOME_BUSINESS } from "@/crew/registry";

const party = (id: string, role: "buyer" | "supplier") => {
  const p = crewParty(id);
  return { id: p.id, name: p.name, role, contact: p.contact, industry: p.industry };
};

/**
 * FICTIONAL DEMO DATA. Mirrors the shared Friday scenario and the cash ledger fixture
 * (RIV-1042, PKG-209) so the Network branch builds and validates on its own.
 */
export type CaseId = "collect-riverside" | "extend-packaging";
export const CASE_IDS: readonly CaseId[] = ["collect-riverside", "extend-packaging"];
export const isCaseId = (v: unknown): v is CaseId => (CASE_IDS as readonly unknown[]).includes(v);

export const BUSINESS = { id: HOME_BUSINESS.id, name: HOME_BUSINESS.name, location: HOME_BUSINESS.location } as const;
export const DEMO_START: Instant = "2026-12-04T08:00:00Z";
export const BOOKS_DATE: ISODate = "2026-12-04";

export interface PaymentRun {
  date: ISODate;
  cutoff: Instant;
  label: string;
}

export interface CaseDef {
  caseId: CaseId;
  short: "riv" | "pkg";
  kind: DealKind;
  title: string;
  counterparty: { id: string; name: string; role: "buyer" | "supplier"; contact: string; industry: string };
  source: {
    id: string;
    type: "invoice" | "bill";
    description: string;
    totalMinor: Pence;
    settledMinor: Pence;
    settledNote?: string;
    contractualDate: ISODate;
    status: string;
  };
  outstandingMinor: Pence;
  ask: { amountMinor: Pence; effectiveDate: ISODate };
  /** Collections must land before `before`; extensions must move after `after`, by `latest`. */
  dates: { earliest: ISODate; before?: ISODate; after?: ISODate; latest?: ISODate };
  actBy: { at: Instant; label: string; lapsed: string };
  /** Collection: terms dated on this run need confirmation before its cutoff. */
  runs: PaymentRun[];
  proposalText: string;
  internalNote: string;
  presets: { id: string; label: string; text: string }[];
}

export const CASES: Record<CaseId, CaseDef> = {
  "collect-riverside": {
    caseId: "collect-riverside",
    short: "riv",
    kind: "collection",
    title: "Collect £1,800 of RIV-1042 on Monday",
    counterparty: party("riverside-cafe", "buyer"),
    source: {
      id: "RIV-1042",
      type: "invoice",
      description: "Wholesale produce, November",
      totalMinor: gbp(5_500),
      settledMinor: gbp(1_000),
      settledNote: "£1,000 part payment cleared by the bank on 27 Nov",
      contractualDate: "2026-12-09",
      status: "Accepted · undisputed",
    },
    outstandingMinor: gbp(4_500),
    ask: { amountMinor: gbp(1_800), effectiveDate: "2026-12-07" },
    dates: { earliest: BOOKS_DATE, before: "2026-12-09" },
    actBy: {
      at: londonInstant("2026-12-04", "12:00"),
      label: "Riverside's Monday payment run closes at noon Friday",
      lapsed: "Riverside's Monday payment run closed at 12:00 on Friday, so Monday now needs fresh confirmation from Riverside.",
    },
    runs: [
      { date: "2026-12-07", cutoff: londonInstant("2026-12-04", "12:00"), label: "Monday payment run" },
      { date: "2026-12-09", cutoff: londonInstant("2026-12-08", "12:00"), label: "Wednesday payment run" },
    ],
    proposalText:
      "Hi Riverside team, could you include £1,800 of invoice RIV-1042 in Monday's payment run (Mon 7 Dec)? The remaining £2,700 would stay due on Wed 9 Dec as invoiced. Thank you!",
    internalNote: "Recommended by the morning briefing to protect Tuesday's minimum balance.",
    presets: [
      { id: "counter", label: "Counter: £1,000 Monday", text: "We can send £1,000 Monday and pay the rest Wednesday." },
      { id: "agree", label: "Agree £1,800", text: "Yes, we'll add £1,800 to Monday's payment run." },
      { id: "thousand", label: "“A thousand Monday”", text: "We can do a thousand Monday." },
      { id: "ambiguous", label: "Ambiguous", text: "We can do something next week." },
      { id: "missing-po", label: "Missing PO", text: "We need the purchase order before we can pay." },
      { id: "decline", label: "Decline", text: "Sorry, we can't pay early this time. It'll go out on Wednesday as invoiced." },
      { id: "extension", label: "Asks for more time", text: "Could we pay on Friday 18th instead? Cash is tight until our Christmas bookings pay." },
      { id: "paid", label: "Says already paid", text: "We've already paid this one." },
    ],
  },
  "extend-packaging": {
    caseId: "extend-packaging",
    short: "pkg",
    kind: "supplier_extension",
    title: "Move PKG-209 from Tuesday to Friday",
    counterparty: party("cherwell-packaging", "supplier"),
    source: {
      id: "PKG-209",
      type: "bill",
      description: "Hamper boxes and tissue",
      totalMinor: gbp(1_500),
      settledMinor: 0,
      contractualDate: "2026-12-08",
      status: "Approved · scheduled for Tue 8 Dec",
    },
    outstandingMinor: gbp(1_500),
    ask: { amountMinor: gbp(1_500), effectiveDate: "2026-12-11" },
    dates: { earliest: BOOKS_DATE, after: "2026-12-08", latest: "2026-12-18" },
    actBy: {
      at: londonInstant("2026-12-07", "12:00"),
      label: "Cherwell needs date changes agreed by noon the working day before payment",
      lapsed: "Cherwell's change cutoff passed at 12:00 on Monday, so Tuesday's payment goes out unless Cherwell confirms afresh.",
    },
    runs: [],
    proposalText:
      "Hi Cherwell team, could we move payment of bill PKG-209 (£1,500) from Tue 8 Dec to Fri 11 Dec? The hamper boxes arrived in good order. Thanks for your flexibility.",
    internalNote: "Moves £1,500 out of Tuesday, the tightest day this week.",
    presets: [
      { id: "agree", label: "Agree Friday", text: "Friday 11th is fine for PKG-209." },
      { id: "counter", label: "Counter: Thursday", text: "We can do Thursday 10th, not Friday." },
      { id: "partial", label: "Partial: £750", text: "We can move £750 to Friday; the rest is still due Tuesday." },
      { id: "decline", label: "Decline", text: "No, sorry. We need payment on Tuesday as agreed." },
    ],
  },
};
