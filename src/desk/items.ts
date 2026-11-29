import type { CashflowReport } from "@/cash/agents/cashflow";
import { shortName as bookShortName } from "@/cash/book";
import type { Briefing } from "@/cash/briefing";
import type { Pence } from "@/cash/money";
import { dayName, formatDay, formatDeadline, formatInstant, isAfter, londonDate, type Instant } from "@/cash/time";
import type { NegotiationKind, Terms as CashTerms } from "@/cash/types";
import { CREW } from "@/crew/registry";
import { formatPerKg } from "@/network/domain/money";
import { pickupWindow } from "@/network/domain/surplus";
import type { NetworkSnapshot } from "@/network/server/service";
import { currentEffects, FORECAST_THROUGH as FORECAST_END, foldLocal, longForecast, marketView, safestDebtDate, savingPerWeek, SHORT_TERM_DEBTS, TOMATO_SUPPLY, weeksInForecast, type Effect } from "./local";
import { urgencyScore } from "./rank";
import { adviceMessage, clockLabel, collectionMessage, debtMessage, extensionMessage, impactText, lowerFirst, money, offerMessage, repriceMessage } from "./text";
import type { Category, DeskItem, ItemAction, ItemEvent, ItemKind, ItemType, Proposal, Section, Stage, Terms, ThreadEntry } from "./types";

export interface DeskInputs {
  now: Instant;
  briefing: Briefing;
  report: CashflowReport;
  network: Pick<NetworkSnapshot, "cases" | "surplus" | "groupBuy">;
  events: readonly ItemEvent[];
  demo: boolean;
}

/** What an item is, from the engines alone; the recorded events are layered on in `finalize`. */
export interface Core {
  id: string;
  kind: ItemKind;
  section: Section;
  category: Category;
  type: ItemType;
  name: string;
  counterparty: string;
  short: string;
  ref: string;
  amount: { main: string; sub?: string };
  description: string;
  stage: Stage;
  suggestion?: Omit<Proposal, "version">;
  decision?: { acceptLabel?: string; reviseLabel: string; text: string; terms?: Terms };
  statusText: string;
  nextFrom: string | null;
  deadline?: { at: Instant; text: string };
  urgent: { action: string; when: string; amount: string; bufferMinor: Pence; ops: number };
  details: { label: string; value: string }[];
  demo: { id: string; label: string }[];
  /** Negotiable invoices and bills: the cash ledger case behind the item. */
  caseId?: string;
  cashKind?: NegotiationKind;
  /** Terms already with the counterparty (a proposal or their counteroffer). */
  liveTerms?: Terms;
  /** Renegotiations and debt extensions: how given terms change the 28-day forecast, and what it shows today. */
  effectFor?: (t: Terms) => Effect;
  currentEffect?: Effect;
}

const shortFor = (id: string, name: string) => CREW.find((p) => p.id === id)?.shortName ?? name;
const by = <T>(xs: readonly T[], pred: (x: T) => boolean) => xs.filter(pred).at(-1);
export const closedBy = (events: readonly ItemEvent[]) => events.some((e) => e.kind === "note" && e.status === "Closed");

