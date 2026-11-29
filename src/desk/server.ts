import { runCashflowAgent } from "@/cash/agents/cashflow";
import { foldCases } from "@/cash/deals";
import { closeAt, type Forecast } from "@/cash/forecast";
import { activeBook, dealEventStore, parseDemoClock, recordDealEvent, resetDemo } from "@/cash/server/service";
import { eventStore, withLock } from "@/cash/server/store";
import { formatLimit, limitView } from "./limits";
import { dayName, formatDay, formatInstant, isBefore, londonInstant, type Instant } from "@/cash/time";
import { agentLog, networkState } from "@/crew/agent";
import { withNetworkStore } from "@/crew/network-state";
import { CASES, isCaseId } from "@/network/domain/cases";
import { pickupWindow } from "@/network/domain/surplus";
import { demoAction, negotiationAction, workflowAction } from "@/network/server/service";
import { getStore } from "@/network/server/store";
import { aiEngine, interpret } from "./assistant";
import { buildDesk, type DeskInputs, type Finalized } from "./items";
import { rankUrgent } from "./rank";
import { assistContext, buildRevision } from "./revise";
import { currentEffects, foldLocal, longForecast, replaceEffect, SHORT_TERM_DEBTS, TOMATO_SUPPLY } from "./local";
import { formatPerKg } from "@/network/domain/money";
import { money } from "./text";
import type { DayPoint, DeskItem, DeskView, ItemEvent, Proposal, Terms } from "./types";
import type { Pence } from "@/cash/money";

/** Demo clock: starts at Fri 08:00 on reset and runs in real time, so recorded steps carry real timestamps. */
interface ClockAnchor {
  demoAt: Instant;
  realMs: number;
}
const clockStore = eventStore<ClockAnchor>("demo-clock");
export const itemEvents = eventStore<ItemEvent>("item-events");
/** The owner's own limits (latest value per item wins). The AI never writes here. */
const limitStore = eventStore<{ at: Instant; itemId: string; valueMinor: Pence }>("owner-limits");

async function limitOverrides(): Promise<Record<string, Pence>> {
  const out: Record<string, Pence> = {};
  for (const e of await limitStore.list()) out[e.itemId] = e.valueMinor;
  return out;
}

/** The terms the owner is about to approve or accept on this item, if any. */
function pendingTerms(f: Finalized): Terms | undefined {
  if (f.item.stage === "proposal") return f.proposal && ["ask", "extend", "offer", "accept"].includes(f.proposal.action) ? f.proposal.terms : undefined;
  if (f.item.stage === "decision") return f.core.decision?.terms;
  return undefined;
}

const LOCK = "cash-crew-desk";
const toSecond = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

export async function readClock(at?: string | null): Promise<{ now: Instant; live: boolean }> {
  const book = activeBook();
  if (at) return { now: parseDemoClock(at, book), live: false };
  const anchor = (await clockStore.list()).at(-1);
  if (!anchor) {
    const latest = (await dealEventStore.list()).reduce((t, e) => Math.max(t, Date.parse(e.recordedAt)), Date.parse(book.asOf));
    return { now: toSecond(latest), live: true };
  }
  return { now: parseDemoClock(toSecond(Date.parse(anchor.demoAt) + (Date.now() - anchor.realMs)), book), live: true };
}

export async function setClock(demoAt: Instant): Promise<void> {
  await clockStore.append({ demoAt, realMs: Date.now() });
}

async function appendEvents(events: Omit<ItemEvent, "seq">[]): Promise<void> {
  if (!events.length) return;
  const existing = await itemEvents.list();
  const known = new Set(existing.map((e) => e.id));
  let seq = existing.length;
  for (const e of events) {
    if (known.has(e.id) || !(await itemEvents.claim!(e.id))) continue;
    known.add(e.id);
    await itemEvents.append({ ...e, seq: seq++ });
  }
}

/** Both engines on one clock, plus the cash-flow agent's report and the recorded item events. */
async function deskInputs(origin: string, at: Instant, demo: boolean): Promise<DeskInputs> {
  const { briefing, snapshot } = await networkState(origin, at);
  const cases = foldCases(briefing.book, briefing.events, briefing.bankLines);
  const report = runCashflowAgent({ book: briefing.book, bankLines: briefing.bankLines, now: briefing.now, cases });
  return { now: briefing.now, briefing, report, network: snapshot, events: await itemEvents.list(), demo };
}

