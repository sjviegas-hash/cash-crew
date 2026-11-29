import { isPence, type Pence } from "./money";
import { isISODate, isInstant, type ISODate, type Instant } from "./time";

/**
 * Shared interface with the cash ledger (Steven's branch): one JSON object per event,
 * POST /api/deal-events, GET returns {"events":[...]} in recorded order.
 */
export type DealStatus = "proposed" | "countered" | "agreed" | "declined";
export type DealKind = "collection" | "supplier_extension";

export interface DealEvent {
  eventId: string;
  caseId: string;
  sourceId: string;
  kind: DealKind;
  status: DealStatus;
  amountMinor: Pence;
  effectiveDate: ISODate;
  recordedAt: Instant;
  evidence: string;
}

export const DEAL_EVENT_FIELDS = ["eventId", "caseId", "sourceId", "kind", "status", "amountMinor", "effectiveDate", "recordedAt", "evidence"] as const;
export const DEAL_STATUSES: readonly DealStatus[] = ["proposed", "countered", "agreed", "declined"];
export const DEAL_KINDS: readonly DealKind[] = ["collection", "supplier_extension"];
export const EVENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
export const MAX_EVIDENCE = 1_000;

/** Exactly the contract fields, in contract order: the ledger rejects unknown fields. */
export function toWire(event: DealEvent): DealEvent {
  return Object.fromEntries(DEAL_EVENT_FIELDS.map((k) => [k, event[k]])) as unknown as DealEvent;
}

export type ShapeCheck = { ok: true; event: DealEvent } | { ok: false; error: string };

export function checkShape(input: unknown): ShapeCheck {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: "Send one JSON object per event." };
  const body = input as Record<string, unknown>;
  const unknown = Object.keys(body).filter((k) => !(DEAL_EVENT_FIELDS as readonly string[]).includes(k));
  if (unknown.length) return { ok: false, error: `Unknown field(s): ${unknown.join(", ")}.` };
  const missing = DEAL_EVENT_FIELDS.filter((k) => body[k] === undefined || body[k] === null);
  if (missing.length) return { ok: false, error: `Missing field(s): ${missing.join(", ")}.` };
  for (const key of ["eventId", "caseId", "sourceId", "evidence"] as const) {
    if (typeof body[key] !== "string" || !(body[key] as string).trim()) return { ok: false, error: `${key} must be a non-empty string.` };
  }
  if (!EVENT_ID_RE.test(body.eventId as string)) return { ok: false, error: "eventId must be 1-100 letters, digits, '.', '_', ':' or '-'." };
  if ((body.evidence as string).length > MAX_EVIDENCE) return { ok: false, error: `evidence must be ${MAX_EVIDENCE} characters or fewer.` };
  if (body.status === "settled") return { ok: false, error: "Only bank data can settle an invoice." };
  if (!DEAL_STATUSES.includes(body.status as DealStatus)) return { ok: false, error: `status must be one of ${DEAL_STATUSES.join(", ")}.` };
  if (!DEAL_KINDS.includes(body.kind as DealKind)) return { ok: false, error: `kind must be one of ${DEAL_KINDS.join(", ")}.` };
  if (!isPence(body.amountMinor) || (body.amountMinor as number) <= 0) return { ok: false, error: "amountMinor must be a positive integer number of pence." };
  if (!isISODate(body.effectiveDate)) return { ok: false, error: "effectiveDate must be YYYY-MM-DD." };
  if (!isInstant(body.recordedAt)) return { ok: false, error: "recordedAt must be an ISO-8601 timestamp with a time zone." };
  return { ok: true, event: toWire(body as unknown as DealEvent) };
}

/** Identical replay: same content, timestamps compared as instants. */
export function sameEvent(a: DealEvent, b: DealEvent): boolean {
  return DEAL_EVENT_FIELDS.every((k) => (k === "recordedAt" ? Date.parse(a.recordedAt) === Date.parse(b.recordedAt) : a[k] === b[k]));
}