function negotiationCores(input: DeskInputs): Core[] {
  const { briefing, report, now } = input;
  const book = briefing.book;
  const out: Core[] = [];
  for (const cv of briefing.cases) {
    const step = report.steps.find((s) => s.candidate.caseId === cv.caseId);
    const live = report.liveCases.find((a) => a.state.def.caseId === cv.caseId);
    const net = input.network.cases.find((c) => c.caseId === cv.caseId);
    const events = input.events.filter((e) => e.itemId === cv.sourceId);
    const status = net?.state.status ?? (cv.status === "not_started" ? "draft" : cv.status);
    if (!step && status === "draft" && !events.length) continue;

    const collection = cv.kind === "collection";
    const receivable = book.receivables.find((r) => r.id === cv.sourceId);
    const payable = book.payables.find((p) => p.id === cv.sourceId);
    const source = (receivable ?? payable)!;
    const name = cv.counterparty;
    const short = bookShortName(book, source.counterpartyId);
    const outstanding = cv.outstandingMinor;
    const row = collection ? briefing.receivables.find((r) => r.id === cv.sourceId) : briefing.payables.find((p) => p.id === cv.sourceId);
    const due = receivable?.dueDate ?? payable!.dueDate;
    const fromDate = receivable?.expectedDate ?? payable?.scheduledDate ?? due;
    const rec = briefing.recommendations.find((r) => r.sourceId === cv.sourceId && r.role !== "advisory");
    const supplier = payable ? book.suppliers.find((s) => s.id === payable.counterpartyId) : undefined;
    const ops = supplier?.critical ? 1 : payable?.shipmentDependency ? 0.8 : 0;
    const liveLift = live ? live.lowestWithMinor - live.lowestWithoutMinor : 0;

    const core: Core = {
      id: cv.sourceId,
      kind: collection ? "collection" : "extension",
      section: collection ? "assets" : "liabilities",
      category: collection ? "receivables" : "payables",
      type: "Invoice",
      name,
      counterparty: name,
      short,
      ref: cv.sourceId,
      amount: { main: money(outstanding), sub: outstanding < source.amountMinor ? `of ${money(source.amountMinor)}` : undefined },
      description: `${row?.description ?? source.description} · due ${formatDay(due)}`,
      stage: "done",
      statusText: "No longer needed",
      nextFrom: null,
      urgent: { action: "", when: "", amount: money(outstanding), bufferMinor: 0, ops },
      details: (rec?.evidence ?? []).slice(0, 5).map((e) => ({ label: e.label, value: e.detail })),
      demo: [],
      caseId: cv.caseId,
      cashKind: cv.kind,
    };
    if (!core.details.length) core.details.push({ label: "Due", value: formatDay(due) }, { label: collection ? "Expected" : "Scheduled", value: formatDay(fromDate) });

    const replyPresets = (): Core["demo"] =>
      net
        ? collection
          ? [
              { id: "counter", label: `${short} counters £1,000` },
              { id: "agree", label: `${short} agrees` },
              { id: "decline", label: `${short} declines` },
              { id: "missing-po", label: `${short} asks for a PO` },
            ]
          : [
              { id: "agree", label: `${short} agrees` },
              { id: "counter", label: `${short} offers Thursday` },
              { id: "decline", label: `${short} declines` },
            ]
        : [
            { id: "agree", label: `${short} agrees` },
            { id: "decline", label: `${short} declines` },
          ];

    if (status === "draft" && step && !closedBy(events)) {
      const c = step.candidate;
      const amount = step.amountMinor;
      const run = c.kind === "collection" && c.route === "payment_run";
      core.stage = "proposal";
      core.statusText = "Proposal ready";
      core.nextFrom = "You";
      core.deadline = { at: c.actBy, text: `Act by ${formatDeadline(c.actBy, now)}` };
      core.suggestion =
        c.kind === "collection"
          ? {
              action: "ask",
              summary: run ? `Ask for ${money(amount)} in ${dayName(c.toDate)}'s payment run` : `Send a ${money(amount)} payment link for ${dayName(c.toDate)}`,
              explain: `${short} owes ${money(outstanding)} on ${cv.sourceId}. I suggest asking for ${money(amount)} on ${dayName(c.toDate)}. ${run ? `Their payment run closes at ${formatDeadline(c.actBy, now)}.` : `They can pay by link the same day if they act by ${formatDeadline(c.actBy, now)}.`}`,
              approval: `Approved the ${money(amount)} request.`,
              terms: { amountMinor: amount, effectiveDate: c.toDate },
              message: { to: name, text: collectionMessage(book, name, { sourceId: cv.sourceId, amountMinor: amount, date: c.toDate, outstandingMinor: outstanding, dueDate: c.fromDate, route: c.route }) },
              impact: { date: step.lowestDateAfter, beforeMinor: step.lowestBeforeMinor, afterMinor: step.lowestAfterMinor },
            }
          : {
              action: "extend",
              summary: `Move payment to ${formatDay(c.toDate)}${step.costMinor ? ` (${money(step.costMinor)} fee)` : " (no fee)"}`,
              explain: `You owe ${short} ${money(amount)} on ${cv.sourceId}, due ${dayName(c.fromDate)}. I suggest moving it to ${dayName(c.toDate)} ${formatDay(c.toDate).split(" ").slice(1).join(" ")}: ${c.consequences.map(lowerFirst).join(", and ")}. They need to agree by ${formatDeadline(c.actBy, now)}.`,
              approval: `Approved moving ${cv.sourceId} to ${dayName(c.toDate)}.`,
              terms: { amountMinor: amount, effectiveDate: c.toDate },
              message: { to: name, text: extensionMessage(book, name, { sourceId: cv.sourceId, amountMinor: amount, from: c.fromDate, to: c.toDate, outstandingMinor: outstanding }) },
              impact: { date: step.lowestDateAfter, beforeMinor: step.lowestBeforeMinor, afterMinor: step.lowestAfterMinor },
            };
      core.urgent = {
        ...core.urgent,
        action: c.kind === "collection" ? `Ask for ${money(amount)} early.` : `Request a ${money(amount)} extension from ${dayName(c.fromDate)} to ${dayName(c.toDate)}.`,
        when:
          c.kind === "collection"
            ? run
              ? `Act by ${formatDeadline(c.actBy, now)} to catch ${dayName(c.toDate)}'s payment run.`
              : `Act by ${formatDeadline(c.actBy, now)}: they pay by link the same day.`
            : `Agree by ${formatDeadline(c.actBy, now)}.`,
        bufferMinor: step.lowestAfterMinor - step.lowestBeforeMinor,
      };
    } else if (status === "proposed" || (status === "countered" && net?.state.pendingReconfirm)) {
      const p = net?.state.pendingReconfirm ?? net?.state.proposal ?? cv.proposed;
      const terms = p ? { amountMinor: p.amountMinor, effectiveDate: p.effectiveDate } : undefined;
      core.stage = "waiting";
      core.liveTerms = status === "proposed" ? terms : undefined;
      core.statusText = status === "countered" ? `Waiting on ${name} to reconfirm` : `Waiting on ${name}`;
      core.nextFrom = name;
      if (live?.actBy) core.deadline = { at: live.actBy, text: `Reply needed by ${formatDeadline(live.actBy, now)}` };
      core.urgent = {
        ...core.urgent,
        action: terms ? (collection ? `Asked for ${money(terms.amountMinor)} by ${dayName(terms.effectiveDate)}.` : `Asked to move ${money(terms.amountMinor)} to ${dayName(terms.effectiveDate)}.`) : `Asked ${short}.`,
        when: live?.actBy ? `${short} needs to reply by ${formatDeadline(live.actBy, now)}.` : `Waiting for ${short}'s reply.`,
        bufferMinor: liveLift,
      };
      core.demo = status === "proposed" ? replyPresets() : [];
    } else if (status === "countered") {
      const counter = net?.state.counter ?? cv.countered;
      const reply = net ? (by(net.state.thread, (t) => t.author === "counterparty")?.text ?? counter?.evidence) : counter?.evidence;
      const terms = counter ? { amountMinor: counter.amountMinor, effectiveDate: counter.effectiveDate } : undefined;
      core.stage = "decision";
      core.liveTerms = terms;
      core.decision = { acceptLabel: terms ? `Accept ${money(terms.amountMinor)} counteroffer` : undefined, reviseLabel: "Ask AI to revise", text: reply ?? "", terms };
      core.statusText = terms ? `Counteroffer: ${money(terms.amountMinor)} on ${formatDay(terms.effectiveDate)}` : "Counteroffer received";
      core.nextFrom = "You";
      if (live?.actBy) core.deadline = { at: live.actBy, text: `Accept by ${formatDeadline(live.actBy, now)}` };
      core.urgent = {
        ...core.urgent,
        action: terms ? `Review ${short}'s ${money(terms.amountMinor)} counteroffer.` : `Review ${short}'s counteroffer.`,
        when: live?.actBy && terms ? `Accept by ${formatDeadline(live.actBy, now)} so it still lands ${dayName(terms.effectiveDate)}.` : "Accept it or ask Cash Crew to revise.",
        bufferMinor: liveLift,
      };
    } else if (status === "needs_info" || status === "blocked") {
      core.stage = "decision";
      core.decision = { reviseLabel: "Ask AI to reply", text: net?.nextAction ?? "" };
      core.statusText = net?.nextAction ?? "Needs something from you";
      core.nextFrom = "You";
      core.urgent = { ...core.urgent, action: `${short} needs something from you.`, when: net?.nextAction ?? "" };
      core.demo = status === "needs_info" ? replyPresets() : [];
    } else if (status === "agreed") {
      const a = cv.agreed ?? net?.state.agreement;
      const settled = !!a && cv.settledMinor >= a.amountMinor;
      core.stage = settled ? "done" : "in_progress";
      core.statusText = settled ? "Paid" : a ? (collection ? `Agreed: ${short} pays ${money(a.amountMinor)} on ${formatDay(a.effectiveDate)}` : `Agreed: you pay ${money(a.amountMinor)} on ${formatDay(a.effectiveDate)}`) : "Agreed";
    } else if (status === "declined") {
      core.statusText = `Declined: stays due ${formatDay(fromDate)}`;
    } else if (closedBy(events)) {
      core.statusText = "Closed: nothing was sent";
    }
    out.push(core);
  }
  return out;
}

