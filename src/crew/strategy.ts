import type { Briefing } from "@/cash/briefing";
import { formatGBP } from "@/cash/money";
import { addDays, formatDay, isAfter, type Instant } from "@/cash/time";
import type { NetworkSnapshot } from "@/network/server/service";
import type { AgentDecision, AgentLogEntry, NegotiationResult } from "./negotiator";

export type Sector = "assets" | "liabilities";
export type Category = "receivables" | "inventory" | "urgent" | "extensions" | "warnings";

export const CATEGORY_LABEL: Record<Category, string> = {
  receivables: "Accounts receivable",
  inventory: "Inventory",
  urgent: "Urgent payments",
  extensions: "Extend what you owe",
  warnings: "Cash warnings",
};

/** A strategy the agents propose for a new item. Approving it lets the agents carry it out. */
export interface StrategyItem {
  id: string;
  sector: Sector;
  category: Category;
  title: string;
  context: string;
  reason: string;
  approveLabel: string;
  deadline?: Instant;
  impact?: { beforeMinor: number; afterMinor: number };
  draft?: string;
  /** Approving a warning approves the moves that fix it. */
  approves?: string[];
}

/** What came back after the agents acted. Approve it, or deny with a note telling the agents what to do. */
export interface ResultItem {
  id: string;
  sector: Sector;
  category: Category;
  counterparty: string;
  outcome: string;
  reply?: string;
  assessment: string;
  approveId?: string;
  approveLabel?: string;
  /** Where a denial goes: a negotiation case or a workflow. */
  denyTarget?: string;
}

type Workflows = Pick<NetworkSnapshot, "surplus" | "groupBuy" | "iou">;

