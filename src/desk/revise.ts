import { routeForDate } from "@/cash/actBy";
import { candidateTerms } from "@/cash/agents/cashflow";
import { findBuyer } from "@/cash/book";
import { checkDealEvent, termsFromEvent } from "@/cash/deals";
import { buildForecast } from "@/cash/forecast";
import { applyBps, type Pence } from "@/cash/money";
import { dayName, formatDay, isAfter, isWorkingDay, londonDate, type ISODate } from "@/cash/time";
import { letter } from "@/cash/drafts";
import type { Terms as CashTerms } from "@/cash/types";
import { formatPerKg } from "@/network/domain/money";
import { evaluate, pickupWindow, surplusKg } from "@/network/domain/surplus";
import type { AssistContext, Interpretation } from "./assistant";
import { privateLeak } from "./assistant";
import type { DeskInputs, Finalized } from "./items";
import { currentEffects, debtAt, FORECAST_THROUGH, marketView, savingPerWeek, SHORT_TERM_DEBTS, TOMATO_SUPPLY, weeksInForecast } from "./local";
import { acceptMessage, collectionMessage, debtMessage, declineMessage, extensionMessage, money, offerMessage, repriceMessage } from "./text";
import type { Impact, Proposal, ProposalAction } from "./types";

type Result = { ok: true; proposal: Proposal; messageNote?: string } | { ok: false; reason: string };

/** Lowest balance this week without and with one set of terms, assuming every other open move goes ahead. */
export function liftOf(input: DeskInputs, terms: CashTerms): Impact {
  const { briefing, report } = input;
  const others = new Map<string, CashTerms>();
  for (const t of briefing.agreedTerms) others.set(t.sourceId, t);
  for (const a of report.liveCases) if (a.feasible) others.set(a.event.sourceId, termsFromEvent(a.event, "preview", "live"));
  for (const s of report.steps) if (!others.has(s.candidate.sourceId)) others.set(s.candidate.sourceId, candidateTerms(s.candidate, s.amountMinor));
  others.delete(terms.sourceId);
  const lowest = (ts: CashTerms[]) => buildForecast(briefing.book, { view: "plan", terms: ts, bankLines: briefing.bankLines }).lowest;
  const before = lowest([...others.values()]);
  const after = lowest([...others.values(), terms]);
  return { date: after.date, beforeMinor: before.closingMinor, afterMinor: after.closingMinor };
}