const ADVICE_OPS = { confirm_reason: 0.2, resolve_dispute: 0.2, send_document: 0.3, review_terms: 0.3 } as const;

function adviceCores(input: DeskInputs, taken: Set<string>): Core[] {
  const { briefing, report, now } = input;
  const book = briefing.book;
  const out: Core[] = [];
  for (const d of report.receivables.diagnoses) {
    if (!d.action || taken.has(d.sourceId)) continue;
    const events = input.events.filter((e) => e.itemId === d.sourceId);
    const invoice = book.receivables.find((r) => r.id === d.sourceId)!;
    const short = bookShortName(book, d.buyerId);
    const order = book.buyers.find((b) => b.id === d.buyerId)?.nextOrder;
    const stage: Stage = closedBy(events) ? "done" : events.some((e) => e.kind === "sent") ? "waiting" : "proposal";
    const action = {
      confirm_reason: `Ask why ${d.sourceId} is late.`,
      resolve_dispute: `Resolve the ${money(d.outstandingMinor)} dispute on ${d.sourceId}.`,
      send_document: `Send the missing paperwork for ${d.sourceId}.`,
      review_terms: order ? `Ask for a deposit on ${order.reference.replace(/^Christmas order/, "the Christmas order")}.` : `Review ${short}'s payment terms.`,
    }[d.action.kind];
    out.push({
      id: d.sourceId,
      kind: "advice",
      section: "assets",
      category: "receivables",
      type: "Invoice",
      name: d.buyerName,
      counterparty: d.buyerName,
      short,
      ref: d.sourceId,
      amount: { main: money(d.outstandingMinor) },
      description: `${invoice.description} · ${d.daysLate > 0 ? `${d.daysLate} days overdue` : `due ${formatDay(d.dueDate)}`}`,
      stage,
      suggestion:
        stage === "proposal"
          ? {
              action: "message",
              summary: d.action.label,
              explain: `${d.title}. ${d.explanation} I've drafted the message for you.`,
              approval: `Approved the message to ${short}.`,
              message: { to: d.buyerName, text: adviceMessage(book, d) },
              impactNote: d.action.impactNote,
            }
          : undefined,
      statusText: stage === "waiting" ? `Waiting on ${d.buyerName}` : stage === "done" ? "Closed: nothing was sent" : "Proposal ready",
      nextFrom: stage === "waiting" ? d.buyerName : stage === "proposal" ? "You" : null,
      deadline: { at: d.action.actBy, text: `Act by ${formatDeadline(d.action.actBy, now)}` },
      urgent: {
        action: stage === "waiting" ? `Sent the follow-up on ${d.sourceId}.` : action,
        when: stage === "waiting" ? `Waiting for ${short}'s reply.` : `Act by ${formatDeadline(d.action.actBy, now)}.`,
        amount: money(d.outstandingMinor),
        bufferMinor: 0,
        ops: ADVICE_OPS[d.action.kind],
      },
      details: d.evidence.slice(0, 5).map((e) => ({ label: e.label, value: e.detail })),
      demo: [],
    });
  }
  return out;
}

