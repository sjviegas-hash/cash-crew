import { dealEventStore, loadBriefing, recordDealEvent } from "@/cash/server/service";
import { eventStore } from "@/cash/server/store";
import { isAfter } from "@/cash/time";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { importLedgerEvents } from "@/network/domain/negotiation";
import { buildSnapshot, negotiationAction } from "@/network/server/service";
import { getStore } from "@/network/server/store";
import { planNegotiations, type AgentLogEntry } from "./negotiator";
import { runAgentNegotiation } from "@/cash/server/agents";
import { withNetworkStore } from "./network-state";

export const agentLog = eventStore<AgentLogEntry>("agent-log");
/** Load both engines on one clock and one history, as the crew home does. */
export async function networkState(origin: string, at?: string, mode?: string) {
  const briefing = await loadBriefing(at);
  const store = getStore();
  store.clock = briefing.now;
  const events = (await dealEventStore.list()).filter((e) => !isAfter(e.recordedAt, briefing.now));
  for (const id of CASE_IDS) store.cases[id] = importLedgerEvents(store.cases[id], CASES[id], events);
  const snapshot = await buildSnapshot({ origin });
  return { briefing, snapshot, standalone: mode === "standalone" };
}

/** The owner approved these proposals: carry them out and log what was done. Re-approving is a no-op. */
export async function approveProposals(input: { origin: string; ids: string[]; at?: string; mode?: string }) {
  return withNetworkStore(() => approve(input));
}

async function approve(input: { origin: string; ids: string[]; at?: string; mode?: string }) {
  const done: { id: string; ok: boolean; message: string }[] = [];
  for (const id of input.ids) {
    const { briefing, snapshot, standalone } = await networkState(input.origin, input.at, input.mode);
    // Owner's choice on a negotiation result: go back and ask for more, or decline.
    const [verb, caseId, amount, date] = id.split(":");
    if (verb === "more" || verb === "decline") {
      const conv = snapshot.cases.find((c) => c.caseId === caseId);
      if (!conv) {
        done.push({ id, ok: false, message: "Unknown negotiation." });
        break;
      }
      const body = verb === "more" ? { action: "propose", caseId, amountMinor: Number(amount), effectiveDate: date, message: `Could you make it ${amount ? `£${(Number(amount) / 100).toLocaleString("en-GB")}` : "the full amount"}? That is the least that keeps us covered this week.` } : { action: "decline", caseId };
      const res = await negotiationAction({ origin: input.origin }, body);
      const ok = res.status < 300;
      const message = ok ? (verb === "more" ? `Asked ${conv.counterparty.name} for more.` : `Declined ${conv.counterparty.name}'s offer.`) : String((res.body as { error?: string }).error);
      if (ok) await agentLog.append({ at: briefing.now, kind: "send", counterparty: conv.counterparty.name, text: message });
      done.push({ id, ok, message });
      if (!ok) break;
      continue;
    }
    const p = planNegotiations({ briefing, cases: snapshot.cases, standalone }).find((d) => d.id === id);
    if (!p) {
      done.push({ id, ok: true, message: "Already done" });
      continue;
    }
    let ok = true;
    let message = "";
    if (p.kind === "send" || p.kind === "accept") {
      const res = await negotiationAction({ origin: input.origin }, p.body);
      ok = res.status < 300;
      message = ok ? `${p.kind === "send" ? "Sent the ask to" : "Accepted the offer from"} ${p.counterparty}.` : String((res.body as { error?: string }).error);
    } else if (p.kind === "draft") {
      const e = p.event as { caseId: string; sourceId: string; kind: "collection" | "supplier_extension"; status: "proposed"; amountMinor: number; effectiveDate: string; evidence: string };
      const res = await recordDealEvent({ ...e, eventId: `agent-${p.id.replace(/[^A-Za-z0-9._:-]/g, "-")}`, recordedAt: briefing.now, evidence: `Owner sent the agent's draft to ${p.counterparty}: ${p.draft}`.slice(0, 1000) });
      ok = res.status < 300;
      message = ok ? `Recorded that you sent the ask to ${p.counterparty}.` : String((res.body as { error?: string }).error);
    } else {
      message = "Needs your decision in the conversation.";
    }
    if (ok && p.kind !== "escalate") await agentLog.append({ at: briefing.now, kind: p.kind, counterparty: p.counterparty, text: `${message} ${p.reason}` });
    done.push({ id, ok, message });
    if (!ok) break;
  }
  // Riverside and Cherwell run Cash Crew: their agents answer from their own books. Counteroffers come back
  // to the owner as negotiation results (no autopilot), so nothing is accepted without approval.
  let clock: string | undefined;
  if (done.some((d) => d.ok)) {
    try {
      const round = await runAgentNegotiation({ at: input.at, autopilot: false });
      if (round.messages.length) clock = round.clock;
    } catch (error) {
      console.warn("Counterparty agents did not run:", error);
    }
  }
  return { done, clock };
}
