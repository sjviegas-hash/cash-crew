import type { Briefing, Recommendation } from "@/cash/briefing";
import { formatGBP } from "@/cash/money";
import { formatDay, isAfter, type Instant } from "@/cash/time";
import type { NetworkSnapshot } from "@/network/server/service";
import { membershipOf } from "./registry";

/**
 * The negotiator agent: negotiates for the owner inside a mandate taken from the cash plan.
 * It never invents amounts; floors and asks come from the cash engine. Deterministic and explainable.
 */
interface ProposalBase {
  /** Stable id: approving twice is harmless. */
  id: string;
  /** Money in = a customer pays us; money out = we pay a supplier. */
  direction?: "in" | "out";
  /** One line of context: who owes whom, which document, when it is due. */
  context?: string;
  title: string;
  counterparty: string;
  reason: string;
  deadline?: Instant;
  /** Lowest balance before → after, from the cash engine. */
  impact?: { beforeMinor: number; afterMinor: number };
}
export type AgentDecision =
  | (ProposalBase & { kind: "send"; caseId: string; body: Record<string, unknown> })
  | (ProposalBase & { kind: "accept"; caseId: string; body: Record<string, unknown> })
  | (ProposalBase & { kind: "draft"; caseId?: string; sourceId: string; recId: string; draft: string; event: Record<string, unknown> })
  | (ProposalBase & { kind: "escalate"; caseId?: string });

export interface AgentLogEntry {
  at: Instant;
  /** The proposal or result this entry carried out. */
  ref?: string;
  kind: AgentDecision["kind"];
  counterparty?: string;
  text: string;
}

type Cases = NetworkSnapshot["cases"];

/** Direction and a who-owes-whom line, straight from the books. */
function money(briefing: Briefing, r: Recommendation): { direction: "in" | "out"; context: string } {
  const inv = briefing.receivables.find((x) => x.id === r.sourceId);
  if (inv) {
    return { direction: "in", context: `${r.counterparty} owes you ${formatGBP(inv.outstandingMinor)} on ${inv.id}${inv.expectedDate ? `, expected ${formatDay(inv.expectedDate)}` : ""}` };
  }
  const bill = briefing.payables.find((x) => x.id === r.sourceId);
  return { direction: "out", context: bill ? `You owe ${r.counterparty} ${formatGBP(bill.outstandingMinor)} on ${bill.id}, due ${formatDay(bill.dueDate)}` : r.counterparty };
}

/** Only the deal-event fields: the ledger rejects anything else. */
function eventFields(r: Recommendation): Record<string, unknown> {
  const e = r.primaryEvent!;
  return { caseId: e.caseId, sourceId: e.sourceId, kind: e.kind, status: e.status, amountMinor: e.amountMinor, effectiveDate: e.effectiveDate, evidence: e.evidence };
}

export function planNegotiations(input: { briefing: Briefing; cases: Cases; standalone: boolean }): AgentDecision[] {
  const { briefing, cases, standalone } = input;
  const now = briefing.now;
  const decisions: AgentDecision[] = [];
  const recs = briefing.recommendations.filter((r) => !isAfter(now, r.actBy));
  const steps = recs.filter((r) => r.role === "primary");
  const member = (r: Recommendation) => {
    const id = briefing.book.buyers.concat().find((b) => b.name === r.counterparty)?.id ?? briefing.book.suppliers.find((s) => s.name === r.counterparty)?.id ?? "";
    return membershipOf(id, standalone) === "member";
  };

  for (const r of steps) {
    const conv = cases.find((c) => c.caseId === r.caseId);
    const floor = r.minimumToKeepBufferMinor;
    if (conv && member(r) && conv.state.status === "draft") {
      decisions.push({
        kind: "send",
        ...money(briefing, r),
        id: `send:${conv.caseId}:${r.amountMinor}`,
        title: r.shortTitle,
        deadline: r.actBy,
        impact: { beforeMinor: r.impact.beforeMinor, afterMinor: r.impact.afterMinor },
        caseId: conv.caseId,
        counterparty: r.counterparty,
        body: { action: "propose", caseId: conv.caseId, amountMinor: r.amountMinor, effectiveDate: r.primaryEvent?.effectiveDate, message: conv.proposalText },
        reason: `The plan needs ${formatGBP(r.amountMinor)} from ${r.counterparty} by ${formatDay(r.primaryEvent!.effectiveDate)}${floor !== undefined ? `; it will accept down to ${formatGBP(floor)}` : ""}. ${r.actByLabel}.`,
      });
    } else if (!conv || !member(r)) {
      if (briefing.cases.find((c) => c.caseId === r.caseId)?.status !== "not_started") continue;
      decisions.push({
        kind: "draft",
        ...money(briefing, r),
        id: `draft:${r.caseId}:${r.amountMinor}`,
        title: r.shortTitle,
        deadline: r.actBy,
        impact: { beforeMinor: r.impact.beforeMinor, afterMinor: r.impact.afterMinor },
        event: eventFields(r),
        caseId: r.caseId,
        counterparty: r.counterparty,
        sourceId: r.sourceId,
        recId: r.id,
        reason: `${r.counterparty} isn't on Cash Crew, so the agent drafted the ask for you to send before ${formatDay(r.actBy.slice(0, 10))}.`,
        draft: `Hi ${r.counterparty}, ${r.ask} Thank you!`,
      });
    }
  }

  for (const r of recs.filter((x) => x.role === "live")) {
    const conv = cases.find((c) => c.caseId === r.caseId);
    const countered = r.primaryEvent?.status === "agreed";
    if (!countered) continue;
    const short = r.reason.includes("still leaves");
    const cover = steps.find((s) => s.caseId !== r.caseId);
    const accept = { kind: "accept" as const, id: `accept:${r.caseId}:${r.amountMinor}`, title: `Accept ${r.counterparty}'s ${formatGBP(r.amountMinor)} offer`, deadline: r.actBy, impact: { beforeMinor: r.impact.beforeMinor, afterMinor: r.impact.afterMinor } };
    if (!short) {
      decisions.push({ ...accept, caseId: r.caseId!, counterparty: r.counterparty, body: { action: "accept", caseId: r.caseId }, reason: `It keeps every day above your buffer.` });
    } else if (cover) {
      decisions.push({
        ...accept,
        caseId: r.caseId!,
        counterparty: r.counterparty,
        body: { action: "accept", caseId: r.caseId },
        reason: `${r.counterparty}'s ${formatGBP(r.amountMinor)} is below the floor, but every pound helps and ${cover.counterparty} can cover the rest (${cover.shortTitle.toLowerCase()}).`,
      });
    } else {
      decisions.push({ kind: "escalate", id: `escalate:${r.caseId}`, title: `${r.counterparty} offered ${formatGBP(r.amountMinor)}: your call`, caseId: r.caseId, counterparty: r.counterparty, reason: `It leaves a gap nothing else covers.` });
    }
    if (!conv) decisions.pop();
  }

  for (const c of cases) {
    if (c.state.status === "proposed" && c.actBy.state === "closed" && !c.state.agreement) {
      decisions.push({ kind: "escalate", id: `escalate:${c.caseId}:cutoff`, title: `${c.counterparty.name} didn't reply before the cutoff`, caseId: c.caseId, counterparty: c.counterparty.name, reason: c.nextAction });
    }
    if (c.state.status === "needs_info") {
      decisions.push({ kind: "escalate", id: `escalate:${c.caseId}:info`, title: `${c.counterparty.name} needs something from you`, caseId: c.caseId, counterparty: c.counterparty.name, reason: c.nextAction });
    }
  }
  return decisions;
}