function surplusCore(input: DeskInputs): Core | null {
  const { now, briefing } = input;
  const s = input.network.surplus;
  const lot = s.state.lot;
  const events = input.events.filter((e) => e.itemId === lot.id);
  const active = s.state.match && s.state.match.status !== "cancelled" ? s.state.match : undefined;
  const best = s.ranked.find((e) => e.eligible && !isAfter(now, e.candidate.pickup.to));
  const closed = closedBy(events) && !active;
  if (!active && !best && !events.length) return null;
  const buyer = active ? s.state.candidates.find((c) => c.id === active.candidateId)! : best?.candidate;
  const qty = active?.quantityKg ?? best?.usableKg ?? 0;
  const price = active?.pricePerKgPence ?? buyer?.pricePerKgPence ?? 0;
  const proceeds = qty * price;
  const buyerName = buyer?.name ?? "No buyer";
  const short = buyer ? shortFor(buyer.id, buyer.name) : buyerName;
  const window = buyer ? pickupWindow(buyer.pickup) : "";
  const paid = buyer?.payment.days ? `within ${buyer.payment.days} days` : "on collection";
  const stage: Stage = closed
    ? "done"
    : active
      ? ({ offered: "waiting", buyer_confirmed: "decision", confirmed: "in_progress", collected: "done", cancelled: "proposal" } as const)[active.status]
      : best
        ? "proposal"
        : "done";
  const breach = briefing.forecasts.agreed.firstBreach;
  const lands = buyer && !buyer.payment.days && breach && londonDate(buyer.pickup.from) <= breach.date;
  const core: Core = {
    id: lot.id,
    kind: "surplus",
    section: "assets",
    category: "inventory",
    type: "Inventory offload",
    name: `Surplus ${lot.product.toLowerCase()}`,
    counterparty: buyerName,
    short,
    ref: lot.id,
    amount: { main: `${qty} kg`, sub: proceeds ? money(proceeds) : undefined },
    description: `Ripe ${lot.variety} tomatoes · usable until ${formatInstant(lot.usableUntil)}`,
    stage,
    statusText: "",
    nextFrom: null,
    deadline: buyer ? { at: buyer.pickup.to, text: `Pickup window closes ${formatDeadline(buyer.pickup.to, now)}` } : undefined,
    urgent: { action: "", when: buyer ? `${buyerName} collects ${window}.` : "", amount: `${qty} kg`, bufferMinor: lands ? proceeds : 0, ops: 0.5 },
    details: [
      { label: "Lot", value: `${lot.id}: ${lot.onHandKg} kg on hand, ${lot.forecastDemandKg} kg forecast demand, ${lot.reservedKg} kg reserved` },
      { label: "Benchmark", value: `${formatPerKg(s.benchmark.pencePerKg)} (${s.benchmark.label})` },
      ...s.ranked.slice(0, 3).map((e) => ({ label: e.candidate.name, value: e.eligible ? `${e.usableKg} kg at ${formatPerKg(e.candidate.pricePerKgPence)}, collects ${pickupWindow(e.candidate.pickup)}` : e.reasons.join(" ") })),
    ],
    demo: [],
  };
  if (stage === "proposal" && buyer) {
    core.statusText = "Proposal ready";
    core.nextFrom = "You";
    core.suggestion = {
      action: "offer",
      summary: `Sell ${qty} kg to ${buyerName} for ${money(proceeds)}`,
      explain: `${qty} kg of ripe ${lot.variety} tomatoes in ${lot.id} won't sell before they spoil (${formatInstant(lot.usableUntil)}). ${buyerName} needs ${buyer.quantityKg} kg for ${buyer.needs.use} and pays ${formatPerKg(price)} (${money(proceeds)}) ${paid}, collecting ${window}. Defra's wholesale price is ${formatPerKg(s.benchmark.pencePerKg)}.`,
      approval: `Approved the offer to ${buyerName}.`,
      terms: { quantityKg: qty, pricePerKgPence: price, buyerId: buyer.id },
      message: { to: buyerName, text: offerMessage(briefing.book, short, { quantityKg: qty, lotId: lot.id, use: buyer.needs.use, pricePerKgPence: price, pickup: window, payment: buyer.payment.label }) },
      impactNote: `+${money(proceeds)} ${paid} instead of ${qty} kg of waste`,
    };
    core.urgent.action = `Review a buyer for ${qty} kg before ${dayName(londonDate(buyer.pickup.to))}'s pickup window closes, while the lot is still available.`;
  } else if (stage === "waiting") {
    core.statusText = `Waiting on ${buyerName} to confirm`;
    core.nextFrom = buyerName;
    core.urgent.action = `Offered ${qty} kg to ${buyerName}.`;
    core.demo = [{ id: "buyer-confirm", label: `${short} confirms` }];
  } else if (stage === "decision") {
    core.statusText = `${buyerName} confirmed; your turn`;
    core.nextFrom = "You";
    core.decision = { acceptLabel: "Confirm sale", reviseLabel: "Ask AI to revise", text: `${buyerName} confirmed ${qty} kg, collecting at ${active?.collectionSlot ?? window}.` };
    core.urgent.action = `Confirm the sale of ${qty} kg to ${buyerName}.`;
  } else if (stage === "in_progress") {
    core.statusText = `Sale confirmed · collection ${window}`;
    core.demo = [{ id: "collect", label: "Mark collected" }];
  } else {
    core.statusText = closed ? "Closed: not selling this lot" : active?.status === "collected" ? `Collected · ${money(proceeds)} ${buyer?.payment.label.toLowerCase() ?? ""}`.trim() : "Pickup windows have closed";
  }
  return core;
}