/** What the assistant is told about an item: facts, the current proposal, allowed actions and limits. */
export function assistContext(input: DeskInputs, f: Finalized): AssistContext {
  const { briefing, now } = input;
  const book = briefing.book;
  const { core, proposal } = f;
  const today = londonDate(now);
  const base = {
    business: book.business.name,
    kind: core.kind,
    itemId: core.id,
    counterparty: core.counterparty,
    today,
    now,
    current: proposal ? { action: proposal.action, summary: proposal.summary, terms: proposal.terms, message: proposal.message?.text } : undefined,
    counteroffer: core.stage === "decision" && core.decision ? { text: core.decision.text, terms: core.decision.terms } : undefined,
  };
  const deciding = core.stage === "decision";
  if (core.kind === "collection" || core.kind === "extension") {
    const cv = briefing.cases.find((c) => c.sourceId === core.id)!;
    const receivable = book.receivables.find((r) => r.id === core.id);
    const payable = book.payables.find((p) => p.id === core.id);
    const action: ProposalAction = core.kind === "collection" ? "ask" : "extend";
    return {
      ...base,
      facts: [
        `${core.id}: ${core.description}`,
        `Outstanding: ${money(cv.outstandingMinor)} of ${money((receivable ?? payable)!.amountMinor)}`,
        receivable ? `Expected to be paid ${formatDay(receivable.expectedDate ?? receivable.dueDate!)}` : `Scheduled to be paid ${formatDay(payable!.scheduledDate)}`,
        ...core.details.map((d) => `${d.label}: ${d.value}`),
      ],
      allowed: deciding ? [action, "accept", "decline"] : [action, "decline"],
      constraints: [
        `Amount between £1 and ${money(cv.outstandingMinor)}.`,
        receivable ? `Date must be a working day after today and before ${formatDay(receivable.expectedDate ?? receivable.dueDate!)}.` : `Date must be a working day after ${formatDay(payable!.scheduledDate)} and no later than ${formatDay(payable!.negotiable?.latestDate ?? payable!.scheduledDate)}.`,
      ],
    };
  }
  if (core.kind === "surplus") {
    const s = input.network.surplus;
    const available = surplusKg(s.state.lot);
    return {
      ...base,
      facts: [`Lot ${s.state.lot.id}: ${available} kg of ripe vine tomatoes, usable until ${s.state.lot.usableUntil}`, `Defra wholesale benchmark ${formatPerKg(s.benchmark.pencePerKg)}`],
      allowed: deciding ? ["confirm", "offer", "decline"] : ["offer", "decline"],
      constraints: ["Quantity must be a whole number of kg the buyer can use.", "Only buyers in the list, before their pickup window closes."],
      buyers: s.ranked
        .filter((e) => e.eligible && !isAfter(now, e.candidate.pickup.to))
        .map((e) => ({ id: e.candidate.id, name: e.candidate.name, maxKg: e.usableKg, pricePerKgPence: e.candidate.pricePerKgPence, pickup: pickupWindow(e.candidate.pickup) })),
    };
  }
  if (core.kind === "group_buy") {
    return { ...base, facts: core.details.map((d) => `${d.label}: ${d.value}`), allowed: ["join", "decline"], constraints: ["The quote is fixed: join as quoted or pass."] };
  }
  if (core.kind === "renegotiation") {
    const m = marketView();
    return {
      ...base,
      facts: [
        `${TOMATO_SUPPLY.product}: standing order of ${TOMATO_SUPPLY.weeklyKg} kg a week from ${core.counterparty} at ${formatPerKg(TOMATO_SUPPLY.pricePerKgPence)}, set ${formatDay(TOMATO_SUPPLY.priceSetOn)}`,
        `Defra wholesale market price: ${m.series.slice(0, 4).map((x) => `${formatPerKg(x.pencePerKg)} on ${formatDay(x.date)}`).join(", ")}`,
        `A new price would apply from the order for the week of ${formatDay(TOMATO_SUPPLY.effectiveFrom)}`,
      ],
      allowed: deciding ? ["reprice", "accept", "decline"] : ["reprice", "decline"],
      constraints: [`price_per_kg_pence must be a whole number below ${TOMATO_SUPPLY.pricePerKgPence}.`, "Leave the start date unchanged."],
    };
  }
  if (core.kind === "debt_extension") {
    const d = SHORT_TERM_DEBTS.find((x) => x.id === core.id)!;
    return {
      ...base,
      facts: [`${d.id}: ${d.description}, ${money(d.amountMinor)} due ${formatDay(d.dueDate)}`, ...d.details.map((x) => `${x.label}: ${x.value}`)],
      allowed: deciding ? ["extend", "accept", "decline"] : ["extend", "decline"],
      constraints: [`date must be a working day after ${formatDay(d.dueDate)} and no later than ${formatDay(d.extension.latestDate)}.`],
    };
  }
  return {
    ...base,
    facts: [`${core.id}: ${core.description}`, `Outstanding: ${core.amount.main}`, ...core.details.map((d) => `${d.label}: ${d.value}`)],
    allowed: ["message", "decline"],
    constraints: ["Only change the wording of the message; don't promise discounts or credits unless the owner asks."],
  };
}

/** Amounts already in a message: an advice rewrite may repeat them but not add new ones. */
const amountsIn = (text = ""): Pence[] => [...text.matchAll(/£\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g)].map((m) => Number(m[1].replace(/,/g, "")) * 100 + Number((m[2] ?? "0").padEnd(2, "0")));

function pickMessage(drafted: string | undefined, template: string, instruction: string, allowed: Pence[]): { text: string; note?: string } {
  if (!drafted?.trim()) return { text: template };
  const leak = privateLeak(drafted, instruction, allowed);
  return leak ? { text: template, note: `I used the standard wording because ${leak}.` } : { text: drafted.trim() };
}

const closeProposal = (version: number, explain: string, summary: string): Proposal => ({ version, action: "decline", summary, explain, approval: "Approved closing this without sending anything." });

