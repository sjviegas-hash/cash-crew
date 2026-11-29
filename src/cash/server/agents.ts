import { runCashflowAgent } from "../agents/cashflow";
import { nextAgentStep, storePlan, visibleTo, type AgentMessage, type StorePlanView } from "../agents/negotiator";
import { foldCases } from "../deals";
import { findStore, STORES } from "../stores";
import { isAfter, type Instant } from "../time";
import { activeBook, agentMailbox, dealEventStore, demoBankStore, parseDemoClock, recordDealEvent } from "./service";
import { withLock } from "./store";

export interface AgentView {
  viewer: string;
  ledgerOwner: string;
  stores: { id: string; name: string }[];
  plan: StorePlanView;
  messages: AgentMessage[];
}

const MAX_STEPS = 12;
const addSeconds = (at: Instant, seconds: number) => new Date(Date.parse(at) + seconds * 1000).toISOString().replace(".000Z", "Z");

async function snapshot(now: Instant) {
  const book = activeBook();
  const [events, demoBankLines, mail] = await Promise.all([dealEventStore.list(), demoBankStore.list(), agentMailbox.list()]);
  const bankLines = [...book.bankLines, ...demoBankLines];
  const cases = foldCases(book, events.filter((e) => !isAfter(e.recordedAt, now)), bankLines);
  return { book, events, cases, mail: mail.filter((m) => !isAfter(m.sentAt, now)), report: runCashflowAgent({ book, bankLines, now, cases }) };
}

/** What one store sees at the demo clock: its own plan and the threads it is part of. */
export async function loadAgentView(viewer: unknown, at: unknown): Promise<AgentView | null> {
  const book = activeBook();
  const store = findStore(typeof viewer === "string" && viewer ? viewer : book.business.id);
  if (!store) return null;
  const s = await snapshot(parseDemoClock(at, book));
  return {
    viewer: store.id,
    ledgerOwner: book.business.id,
    stores: STORES.map(({ id, name }) => ({ id, name })),
    plan: storePlan(store, book, s.cases, s.report),
    messages: visibleTo(s.mail, store.id, book.business.id),
  };
}

/**
 * One negotiation round: agents take turns until none has anything left to do. Every decision goes through the
 * same deal-event validation as the Today and Network screens, so agents can't agree terms the ledger rejects.
 */
export async function runAgentNegotiation(input: { at?: unknown; autopilot?: unknown }): Promise<{ clock: Instant; messages: AgentMessage[] }> {
  return withLock("cash-crew-agents", async () => {
    const book = activeBook();
    const start = parseDemoClock(input.at, book);
    // Agents act after everything already recorded, so their replies are never stale.
    const latest = Math.max(0, ...(await dealEventStore.list()).map((e) => Date.parse(e.recordedAt)));
    let clock = latest >= Date.parse(start) ? addSeconds(new Date(latest).toISOString(), 1) : start;
    const sent: AgentMessage[] = [];
    const skip = new Set<string>();
    for (let i = 0; i < MAX_STEPS; i++) {
      const s = await snapshot(clock);
      const handled = new Set(s.mail.flatMap((m) => (m.inReplyTo ? [m.inReplyTo] : [])));
      const step = nextAgentStep({ book, cases: s.cases, report: s.report, autopilot: input.autopilot !== false, handled, skip });
      if (!step) break;
      if (sent.length) clock = addSeconds(clock, 1);
      let message: AgentMessage = { ...step.message, messageId: step.event?.eventId ?? `agent-note-${step.message.inReplyTo ?? step.message.caseId}`, sentAt: clock };
      if (step.event) {
        const res = await recordDealEvent({ ...step.event, recordedAt: clock });
        message = { ...message, eventId: step.event.eventId, ledger: "error" in res.body ? { status: res.status, error: res.body.error } : { status: res.status, duplicate: res.body.duplicate } };
        if ("error" in res.body) skip.add(step.message.caseId);
      }
      await agentMailbox.append(message);
      sent.push(message);
    }
    return { clock: sent.length ? clock : start, messages: sent };
  });
}