function forecastDays(input: DeskInputs, finalized: Finalized[]): DayPoint[] {
  const { briefing } = input;
  const agreed = briefing.agreedTerms;
  const effects = currentEffects(input.events);
  const long = (terms: Forecast["terms"], eff = effects) => longForecast(briefing, eff, terms);
  const taken = new Set(agreed.map((t) => t.sourceId));
  const pending = finalized.filter((f) => f.planTerms && !taken.has(f.planTerms.sourceId));
  const changed = finalized.filter((f) => f.effects && JSON.stringify(f.effects.plan) !== JSON.stringify(f.effects.current));
  const planEffects = changed.reduce((eff, f) => replaceEffect(eff, f.effects!.plan), effects);
  const current = long(agreed);
  const plan = long([...agreed, ...pending.map((f) => f.planTerms!)], planEffects);
  const label = (f: Finalized) => `${f.core.name}: ${f.item.proposal?.summary ?? f.item.statusText}`;
  const each = [
    ...pending.map((f) => ({ label: label(f), forecast: long([...agreed, f.planTerms!]) })),
    ...changed.map((f) => ({ label: label(f), forecast: long(agreed, replaceEffect(effects, f.effects!.plan)) })),
  ];
  const tag = { moved: "moved", settled: "bank", fee: "fee" } as Record<string, string | undefined>;
  return current.days.slice(0, 28).map((d) => ({
    date: d.date,
    currentMinor: d.closingMinor,
    planMinor: closeAt(plan, d.date),
    inMinor: d.inMinor,
    outMinor: d.outMinor,
    lines: d.lines.map((l) => ({
      label: l.counterpartyName,
      ref: l.basis === "projected" ? l.description : `${l.sourceId} · ${l.description}`,
      amountMinor: l.direction === "in" ? l.amountMinor : -l.amountMinor,
      tag: l.basis === "projected" ? (l.note ?? "projected") : tag[l.basis],
    })),
    changes: each.map((x) => ({ label: x.label, amountMinor: closeAt(x.forecast, d.date) - d.closingMinor })).filter((c) => c.amountMinor !== 0),
  }));
}

async function withLimits(desk: ReturnType<typeof buildDesk>, input: DeskInputs): Promise<DeskItem[]> {
  const overrides = await limitOverrides();
  const views = new Map(desk.finalized.map((f) => [f.core.id, limitView(f.core, input.briefing.book, overrides, pendingTerms(f))]));
  return desk.items.map((item) => {
    const limit = views.get(item.id);
    return limit ? { ...item, limit } : item;
  });
}

export async function loadDesk(params: { at?: string | null; demo: boolean; origin: string }): Promise<DeskView> {
  return withNetworkStore(async () => {
    const clock = await readClock(params.at);
    let input = await deskInputs(params.origin, clock.now, params.demo);
    let desk = buildDesk(input);
    if (desk.record.length) {
      // New engine suggestions are recorded the first time they're shown, so the history keeps the original wording.
      await withLock(LOCK, () => appendEvents(desk.record));
      input = { ...input, events: await itemEvents.list() };
      desk = buildDesk(input);
    }
    return {
      business: input.briefing.book.business.name,
      now: input.now,
      live: clock.live,
      bankMinor: input.briefing.headline.bankMinor,
      minimumMinor: input.briefing.book.minimumBalanceMinor,
      days: forecastDays(input, desk.finalized),
      items: await withLimits(desk, input),
      urgent: rankUrgent(desk.items),
      ai: aiEngine(),
      demo: params.demo,
      frozenAt: params.at ?? null,
    };
  });
}

type Reply = { status: number; body: { ok: boolean; message?: string; error?: string } };
const ok = (message: string): Reply => ({ status: 200, body: { ok: true, message } });
const fail = (status: number, error: string): Reply => ({ status, body: { ok: false, error } });
const errorOf = (body: unknown) => String((body as { error?: string }).error ?? "Something went wrong.");