export interface ResultOption {
  id: string;
  label: string;
  primary?: boolean;
}

export interface NegotiationResult {
  id: string;
  direction: "in" | "out";
  caseId: string;
  counterparty: string;
  status: "countered" | "agreed" | "declined" | "needs_info";
  reply: string;
  outcome: string;
  assessment: string;
  options: ResultOption[];
}

/** What the crew answered, with the agent's read and the owner's choices: approve, ask for more, or decline. */
export function negotiationResults(input: { briefing: Briefing; cases: Cases }): NegotiationResult[] {
  const { briefing, cases } = input;
  const min = briefing.book.minimumBalanceMinor;
  const out: NegotiationResult[] = [];
  for (const c of cases) {
    const s = c.state;
    if (!["countered", "agreed", "declined", "needs_info"].includes(s.status)) continue;
    const reply = [...s.thread].reverse().find((t) => t.author === "counterparty")?.text ?? "";
    const asked = s.proposal?.amountMinor ?? c.ask.amountMinor;
    const base = { caseId: c.caseId, counterparty: c.counterparty.name, reply, direction: (c.kind === "collection" ? "in" : "out") as "in" | "out" };
    if (s.status === "countered" && s.counter) {
      const offer = s.counter.amountMinor;
      const live = briefing.recommendations.find((r) => r.role === "live" && r.caseId === c.caseId);
      const gap = live ? Math.max(0, min - live.impact.afterMinor) : 0;
      const floor = Math.min(asked, offer + gap);
      out.push({
        ...base,
        id: `result:${c.caseId}:${offer}`,
        status: "countered",
        outcome: `Offered ${formatGBP(offer)} for ${formatDay(s.counter.effectiveDate)} instead of ${formatGBP(asked)}`,
        assessment: gap
          ? `Accepting leaves ${formatGBP(gap)} below your buffer. Asking for ${formatGBP(floor)} would close it; otherwise the agents cover the rest elsewhere.`
          : "Accepting keeps every day above your buffer.",
        options: [
          { id: `accept:${c.caseId}:${offer}`, label: `Approve ${formatGBP(offer)}`, primary: true },
          ...(floor > offer ? [{ id: `more:${c.caseId}:${floor}:${s.counter.effectiveDate}`, label: `Ask for ${formatGBP(floor)}` }] : []),
          { id: `decline:${c.caseId}`, label: "Decline" },
        ],
      });
    } else if (s.status === "agreed" && s.agreement) {
      out.push({ ...base, id: `result:${c.caseId}:agreed`, status: "agreed", outcome: `Agreed: ${formatGBP(s.agreement.amountMinor)} for ${formatDay(s.agreement.effectiveDate)}`, assessment: "Now in your cash forecast.", options: [] });
    } else if (s.status === "declined") {
      out.push({
        ...base,
        id: `result:${c.caseId}:declined`,
        status: "declined",
        outcome: "Declined",
        assessment: "The agents will look for another way to cover the gap.",
        options: [{ id: `more:${c.caseId}:${asked}:${c.ask.effectiveDate}`, label: `Ask again for ${formatGBP(asked)}` }],
      });
    } else {
      out.push({ ...base, id: `result:${c.caseId}:info`, status: "needs_info", outcome: "Needs something from you", assessment: c.nextAction, options: [] });
    }
  }
  return out;
}