function groupBuyCore(input: DeskInputs): Core | null {
  const { now } = input;
  const gb = input.network.groupBuy;
  const st = gb.state;
  const me = gb.parties.find((p) => p.owner);
  if (!me) return null;
  const events = input.events.filter((e) => e.itemId === st.id);
  const partners = gb.parties.filter((p) => !p.owner && p.status === "joined").map((p) => p.name);
  const e = me.economics;
  const stage: Stage = closedBy(events) ? "done" : st.order ? "in_progress" : isAfter(now, st.quoteExpires) ? "done" : me.status === "joined" && me.accepted ? "waiting" : "proposal";
  const waitingOn = gb.parties.filter((p) => p.status === "joined" && !p.accepted).map((p) => p.name);
  return {
    id: st.id,
    kind: "group_buy",
    section: "assets",
    category: "inventory",
    type: "Group buy",
    name: st.product,
    counterparty: st.supplier,
    short: st.supplier,
    ref: st.id,
    amount: { main: `${me.cases} cases`, sub: money(e.groupPence) },
    description: `${st.supplier} · pooled with ${partners.join(" and ") || "the network"}`,
    stage,
    suggestion:
      stage === "proposal"
        ? {
            action: "join",
            summary: `Accept ${me.cases} cases at ${money(st.tier.unitPence)}, save ${money(e.savingPence)}`,
            explain: `With ${partners.join(" and ")} the order reaches ${gb.totalCases} cases, enough for ${money(st.tier.unitPence)} a case instead of ${money(st.soloUnitPence)}. Your ${me.cases} cases cost ${money(e.groupPence)} delivered, saving ${money(e.savingPence)}. The quote expires ${formatDeadline(st.quoteExpires, now)} and your ${money(e.depositPence)} deposit is due ${formatDeadline(st.depositDue, now)}.`,
            approval: "Approved joining the group buy.",
            message: {
              to: `${st.supplier} and the group`,
              text: `${input.briefing.book.business.name} accepts terms v${st.termsVersion}: ${me.cases} cases of ${st.product.toLowerCase()} at ${money(st.tier.unitPence)} a case, with a ${money(e.depositPence)} deposit by ${formatInstant(st.depositDue)}.`,
            },
            impactNote: `Saves ${money(e.savingPence)}; ${money(e.depositPence)} deposit due ${formatDeadline(st.depositDue, now)}`,
          }
        : undefined,
    statusText:
      stage === "in_progress"
        ? `Order placed · ${money(e.depositPence)} deposit due ${formatDeadline(st.depositDue, now)}`
        : stage === "waiting"
          ? gb.actionable.reason
          : stage === "done"
            ? closedBy(events)
              ? "Closed: you passed on this group buy"
              : "Quote expired"
            : "Proposal ready",
    nextFrom: stage === "proposal" ? "You" : stage === "waiting" ? (waitingOn[0] ?? "the group") : null,
    deadline: { at: st.depositDue, text: `Accept by ${formatDeadline(st.depositDue, now)}` },
    urgent: {
      action: stage === "waiting" ? "Accepted the group buy terms." : `Join the group buy: ${me.cases} cases at ${money(st.tier.unitPence)}, saving ${money(e.savingPence)}.`,
      when: `Accept by ${formatDeadline(st.depositDue, now)}, when the deposit is due.`,
      amount: `${me.cases} cases`,
      bufferMinor: 0,
      ops: 0.1,
    },
    details: [
      { label: "Delivery", value: st.delivery },
      { label: "Spec", value: st.spec },
      ...gb.parties.map((p) => ({ label: p.name, value: `${p.cases} cases · ${p.status}${p.accepted ? `, accepted v${st.termsVersion}` : ""}` })),
    ],
    demo: [],
  };
}

const LOCAL_STAGE = { draft: "proposal", sent: "waiting", countered: "decision", agreed: "in_progress", declined: "done", closed: "done" } as const;

function renegotiationCore(input: DeskInputs): Core | null {
  const { now, briefing } = input;
  const sup = TOMATO_SUPPLY;
  const events = input.events.filter((e) => e.itemId === sup.id);
  const st = foldLocal(events);
  const m = marketView();
  if (sup.pricePerKgPence <= m.latest && !events.length) return null;
  const supplier = briefing.book.suppliers.find((x) => x.id === sup.supplierId)!;
  const name = supplier.name;
  const short = supplier.shortName ?? name;
  const target = m.latest + 5;
  const weeks = weeksInForecast();
  const until = formatDay(sup.effectiveFrom);
  const stage: Stage = LOCAL_STAGE[st.status];
  const price = st.agreed?.pricePerKgPence ?? sup.pricePerKgPence;
  const overPct = Math.round(((sup.pricePerKgPence - m.latest) / m.latest) * 100);
  const when = `Agree by ${formatDeadline(sup.orderCutoff, now)} for the week of ${until.split(" ").slice(1).join(" ")} order.`;
  const effectFor = (t: Terms): Effect => ({ id: sup.id, kind: "price", pricePerKgPence: t.pricePerKgPence ?? sup.pricePerKgPence, from: sup.effectiveFrom });
  const core: Core = {
    id: sup.id,
    kind: "renegotiation",
    section: "assets",
    category: "inventory",
    type: "Renegotiation",
    name: sup.product,
    counterparty: name,
    short,
    ref: sup.id,
    amount: { main: formatPerKg(price), sub: `${sup.weeklyKg} kg a week` },
    description: `${name} standing order · market ${formatPerKg(m.latest)} (Defra, ${formatDay(m.date)})`,
    stage,
    statusText: "Proposal ready",
    nextFrom: stage === "proposal" || stage === "decision" ? "You" : stage === "waiting" ? name : null,
    deadline: { at: sup.orderCutoff, text: `Agree by ${formatDeadline(sup.orderCutoff, now)}` },
    urgent: { action: "", when, amount: formatPerKg(sup.pricePerKgPence), bufferMinor: 0, ops: 0.1 },
    details: [
      { label: "Your price", value: `${formatPerKg(sup.pricePerKgPence)}, set ${formatDay(sup.priceSetOn)} when the market was ${formatPerKg(m.atSet)}` },
      { label: "Market price", value: m.series.slice(0, 4).map((x) => `${formatPerKg(x.pencePerKg)} (${formatDay(x.date)})`).join(", ") },
      { label: "Source", value: `${m.source}. Contains public sector information licensed under the Open Government Licence v3.0.` },
    ],
    demo: [],
    effectFor,
    currentEffect: effectFor({ pricePerKgPence: price }),
  };
  if (stage === "proposal") {
    core.suggestion = {
      action: "reprice",
      summary: `Ask for ${formatPerKg(target)} from ${until}, saving ${money(savingPerWeek(target))} a week`,
      explain: `You pay ${short} ${formatPerKg(sup.pricePerKgPence)} for vine tomatoes, set on ${formatDay(sup.priceSetOn)} when the market was ${formatPerKg(m.atSet)}. Defra's wholesale price has been ${formatPerKg(m.latest)} in the last ${m.sameSince.length} reports (${m.sameSince.map((d) => formatDay(d).split(" ").slice(1).join(" ")).join(", ")}), so you're paying ${overPct}% over market. I suggest asking for ${formatPerKg(target)} from the week of ${until.split(" ").slice(1).join(" ")} order: on ${sup.weeklyKg} kg a week that saves ${money(savingPerWeek(target))} a week, ${money(savingPerWeek(target) * weeks)} by ${formatDay(FORECAST_END)}. Their order cutoff is ${formatInstant(sup.orderCutoff)}.`,
      approval: `Approved asking ${short} for ${formatPerKg(target)}.`,
      terms: { pricePerKgPence: target, effectiveDate: sup.effectiveFrom },
      message: { to: name, text: repriceMessage(briefing.book, name, { market: m.latest, marketDate: m.date, current: sup.pricePerKgPence, ask: target, weeklyKg: sup.weeklyKg, from: sup.effectiveFrom }) },
      impactNote: `Saves ${money(savingPerWeek(target))} a week: ${money(savingPerWeek(target) * weeks)} by ${formatDay(FORECAST_END)}`,
    };
    core.urgent.action = `Ask for ${formatPerKg(target)} instead of ${formatPerKg(sup.pricePerKgPence)}: the market is ${formatPerKg(m.latest)}.`;
  } else if (stage === "waiting") {
    core.statusText = `Waiting on ${name}`;
    core.liveTerms = st.sent;
    core.urgent.action = `Asked ${short} for ${formatPerKg(st.sent?.pricePerKgPence ?? target)}.`;
    core.urgent.when = `Waiting for ${short}'s reply. ${when}`;
    core.demo = [
      { id: "agree", label: `${short} agrees` },
      { id: "counter", label: `${short} offers more` },
      { id: "decline", label: `${short} declines` },
    ];
  } else if (stage === "decision") {
    const c = st.counter?.pricePerKgPence ?? sup.pricePerKgPence;
    core.liveTerms = st.counter;
    core.statusText = `Counteroffer: ${formatPerKg(c)}`;
    core.decision = { acceptLabel: `Accept ${formatPerKg(c)}`, reviseLabel: "Ask AI to revise", text: st.reply ?? "", terms: st.counter };
    core.urgent.action = `Review ${short}'s ${formatPerKg(c)} offer.`;
  } else {
    core.statusText =
      st.status === "agreed" ? `Agreed: ${formatPerKg(price)} from ${until} · saves ${money(savingPerWeek(price))} a week` : st.status === "declined" ? `Declined: stays at ${formatPerKg(sup.pricePerKgPence)}` : "Closed: nothing was sent";
  }
  return core;
}