type Draft = Omit<ItemEvent, "seq" | "id"> & { id?: string };
const draft = (f: Finalized, at: Instant, e: Omit<Draft, "itemId" | "at">): Draft => ({ itemId: f.core.id, at, ...e });
const withIds = (events: Draft[]): Omit<ItemEvent, "seq">[] => events.map((e, i) => ({ ...e, id: e.id ?? `${e.itemId}-${Date.parse(e.at)}-${i}-${e.kind}` }));

const member = (f: Finalized) => !!f.core.caseId && isCaseId(f.core.caseId);
const contactOf = (f: Finalized, input: DeskInputs) => {
  const book = input.briefing.book;
  const debt = SHORT_TERM_DEBTS.find((d) => d.id === f.core.id);
  if (debt) return debt.contact;
  if (f.core.id === TOMATO_SUPPLY.id) return book.suppliers.find((x) => x.id === TOMATO_SUPPLY.supplierId)?.contact;
  const id = book.receivables.find((r) => r.id === f.core.id)?.counterpartyId ?? book.payables.find((p) => p.id === f.core.id)?.counterpartyId;
  return [...book.buyers, ...book.suppliers].find((p) => p.id === id)?.contact;
};

/** Carry out an approved proposal through the engine that owns it. Returns what Cash Crew did. */
async function execute(origin: string, input: DeskInputs, f: Finalized, p: Proposal): Promise<{ ok: true; events: Draft[] } | { ok: false; error: string }> {
  const now = input.now;
  const { core } = f;
  const sent = (text: string, status?: string): Draft => draft(f, now, { kind: "sent", actor: "crew", text, status, message: p.message, version: p.version });
  const closed = (text: string): Draft => draft(f, now, { kind: "note", actor: "crew", status: "Closed", text });

  if (core.kind === "collection" || core.kind === "extension") {
    const caseId = core.caseId!;
    const cashKind = core.cashKind!;
    if (p.action === "decline" && core.stage !== "decision") return { ok: true, events: [closed("Closed. Nothing was sent.")] };
    const delivered = p.message ? [sent(member(f) ? "Sent through Cash Crew." : `Emailed to ${contactOf(f, input) ?? core.counterparty}.`)] : [];
    const agreed =
      p.action === "accept" && p.terms?.amountMinor && p.terms.effectiveDate
        ? [draft(f, now, { kind: "note", actor: "crew", status: "Agreed", text: `Agreed with ${core.counterparty}: ${money(p.terms.amountMinor)} of ${core.id} on ${formatDay(p.terms.effectiveDate)}. It's in your forecast now.` })]
        : [];
    if (isCaseId(caseId)) {
      const body =
        p.action === "accept"
          ? { action: "accept", caseId }
          : p.action === "decline"
            ? { action: "decline", caseId }
            : { action: "propose", caseId, amountMinor: p.terms?.amountMinor, effectiveDate: p.terms?.effectiveDate, message: p.message?.text };
      const res = await negotiationAction({ origin }, body);
      if (res.status >= 300) return { ok: false, error: errorOf(res.body) };
      const reconfirm = p.action === "accept" ? getStore().cases[caseId].pendingReconfirm : undefined;
      if (reconfirm) return { ok: true, events: [...delivered, draft(f, now, { kind: "note", actor: "crew", text: `${core.short}'s cutoff has passed, so I've asked them to reconfirm ${formatDay(reconfirm.effectiveDate)}.` })] };
      return { ok: true, events: [...delivered, ...agreed] };
    }
    const status = p.action === "accept" ? "agreed" : p.action === "decline" ? "declined" : "proposed";
    const terms = p.action === "decline" ? (core.liveTerms ?? p.terms) : p.terms;
    const res = await recordDealEvent({
      eventId: `desk-${caseId}-${status}-v${p.version}-${Date.parse(now)}`,
      caseId,
      sourceId: core.id,
      kind: cashKind,
      status,
      amountMinor: terms?.amountMinor,
      effectiveDate: terms?.effectiveDate,
      recordedAt: now,
      evidence: `${status === "proposed" ? "Cash Crew sent" : "Owner's decision sent"} to ${core.counterparty}: ${p.message?.text ?? p.summary}`.slice(0, 1_000),
    });
    if (res.status >= 300) return { ok: false, error: errorOf(res.body) };
    return { ok: true, events: [...delivered, ...agreed] };
  }

  if (core.kind === "renegotiation" || core.kind === "debt_extension") {
    if (p.action === "decline" && core.stage !== "decision") return { ok: true, events: [closed("Closed. Nothing was sent.")] };
    const mail: Draft[] = p.message ? [draft(f, now, { kind: "sent", actor: "crew", text: `Emailed to ${contactOf(f, input) ?? core.counterparty}.`, message: p.message, version: p.version, terms: p.terms })] : [];
    if (p.action === "decline") return { ok: true, events: [...mail, draft(f, now, { kind: "note", actor: "crew", status: "Declined", text: `Declined ${core.short}'s counteroffer. Nothing changes.` })] };
    if (p.action === "accept") return { ok: true, events: [...mail, draft(f, now, { kind: "note", actor: "crew", status: "Agreed", text: agreedText(f, p.terms), terms: p.terms })] };
    return { ok: true, events: mail };
  }

  if (core.kind === "advice") return p.action === "decline" ? { ok: true, events: [closed("Closed. Nothing was sent.")] } : { ok: true, events: [sent(`Emailed to ${contactOf(f, input) ?? core.counterparty}.`)] };

  if (core.kind === "surplus") {
    const match = input.network.surplus.state.match;
    const active = match && match.status !== "cancelled" && match.status !== "collected";
    if (p.action === "decline") {
      if (active) {
        const res = await workflowAction({ origin }, { workflow: "surplus", action: "cancel" });
        if (res.status >= 300) return { ok: false, error: errorOf(res.body) };
      }
      return { ok: true, events: [closed(active ? "Cancelled the sale and released the stock." : "Closed. Nothing was offered.")] };
    }
    if (p.action === "confirm") {
      const res = await workflowAction({ origin }, { workflow: "surplus", action: "owner-confirm" });
      if (res.status >= 300) return { ok: false, error: errorOf(res.body) };
      return { ok: true, events: [draft(f, now, { kind: "note", actor: "crew", status: "Sale confirmed", text: `Confirmed with ${core.counterparty}. The stock stays held until they collect.` })] };
    }
    if (active) await workflowAction({ origin }, { workflow: "surplus", action: "cancel" });
    const res = await workflowAction({ origin }, { workflow: "surplus", action: "offer", candidateId: p.terms?.buyerId, quantityKg: p.terms?.quantityKg, pricePerKgPence: p.terms?.pricePerKgPence });
    if (res.status >= 300) return { ok: false, error: errorOf(res.body) };
    return { ok: true, events: [sent("Sent through Cash Crew. The stock is held for them until their pickup window closes.")] };
  }

  // Group buy: accept the terms, then place the order as soon as everyone has accepted.
  if (p.action === "decline") return { ok: true, events: [closed("Closed. You're not in this group buy.")] };
  const gb = input.network.groupBuy;
  const me = gb.parties.find((x) => x.owner)!;
  const res = await workflowAction({ origin }, { workflow: "group-buy", action: me.status === "joined" ? "accept" : "join", participantId: me.id });
  if (res.status >= 300) return { ok: false, error: errorOf(res.body) };
  const placed = await workflowAction({ origin }, { workflow: "group-buy", action: "place-order" });
  const order = placed.status < 300 ? getStore().groupBuy.order : undefined;
  return {
    ok: true,
    events: [
      sent(
        order ? `Accepted the terms and placed the order with ${gb.state.supplier}: ${order.cases} cases at ${money(order.unitPence)} a case.` : `Accepted the terms. ${errorOf(placed.body)}`,
        order ? "Order placed" : undefined,
      ),
    ],
  };
}

