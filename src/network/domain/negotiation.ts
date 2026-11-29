import { toWire, type DealEvent, type DealStatus } from "./contract";
import type { CaseDef, CaseId } from "./cases";
import type { HistoryEntry } from "./history";
import { formatGBP, isPence, type Pence } from "./money";
import { interpretReply, MAX_REPLY_CHARS, type Interpretation, type Overrides, type ParseContext } from "./replyParser";
import {
  daysBetween, formatCountdown, formatDay, formatInstant, isBefore, isISODate, isWorkingDay, londonDate, maxInstant, type ISODate, type Instant,
} from "./time";

export type CaseStatus = "draft" | "proposed" | "countered" | "agreed" | "declined" | "needs_info" | "blocked";
export type Channel = "demo_inbox" | "email" | "phone" | "in_person" | "today_screen" | "system";

export interface Decision {
  eventId: string;
  caseId: string;
  sourceId: string;
  kind: DealEvent["kind"];
  status: DealStatus;
  amountMinor: Pence;
  effectiveDate: ISODate;
  recordedAt: Instant;
  evidence: string;
  by: "owner" | "counterparty";
  /** When the deciding party stated these terms (counteroffers: the reply time). */
  statedAt: Instant;
  external?: boolean;
}

export interface ThreadEntry {
  id: string;
  at: Instant;
  author: "owner" | "counterparty" | "system";
  channel: Channel;
  kind: "message" | "decision" | "note" | "prompt" | "imported";
  text: string;
  interpretation?: Interpretation;
  eventId?: string;
  draft?: string;
}

export interface OwnerTask {
  id: string;
  kind: "send_po" | "reconfirm" | "clarify";
  title: string;
  detail: string;
  draft: string;
  dueAt: Instant;
  createdAt: Instant;
  status: "open" | "done";
  doneAt?: Instant;
}

export interface Blocker {
  type: "missing_po";
  detail: string;
  raisedAt: Instant;
  resolvedAt?: Instant;
}

export interface CaseState {
  caseId: CaseId;
  status: CaseStatus;
  proposal?: Decision;
  counter?: Decision;
  agreement?: Decision;
  declined?: Decision;
  decisions: Decision[];
  thread: ThreadEntry[];
  tasks: OwnerTask[];
  blockers: Blocker[];
  pendingReconfirm?: { amountMinor: Pence; effectiveDate: ISODate; since: Instant; reason: string };
  nextId: number;
}

export interface Effects {
  decisions: Decision[];
  history: HistoryEntry[];
}

export type OpResult =
  | { ok: true; state: CaseState; effects: Effects; message: string }
  | { ok: false; status: 400 | 409 | 422 | 428; error: string; interpretation?: Interpretation; errors?: string[] };

export interface OpContext {
  now: Instant;
  /** Latest recordedAt already in the ledger for this case: new events never go backwards. */
  floor?: Instant;
}

const STATUS_SHORT: Record<DealStatus, string> = { proposed: "propose", countered: "counter", agreed: "agree", declined: "decline" };

export function initialCaseState(caseId: CaseId): CaseState {
  return { caseId, status: "draft", decisions: [], thread: [], tasks: [], blockers: [], nextId: 1 };
}

