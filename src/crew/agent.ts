import { dealEventStore, loadBriefing, recordDealEvent } from "@/cash/server/service";
import { eventStore } from "@/cash/server/store";
import { isAfter } from "@/cash/time";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { importLedgerEvents } from "@/network/domain/negotiation";
import { buildSnapshot, negotiationAction } from "@/network/server/service";
import { getStore } from "@/network/server/store";
import { planNegotiations, type AgentLogEntry } from "./negotiator";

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
  const done: { id: string; ok: boolean; message: string }[] = [];
  for (const id of input.ids) {
    const { briefing, snapshot, standalone } = await networkState(input.origin, input.at, input.mode);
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
  return { done };
}
