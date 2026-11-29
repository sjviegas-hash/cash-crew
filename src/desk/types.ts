import type { Pence } from "@/cash/money";
import type { ISODate, Instant } from "@/cash/time";

/**
 * The owner's desk: Home (forecast + urgent decisions), Assets and Liabilities. Every row is an item the agents
 * have a proposal for; its conversation history is built from recorded item events.
 */
export type Section = "assets" | "liabilities";
export type Category = "receivables" | "inventory" | "prepaid" | "payables" | "debt";
export type ItemType = "Invoice" | "Group buy" | "Inventory offload" | "Renegotiation" | "Contract" | "Debt extension";
export type ItemKind = "collection" | "extension" | "advice" | "surplus" | "group_buy" | "renegotiation" | "debt_extension";
/** proposal: waiting for the owner to approve or amend · waiting: someone else owes a reply · decision: they replied, owner decides */
export type Stage = "proposal" | "waiting" | "decision" | "in_progress" | "done";
export type Label = "New" | "Ongoing" | "Done";

export const SECTIONS: { id: Section; label: string; categories: { id: Category; label: string }[] }[] = [
  {
    id: "assets",
    label: "Assets",
    categories: [
      { id: "receivables", label: "Accounts receivable" },
      { id: "inventory", label: "Inventory" },
      { id: "prepaid", label: "Prepaid expenses" },
    ],
  },
  {
    id: "liabilities",
    label: "Liabilities",
    categories: [
      { id: "payables", label: "Accounts payable" },
      { id: "debt", label: "Short-term debts" },
    ],
  },
];

export interface Terms {
  amountMinor?: Pence;
  effectiveDate?: ISODate;
  quantityKg?: number;
  pricePerKgPence?: Pence;
  buyerId?: string;
}

/** ask/extend: negotiate terms (extend also moves a debt repayment) · reprice: ask a supplier for a lower price · message: send a follow-up · offer: sell stock · join: group buy · accept/decline: a counteroffer · confirm: a sale */
export type ProposalAction = "ask" | "extend" | "reprice" | "message" | "offer" | "join" | "accept" | "decline" | "confirm";

export interface Impact {
  date: ISODate;
  beforeMinor: Pence;
  afterMinor: Pence;
}

export interface Proposal {
  version: number;
  action: ProposalAction;
  /** The AI proposal column. */
  summary: string;
  /** What Cash Crew says in the conversation. */
  explain: string;
  /** What the owner's approval records, e.g. "Approved the £1,500 request." */
  approval: string;
  terms?: Terms;
  /** The exact message the counterparty receives. */
  message?: { to: string; text: string };
  impact?: Impact;
  /** Cash effect when it isn't a change to the lowest balance, e.g. "+£48 on collection today". */
  impactNote?: string;
}

export type EventKind = "suggested" | "instruction" | "revised" | "approved" | "sent" | "reply" | "accepted" | "note" | "unclear";

/** One recorded step in an item's history. Owner instructions are internal: they never reach the counterparty. */
export interface ItemEvent {
  id: string;
  itemId: string;
  at: Instant;
  /** Order of events recorded at the same time. */
  seq: number;
  kind: EventKind;
  actor: "crew" | "owner" | "counterparty";
  text: string;
  /** Display label override, e.g. "Counteroffer". */
  status?: string;
  version?: number;
  proposal?: Proposal;
  mode?: "revise" | "execute";
  message?: { to: string; text: string };
  terms?: Terms;
  engine?: "openai" | "rules";
}

export interface ThreadEntry {
  id: string;
  at: Instant;
  /** "08:04", or "Mon 09:00" on another day. */
  time: string;
  actor: string;
  role: "crew" | "owner" | "counterparty";
  status: string;
  internal?: boolean;
  text: string;
  message?: { label: string; text: string; note?: string };
  impact?: string;
}

export interface ItemAction {
  kind: "approve" | "amend" | "accept" | "revise";
  label: string;
  version?: number;
}

export interface UrgentInfo {
  score: number;
  /** What needs doing, e.g. "Ask for £1,800 early." */
  action: string;
  /** When to act, e.g. "Act by noon today to catch Monday's payment run." */
  when: string;
  amount: string;
}

/** Inside or outside the owner's limit for the terms awaiting a decision. */
export interface LimitCheck {
  within: boolean;
  text: string;
}

/** The owner's limit for an item: a floor for money owed, a maximum fee to delay a bill, or a minimum price per kg. */
export interface LimitView {
  kind: "floor" | "fee" | "price";
  valueMinor: Pence;
  source: "default" | "you";
  label: string;
  hint: string;
  check?: LimitCheck;
}

export interface DeskItem {
  id: string;
  kind: ItemKind;
  section: Section;
  category: Category;
  type: ItemType;
  label: Label;
  stage: Stage;
  /** Row title: the counterparty, or the stock lot. */
  name: string;
  /** Who else is involved. */
  counterparty: string;
  ref: string;
  amount: { main: string; sub?: string };
  description: string;
  proposal?: { version: number; summary: string; revised: boolean };
  /** The AI proposal column: the proposal awaiting approval, what was sent while waiting, or the outcome. */
  summary: string;
  /** Stable sort key: done last, then first seen, then deadline. */
  order: string;
  statusText: string;
  /** Who owes the next response: "You", the counterparty, or nobody. */
  nextFrom: string | null;
  deadline?: { at: Instant; text: string };
  actions: ItemAction[];
  /** The owner's last decision on this item went through (buttons show as done). */
  decided: boolean;
  thread: ThreadEntry[];
  details: { label: string; value: string }[];
  /** Demo-only simulated replies from the counterparty. */
  demo: { id: string; label: string }[];
  urgent?: UrgentInfo;
  /** The owner's limit and how the current proposal or counteroffer compares. */
  limit?: LimitView;
}

export interface UrgentRow extends UrgentInfo {
  itemId: string;
  section: Section;
  name: string;
  mine: boolean;
  status: string;
}

/** One day of the 28-day forecast, with the lines behind it. */
export interface DayPoint {
  date: ISODate;
  currentMinor: Pence;
  planMinor: Pence;
  inMinor: Pence;
  outMinor: Pence;
  lines: { label: string; ref: string; amountMinor: Pence; tag?: string }[];
  /** What each pending proposal changes on this day's close. */
  changes: { label: string; amountMinor: Pence }[];
}

export interface DeskView {
  business: string;
  now: Instant;
  live: boolean;
  bankMinor: Pence;
  minimumMinor: Pence;
  days: DayPoint[];
  items: DeskItem[];
  urgent: UrgentRow[];
  ai: "openai" | "rules";
  demo: boolean;
  frozenAt: string | null;
}