/** FNV-1a: deterministic content fingerprint for stable, collision-resistant event IDs. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function toDealEvent(d: Decision): DealEvent {
  return toWire(d);
}

/** Terms are checked against the source document before anything is published. */
export function validateTerms(def: CaseDef, terms: { amountMinor?: Pence; effectiveDate?: ISODate }, today: ISODate): string[] {
  const errors: string[] = [];
  const { amountMinor, effectiveDate } = terms;
  const src = def.source.id;
  if (amountMinor === undefined) errors.push("Amount is missing.");
  else if (!isPence(amountMinor) || amountMinor <= 0) errors.push("Amount must be a positive whole number of pence.");
  else if (amountMinor > def.outstandingMinor) errors.push(`${formatGBP(amountMinor)} is more than the ${formatGBP(def.outstandingMinor)} outstanding on ${src}.`);
  if (effectiveDate === undefined) errors.push("Date is missing.");
  else if (!isISODate(effectiveDate)) errors.push("Date must be a real calendar date.");
  else {
    if (effectiveDate < today) errors.push(`${formatDay(effectiveDate)} is in the past.`);
    if (!isWorkingDay(effectiveDate)) errors.push(`${formatDay(effectiveDate)} is not a bank working day.`);
    if (def.dates.before && effectiveDate >= def.dates.before) errors.push(`A collection must land before ${formatDay(def.dates.before)}, when ${src} is due anyway.`);
    if (def.dates.after && effectiveDate <= def.dates.after) errors.push(`An extension must move ${src} after ${formatDay(def.dates.after)}.`);
    if (def.dates.latest && effectiveDate > def.dates.latest) errors.push(`${def.counterparty.name} allows ${formatDay(def.dates.latest)} at the latest.`);
  }
  return errors;
}

export function parseContext(def: CaseDef, state: CaseState, now: Instant): ParseContext {
  const ask = state.pendingReconfirm ?? (state.proposal ? { amountMinor: state.proposal.amountMinor, effectiveDate: state.proposal.effectiveDate } : def.ask);
  return { kind: def.kind, today: londonDate(now), sourceId: def.source.id, ask, contractualDate: def.source.contractualDate, outstandingMinor: def.outstandingMinor };
}

function stamp(state: CaseState, ctx: OpContext): Instant {
  const last = state.thread.at(-1)?.at;
  return maxInstant(ctx.now, ...(last ? [last] : []), ...(ctx.floor ? [ctx.floor] : []));
}

function entry(state: CaseState, e: Omit<ThreadEntry, "id">): ThreadEntry {
  const id = `${state.caseId}-m${String(state.nextId++).padStart(2, "0")}`;
  const full = { id, ...e };
  state.thread.push(full);
  return full;
}

function decide(state: CaseState, def: CaseDef, status: DealStatus, terms: { amountMinor: Pence; effectiveDate: ISODate }, evidence: string, at: Instant, by: Decision["by"], statedAt = at): Decision {
  const seq = state.decisions.filter((d) => d.status === status && !d.external).length + 1;
  const content = { caseId: def.caseId, sourceId: def.source.id, kind: def.kind, status, amountMinor: terms.amountMinor, effectiveDate: terms.effectiveDate, recordedAt: at, evidence: evidence.slice(0, 1_000) };
  const eventId = `net-${def.short}-${STATUS_SHORT[status]}-${String(seq).padStart(2, "0")}-${fingerprint(JSON.stringify(content))}`;
  const decision: Decision = { eventId, ...content, by, statedAt };
  state.decisions.push(decision);
  if (status === "proposed") state.proposal = decision;
  if (status === "countered") state.counter = decision;
  if (status === "agreed") state.agreement = decision;
  if (status === "declined") {
    state.declined = decision;
    state.agreement = undefined;
  }
  state.status = status;
  return decision;
}

const clone = (s: CaseState): CaseState => structuredClone(s);
const describe = (def: CaseDef, t: { amountMinor: Pence; effectiveDate: ISODate }) =>
  def.kind === "collection" ? `${formatGBP(t.amountMinor)} of ${def.source.id} on ${formatDay(t.effectiveDate)}` : `${def.source.id} (${formatGBP(t.amountMinor)}) moved to ${formatDay(t.effectiveDate)}`;

function closeTasks(state: CaseState, kinds: OwnerTask["kind"][], at: Instant) {
  for (const t of state.tasks) if (t.status === "open" && kinds.includes(t.kind)) Object.assign(t, { status: "done", doneAt: at });
}

/** The cutoff that governs these terms, if any: a buyer's payment run on that date, or the supplier's change cutoff. */
export function governingCutoff(def: CaseDef, effectiveDate: ISODate): { at: Instant; label: string } | undefined {
  if (def.kind === "supplier_extension") return { at: def.actBy.at, label: def.actBy.label };
  const run = def.runs.find((r) => r.date === effectiveDate);
  return run ? { at: run.cutoff, label: `${def.counterparty.name}'s ${run.label.toLowerCase()} closes ${formatInstant(run.cutoff)}` } : undefined;
}