function debtCores(input: DeskInputs, effects: readonly Effect[]): Core[] {
  const { now, briefing } = input;
  const minimum = briefing.book.minimumBalanceMinor;
  return SHORT_TERM_DEBTS.flatMap((d): Core[] => {
    const events = input.events.filter((e) => e.itemId === d.id);
    const st = foldLocal(events);
    const plan = safestDebtDate(briefing, effects, d);
    if (!plan.needed && !events.length) return [];
    const stage: Stage = LOCAL_STAGE[st.status];
    const date = st.agreed?.effectiveDate ?? d.dueDate;
    const fee = d.extension.feeMinor;
    const effectFor = (t: Terms): Effect => ({ id: d.id, kind: "debt", date: t.effectiveDate ?? d.dueDate });
    const core: Core = {
      id: d.id,
      kind: "debt_extension",
      section: "liabilities",
      category: "debt",
      type: "Debt extension",
      name: d.lender,
      counterparty: d.lender,
      short: d.lenderShort,
      ref: d.id,
      amount: { main: money(d.amountMinor), sub: `due ${formatDay(date)}` },
      description: `${d.description} · due ${formatDay(d.dueDate)}`,
      stage,
      statusText: "Proposal ready",
      nextFrom: stage === "proposal" || stage === "decision" ? "You" : stage === "waiting" ? d.lender : null,
      deadline: { at: d.extension.requestBy, text: `Ask by ${formatDeadline(d.extension.requestBy, now)}` },
      urgent: { action: "", when: `Ask by ${formatDeadline(d.extension.requestBy, now)}.`, amount: money(d.amountMinor), bufferMinor: Math.max(0, Math.min(plan.after.lowMinor, minimum) - plan.before.lowMinor), ops: 0.4 },
      details: [...d.details, { label: "Contact", value: d.contact }],
      demo: [],
      effectFor,
      currentEffect: effectFor({ effectiveDate: date }),
    };
    const to = plan.after.date;
    if (stage === "proposal") {
      core.suggestion = {
        action: "extend",
        summary: `Move the repayment to ${formatDay(to)} (${money(fee)} fee)`,
        explain:
          `The ${money(d.amountMinor)} repayment on ${d.id} is due ${formatDay(d.dueDate)}, when your balance would fall to ${money(plan.before.lowMinor)}, ${money(minimum - plan.before.lowMinor)} below your buffer. ` +
          `${d.lenderShort} lets you move one repayment by up to ${d.extension.maxDays} days for ${money(fee)}. I suggest ${dayName(to)} ${formatDay(to).split(" ").slice(1).join(" ")}, the first date that keeps every day above your buffer` +
          `${plan.after.inflow ? `, when ${money(plan.after.inflow.amountMinor)} from ${plan.after.inflow.counterpartyName.toLowerCase().startsWith("christmas") ? plan.after.inflow.counterpartyName : lowerFirst(plan.after.inflow.counterpartyName)} comes in` : ""}. Ask by ${formatDeadline(d.extension.requestBy, now)}.`,
        approval: `Approved moving the repayment to ${formatDay(to)}.`,
        terms: { effectiveDate: to, amountMinor: d.amountMinor },
        message: { to: d.lender, text: debtMessage(briefing.book, d.lender, { id: d.id, description: d.description, amountMinor: d.amountMinor, from: d.dueDate, to, feeMinor: fee }) },
        impact: { date: plan.after.lowDate, beforeMinor: plan.before.lowMinor, afterMinor: plan.after.lowMinor },
      };
      core.urgent.action = `Move the ${money(d.amountMinor)} loan repayment from ${formatDay(d.dueDate)} to ${formatDay(to)}.`;
    } else if (stage === "waiting") {
      core.statusText = `Waiting on ${d.lender}`;
      core.liveTerms = st.sent;
      core.urgent.action = `Asked ${d.lenderShort} to move the repayment to ${formatDay(st.sent?.effectiveDate ?? to)}.`;
      core.urgent.when = `Waiting for ${d.lenderShort}'s reply.`;
      core.demo = [
        { id: "agree", label: `${d.lenderShort} agrees` },
        { id: "decline", label: `${d.lenderShort} declines` },
      ];
    } else if (stage === "decision") {
      const c = st.counter?.effectiveDate ?? d.dueDate;
      core.liveTerms = st.counter;
      core.statusText = `Counteroffer: ${formatDay(c)}`;
      core.decision = { acceptLabel: `Accept ${formatDay(c)}`, reviseLabel: "Ask AI to revise", text: st.reply ?? "", terms: st.counter };
      core.urgent.action = `Review ${d.lenderShort}'s offer of ${formatDay(c)}.`;
    } else {
      core.statusText = st.status === "agreed" ? `Agreed: repayment moves to ${formatDay(date)} (${money(fee)} fee)` : st.status === "declined" ? `Declined: repayment stays ${formatDay(d.dueDate)}` : "Closed: nothing was sent";
    }
    return [core];
  });
}