/** Build the next version from an interpretation, checked against the same rules as the ledger and the network. */
export function buildRevision(input: DeskInputs, f: Finalized, interp: Interpretation, instruction: string, version: number): Result {
  const { briefing, now } = input;
  const book = briefing.book;
  const { core, proposal: current } = f;
  const today = londonDate(now);
  const deciding = core.stage === "decision";

  if (core.kind === "collection" || core.kind === "extension") {
    const cv = briefing.cases.find((c) => c.sourceId === core.id)!;
    const collection = core.kind === "collection";
    const receivable = book.receivables.find((r) => r.id === core.id);
    const payable = book.payables.find((p) => p.id === core.id);
    const from: ISODate = receivable?.expectedDate ?? payable?.scheduledDate ?? today;
    const outstanding = cv.outstandingMinor;
    const counter = core.decision?.terms;
    if (interp.action === "decline") {
      if (!deciding) return { ok: true, proposal: closeProposal(version, `Understood: I won't ask ${core.short}. Nothing will be sent.`, `Don't ask ${core.short}`) };
      return {
        ok: true,
        proposal: {
          version,
          action: "decline",
          summary: "Decline the counteroffer",
          explain: `I'll decline ${core.short}'s counteroffer and leave ${core.id} due ${formatDay(from)}.`,
          approval: "Approved declining the counteroffer.",
          message: { to: core.counterparty, text: declineMessage(book, core.counterparty, core.id, from, collection ? "collection" : "supplier_extension") },
        },
      };
    }
    if (interp.action === "accept") {
      if (!deciding || !counter?.amountMinor || !counter.effectiveDate) return { ok: false, reason: "There's no counteroffer to accept." };
      return {
        ok: true,
        proposal: {
          version,
          action: "accept",
          summary: `Accept ${core.short}'s ${money(counter.amountMinor)} counteroffer`,
          explain: `I'll accept ${core.short}'s ${money(counter.amountMinor)} for ${dayName(counter.effectiveDate)}.`,
          approval: `Approved accepting ${money(counter.amountMinor)}.`,
          terms: counter,
          message: { to: core.counterparty, text: acceptMessage(book, core.counterparty, core.id, counter.amountMinor, counter.effectiveDate) },
          impact: liftOf(input, { caseId: core.caseId!, sourceId: core.id, kind: core.cashKind!, amountMinor: counter.amountMinor, effectiveDate: counter.effectiveDate, basis: "preview", label: "revision" }),
        },
      };
    }
    const amountMinor = interp.terms.amountMinor ?? current?.terms?.amountMinor ?? counter?.amountMinor;
    const effectiveDate = interp.terms.effectiveDate ?? current?.terms?.effectiveDate ?? counter?.effectiveDate;
    if (!amountMinor || !effectiveDate) return { ok: false, reason: "I need both an amount and a date." };
    if (amountMinor <= 0) return { ok: false, reason: "The amount has to be more than £0." };
    const check = checkDealEvent(
      { eventId: "desk-check", caseId: core.caseId!, sourceId: core.id, kind: core.cashKind!, status: "proposed", amountMinor, effectiveDate, recordedAt: now, evidence: "check" },
      { book, bankLines: briefing.bankLines, existing: briefing.events },
    );
    if (!check.ok) return { ok: false, reason: friendly(check.error, core.id, outstanding) };
    const terms: CashTerms = { caseId: core.caseId!, sourceId: core.id, kind: core.cashKind!, amountMinor, effectiveDate, basis: "preview", label: "revision" };
    const impact = liftOf(input, terms);
    const remaining = outstanding - amountMinor;
    if (collection) {
      const buyer = findBuyer(book, receivable!.counterpartyId)!;
      const route = routeForDate(buyer, effectiveDate, now);
      if (!route) return { ok: false, reason: `${core.short} has no way left to pay by ${formatDay(effectiveDate)}: their payment run cutoff has passed and they don't pay by link.` };
      const template = collectionMessage(book, core.counterparty, { sourceId: core.id, amountMinor, date: effectiveDate, outstandingMinor: outstanding, dueDate: from, route: route.route });
      const message = pickMessage(interp.message, template, instruction, [amountMinor, remaining, outstanding, receivable!.amountMinor]);
      const instead = deciding && counter?.amountMinor ? ` instead of their ${money(counter.amountMinor)}` : "";
      return {
        ok: true,
        messageNote: message.note,
        proposal: {
          version,
          action: "ask",
          summary: route.route === "payment_run" ? `Ask for ${money(amountMinor)} in ${dayName(effectiveDate)}'s payment run` : `Send a ${money(amountMinor)} payment link for ${dayName(effectiveDate)}`,
          explain:
            (deciding ? `I'll go back to ${core.short} asking for ${money(amountMinor)} on ${dayName(effectiveDate)}${instead}` : `I've changed the request to ${money(amountMinor)} for ${dayName(effectiveDate)}`) +
            (remaining > 0 ? `, with the remaining ${money(remaining)} expected ${dayName(from)}.` : "."),
          approval: `Approved the ${money(amountMinor)} request.`,
          terms: { amountMinor, effectiveDate },
          message: { to: core.counterparty, text: message.text },
          impact,
        },
      };
    }
    const fee = payable?.negotiable && effectiveDate > payable.dueDate ? applyBps(amountMinor, payable.negotiable.lateFeeBps) : 0;
    const template = extensionMessage(book, core.counterparty, { sourceId: core.id, amountMinor, from, to: effectiveDate, outstandingMinor: outstanding });
    const message = pickMessage(interp.message, template, instruction, [amountMinor, remaining, outstanding, payable!.amountMinor, fee].filter((x) => x > 0));
    return {
      ok: true,
      messageNote: message.note,
      proposal: {
        version,
        action: "extend",
        summary: `Move ${money(amountMinor)} to ${formatDay(effectiveDate)}${fee ? ` (${money(fee)} fee)` : ""}`,
        explain: `I've changed it to moving ${money(amountMinor)} of ${core.id} to ${dayName(effectiveDate)} ${formatDay(effectiveDate).split(" ").slice(1).join(" ")}${remaining > 0 ? `; the other ${money(remaining)} is still paid ${dayName(from)}` : ""}${fee ? `. That costs a ${money(fee)} late fee` : ""}.`,
        approval: `Approved moving ${money(amountMinor)} of ${core.id} to ${dayName(effectiveDate)}.`,
        terms: { amountMinor, effectiveDate },
        message: { to: core.counterparty, text: message.text },
        impact,
      },
    };
  }

  if (core.kind === "surplus") {
    const s = input.network.surplus;
    if (interp.action === "decline") return { ok: true, proposal: closeProposal(version, deciding ? "Understood: I'll cancel the sale and release the stock." : "Understood: I won't sell this lot.", deciding ? "Cancel the sale" : "Don't sell this lot") };
    if (interp.action === "confirm") {
      if (!deciding) return { ok: false, reason: "The buyer hasn't confirmed yet." };
      return { ok: true, proposal: { version, action: "confirm", summary: "Confirm the sale", explain: `I'll confirm the sale to ${core.counterparty}.`, approval: "Approved the sale.", terms: current?.terms } };
    }
    const buyerId = interp.terms.buyerId ?? current?.terms?.buyerId ?? s.state.match?.candidateId;
    const buyer = s.state.candidates.find((c) => c.id === buyerId);
    if (!buyer) return { ok: false, reason: "I don't know that buyer." };
    const ev = evaluate(s.state.lot, buyer, surplusKg(s.state.lot));
    if (!ev.eligible) return { ok: false, reason: `${buyer.name} can't take this lot: ${ev.reasons.join(" ")}` };
    if (isAfter(now, buyer.pickup.to)) return { ok: false, reason: `${buyer.name}'s pickup window has closed.` };
    const quantityKg = interp.terms.quantityKg ?? Math.min(current?.terms?.quantityKg ?? ev.usableKg, ev.usableKg);
    if (!Number.isSafeInteger(quantityKg) || quantityKg < 1 || quantityKg > ev.usableKg) return { ok: false, reason: `${buyer.name} can take between 1 and ${ev.usableKg} kg.` };
    const pricePerKgPence = interp.terms.pricePerKgPence ?? buyer.pricePerKgPence;
    if (!Number.isSafeInteger(pricePerKgPence) || pricePerKgPence < 1) return { ok: false, reason: "The price has to be at least 1p per kg." };
    const proceeds = quantityKg * pricePerKgPence;
    const window = pickupWindow(buyer.pickup);
    const short = buyer.name.replace(/ (Pizza|Co\.)$/, "");
    const template = offerMessage(book, short, { quantityKg, lotId: s.state.lot.id, use: buyer.needs.use, pricePerKgPence, pickup: window, payment: buyer.payment.label });
    const message = pickMessage(interp.message, template, instruction, [pricePerKgPence, proceeds]);
    return {
      ok: true,
      messageNote: message.note,
      proposal: {
        version,
        action: "offer",
        summary: `Sell ${quantityKg} kg to ${buyer.name} for ${money(proceeds)}`,
        explain: `I've changed the offer to ${quantityKg} kg for ${buyer.name} at ${formatPerKg(pricePerKgPence)} (${money(proceeds)}), collecting ${window}.`,
        approval: `Approved the offer to ${buyer.name}.`,
        terms: { buyerId: buyer.id, quantityKg, pricePerKgPence },
        message: { to: buyer.name, text: message.text },
        impactNote: `+${money(proceeds)} ${buyer.payment.days ? `within ${buyer.payment.days} days` : "on collection"}`,
      },
    };
  }

  if (core.kind === "renegotiation") {
    const sup = TOMATO_SUPPLY;
    const counter = core.decision?.terms?.pricePerKgPence;
    const to = core.counterparty;
    const week = `the week of ${formatDay(sup.effectiveFrom)}`;
    const saves = (price: Pence) => `Saves ${money(savingPerWeek(price))} a week: ${money(savingPerWeek(price) * weeksInForecast())} by ${formatDay(FORECAST_THROUGH)}`;
    if (interp.action === "decline") {
      if (!deciding) return { ok: true, proposal: closeProposal(version, `Understood: I won't ask ${core.short} for a new price.`, "Keep the current price") };
      return {
        ok: true,
        proposal: { version, action: "decline", summary: "Decline the counteroffer", explain: `I'll decline ${core.short}'s ${formatPerKg(counter ?? sup.pricePerKgPence)} and keep ${formatPerKg(sup.pricePerKgPence)} for now.`, approval: "Approved declining the counteroffer.", message: { to, text: letter(book, to, "Thanks for coming back to us. We'll stay on our current price for now and look at it again in the new year.") } },
      };
    }
    if (interp.action === "accept") {
      if (!deciding || !counter) return { ok: false, reason: "There's no counteroffer to accept." };
      return {
        ok: true,
        proposal: { version, action: "accept", summary: `Accept ${formatPerKg(counter)} from ${formatDay(sup.effectiveFrom)}`, explain: `I'll accept ${core.short}'s ${formatPerKg(counter)}.`, approval: `Approved accepting ${formatPerKg(counter)}.`, terms: core.decision!.terms, message: { to, text: letter(book, to, `Thanks, ${formatPerKg(counter)} from our order for ${week} works for us.`) }, impactNote: saves(counter) },
      };
    }
    const price = interp.terms.pricePerKgPence;
    if (!price || !Number.isSafeInteger(price) || price < 1) return { ok: false, reason: "Tell me the price per kg to ask for." };
    if (price >= sup.pricePerKgPence) return { ok: false, reason: `That isn't lower than the ${formatPerKg(sup.pricePerKgPence)} you pay now.` };
    const m = marketView();
    const template = repriceMessage(book, to, { market: m.latest, marketDate: m.date, current: sup.pricePerKgPence, ask: price, weeklyKg: sup.weeklyKg, from: sup.effectiveFrom });
    const message = pickMessage(interp.message, template, instruction, [price, m.latest, sup.pricePerKgPence]);
    return {
      ok: true,
      messageNote: message.note,
      proposal: {
        version,
        action: "reprice",
        summary: `Ask for ${formatPerKg(price)} from ${formatDay(sup.effectiveFrom)}, saving ${money(savingPerWeek(price))} a week`,
        explain: deciding && counter ? `I'll go back to ${core.short} asking for ${formatPerKg(price)} instead of their ${formatPerKg(counter)}.` : `I've changed the ask to ${formatPerKg(price)} from ${week}: that saves ${money(savingPerWeek(price))} a week.`,
        approval: `Approved asking ${core.short} for ${formatPerKg(price)}.`,
        terms: { pricePerKgPence: price, effectiveDate: sup.effectiveFrom },
        message: { to, text: message.text },
        impactNote: saves(price),
      },
    };
  }

  if (core.kind === "debt_extension") {
    const d = SHORT_TERM_DEBTS.find((x) => x.id === core.id)!;
    const counter = core.decision?.terms?.effectiveDate;
    const minimum = book.minimumBalanceMinor;
    const effects = currentEffects(input.events);
    if (interp.action === "decline") {
      if (!deciding) return { ok: true, proposal: closeProposal(version, `Understood: I won't ask ${d.lenderShort}. The repayment goes out on ${formatDay(d.dueDate)}.`, "Pay on the due date") };
      return { ok: true, proposal: { version, action: "decline", summary: "Decline the counteroffer", explain: `I'll decline ${d.lenderShort}'s offer and pay on ${formatDay(d.dueDate)} as agreed.`, approval: "Approved declining the counteroffer.", message: { to: d.lender, text: letter(book, d.lender, `Thanks for coming back to us. We'll pay the repayment on ${formatDay(d.dueDate)} as agreed.`) } } };
    }
    const date = interp.action === "accept" ? counter : interp.terms.effectiveDate;
    if (!date) return { ok: false, reason: interp.action === "accept" ? "There's no counteroffer to accept." : "Tell me the new date." };
    if (!isWorkingDay(date)) return { ok: false, reason: "That date isn't a bank working day." };
    if (date <= d.dueDate) return { ok: false, reason: `The new date has to be after ${formatDay(d.dueDate)}.` };
    if (date > d.extension.latestDate) return { ok: false, reason: `${d.lenderShort} allows ${formatDay(d.extension.latestDate)} at the latest.` };
    const before = debtAt(d, briefing, effects, d.dueDate);
    const after = debtAt(d, briefing, effects, date);
    const fee = d.extension.feeMinor;
    const template = debtMessage(book, d.lender, { id: d.id, description: d.description, amountMinor: d.amountMinor, from: d.dueDate, to: date, feeMinor: fee });
    const message = interp.action === "accept" ? { text: letter(book, d.lender, `Thanks, ${formatDay(date)} works for us, with the ${money(fee)} change fee.`) } : pickMessage(interp.message, template, instruction, [d.amountMinor, fee]);
    return {
      ok: true,
      messageNote: "note" in message ? message.note : undefined,
      proposal: {
        version,
        action: interp.action === "accept" ? "accept" : "extend",
        summary: `Move the repayment to ${formatDay(date)} (${money(fee)} fee)`,
        explain: `${interp.action === "accept" ? `I'll accept ${d.lenderShort}'s offer of ${formatDay(date)}.` : `I've changed the request to ${dayName(date)} ${formatDay(date).split(" ").slice(1).join(" ")}.`}${after.lowMinor < minimum ? ` That still leaves ${formatDay(after.lowDate)} ${money(minimum - after.lowMinor)} below your buffer.` : " Every day stays above your buffer."}`,
        approval: `Approved moving the repayment to ${formatDay(date)}.`,
        terms: { effectiveDate: date, amountMinor: d.amountMinor },
        message: { to: d.lender, text: message.text },
        impact: { date: after.lowDate, beforeMinor: before.lowMinor, afterMinor: after.lowMinor },
      },
    };
  }

  if (core.kind === "group_buy") {
    if (interp.action === "decline") return { ok: true, proposal: closeProposal(version, "Understood: I'll pass on this group buy. Nothing will be sent.", "Pass on the group buy") };
    if (!current) return { ok: false, reason: "There's nothing to join right now." };
    return { ok: true, proposal: { ...current, version } };
  }

  if (interp.action === "decline") return { ok: true, proposal: closeProposal(version, `Understood: I won't send anything to ${core.short}.`, "Don't send anything") };
  if (!current?.message || !interp.message?.trim()) return { ok: false, reason: interp.clarification ?? "I couldn't rewrite the message." };
  const leak = privateLeak(interp.message, instruction, [...amountsIn(current.message.text), ...amountsIn(core.amount.main)]);
  if (leak) return { ok: false, reason: `I didn't use that draft because ${leak}. Try rephrasing what you want changed.` };
  return {
    ok: true,
    proposal: { ...current, version, explain: interp.summary || `I've rewritten the message to ${core.short}.`, message: { to: current.message.to, text: interp.message.trim() } },
  };
}

/** Ledger rejections in the owner's words. */
function friendly(error: string, sourceId: string, outstanding: Pence): string {
  if (error.includes("exceeds the outstanding")) return `That's more than the ${money(outstanding)} outstanding on ${sourceId}.`;
  if (error.includes("not a bank working day")) return "That date isn't a bank working day.";
  if (error.includes("must land before")) return `An early payment has to land before ${sourceId} is due anyway.`;
  if (error.includes("after its scheduled date")) return `The new date has to be after ${sourceId}'s current payment date.`;
  if (error.includes("at the latest")) return error.replace(/(\d{4}-\d{2}-\d{2})/, (d) => formatDay(d));
  if (error.includes("before the books date")) return "That date is in the past.";
  return error;
}