function agreedText(f: Finalized, terms: Proposal["terms"]): string {
  if (f.core.kind === "renegotiation") return `Agreed with ${f.core.counterparty}: ${formatPerKg(terms?.pricePerKgPence ?? TOMATO_SUPPLY.pricePerKgPence)} from the week of ${formatDay(TOMATO_SUPPLY.effectiveFrom)}. It's in your forecast now.`;
  const d = SHORT_TERM_DEBTS.find((x) => x.id === f.core.id);
  return `Agreed with ${f.core.counterparty}: the repayment moves to ${formatDay(terms?.effectiveDate ?? d?.dueDate ?? "")}${d ? ` (${money(d.extension.feeMinor)} fee)` : ""}. It's in your forecast now.`;
}

/** Riverside's reply lands at 09:05 and Cherwell's at 08:45 in the Friday story; other replies a few minutes on. */
const REPLY_AT: Record<string, Instant> = { "collect-riverside": londonInstant("2026-12-04", "09:05"), "extend-packaging": londonInstant("2026-12-04", "08:45") };

function replyTime(f: Finalized, preset: string, input: DeskInputs): Instant {
  const now = input.now;
  const later = (at: Instant) => (isBefore(now, at) ? at : now);
  if (f.core.kind === "surplus" && preset === "collect") {
    const m = input.network.surplus.state.match;
    return m ? later(new Date(Date.parse(m.pickup.from) + 30 * 60_000).toISOString().replace(".000Z", "Z")) : now;
  }
  const fixed = f.core.caseId ? REPLY_AT[f.core.caseId] : undefined;
  return fixed ? later(fixed) : toSecond(Date.parse(now) + 10 * 60_000);
}