/** Terms stated before a cutoff that has since passed need the other side to confirm again. */
export function needsFreshConfirmation(def: CaseDef, terms: { effectiveDate: ISODate }, statedAt: Instant, now: Instant): boolean {
  const cutoff = governingCutoff(def, terms.effectiveDate);
  return !!cutoff && !isBefore(now, cutoff.at) && isBefore(statedAt, cutoff.at);
}

function nextOpenRunCutoff(def: CaseDef, now: Instant): Instant {
  return def.runs.find((r) => isBefore(now, r.cutoff))?.cutoff ?? (isBefore(now, def.actBy.at) ? def.actBy.at : now);
}

export function propose(prev: CaseState, def: CaseDef, input: { amountMinor?: Pence; effectiveDate?: ISODate; message?: string }, ctx: OpContext): OpResult {
  if (prev.status === "agreed") return { ok: false, status: 409, error: "Terms are already agreed. Start a new case for further changes." };
  const terms = { amountMinor: input.amountMinor ?? def.ask.amountMinor, effectiveDate: input.effectiveDate ?? def.ask.effectiveDate };
  const errors = validateTerms(def, terms, londonDate(ctx.now));
  if (errors.length) return { ok: false, status: 422, error: errors.join(" "), errors };
  const state = clone(prev);
  const at = stamp(state, ctx);
  const text = (input.message?.trim() || def.proposalText).slice(0, MAX_REPLY_CHARS);
  const d = decide(state, def, "proposed", terms, `Owner asked ${def.counterparty.name}: ${describe(def, terms)}.`, at, "owner");
  entry(state, { at, author: "owner", channel: "demo_inbox", kind: "message", text, eventId: d.eventId });
  state.pendingReconfirm = undefined;
  return { ok: true, state, effects: { decisions: [d], history: [] }, message: `Proposal sent: ${describe(def, terms)}.` };
}

