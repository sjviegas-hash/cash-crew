import { describe, expect, it } from "vitest";
import { runCashflowAgent } from "./agents/cashflow";
import { counterpartyDecision, nextAgentStep, storePlan, visibleTo, type AgentMessage } from "./agents/negotiator";
import { buildBriefing } from "./briefing";
import { checkDealEvent, foldCases } from "./deals";
import { closingOn } from "./forecast";
import { gbp } from "./money";
import { findStore } from "./stores";
import { book, event } from "./test-helpers";
import type { DealEvent } from "./types";

const GROCER = findStore("fennel-and-fig")!;
const RIVERSIDE = findStore("riverside-cafe")!;
const CHERWELL = findStore("cherwell-packaging")!;

/** The server's round without I/O: every event must pass the same ledger checks as POST /api/deal-events. */
function negotiate(opts: { autopilot?: boolean; events?: DealEvent[]; now?: string } = {}) {
  const events = [...(opts.events ?? [])];
  const messages: AgentMessage[] = [];
  const skip = new Set<string>();
  let at = opts.now ?? "2026-12-04T08:00:00Z";
  for (let i = 0; i < 12; i++) {
    const cases = foldCases(book, events, book.bankLines);
    const report = runCashflowAgent({ book, bankLines: book.bankLines, now: at, cases });
    const handled = new Set(messages.flatMap((m) => (m.inReplyTo ? [m.inReplyTo] : [])));
    const step = nextAgentStep({ book, cases, report, autopilot: opts.autopilot ?? true, handled, skip });
    if (!step) break;
    const message: AgentMessage = { ...step.message, messageId: step.event?.eventId ?? `note-${i}`, sentAt: at };
    if (step.event) {
      const e = { ...step.event, recordedAt: at };
      expect(checkDealEvent(e, { book, bankLines: book.bankLines, existing: events })).toEqual({ ok: true });
      events.push(e);
      message.eventId = e.eventId;
    }
    messages.push(message);
    at = new Date(Date.parse(at) + 1000).toISOString().replace(".000Z", "Z");
  }
  return { events, messages, at };
}

describe("agents of different stores negotiate the Friday plan", () => {
  const { events, messages, at } = negotiate();

  it("asks both counterparties, each answers from its own books, and the grocer's agent closes within its mandate", () => {
    expect(messages.map((m) => [m.from, m.to, m.intent, m.terms?.amountMinor])).toEqual([
      ["fennel-and-fig", "cherwell-packaging", "request", gbp(1_500)],
      ["fennel-and-fig", "riverside-cafe", "request", gbp(1_800)],
      ["riverside-cafe", "fennel-and-fig", "counter", gbp(1_500)],
      ["cherwell-packaging", "fennel-and-fig", "accept", gbp(1_500)],
      ["fennel-and-fig", "riverside-cafe", "accept", gbp(1_500)],
    ]);
    expect(events.map((e) => [e.caseId, e.status])).toEqual([
      ["extend-packaging", "proposed"],
      ["collect-riverside", "proposed"],
      ["collect-riverside", "countered"],
      ["extend-packaging", "agreed"],
      ["collect-riverside", "agreed"],
    ]);
  });

  it("Riverside offers only what keeps its own Tuesday above its £1,500 buffer", () => {
    const counter = messages.find((m) => m.from === "riverside-cafe")!;
    expect(counter.privateNote).toMatch(/Tue 8 Dec at £3,050 against our £1,500 buffer, so we can take on up to £1,550/);
    expect(counter.text).toBe("We can bring forward £1,500 of RIV-1042 to Mon 7 Dec; the rest stays due on Wed 9 Dec. That's as much as we can move this week.");
  });

  it("the owner's briefing updates from the agreed terms: Tuesday closes on the £2,000 buffer", () => {
    const b = buildBriefing({ book, events, now: at });
    expect(closingOn(b.forecasts.agreed, "2026-12-08")).toBe(gbp(2_000));
    expect(b.forecasts.agreed.firstBreach).toBeNull();
    expect(b.kpis[0].value).toBe("£10,000");
  });

  it("each store plans with its own books, including what its agent agreed", () => {
    const cases = foldCases(book, events, book.bankLines);
    const report = runCashflowAgent({ book, bankLines: book.bankLines, now: at, cases });
    const riverside = storePlan(RIVERSIDE, book, cases, report);
    expect(riverside.lowest).toEqual({ date: "2026-12-08", closingMinor: gbp(1_550) });
    expect(riverside.firstBreach).toBeNull();
    expect(riverside.lines).toEqual(["Agreed with Fennel & Fig Grocers: £1,500 of RIV-1042 on Mon 7 Dec"]);
    expect(storePlan(CHERWELL, book, cases, report).lowest).toEqual({ date: "2026-12-09", closingMinor: gbp(7_700) });
    expect(storePlan(GROCER, book, cases, report).headline).toBe("No shortfall: lowest £2,000 on Tue 8 Dec (buffer £2,000)");
  });

  it("messages between stores carry terms only: no balances, buffers or shortfalls", () => {
    const secrets = ["£10,000", "£2,000", "£3,000", "\u2212£1,000", "£6,250", "£3,050", "£1,550", "£14,000", "£4,000", "£9,200"];
    for (const m of messages.filter((x) => x.from !== x.to)) {
      for (const s of secrets) expect(m.text).not.toContain(s);
    }
  });

  it("a store sees only its own threads and its own private notes, never the owner's ledger results", () => {
    const seen = visibleTo(messages.map((m) => ({ ...m, ledger: { status: 201 } })), "riverside-cafe", "fennel-and-fig");
    expect(seen.map((m) => m.intent)).toEqual(["request", "counter", "accept"]);
    expect(seen.filter((m) => m.privateNote).map((m) => m.from)).toEqual(["riverside-cafe"]);
    expect(seen.every((m) => m.ledger === undefined)).toBe(true);
  });
});

