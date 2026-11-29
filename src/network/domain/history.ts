import type { Pence } from "./money";
import type { ReasonCategory } from "./replyParser";
import { addDays, daysBetween, isAfter, type ISODate, type Instant } from "./time";

/** Per-relationship evidence for the terms review: repeated extension requests and payment blockers. */
export interface HistoryEntry {
  id: string;
  relationshipId: string;
  counterparty: string;
  type: "extension_request" | "payment_blocker";
  caseId: string | null;
  sourceId: string;
  recordedAt: Instant;
  requestedOn: ISODate;
  originalDate: ISODate | null;
  requestedDate: ISODate | null;
  extraDays: number | null;
  amountMinor: Pence | null;
  reasonCategory: ReasonCategory | null;
  reason: string;
  evidence: string;
  origin: "network_thread" | "imported_history";
}

const northgate = (sourceId: string, requestedOn: ISODate, due: ISODate, amountMinor: Pence, reasonCategory: ReasonCategory, reason: string): HistoryEntry => ({
  id: `hist-${sourceId.toLowerCase()}`,
  relationshipId: "northgate-hotels",
  counterparty: "Northgate Hotels",
  type: "extension_request",
  caseId: null,
  sourceId,
  recordedAt: `${requestedOn}T10:00:00Z`,
  requestedOn,
  originalDate: due,
  requestedDate: addDays(due, 7),
  extraDays: 7,
  amountMinor,
  reasonCategory,
  reason,
  evidence: reason,
  origin: "imported_history",
});

/** FICTIONAL DEMO DATA: Northgate's three past requests (same invoices and dates as the cash ledger fixture). */
export const SEED_HISTORY: HistoryEntry[] = [
  northgate("NGT-293", "2026-07-31", "2026-08-03", 230000, "payment_run", "We only pay suppliers on our Friday run."),
  northgate("NGT-301", "2026-10-02", "2026-10-05", 280000, "approval", "The invoice is waiting for the general manager's sign-off."),
  northgate("NGT-306", "2026-10-30", "2026-11-02", 250000, "payment_run", "Our Friday payment run moved after month-end close."),
];

export interface RelationshipSummary {
  relationshipId: string;
  counterparty: string;
  extensionRequests: number;
  recentExtensionRequests: number;
  paymentBlockers: number;
  repeat: boolean;
  latest: HistoryEntry | null;
}

export const REPEAT_WINDOW_DAYS = 180;

export function summarise(entries: readonly HistoryEntry[], today: ISODate): RelationshipSummary[] {
  const byRelationship = new Map<string, HistoryEntry[]>();
  for (const e of entries) byRelationship.set(e.relationshipId, [...(byRelationship.get(e.relationshipId) ?? []), e]);
  return [...byRelationship.entries()].map(([relationshipId, list]) => {
    const extensions = list.filter((e) => e.type === "extension_request");
    const recent = extensions.filter((e) => daysBetween(e.requestedOn, today) <= REPEAT_WINDOW_DAYS);
    return {
      relationshipId,
      counterparty: list[0].counterparty,
      extensionRequests: extensions.length,
      recentExtensionRequests: recent.length,
      paymentBlockers: list.filter((e) => e.type === "payment_blocker").length,
      repeat: recent.length >= 2,
      latest: list.reduce<HistoryEntry | null>((a, b) => (!a || isAfter(b.recordedAt, a.recordedAt) ? b : a), null),
    };
  });
}

export const HISTORY_COLUMNS = [
  "relationshipId", "counterparty", "type", "caseId", "sourceId", "recordedAt", "requestedOn", "originalDate",
  "requestedDate", "extraDays", "amountMinor", "reasonCategory", "reason", "evidence", "origin",
] as const;

export function toCsv(entries: readonly HistoryEntry[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [HISTORY_COLUMNS.join(","), ...entries.map((e) => HISTORY_COLUMNS.map((c) => cell(e[c])).join(","))].join("\n") + "\n";
}
