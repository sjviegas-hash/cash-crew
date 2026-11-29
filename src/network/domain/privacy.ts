import { BUSINESS, type CaseDef } from "./cases";
import { economics, stillNeeded, totalCases, unitPrice, type GroupBuyState } from "./groupBuy";
import type { CaseState } from "./negotiation";
import type { Pence } from "./money";
import { outstanding, type IouState } from "./stockIou";
import { multiplyPence } from "./money";
import { pickupWindow, type SurplusState } from "./surplus";
import { formatInstant, type ISODate, type Instant } from "./time";

/**
 * What a counterparty may see. Built from an allow-list, so the owner's bank balance, payroll,
 * other customers, internal notes, cash target and terms-review history never leave the server.
 */
export interface CounterpartyCaseView {
  caseId: string;
  viewer: string;
  from: string;
  document: { id: string; type: string; description: string; outstandingMinor: Pence; contractualDate: ISODate };
  request: { amountMinor: Pence; effectiveDate: ISODate } | null;
  counteroffer: { amountMinor: Pence; effectiveDate: ISODate } | null;
  agreed: { amountMinor: Pence; effectiveDate: ISODate } | null;
  status: string;
  yourCutoff: string | null;
  messages: { at: Instant; from: "us" | "you"; text: string }[];
}

const STATUS_FOR_COUNTERPARTY: Record<CaseState["status"], string> = {
  draft: "No request yet",
  proposed: "Waiting for your reply",
  countered: "Your counteroffer is with us",
  agreed: "Agreed",
  declined: "Closed without a change",
  needs_info: "We asked you to confirm an amount and date",
  blocked: "Waiting on paperwork",
};

export function counterpartyCaseView(def: CaseDef, state: CaseState): CounterpartyCaseView {
  const terms = (d?: { amountMinor: Pence; effectiveDate: ISODate }) => (d ? { amountMinor: d.amountMinor, effectiveDate: d.effectiveDate } : null);
  return {
    caseId: def.caseId,
    viewer: def.counterparty.name,
    from: BUSINESS.name,
    document: { id: def.source.id, type: def.source.type, description: def.source.description, outstandingMinor: def.outstandingMinor, contractualDate: def.source.contractualDate },
    request: terms(state.proposal),
    counteroffer: state.status === "countered" ? terms(state.counter) : null,
    agreed: terms(state.agreement),
    status: STATUS_FOR_COUNTERPARTY[state.status],
    yourCutoff: def.kind === "collection" && def.runs[0] ? `Your Monday payment run closes ${formatInstant(def.runs[0].cutoff)}` : null,
    messages: state.thread
      .filter((e) => e.kind === "message" && e.author !== "system")
      .map((e) => ({ at: e.at, from: e.author === "owner" ? "us" : "you", text: e.text })),
  };
}

export function buyerView(s: SurplusState, candidateId: string) {
  const c = s.candidates.find((x) => x.id === candidateId);
  if (!c) return null;
  const m = s.match?.candidateId === candidateId ? s.match : undefined;
  const qty = m?.quantityKg ?? 0;
  const costPence = multiplyPence(qty, c.pricePerKgPence);
  return {
    viewer: c.name,
    seller: BUSINESS.name,
    product: `${s.lot.product} (${s.lot.ripeness}), lot ${s.lot.id}`,
    quantityKg: qty,
    pricePerKgPence: c.pricePerKgPence,
    costPence,
    savingVsUsualPence: c.usualPricePerKgPence ? multiplyPence(qty, c.usualPricePerKgPence - c.pricePerKgPence) : null,
    pickup: pickupWindow(c.pickup),
    status: m?.status ?? "not offered",
  };
}

export function participantView(s: GroupBuyState, participantId: string) {
  const p = s.participants.find((x) => x.id === participantId);
  if (!p) return null;
  return {
    viewer: p.name,
    supplier: s.supplier,
    product: s.spec,
    yourCases: p.cases,
    yourEconomics: economics(s, p),
    committedCases: totalCases(s),
    tierCases: s.tier.minCases,
    stillNeeded: stillNeeded(s),
    unitPence: unitPrice(s),
    termsVersion: s.termsVersion,
    youAccepted: p.acceptedVersion === s.termsVersion,
    quoteExpires: s.quoteExpires,
    depositDue: s.depositDue,
    delivery: s.delivery,
  };
}

export function borrowerView(s: IouState, iouId: string) {
  const i = s.ious.find((x) => x.id === iouId);
  if (!i) return null;
  return {
    viewer: i.borrower.name,
    lender: s.lender.name,
    spec: s.spec,
    quantity: i.quantity,
    dueAt: i.dueAt,
    returned: i.returnedQty,
    outstanding: outstanding(i),
    status: i.status,
    movements: i.movements,
  };
}