export function recordReply(
  prev: CaseState,
  def: CaseDef,
  input: { text: string; channel?: Channel; overrides?: Overrides; confirmed?: boolean },
  ctx: OpContext,
): OpResult {
  const text = (input.text ?? "").trim();
  if (!text) return { ok: false, status: 400, error: "Enter the counterparty's reply." };
  if (text.length > MAX_REPLY_CHARS) return { ok: false, status: 400, error: `Replies are limited to ${MAX_REPLY_CHARS} characters.` };
  if (prev.status === "draft") return { ok: false, status: 409, error: "Send your proposal before recording a reply." };
  const interp = interpretReply(text, parseContext(def, prev, ctx.now), input.overrides);
  const termsIntent = interp.intent === "accept" || interp.intent === "counter";
  const errors = termsIntent ? validateTerms(def, interp, londonDate(ctx.now)) : [];
  if (errors.length) return { ok: false, status: 422, error: `Check the extracted terms: ${errors.join(" ")}`, interpretation: interp, errors };
  if (interp.needsConfirmation && !input.confirmed) return { ok: false, status: 428, error: "Confirm the extracted terms before recording them.", interpretation: interp };

  const state = clone(prev);
  const at = stamp(state, ctx);
  const channel = input.channel ?? "demo_inbox";
  const reply = entry(state, { at, author: "counterparty", channel, kind: "message", text, interpretation: interp });
  const cp = def.counterparty;
  const history: HistoryEntry[] = [];
  const decisions: Decision[] = [];
  let message = interp.summary;

  const historyEntry = (type: HistoryEntry["type"], extra: Partial<HistoryEntry>): HistoryEntry => ({
    id: `hist-${reply.id}`,
    relationshipId: cp.id,
    counterparty: cp.name,
    type,
    caseId: def.caseId,
    sourceId: def.source.id,
    recordedAt: at,
    requestedOn: londonDate(at),
    originalDate: def.source.contractualDate,
    requestedDate: null,
    extraDays: null,
    amountMinor: null,
    reasonCategory: interp.reasons[0]?.category ?? null,
    reason: interp.reasons[0]?.text ?? interp.evidence,
    evidence: interp.evidence,
    origin: "network_thread",
    ...extra,
  });

  switch (interp.intent) {
    case "accept": {
      const terms = { amountMinor: interp.amountMinor!, effectiveDate: interp.effectiveDate! };
      const d = decide(state, def, "agreed", terms, interp.evidence, at, "counterparty");
      reply.eventId = d.eventId;
      state.pendingReconfirm = undefined;
      closeTasks(state, ["reconfirm", "clarify"], at);
      decisions.push(d);
      message = `Agreed: ${describe(def, terms)}.`;
      break;
    }
    case "counter": {
      const terms = { amountMinor: interp.amountMinor!, effectiveDate: interp.effectiveDate! };
      const d = decide(state, def, "countered", terms, interp.evidence, at, "counterparty");
      reply.eventId = d.eventId;
      state.pendingReconfirm = undefined;
      closeTasks(state, ["clarify"], at);
      decisions.push(d);
      message = `Counteroffer recorded as a preview: ${describe(def, terms)}. Accept it to publish agreed terms.`;
      break;
    }
    case "decline": {
      const target = state.proposal ?? def.ask;
      const d = decide(state, def, "declined", { amountMinor: target.amountMinor, effectiveDate: target.effectiveDate }, interp.evidence, at, "counterparty");
      reply.eventId = d.eventId;
      state.pendingReconfirm = undefined;
      decisions.push(d);
      break;
    }
    case "needs_info": {
      const missing = interp.missing.length === 2 ? "amount and date" : interp.missing.join(" and ") || "amount and date";
      const draft = `Thanks! Could you confirm the ${missing}? ${def.kind === "collection" ? `${def.actBy.label}.` : "We need to fix the date before the payment batch is approved."}`;
      const dueAt = isBefore(at, def.actBy.at) ? def.actBy.at : nextOpenRunCutoff(def, at);
      state.status = "needs_info";
      state.tasks.push({ id: `${reply.id}-task`, kind: "clarify", title: `Ask ${cp.name} for the missing ${missing}`, detail: "A promise needs both a usable amount and a date.", draft, dueAt, createdAt: at, status: "open" });
      entry(state, { at, author: "system", channel: "system", kind: "prompt", text: `No promise recorded: the reply has no usable ${missing}.`, draft });
      break;
    }
    case "blocker": {
      const dueAt = nextOpenRunCutoff(def, at);
      const draft = `Sorry about that. Could you send the purchase order number for ${def.source.id}? We'll reissue the invoice with it straight away${def.kind === "collection" ? " so it can still make your next payment run" : ""}.`;
      state.status = "blocked";
      state.blockers.push({ type: "missing_po", detail: interp.blocker!.detail, raisedAt: at });
      state.tasks.push({
        id: `${reply.id}-task`,
        kind: "send_po",
        title: `Document follow-up: get the PO and reissue ${def.source.id}`,
        detail: `${cp.name} won't pay without the purchase order. Due before ${formatInstant(dueAt)} to keep the next payment run.`,
        draft,
        dueAt,
        createdAt: at,
        status: "open",
      });
      entry(state, { at, author: "system", channel: "system", kind: "prompt", text: `Blocker: missing purchase order. Owner task created, due ${formatInstant(dueAt)}.`, draft });
      history.push(historyEntry("payment_blocker", { reasonCategory: "missing_document", reason: "Needs the purchase order before paying." }));
      message = `Blocked until ${cp.name} has the purchase order. Task due ${formatInstant(dueAt)}.`;
      break;
    }
    case "extension_request": {
      const requestedDate = interp.effectiveDate ?? null;
      history.push(historyEntry("extension_request", {
        requestedDate,
        extraDays: requestedDate ? daysBetween(def.source.contractualDate, requestedDate) : null,
        amountMinor: interp.amountMinor ?? def.outstandingMinor,
      }));
      entry(state, { at, author: "system", channel: "system", kind: "note", text: `Extension request kept for the terms review: ${interp.summary}` });
      message = `Extension request recorded for the terms review.`;
      break;
    }
    case "payment_claim":
      entry(state, { at, author: "system", channel: "system", kind: "note", text: "Payment claimed in a message. Only bank data can settle an invoice: nothing changes until the bank feed shows it." });
      break;
  }
  return { ok: true, state, effects: { decisions, history }, message };
}

