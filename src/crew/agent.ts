import { dealEventStore, loadBriefing, recordDealEvent } from "@/cash/server/service";
import { eventStore } from "@/cash/server/store";
import { isAfter } from "@/cash/time";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { importLedgerEvents } from "@/network/domain/negotiation";
import { buildSnapshot, negotiationAction, workflowAction } from "@/network/server/service";
import { getStore } from "@/network/server/store";
import { planNegotiations, type AgentLogEntry } from "./negotiator";
import { runAgentNegotiation } from "@/cash/server/agents";
import { withNetworkStore } from "./network-state";

export const agentLog = eventStore<AgentLogEntry>("agent-log");
/** Load both engines on one clock and one history, as the crew home does. */
export async function networkState(origin: string, at?: string, mode?: string) {
  // New decisions always come after everything already recorded, so they are never read as stale.
  const latest = (await dealEventStore.list()).reduce((t, e) => Math.max(t, Date.parse(e.recordedAt)), 0);
  let briefing = await loadBriefing(at);
  if (latest && latest >= Date.parse(briefing.now)) briefing = await loadBriefing(new Date(latest + 1000).toISOString().replace(".000Z", "Z"));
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
    // Shared work (surplus, group buy, stock IOU) runs through the network engine's workflows.
    if (id.startsWith("wf:")) {
      const [, wf, action, param] = id.split(":");
      const body: Record<string, unknown> = { workflow: wf, action };
      if (wf === "surplus" && param) body.candidateId = param;
      if (wf === "group-buy" && param) body.participantId = param;
      if (wf === "iou" && param) {
        body.iouId = param;
        if (action === "return") body.quantity = snapshot.iou.rows.find((r) => r.id === param)?.outstanding ?? 0;
      }
      const res = await workflowAction({ origin: input.origin }, body);
      const ok = res.status < 300;
      const message = ok ? String((res.body as { message?: string }).message ?? "Done") : String((res.body as { error?: string }).error);
      if (ok) await agentLog.append({ at: briefing.now, kind: "send", ref: id, text: message });
      done.push({ id, ok, message });
      if (!ok) break;
      continue;
    }
    // Chases, terms reviews and payments the owner approved: the agent sends them and logs it.
    if (id.startsWith("ack:")) {
      const sourceId = id.replace(/^ack:(pay:)?/, "");
      const rec = briefing.recommendations.find((r) => r.sourceId === sourceId);
      const bill = briefing.payables.find((p) => p.id === sourceId);
      const counterparty = rec?.counterparty ?? bill?.counterparty ?? "";
      const message = bill ? `Approved paying ${counterparty} for ${sourceId} on schedule.` : `Sent to ${counterparty}: ${rec?.ask ?? sourceId}`;
      await agentLog.append({ at: briefing.now, kind: "draft", ref: id, counterparty, text: message });
      done.push({ id, ok: true, message });
      continue;
    }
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

/** The owner denied a result with a note. The agent reads the note and acts on it. */
export async function denyResult(input: { origin: string; target: string; comment: string; at?: string; mode?: string }) {
  return withNetworkStore(async () => {
    const { briefing, snapshot } = await networkState(input.origin, input.at, input.mode);
    const note = input.comment.trim().slice(0, 500);
    const pounds = note.match(/£?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?/);
    let body: Record<string, unknown> | null = null;
    let action = "";
    let run: "negotiate" | "workflow" = "negotiate";
    if (input.target.startsWith("case:")) {
      const caseId = input.target.slice(5);
      const conv = snapshot.cases.find((c) => c.caseId === caseId);
      if (!conv) return { ok: false, message: "Unknown negotiation." };
      if (/\b(decline|reject|no deal|refuse|walk away)\b/i.test(note)) {
        body = { action: "decline", caseId };
        action = `Declined ${conv.counterparty.name}'s offer`;
      } else {
        const amountMinor = pounds ? Number(pounds[1].replace(/,/g, "")) * 100 : (conv.state.proposal?.amountMinor ?? conv.ask.amountMinor);
        const effectiveDate = conv.state.counter?.effectiveDate ?? conv.ask.effectiveDate;
        body = { action: "propose", caseId, amountMinor, effectiveDate, message: note || undefined };
        action = `Went back to ${conv.counterparty.name} asking for £${(amountMinor / 100).toLocaleString("en-GB")}`;
      }
    } else if (input.target === "surplus") {
      run = "workflow";
      const current = snapshot.surplus.state.match?.candidateId;
      const next = snapshot.surplus.ranked.find((r) => r.candidate.id !== current && r.eligible !== false)?.candidate;
      await workflowAction({ origin: input.origin }, { workflow: "surplus", action: "cancel" });
      if (next && /\b(another|other|different|next|someone else)\b/i.test(note)) {
        body = { workflow: "surplus", action: "offer", candidateId: next.id };
        action = `Cancelled and offered the stock to ${next.name}`;
      } else {
        action = "Cancelled the sale";
      }
    }
    let ok = true;
    let message = action;
    if (body) {
      const res = run === "workflow" ? await workflowAction({ origin: input.origin }, body) : await negotiationAction({ origin: input.origin }, body);
      ok = res.status < 300;
      if (!ok) message = String((res.body as { error?: string }).error);
    }
    if (ok) await agentLog.append({ at: briefing.now, kind: "send", text: `${action}${note ? ` (your note: "${note}")` : ""}.` });
    let clock: string | undefined;
    if (ok && run === "negotiate") {
      try {
        const round = await runAgentNegotiation({ at: input.at, autopilot: false });
        if (round.messages.length) clock = round.clock;
      } catch (error) {
        console.warn("Counterparty agents did not run:", error);
      }
    }
    return { ok, message, clock };
  });
}