export function buildStrategy(input: {
  briefing: Briefing;
  decisions: AgentDecision[];
  results: NegotiationResult[];
  workflows: Workflows;
  log: AgentLogEntry[];
}): { items: StrategyItem[]; results: ResultItem[] } {
  const { briefing, decisions, workflows: w } = input;
  const done = new Set(input.log.map((e) => e.ref).filter(Boolean));
  const items: StrategyItem[] = [];
  const results: ResultItem[] = [];

  // Negotiations the agents want to open: money in → receivables, money out → extensions.
  for (const d of decisions) {
    if (d.kind !== "send" && d.kind !== "draft") continue;
    items.push({
      id: d.id,
      sector: d.direction === "out" ? "liabilities" : "assets",
      category: d.direction === "out" ? "extensions" : "receivables",
      title: d.title,
      context: d.context ?? d.counterparty,
      reason: d.reason,
      approveLabel: d.kind === "draft" ? "Approve, I sent it" : "Approve",
      deadline: d.deadline,
      impact: d.impact,
      draft: d.kind === "draft" ? d.draft : undefined,
    });
  }

  // Chasing and terms reviews for late or risky customers.
  for (const r of briefing.recommendations.filter((x) => x.role === "advisory")) {
    const id = `ack:${r.sourceId}`;
    if (done.has(id) || isAfter(briefing.now, r.actBy)) continue;
    const terms = r.title.startsWith("Review terms");
    items.push({
      id,
      sector: "assets",
      category: "receivables",
      title: terms ? `Renegotiate ${r.counterparty}'s terms` : r.shortTitle,
      context: r.evidence.find((e) => e.label === "Payment history")?.detail ?? r.counterparty,
      reason: r.reason,
      approveLabel: terms ? "Approve, send the new terms" : "Approve, send the chase",
      deadline: r.actBy,
      draft: `Hi ${r.counterparty}, ${r.ask}`,
    });
  }

  // Inventory: offload near-expiry stock to the network, refill through the group buy, lend spare stock.
  const fx = w.surplus.featured;
  const best = w.surplus.ranked[0]?.candidate;
  const match = w.surplus.state.match;
  if (best && (!match || match.status === "cancelled")) {
    items.push({
      id: `wf:surplus:offer:${best.id}`,
      sector: "assets",
      category: "inventory",
      title: `Sell ${fx.title} before it spoils`,
      context: `${fx.availableKg} kg usable until ${formatDay(w.surplus.state.lot.usableUntil.slice(0, 10))}`,
      reason: `${best.name} needs ${best.quantityKg} kg at ${fx.pricePerKg} (${fx.benchmark.diffPct}% vs the Defra price): ${formatGBP(fx.proceedsPence)} in instead of waste. Pickup ${fx.pickup}.`,
      approveLabel: "Approve offer",
    });
  }
  const gb = w.groupBuy;
  const me = gb.parties.find((p) => p.owner);
  if (me && !gb.state.order && (me.status !== "joined" || !me.accepted)) {
    items.push({
      id: me.status !== "joined" ? `wf:group-buy:join:${me.id}` : `wf:group-buy:accept:${me.id}`,
      sector: "assets",
      category: "inventory",
      title: `Refill ${gb.state.product}: join the group buy`,
      context: `${gb.totalCases} of ${gb.state.tier.minCases} cases pooled · quote expires ${formatDay(gb.state.quoteExpires.slice(0, 10))}`,
      reason: `${me.cases} cases at ${formatGBP(gb.state.tier.unitPence)} instead of ${formatGBP(gb.state.soloUnitPence)} saves ${formatGBP((gb.state.soloUnitPence - gb.state.tier.unitPence) * me.cases)}.`,
      approveLabel: me.status !== "joined" ? `Approve, join with ${me.cases} cases` : "Approve terms",
      deadline: gb.state.quoteExpires,
    });
  }
  const loan = w.iou.state.ious[0];
  if (loan?.status === "requested") {
    items.push({
      id: `wf:iou:accept:${loan.id}`,
      sector: "assets",
      category: "inventory",
      title: `Lend ${loan.quantity} ${w.iou.state.spec.description} to ${loan.borrower.name}`,
      context: `You can spare ${w.iou.available} after your own demand`,
      reason: `${loan.reason.replace(/\.+$/, "")}. Returned by ${formatDay(loan.dueAt.slice(0, 10))}; stock, not cash.`,
      approveLabel: "Approve loan",
      deadline: loan.dueAt,
    });
  }

  // Liabilities: what must go out in the next two days, and warnings where cash won't cover it.
  const soon = addDays(briefing.now.slice(0, 10), 2);
  for (const p of briefing.payables.filter((x) => x.outstandingMinor > 0 && x.scheduledDate <= soon && !x.movedNote)) {
    const id = `ack:pay:${p.id}`;
    if (done.has(id)) continue;
    items.push({
      id,
      sector: "liabilities",
      category: "urgent",
      title: `Pay ${p.counterparty} ${formatGBP(p.outstandingMinor)} on ${formatDay(p.scheduledDate)}`,
      context: `${p.id} · ${p.description}`,
      reason: p.notes.length ? p.notes.join(" · ") : "Due on its contractual date.",
      approveLabel: "Approve payment",
    });
  }
  const low = briefing.forecasts.agreed.lowest;
  if (low.closingMinor < briefing.book.minimumBalanceMinor) {
    const day = briefing.forecasts.agreed.days.find((d) => d.date === low.date);
    const atRisk = (day?.lines ?? []).filter((l) => l.direction === "out").map((l) => `${l.counterpartyName} ${l.sourceId} ${formatGBP(Math.abs(l.amountMinor))}`);
    const fixes = items.filter((i) => i.id.startsWith("send:") || i.id.startsWith("draft:")).map((i) => i.id);
    items.push({
      id: `warn:${low.date}`,
      sector: "liabilities",
      category: "warnings",
      title: `Not enough cash on ${formatDay(low.date)}: ${formatGBP(briefing.book.minimumBalanceMinor - low.closingMinor)} short`,
      context: atRisk.length ? `At risk: ${atRisk.join(" · ")}` : `Closes at ${formatGBP(low.closingMinor)}`,
      reason: fixes.length ? `Your agents can cover it with ${fixes.length} move${fixes.length === 1 ? "" : "s"}. Approve to let them negotiate.` : "Your agents are waiting on replies; nothing else covers it yet.",
      approveLabel: fixes.length ? `Approve the fix (${fixes.length})` : "Understood",
      approves: fixes,
    });
  }

  // Results: replies to negotiations, and workflow outcomes.
  for (const r of input.results) {
    results.push({
      id: r.id,
      sector: r.direction === "out" ? "liabilities" : "assets",
      category: r.direction === "out" ? "extensions" : "receivables",
      counterparty: r.counterparty,
      outcome: r.outcome,
      reply: r.reply || undefined,
      assessment: r.assessment,
      approveId: r.options.find((o) => o.primary)?.id,
      approveLabel: r.options.find((o) => o.primary)?.label,
      denyTarget: r.status === "countered" || r.status === "declined" ? `case:${r.caseId}` : undefined,
    });
  }
  if (match && match.status !== "cancelled") {
    const buyer = w.surplus.ranked.find((r) => r.candidate.id === match.candidateId)?.candidate.name ?? "the buyer";
    results.push({
      id: `result:surplus:${match.status}`,
      sector: "assets",
      category: "inventory",
      counterparty: buyer,
      outcome: { offered: "Offer sent, waiting for the buyer", buyer_confirmed: "Buyer confirmed", confirmed: "Sale confirmed", collected: "Collected", cancelled: "Cancelled" }[match.status],
      assessment: `${match.quantityKg} kg at ${formatGBP(match.pricePerKgPence)}/kg = ${formatGBP(match.quantityKg * match.pricePerKgPence)} in.`,
      approveId: match.status === "buyer_confirmed" ? "wf:surplus:owner-confirm" : match.status === "confirmed" ? "wf:surplus:collect" : undefined,
      approveLabel: match.status === "buyer_confirmed" ? "Approve sale" : match.status === "confirmed" ? "Mark collected" : undefined,
      denyTarget: match.status === "collected" ? undefined : "surplus",
    });
  }
  if (me?.accepted && !gb.state.order) {
    results.push({
      id: "result:group-buy",
      sector: "assets",
      category: "inventory",
      counterparty: gb.state.supplier,
      outcome: gb.actionable.ok ? "Ready to order" : `${gb.stillNeeded} cases to go`,
      assessment: gb.actionable.reason,
      approveId: gb.actionable.ok ? "wf:group-buy:place-order" : undefined,
      approveLabel: gb.actionable.ok ? "Approve order" : undefined,
    });
  }
  if (loan && loan.status !== "requested") {
    results.push({
      id: `result:iou:${loan.status}`,
      sector: "assets",
      category: "inventory",
      counterparty: loan.borrower.name,
      outcome: w.iou.rows.find((r) => r.id === loan.id)?.status.label ?? loan.status,
      assessment: `${loan.quantity} ${w.iou.state.spec.description}, due back ${formatDay(loan.dueAt.slice(0, 10))}.`,
      approveId: loan.status === "accepted" ? `wf:iou:handover:${loan.id}` : loan.status === "handed_over" ? `wf:iou:return:${loan.id}` : undefined,
      approveLabel: loan.status === "accepted" ? "Mark handed over" : loan.status === "handed_over" ? "Mark returned" : undefined,
    });
  }
  for (const e of input.log.filter((x) => x.ref?.startsWith("ack:"))) {
    results.push({
      id: `result:${e.ref}`,
      sector: e.ref!.startsWith("ack:pay:") ? "liabilities" : "assets",
      category: e.ref!.startsWith("ack:pay:") ? "urgent" : "receivables",
      counterparty: e.counterparty ?? "",
      outcome: e.ref!.startsWith("ack:pay:") ? "Payment approved" : "Sent, waiting for a reply",
      assessment: e.text,
    });
  }
  return { items, results };
}