export function acceptCounter(prev: CaseState, def: CaseDef, ctx: OpContext): OpResult {
  if (prev.status !== "countered" || !prev.counter) return { ok: false, status: 409, error: "There is no open counteroffer to accept." };
  const counter = prev.counter;
  const terms = { amountMinor: counter.amountMinor, effectiveDate: counter.effectiveDate };
  const errors = validateTerms(def, terms, londonDate(ctx.now));
  if (errors.length) return { ok: false, status: 422, error: errors.join(" "), errors };
  const state = clone(prev);
  const at = stamp(state, ctx);
  if (needsFreshConfirmation(def, terms, counter.statedAt, at)) {
    if (state.pendingReconfirm) return { ok: true, state: prev, effects: { decisions: [], history: [] }, message: "Already waiting for fresh confirmation." };
    const cutoff = governingCutoff(def, terms.effectiveDate)!;
    const draft = `We're happy with ${describe(def, terms)}. As your cutoff has passed, can you confirm that still works?`;
    state.pendingReconfirm = { ...terms, since: at, reason: def.kind === "collection" ? def.actBy.lapsed : `${cutoff.label}.` };
    state.tasks.push({ id: `${state.caseId}-reconfirm-${state.nextId}`, kind: "reconfirm", title: `Ask ${def.counterparty.name} to reconfirm ${formatDay(terms.effectiveDate)}`, detail: state.pendingReconfirm.reason, draft, dueAt: at, createdAt: at, status: "open" });
    entry(state, { at, author: "system", channel: "system", kind: "prompt", text: `Not published: ${state.pendingReconfirm.reason}`, draft });
    return { ok: true, state, effects: { decisions: [], history: [] }, message: `Needs fresh confirmation from ${def.counterparty.name} before ${formatDay(terms.effectiveDate)} counts.` };
  }
  const d = decide(state, def, "agreed", terms, `Owner accepted ${def.counterparty.name}'s counteroffer: "${counter.evidence}"`, at, "owner");
  entry(state, { at, author: "owner", channel: "system", kind: "decision", text: `Accepted the counteroffer: ${describe(def, terms)}.`, eventId: d.eventId });
  closeTasks(state, ["reconfirm", "clarify"], at);
  return { ok: true, state, effects: { decisions: [d], history: [] }, message: `Agreed: ${describe(def, terms)}.` };
}

export function declineCounter(prev: CaseState, def: CaseDef, ctx: OpContext): OpResult {
  if (prev.status !== "countered" || !prev.counter) return { ok: false, status: 409, error: "There is no open counteroffer to decline." };
  const state = clone(prev);
  const at = stamp(state, ctx);
  const c = prev.counter;
  const d = decide(state, def, "declined", c, `Owner declined ${def.counterparty.name}'s counteroffer: ${describe(def, c)}.`, at, "owner");
  entry(state, { at, author: "owner", channel: "system", kind: "decision", text: `Declined the counteroffer: ${describe(def, c)}.`, eventId: d.eventId });
  state.pendingReconfirm = undefined;
  closeTasks(state, ["reconfirm"], at);
  return { ok: true, state, effects: { decisions: [d], history: [] }, message: "Counteroffer declined." };
}