function replyText(f: Finalized, preset: string, input: DeskInputs): string | undefined {
  const caseId = f.core.caseId;
  const p = input.network.cases.find((c) => c.caseId === caseId)?.state.proposal ?? input.briefing.cases.find((c) => c.caseId === caseId)?.proposed;
  if (preset === "agree" && p) {
    if (f.core.kind === "extension") {
      const day = Number(p.effectiveDate.slice(8));
      const suffix = day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th";
      return `${dayName(p.effectiveDate)} ${day}${suffix} is fine for ${f.core.id}.`;
    }
    return `Yes, we'll add ${money(p.amountMinor)} to ${dayName(p.effectiveDate)}'s payment run.`;
  }
  return caseId && isCaseId(caseId) ? CASES[caseId].presets.find((x) => x.id === preset)?.text : undefined;
}

const REPLY_STATUS: Record<string, string> = { countered: "Counteroffer", agreed: "Agreed", declined: "Declined", needs_info: "Needs details", blocked: "Needs a PO" };

async function simulate(origin: string, input: DeskInputs, f: Finalized, preset: string): Promise<Reply> {
  const now = input.now;
  const { core } = f;
  if (core.kind === "surplus") {
    const match = input.network.surplus.state.match;
    const res = await workflowAction({ origin }, { workflow: "surplus", action: preset === "collect" ? "collect" : "buyer-confirm" });
    if (res.status >= 300) return fail(422, errorOf(res.body));
    const after = getStore().surplus.match ?? match;
    await appendEvents(
      withIds([
        preset === "collect"
          ? draft(f, now, { kind: "note", actor: "crew", status: "Collected", text: `${core.counterparty} collected ${after?.quantityKg} kg and paid ${money((after?.quantityKg ?? 0) * (after?.pricePerKgPence ?? 0))}.` })
          : draft(f, now, { kind: "reply", actor: "counterparty", status: "Confirmed", text: `Confirmed: ${after?.quantityKg} kg, collecting at ${after?.collectionSlot ?? (after ? pickupWindow(after.pickup) : "the pickup time")}.` }),
      ]),
    );
    return ok(preset === "collect" ? "Recorded the collection." : `${core.short} confirmed.`);
  }
  if (core.kind === "renegotiation" || core.kind === "debt_extension") {
    const st = foldLocal(input.events.filter((e) => e.itemId === core.id));
    if (st.status !== "sent") return fail(409, "Nothing is waiting for a reply.");
    const sent = st.sent ?? {};
    let reply: Draft;
    if (core.kind === "renegotiation") {
      const ask = sent.pricePerKgPence ?? TOMATO_SUPPLY.pricePerKgPence;
      const counter = Math.min(ask + 10, TOMATO_SUPPLY.pricePerKgPence - 5);
      reply =
        preset === "agree"
          ? draft(f, now, { kind: "reply", actor: "counterparty", status: "Agreed", text: `Yes, ${formatPerKg(ask)} from the week of ${formatDay(TOMATO_SUPPLY.effectiveFrom)} is fine.`, terms: sent })
          : preset === "counter"
            ? draft(f, now, { kind: "reply", actor: "counterparty", status: "Counteroffer", text: `We can do ${formatPerKg(counter)} from the 14th; our winter costs have gone up.`, terms: { ...sent, pricePerKgPence: counter } })
            : draft(f, now, { kind: "reply", actor: "counterparty", status: "Declined", text: "Sorry, we can't change prices before the new year." });
    } else {
      reply =
        preset === "agree"
          ? draft(f, now, { kind: "reply", actor: "counterparty", status: "Agreed", text: `That's fine: the repayment moves to ${formatDay(sent.effectiveDate ?? "")}, with the change fee.`, terms: sent })
          : draft(f, now, { kind: "reply", actor: "counterparty", status: "Declined", text: "Sorry, the repayment holiday can't be used on the first repayment." });
    }
    const after = reply.status === "Agreed" ? [draft(f, now, { kind: "note", actor: "crew", status: "Agreed", text: agreedText(f, reply.terms), terms: reply.terms })] : [];
    await appendEvents(withIds([reply, ...after]));
    return ok(`${core.short} replied.`);
  }
  if (core.kind !== "collection" && core.kind !== "extension") return fail(400, "No simulated replies for this item.");
  const text = replyText(f, preset, input);
  if (member(f)) {
    if (!text) return fail(400, "Unknown reply.");
    const caseId = core.caseId!;
    if (!isCaseId(caseId)) return fail(400, "Unknown negotiation.");
    const res = await negotiationAction({ origin }, { action: "reply", caseId, text, channel: "demo_inbox", confirmed: true });
    if (res.status >= 300) return fail(422, errorOf(res.body));
    const state = getStore().cases[caseId];
    const terms = state.status === "agreed" ? state.agreement : state.status === "countered" ? state.counter : undefined;
    const events: Draft[] = [draft(f, now, { kind: "reply", actor: "counterparty", status: REPLY_STATUS[state.status] ?? "Reply", text, terms: terms && { amountMinor: terms.amountMinor, effectiveDate: terms.effectiveDate } })];
    if (state.status === "agreed" && terms) events.push(draft(f, now, { kind: "note", actor: "crew", status: "Agreed", text: `Agreed: ${money(terms.amountMinor)} of ${core.id} on ${formatDay(terms.effectiveDate)}. It's in your forecast now.` }));
    await appendEvents(withIds(events));
    return ok(`${core.short} replied.`);
  }
  const p = input.briefing.cases.find((c) => c.caseId === core.caseId)?.proposed;
  if (!p) return fail(409, "Nothing is waiting for a reply.");
  const status = preset === "agree" ? "agreed" : "declined";
  const said = preset === "agree" ? `Yes, we'll pay ${money(p.amountMinor)} on ${formatDay(p.effectiveDate)}.` : "Sorry, we can't pay early this time.";
  const res = await recordDealEvent({ eventId: `desk-${core.caseId}-${status}-reply-${Date.parse(now)}`, caseId: core.caseId, sourceId: core.id, kind: core.cashKind, status, amountMinor: p.amountMinor, effectiveDate: p.effectiveDate, recordedAt: now, evidence: `${core.counterparty}: ${said}` });
  if (res.status >= 300) return fail(422, errorOf(res.body));
  await appendEvents(withIds([draft(f, now, { kind: "reply", actor: "counterparty", status: REPLY_STATUS[status], text: said, terms: { amountMinor: p.amountMinor, effectiveDate: p.effectiveDate } })]));
  return ok(`${core.short} replied.`);
}

