import { BUSINESS } from "./cases";
import { formatInstant, isAfter, londonInstant, type Instant } from "./time";

/** FICTIONAL DEMO DATA. Bilateral in-kind loans of identical stock: no cash lending, guarantees or charges. */
export interface Movement {
  id: string;
  at: Instant;
  type: "handover" | "return";
  quantity: number;
  from: string;
  to: string;
  note: string;
}

export interface Iou {
  id: string;
  borrower: { id: string; name: string };
  quantity: number;
  reason: string;
  requestedAt: Instant;
  dueAt: Instant;
  status: "requested" | "accepted" | "handed_over" | "returned" | "declined";
  acceptedAt?: Instant;
  handedOverAt?: Instant;
  returnedQty: number;
  movements: Movement[];
}

export interface IouState {
  lender: { id: string; name: string; onHandSleeves: number; ownDemandSleeves: number };
  spec: { sku: string; description: string; condition: string };
  ious: Iou[];
}

export function seedIou(): IouState {
  return {
    lender: { id: BUSINESS.id, name: BUSINESS.name, onHandSleeves: 12, ownDemandSleeves: 6 },
    spec: { sku: "BOX-12-WHT-50", description: "12-inch pizza boxes, white corrugated, 50 per sleeve", condition: "Unopened sleeves; returns must be the identical specification" },
    ious: [
      {
        id: "IOU-BOX12-EMB",
        borrower: { id: "ember-basil", name: "Ember & Basil Pizza" },
        quantity: 5,
        reason: "Ran out before the Friday rush; their own delivery lands Monday.",
        requestedAt: londonInstant("2026-12-04", "07:40"),
        dueAt: londonInstant("2026-12-07", "17:00"),
        status: "requested",
        returnedQty: 0,
        movements: [],
      },
      {
        id: "IOU-BOX12-FLD",
        borrower: { id: "fieldfare-kitchen", name: "Fieldfare Kitchen" },
        quantity: 3,
        reason: "Saturday pizza night.",
        requestedAt: londonInstant("2026-12-04", "07:55"),
        dueAt: londonInstant("2026-12-08", "17:00"),
        status: "requested",
        returnedQty: 0,
        movements: [],
      },
    ],
  };
}

/** Sleeves the lender can promise: on hand, minus its own demand, minus loans accepted but not yet handed over. */
export function availableToLend(s: IouState): number {
  const promised = s.ious.filter((i) => i.status === "accepted").reduce((n, i) => n + i.quantity, 0);
  return Math.max(0, s.lender.onHandSleeves - s.lender.ownDemandSleeves - promised);
}

export const outstanding = (i: Iou) => (i.status === "handed_over" ? i.quantity - i.returnedQty : 0);

export function iouStatus(i: Iou, now: Instant): { label: string; tone: "good" | "warn" | "bad" | "info" | "neutral" } {
  if (i.status === "returned") return { label: "Returned in full", tone: "good" };
  if (i.status === "declined") return { label: "Declined", tone: "neutral" };
  if (i.status === "requested") return { label: "Requested", tone: "info" };
  if (i.status === "accepted") return { label: "Accepted · awaiting handover", tone: "info" };
  const left = outstanding(i);
  if (isAfter(now, i.dueAt)) return { label: `Overdue: ${left} of ${i.quantity} sleeves outstanding`, tone: "bad" };
  return i.returnedQty > 0 ? { label: `Partly returned: ${left} of ${i.quantity} outstanding`, tone: "warn" } : { label: `On loan · due ${formatInstant(i.dueAt)}`, tone: "warn" };
}

export type IouAction =
  | { action: "accept"; iouId: string }
  | { action: "decline"; iouId: string }
  | { action: "handover"; iouId: string }
  | { action: "return"; iouId: string; quantity: number };

export type IouResult = { ok: true; state: IouState; message: string } | { ok: false; error: string };

export function applyIou(prev: IouState, input: IouAction, now: Instant): IouResult {
  const s = structuredClone(prev);
  const i = s.ious.find((x) => x.id === input.iouId);
  if (!i) return { ok: false, error: "Unknown IOU." };
  const move = (type: Movement["type"], quantity: number, from: string, to: string, note: string) =>
    i.movements.push({ id: `${i.id}-${type}-${i.movements.length + 1}`, at: now, type, quantity, from, to, note });
  switch (input.action) {
    case "accept": {
      if (i.status !== "requested") return { ok: false, error: "Only a new request can be accepted." };
      const available = availableToLend(s);
      if (i.quantity > available) return { ok: false, error: `Only ${available} sleeve${available === 1 ? "" : "s"} free after your own demand and loans already promised. ${i.borrower.name} asked for ${i.quantity}.` };
      Object.assign(i, { status: "accepted", acceptedAt: now });
      return { ok: true, state: s, message: `Accepted: ${i.quantity} sleeves promised to ${i.borrower.name}.` };
    }
    case "decline":
      if (i.status !== "requested" && i.status !== "accepted") return { ok: false, error: "This IOU can no longer be declined." };
      i.status = "declined";
      return { ok: true, state: s, message: "Declined; stock released." };
    case "handover":
      if (i.status !== "accepted") return { ok: false, error: "Accept the request before handing stock over." };
      Object.assign(i, { status: "handed_over", handedOverAt: now });
      s.lender.onHandSleeves -= i.quantity;
      move("handover", i.quantity, s.lender.name, i.borrower.name, `Stock movement: ${i.quantity} unopened sleeves of ${s.spec.sku} out on loan.`);
      return { ok: true, state: s, message: `Handed over ${i.quantity} sleeves. Replacement due ${formatInstant(i.dueAt)}.` };
    case "return": {
      if (i.status !== "handed_over") return { ok: false, error: "Nothing is on loan for this IOU." };
      const left = i.quantity - i.returnedQty;
      if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0 || input.quantity > left) return { ok: false, error: `Return between 1 and ${left} sleeves.` };
      i.returnedQty += input.quantity;
      s.lender.onHandSleeves += input.quantity;
      move("return", input.quantity, i.borrower.name, s.lender.name, `Replacement received: ${input.quantity} identical unopened sleeve${input.quantity === 1 ? "" : "s"}.`);
      if (i.returnedQty === i.quantity) i.status = "returned";
      return { ok: true, state: s, message: i.status === "returned" ? "Returned in full. IOU closed." : `${i.quantity - i.returnedQty} sleeves still outstanding.` };
    }
  }
}