export function sameProposal(a: Pick<Proposal, "action" | "terms" | "message"> | undefined, b: Pick<Proposal, "action" | "terms" | "message"> | undefined): boolean {
  if (!a || !b) return false;
  return a.action === b.action && JSON.stringify(a.terms ?? {}) === JSON.stringify(b.terms ?? {}) && a.message?.text === b.message?.text;
}

const byTime = (a: ItemEvent, b: ItemEvent) => Date.parse(a.at) - Date.parse(b.at) || a.seq - b.seq;

/** The revision the owner asked for and hasn't approved yet, if any. */
export function pendingRevision(events: readonly ItemEvent[]): ItemEvent | undefined {
  const sorted = [...events].sort(byTime);
  const i = sorted.findLastIndex((e) => e.kind === "revised" && e.mode !== "execute");
  if (i < 0) return undefined;
  return sorted.slice(i + 1).some((e) => e.kind === "approved" || e.kind === "sent" || e.kind === "accepted" || e.kind === "revised" || (e.kind === "note" && e.status === "Closed")) ? undefined : sorted[i];
}

export interface Finalized {
  item: DeskItem;
  /** A new engine suggestion to record, first seen now. */
  record?: Omit<ItemEvent, "seq">;
  /** Cash terms the "If you approve" line should include. */
  planTerms?: CashTerms;
  /** Renegotiations and debt extensions: their effect on the 28-day forecast today, and if the pending terms go through. */
  effects?: { current: Effect; plan: Effect };
  proposal?: Proposal;
  core: Core;
}