describe("owner stays in control", () => {
  it("with autopilot off, a counteroffer is handed to the owner instead of being accepted", () => {
    const { events, messages } = negotiate({ autopilot: false });
    const last = messages.at(-1)!;
    expect(last).toMatchObject({ from: "fennel-and-fig", to: "fennel-and-fig", intent: "escalate" });
    expect(last.text).toMatch(/autopilot is off/);
    expect(events.at(-1)).toMatchObject({ caseId: "extend-packaging", status: "agreed" });
    expect(foldCases(book, events, book.bankLines).get("collect-riverside")!.status).toBe("countered");
  });

  it("a counteroffer that leaves the owner below the buffer is escalated even on autopilot", () => {
    const counter = event({ eventId: "riv-counter", status: "countered", amountMinor: gbp(1_000), recordedAt: "2026-12-04T08:05:00Z" });
    const { messages } = negotiate({ events: [event(), counter], now: "2026-12-04T08:10:00Z" });
    const note = messages.find((m) => m.inReplyTo === "riv-counter")!;
    expect(note).toMatchObject({ intent: "escalate", to: "fennel-and-fig" });
    expect(note.text).toMatch(/£1,000 of RIV-1042 on Mon 7 Dec instead of the £1,800 asked\. It would leave you £500 below your buffer/);
  });

  it("answers an ask the owner sent by hand from the Today screen", () => {
    const owner = event({ eventId: "owner-ask" });
    const { messages } = negotiate({ events: [owner], now: "2026-12-04T08:15:00Z" });
    expect(messages.find((m) => m.inReplyTo === "owner-ask")).toMatchObject({ from: "riverside-cafe", intent: "counter" });
  });

  it("a counterparty declines when any amount would breach its own buffer", () => {
    const tight = { ...RIVERSIDE, book: { ...RIVERSIDE.book, openingBalanceMinor: gbp(4_000) } };
    const d = counterpartyDecision(tight, GROCER, { caseId: "collect-riverside", kind: "collection", sourceId: "RIV-1042", amountMinor: gbp(1_800), effectiveDate: "2026-12-07" }, new Map());
    expect(d).toMatchObject({ status: "declined", amountMinor: gbp(1_800) });
    expect(d.text).toBe("Sorry, we can't bring RIV-1042 forward this week. It will be paid on Wed 9 Dec as invoiced.");
  });
});