export type ItemRequest =
  | { action: "approve"; itemId: string; version: number; reason?: string }
  | { action: "limit"; itemId: string; valueMinor: Pence }
  | { action: "amend"; itemId: string; instruction: string; mode: "revise" | "execute" }
  | { action: "accept"; itemId: string; reason?: string }
  | { action: "simulate"; itemId: string; preset: string };

const reasonOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : undefined);

export function parseItemRequest(body: unknown): ItemRequest | string {
  if (typeof body !== "object" || body === null) return "Send one JSON object.";
  const b = body as Record<string, unknown>;
  if (typeof b.itemId !== "string" || !b.itemId) return "itemId is required.";
  switch (b.action) {
    case "approve":
      return typeof b.version === "number" ? { action: "approve", itemId: b.itemId, version: b.version, reason: reasonOf(b.reason) } : "version is required.";
    case "limit":
      return typeof b.valueMinor === "number" && Number.isSafeInteger(b.valueMinor) && b.valueMinor >= 0 && b.valueMinor <= 100_000_000
        ? { action: "limit", itemId: b.itemId, valueMinor: b.valueMinor }
        : "valueMinor must be a whole number of pence.";
    case "amend": {
      const instruction = typeof b.instruction === "string" ? b.instruction.trim() : "";
      if (!instruction) return "Tell Cash Crew what to do instead.";
      if (instruction.length > 1_000) return "Keep instructions under 1,000 characters.";
      return b.mode === "revise" || b.mode === "execute" ? { action: "amend", itemId: b.itemId, instruction, mode: b.mode } : "mode must be revise or execute.";
    }
    case "accept":
      return { action: "accept", itemId: b.itemId, reason: reasonOf(b.reason) };
    case "simulate":
      return typeof b.preset === "string" ? { action: "simulate", itemId: b.itemId, preset: b.preset } : "preset is required.";
    default:
      return "action must be approve, amend, accept, limit or simulate.";
  }
}