export function finalize(core: Core, all: readonly ItemEvent[], ctx: { now: Instant; gapMinor: Pence; demo: boolean }): Finalized {
  const events = all.filter((e) => e.itemId === core.id).sort(byTime);
  const maxVersion = Math.max(0, ...events.map((e) => e.version ?? 0));
  const pending = core.stage === "proposal" || core.stage === "decision" ? pendingRevision(events) : undefined;
  let proposal: Proposal | undefined = pending?.proposal;
  let record: Finalized["record"];
  if (!proposal && core.stage === "proposal" && core.suggestion) {
    const recorded = by(events, (e) => e.kind === "suggested" || e.kind === "revised");
    if (recorded?.proposal && sameProposal(recorded.proposal, core.suggestion)) proposal = recorded.proposal;
    else {
      proposal = { ...core.suggestion, version: maxVersion + 1 };
      record = { id: `${core.id}-v${proposal.version}-suggested`, itemId: core.id, at: ctx.now, kind: "suggested", actor: "crew", text: proposal.explain, version: proposal.version, proposal };
    }
  }
  const stage: Stage = pending ? "proposal" : core.stage;
  const last = proposal ?? by(events, (e) => (e.kind === "suggested" || e.kind === "revised") && !!e.proposal)?.proposal;
  const firstSeen = events[0]?.at ?? record?.at ?? ctx.now;
  const ownerActed = events.some((e) => e.actor === "owner");
  const label = stage === "done" ? "Done" : ownerActed || core.stage !== "proposal" ? "Ongoing" : "New";
  const actions: ItemAction[] =
    stage === "proposal" && proposal
      ? [
          { kind: "approve", label: "Approve", version: proposal.version },
          { kind: "amend", label: "Amend" },
        ]
      : stage === "decision" && core.decision
        ? [...(core.decision.acceptLabel ? [{ kind: "accept" as const, label: core.decision.acceptLabel }] : []), { kind: "revise" as const, label: core.decision.reviseLabel }]
        : [];
  const shown = record ? [...events, { ...record, seq: Number.MAX_SAFE_INTEGER }] : events;
  const urgentAction = pending && proposal ? `Review the revised draft: ${lowerFirst(proposal.summary)}.` : core.urgent.action;
  const lift = pending && proposal?.impact ? proposal.impact.afterMinor - proposal.impact.beforeMinor : core.urgent.bufferMinor;
  const planned = stage === "proposal" ? (proposal?.action === "ask" || proposal?.action === "extend" || proposal?.action === "accept" ? (proposal.action === "accept" ? core.liveTerms : proposal.terms) : undefined) : core.liveTerms;
  const planTerms: CashTerms | undefined =
    core.caseId && core.cashKind && stage !== "done" && stage !== "in_progress" && planned?.amountMinor && planned.effectiveDate
      ? { caseId: core.caseId, sourceId: core.ref, kind: core.cashKind, amountMinor: planned.amountMinor, effectiveDate: planned.effectiveDate, basis: "preview", label: `${core.short}: pending` }
      : undefined;
  const local = stage === "proposal" ? (proposal && proposal.action !== "decline" ? (proposal.action === "accept" ? core.liveTerms : proposal.terms) : undefined) : core.liveTerms;
  const effects = core.effectFor && core.currentEffect ? { current: core.currentEffect, plan: stage !== "done" && stage !== "in_progress" && local ? core.effectFor(local) : core.currentEffect } : undefined;
  const item: DeskItem = {
    id: core.id,
    kind: core.kind,
    section: core.section,
    category: core.category,
    type: core.type,
    label,
    stage,
    name: core.name,
    counterparty: core.counterparty,
    ref: core.ref,
    amount: core.amount,
    description: core.description,
    proposal: proposal ? { version: proposal.version, summary: proposal.summary, revised: proposal.version > 1 && !!pending } : undefined,
    summary: stage === "proposal" && proposal ? proposal.summary : stage === "waiting" && last ? last.summary : core.statusText,
    order: `${stage === "done" ? 1 : 0}|${firstSeen}|${core.deadline?.at ?? "9999"}|${core.id}`,
    statusText: pending ? `Revised draft v${proposal!.version} ready` : core.statusText,
    nextFrom: stage === "proposal" || stage === "decision" ? "You" : core.nextFrom,
    deadline: stage === "done" || stage === "in_progress" ? undefined : core.deadline,
    actions,
    decided: stage !== "proposal" && stage !== "decision" && events.some((e) => e.kind === "approved" || e.kind === "accepted" || (e.kind === "instruction" && e.mode === "execute")),
    thread: toThread(shown, core, ctx.now),
    details: core.details,
    demo: ctx.demo && stage === core.stage ? core.demo : [],
    urgent:
      stage === "proposal" || stage === "decision" || stage === "waiting"
        ? {
            action: urgentAction,
            when: core.urgent.when,
            amount: core.urgent.amount,
            score: urgencyScore({ deadline: core.deadline?.at, bufferMinor: lift, ops: core.urgent.ops, waiting: stage === "waiting" }, ctx),
          }
        : undefined,
  };
  return { item, record, planTerms, effects, proposal, core };
}

const STATUS: Record<ItemEvent["kind"], (e: ItemEvent, core: Core) => string> = {
  suggested: () => "Suggested",
  instruction: (e) => (e.mode === "execute" ? "Instruction · Execute" : "Revision requested"),
  revised: (e) => (e.mode === "execute" ? "Applied" : "Revised draft"),
  approved: () => "Approved",
  sent: (e, core) => e.status ?? `Sent to ${core.short}`,
  reply: (e) => e.status ?? "Reply",
  accepted: (e) => e.status ?? "Accepted",
  note: (e) => e.status ?? "Update",
  unclear: () => "Needs more detail",
};

export function toThread(events: readonly ItemEvent[], core: Core, now: Instant): ThreadEntry[] {
  const sorted = [...events].sort(byTime);
  return sorted.map((e, i) => {
    const internalBefore = sorted.slice(0, i).some((x) => x.kind === "instruction");
    const p = e.proposal;
    const message =
      e.kind === "sent" && e.message
        ? { label: `Delivered to ${e.message.to}`, text: e.message.text, note: internalBefore ? "Your note stayed internal." : undefined }
        : (e.kind === "suggested" || e.kind === "revised") && p?.message
          ? { label: `${e.kind === "suggested" ? "Draft" : "Proposed message"} to ${p.message.to}`, text: p.message.text }
          : undefined;
    return {
      id: e.id,
      at: e.at,
      time: clockLabel(e.at, now),
      actor: e.actor === "crew" ? "Cash Crew" : e.actor === "owner" ? "You" : core.counterparty,
      role: e.actor,
      status: STATUS[e.kind](e, core),
      internal: e.kind === "instruction" || undefined,
      text: e.kind === "instruction" || e.kind === "reply" ? `“${e.text}”` : e.text,
      message,
      impact: p && (e.kind === "suggested" || e.kind === "revised") ? impactText(p) : undefined,
    };
  });
}

/** Every item with a proposal or a live conversation, ready for the desk. */
export function buildDesk(input: DeskInputs): { items: DeskItem[]; finalized: Finalized[]; record: Omit<ItemEvent, "seq">[] } {
  const negotiations = negotiationCores(input);
  const effects = currentEffects(input.events);
  const cores = [
    ...negotiations,
    ...adviceCores(input, new Set(negotiations.map((c) => c.id))),
    ...[surplusCore(input), renegotiationCore(input), groupBuyCore(input)].filter((c): c is Core => c !== null),
    ...debtCores(input, effects),
  ];
  // The shortfall to rank against: the worst day in the 28-day forecast as things stand.
  const lowest = longForecast(input.briefing, effects).lowest.closingMinor;
  const gapMinor = Math.max(0, input.briefing.book.minimumBalanceMinor - lowest);
  const finalized = cores.map((c) => finalize(c, input.events, { now: input.now, gapMinor, demo: input.demo }));
  // A stable order (first seen, then deadline), so rows don't jump around while the owner works through them.
  const items = finalized.map((f) => f.item).sort((a, b) => a.order.localeCompare(b.order));
  return { items, finalized, record: finalized.flatMap((f) => (f.record ? [f.record] : [])) };
}