/** Owner completes a task by sending its draft message (no real email is sent in the demo). */
export function completeTask(prev: CaseState, def: CaseDef, taskId: string, input: { message?: string; reference?: string }, ctx: OpContext): OpResult {
  const task = prev.tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, status: 400, error: "Unknown task." };
  if (task.status === "done") return { ok: true, state: prev, effects: { decisions: [], history: [] }, message: "Task already done." };
  const state = clone(prev);
  const at = stamp(state, ctx);
  const t = state.tasks.find((x) => x.id === taskId)!;
  Object.assign(t, { status: "done", doneAt: at });
  let text = (input.message?.trim() || t.draft).slice(0, MAX_REPLY_CHARS);
  if (t.kind === "send_po") {
    const ref = input.reference?.trim().slice(0, 40);
    text = ref ? `Here is the purchase order for ${def.source.id}: ${ref}. Could you confirm the payment date?` : text;
    for (const b of state.blockers) if (!b.resolvedAt) b.resolvedAt = at;
    state.status = state.counter && state.status === "blocked" && state.decisions.at(-1)?.status === "countered" ? "countered" : "proposed";
  }
  entry(state, { at, author: "owner", channel: "demo_inbox", kind: "message", text });
  return { ok: true, state, effects: { decisions: [], history: [] }, message: t.kind === "send_po" ? "PO sent; waiting for their confirmation." : "Message sent (simulated)." };
}

/** Events written by another screen (e.g. Today) for this case are shown in the thread and set the state. */
export function importLedgerEvents(prev: CaseState, def: CaseDef, events: readonly DealEvent[]): CaseState {
  const known = new Set(prev.decisions.map((d) => d.eventId));
  const fresh = events.filter((e) => e.caseId === def.caseId && !known.has(e.eventId));
  if (!fresh.length) return prev;
  const state = clone(prev);
  for (const e of fresh) {
    const by: Decision["by"] = e.status === "countered" || (e.status === "agreed" && !/^Owner/i.test(e.evidence)) ? "counterparty" : "owner";
    const d: Decision = { ...toWire(e), by, statedAt: e.recordedAt, external: true };
    state.decisions.push(d);
    if (e.status === "proposed") state.proposal = d;
    if (e.status === "countered") state.counter = d;
    if (e.status === "agreed") state.agreement = d;
    if (e.status === "declined") {
      state.declined = d;
      state.agreement = undefined;
    }
    state.status = e.status;
    entry(state, { at: e.recordedAt, author: "system", channel: "today_screen", kind: "imported", text: `Recorded outside this thread (${e.eventId}): ${e.status} · ${describe(def, e)}. “${e.evidence}”`, eventId: e.eventId });
  }
  state.thread.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return state;
}

export interface ActByView {
  at: Instant;
  label: string;
  countdown: string;
  state: "open" | "closed" | "met";
  text: string;
}

export function actByView(def: CaseDef, state: CaseState, now: Instant): ActByView {
  const at = def.actBy.at;
  const met = !!state.agreement && isBefore(state.agreement.recordedAt, at);
  const closed = !isBefore(now, at);
  return {
    at,
    label: def.actBy.label,
    countdown: formatCountdown(at, now),
    state: met ? "met" : closed ? "closed" : "open",
    text: met ? "Agreed before the cutoff." : closed && state.status !== "agreed" ? def.actBy.lapsed : def.actBy.label,
  };
}

export function nextAction(def: CaseDef, state: CaseState): string {
  const cp = def.counterparty.name;
  const open = state.tasks.find((t) => t.status === "open");
  switch (state.status) {
    case "draft":
      return `Send the proposal to ${cp} before ${formatInstant(def.actBy.at)}.`;
    case "proposed":
      return `Waiting for ${cp}. Record their reply from the demo inbox or log an off-platform reply.`;
    case "countered":
      return state.pendingReconfirm ? `Ask ${cp} to reconfirm ${formatDay(state.pendingReconfirm.effectiveDate)}.` : "Review the counteroffer: accept to publish agreed terms, or decline.";
    case "agreed":
      return "Agreed. The briefing uses these terms; cash only counts when the bank shows it.";
    case "declined":
      return `Declined. Propose different terms or leave ${def.source.id} on its contractual date.`;
    case "needs_info":
      return open ? `${open.title} (due ${formatInstant(open.dueAt)}).` : `Ask ${cp} for the missing amount and date.`;
    case "blocked":
      return open ? `${open.title} (due ${formatInstant(open.dueAt)}).` : "Clear the blocker.";
  }
}