export async function itemAction(input: { origin: string; at?: string | null; request: ItemRequest }): Promise<Reply> {
  const { origin, request } = input;
  return withLock(LOCK, () =>
    withNetworkStore(async () => {
      let clock = await readClock(input.at);
      if (clock.live && !(await clockStore.list()).length) await setClock(clock.now);
      let desk = await deskInputs(origin, clock.now, true);
      let built = buildDesk(desk);
      let f = built.finalized.find((x) => x.core.id === request.itemId);
      if (!f) return fail(404, "That item isn't on your desk any more.");

      if (request.action === "simulate") {
        const at = replyTime(f, request.preset, desk);
        if (clock.live && at !== clock.now) await setClock(at);
        clock = clock.live ? await readClock() : { now: at, live: false };
        desk = await deskInputs(origin, clock.now, true);
        built = buildDesk(desk);
        f = built.finalized.find((x) => x.core.id === request.itemId)!;
        return simulate(origin, desk, f, request.preset);
      }

      const now = desk.now;
      const pre: Draft[] = f.record ? [{ ...f.record }] : [];
      const overrides = await limitOverrides();
      const book = desk.briefing.book;

      if (request.action === "limit") {
        const view = limitView(f.core, book, overrides, undefined);
        if (!view) return fail(422, "This item has no limit to set.");
        if (view.kind === "price" && request.valueMinor < 1) return fail(422, "The lowest price has to be at least 1p per kg.");
        await limitStore.append({ at: now, itemId: f.core.id, valueMinor: request.valueMinor });
        return ok(`${view.label}: ${formatLimit(view.kind, request.valueMinor)}.`);
      }

      // Outside the owner's limit: allowed only with the owner's reason, which is recorded (and never sent).
      const outside = (terms: Terms | undefined) => {
        const check = limitView(f!.core, book, overrides, terms)?.check;
        return check && !check.within ? check : undefined;
      };
      const reasonNote = (text: string, reason: string): Draft => draft(f!, now, { kind: "note", actor: "owner", status: "Outside your limits", text: `${text}. Approved anyway: “${reason}”` });

      if (request.action === "approve") {
        const p = f.proposal;
        if (f.item.stage !== "proposal" || !p) return fail(409, "There's nothing waiting for approval on this item.");
        if (p.version !== request.version) return fail(409, "This proposal has changed. Review the latest version before approving.");
        const breach = ["ask", "extend", "offer", "accept"].includes(p.action) ? outside(p.terms) : undefined;
        if (breach && !request.reason) return fail(409, `Outside your limits: ${breach.text}. Add a reason to approve it anyway.`);
        const done = await execute(origin, desk, f, p);
        if (!done.ok) return fail(422, done.error);
        await appendEvents(withIds([...pre, ...(breach ? [reasonNote(breach.text, request.reason!)] : []), draft(f, now, { kind: "approved", actor: "owner", text: p.approval, version: p.version }), ...done.events]));
        return ok(p.action === "decline" ? "Closed." : `Done: ${p.summary}.`);
      }

      if (request.action === "accept") {
        if (f.item.stage !== "decision" || !f.core.decision?.acceptLabel) return fail(409, "There's nothing to accept on this item.");
        const terms = f.core.decision.terms;
        const p: Proposal =
          f.core.kind === "surplus"
            ? { version: 0, action: "confirm", summary: "Confirm the sale", explain: "", approval: "Confirmed the sale." }
            : { version: 0, action: "accept", summary: f.core.decision.acceptLabel, explain: "", approval: "", terms };
        const breach = outside(terms);
        if (breach && !request.reason) return fail(409, `Outside your limits: ${breach.text}. Add a reason to accept it anyway.`);
        if (breach) pre.push(reasonNote(breach.text, request.reason!));
        const done = await execute(origin, desk, f, p);
        if (!done.ok) return fail(422, done.error);
        const text =
          f.core.kind === "surplus"
            ? "Confirmed the sale."
            : f.core.kind === "renegotiation"
              ? `Accepted ${formatPerKg(terms?.pricePerKgPence ?? 0)}.`
              : f.core.kind === "debt_extension"
                ? `Accepted ${formatDay(terms?.effectiveDate ?? "")}.`
                : `Accepted ${money(terms!.amountMinor!)} for ${dayName(terms!.effectiveDate!)}.`;
        await appendEvents(withIds([...pre, draft(f, now, { kind: "accepted", actor: "owner", text }), ...done.events]));
        return ok(text);
      }

      // Amend: the owner's words stay internal; Cash Crew answers with a revised draft, or acts on it straight away.
      if (f.item.stage !== "proposal" && f.item.stage !== "decision") return fail(409, "Cash Crew is waiting on someone else for this item.");
      const answer = await interpret(assistContext(desk, f), request.instruction);
      const notice = answer.notice ? ` ${answer.notice}` : "";
      const events: Draft[] = [...pre, draft(f, now, { kind: "instruction", actor: "owner", text: request.instruction, mode: request.mode })];
      const version = Math.max(f.proposal?.version ?? 0, ...desk.events.filter((e) => e.itemId === f.core.id).map((e) => e.version ?? 0)) + 1;
      const revision = answer.understood ? buildRevision(desk, f, answer, request.instruction, version) : { ok: false as const, reason: answer.clarification ?? "I didn't understand that." };
      if (!revision.ok) {
        await appendEvents(withIds([...events, draft(f, now, { kind: "unclear", actor: "crew", text: revision.reason, engine: answer.engine })]));
        return ok(`${revision.reason}${notice}`);
      }
      const p = revision.proposal;
      events.push(draft(f, now, { kind: "revised", actor: "crew", text: revision.messageNote ? `${p.explain} ${revision.messageNote}` : p.explain, version: p.version, proposal: p, mode: request.mode, engine: answer.engine }));
      const breach = ["ask", "extend", "offer", "accept"].includes(p.action) ? outside(p.terms) : undefined;
      if (request.mode === "execute" && breach) {
        // "Do it now" never goes past a limit: keep the revised draft for the owner to approve with a reason.
        await appendEvents(withIds(events));
        return ok(`Outside your limits: ${breach.text}. I've kept it as a draft; approve it with a reason if you want to go ahead.`);
      }
      if (request.mode === "execute") {
        const done = await execute(origin, desk, f, p);
        if (!done.ok) {
          await appendEvents(withIds([...events, draft(f, now, { kind: "note", actor: "crew", status: "Couldn't send", text: done.error })]));
          return fail(422, done.error);
        }
        events.push(...done.events);
      }
      await appendEvents(withIds(events));
      return ok(`${request.mode === "execute" ? `Done: ${p.summary}.` : "Revised draft ready for your approval."}${notice}`);
    }),
  );
}

export async function resetDesk(origin: string): Promise<Reply> {
  return withLock(LOCK, () =>
    withNetworkStore(async () => {
      await demoAction({ origin }, { action: "reset" });
      await resetDemo();
      await agentLog.clear();
      await itemEvents.clear();
      await clockStore.clear();
      await limitStore.clear();
      await setClock(activeBook().asOf);
      return ok("Demo reset to Friday 4 December, 08:00.");
    }),
  );
}

export async function jumpClock(at: string): Promise<Reply> {
  const now = parseDemoClock(at, activeBook());
  await setClock(now);
  return ok(`Demo clock set to ${formatInstant(now)}.`);
}
