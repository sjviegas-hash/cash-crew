import { describe, expect, it } from "vitest";
import { runCashflowAgent } from "@/cash/agents/cashflow";
import { buildBriefing } from "@/cash/briefing";
import { foldCases } from "@/cash/deals";
import { FRIDAY_BOOK } from "@/cash/fixtures/friday-grocer";
import { gbp } from "@/cash/money";
import type { DealEvent } from "@/cash/types";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { actionable, economics, seedGroupBuy, totalCases } from "@/network/domain/groupBuy";
import { importLedgerEvents, initialCaseState, nextAction } from "@/network/domain/negotiation";
import { VINE_TOMATO_BENCHMARK } from "@/network/domain/benchmark";
import { rankCandidates, seedSurplus, type SurplusState } from "@/network/domain/surplus";
import type { NetworkSnapshot } from "@/network/server/service";
import { interpret, parseDate, parseInstruction, parseMoney, privateLeak } from "./assistant";
import { buildDesk, pendingRevision, type DeskInputs } from "./items";
import { currentEffects, longForecast } from "./local";
import { rankUrgent, urgencyScore } from "./rank";
import { assistContext, buildRevision } from "./revise";
import { chartPoints } from "./series";
import type { DayPoint, ItemEvent } from "./types";

const at = (hhmm: string) => `2026-12-04T${hhmm}:00Z`;

function inputs(opts: { now?: string; deals?: DealEvent[]; events?: ItemEvent[]; surplus?: SurplusState } = {}): DeskInputs {
  const now = opts.now ?? at("08:00");
  const deals = opts.deals ?? [];
  const briefing = buildBriefing({ book: FRIDAY_BOOK, events: deals, now });
  const report = runCashflowAgent({ book: FRIDAY_BOOK, bankLines: briefing.bankLines, now: briefing.now, cases: foldCases(FRIDAY_BOOK, briefing.events, briefing.bankLines) });
  const cases = CASE_IDS.map((id) => {
    const state = importLedgerEvents(initialCaseState(id), CASES[id], briefing.events);
    return { caseId: id, state, nextAction: nextAction(CASES[id], state) };
  }) as unknown as NetworkSnapshot["cases"];
  const s = opts.surplus ?? seedSurplus();
  const gb = seedGroupBuy();
  const network = {
    cases,
    surplus: { state: s, ranked: rankCandidates(s), benchmark: VINE_TOMATO_BENCHMARK },
    groupBuy: {
      state: gb,
      totalCases: totalCases(gb),
      actionable: actionable(gb, now),
      parties: gb.participants.map((p) => ({ id: p.id, name: p.name, owner: p.owner, status: p.status, cases: p.cases, accepted: p.acceptedVersion === gb.termsVersion, economics: economics(gb, p) })),
    },
  } as unknown as DeskInputs["network"];
  return { now: briefing.now, briefing, report, network, events: opts.events ?? [], demo: true };
}

const riv = (status: DealEvent["status"], pounds: number, recordedAt: string, evidence: string): DealEvent => ({
  eventId: `t-riv-${status}-${pounds}`,
  caseId: "collect-riverside",
  sourceId: "RIV-1042",
  kind: "collection",
  status,
  amountMinor: gbp(pounds),
  effectiveDate: "2026-12-07",
  recordedAt,
  evidence,
});

/** The recorded steps of the Riverside story up to the message being sent at 08:06. */
function riversideHistory(): ItemEvent[] {
  const first = inputs();
  const desk = buildDesk(first);
  const f = desk.finalized.find((x) => x.core.id === "RIV-1042")!;
  const suggested = { ...desk.record.find((r) => r.itemId === "RIV-1042")!, seq: 0 };
  const instruction = "Ask for £1,500 instead. They helped us out last month.";
  const answer = parseInstruction(assistContext(first, f), instruction);
  const revision = buildRevision(first, f, answer, instruction, 2);
  if (!revision.ok) throw new Error(revision.reason);
  const p = revision.proposal;
  return [
    suggested,
    { id: "i1", itemId: "RIV-1042", at: at("08:04"), seq: 1, kind: "instruction", actor: "owner", text: instruction, mode: "revise" },
    { id: "r2", itemId: "RIV-1042", at: at("08:04"), seq: 2, kind: "revised", actor: "crew", text: p.explain, version: 2, proposal: p, mode: "revise" },
    { id: "a2", itemId: "RIV-1042", at: at("08:06"), seq: 3, kind: "approved", actor: "owner", text: p.approval, version: 2 },
    { id: "s2", itemId: "RIV-1042", at: at("08:06"), seq: 4, kind: "sent", actor: "crew", text: "Sent through Cash Crew.", message: p.message, version: 2 },
  ];
}

describe("Friday 08:00 desk", () => {
  const desk = buildDesk(inputs());
  const item = (id: string) => desk.items.find((i) => i.id === id)!;

  it("lists only items with a proposal, in the right sections", () => {
    expect(desk.items.map((i) => [i.id, i.section, i.category, i.type, i.label]).sort()).toEqual(
      [
        ["GB-PKG-1204", "assets", "inventory", "Group buy", "New"],
        ["IFT-104", "assets", "receivables", "Invoice", "New"],
        ["LOT-TOM-1203", "assets", "inventory", "Inventory offload", "New"],
        ["NGT-310", "assets", "receivables", "Invoice", "New"],
        ["OCK-221", "assets", "receivables", "Invoice", "New"],
        ["PKG-209", "liabilities", "payables", "Invoice", "New"],
        ["RBF-2207", "liabilities", "debt", "Debt extension", "New"],
        ["RIV-1042", "assets", "receivables", "Invoice", "New"],
        ["SBS-061", "assets", "receivables", "Invoice", "New"],
        ["VFP-TOM-PRICE", "assets", "inventory", "Renegotiation", "New"],
      ].sort(),
    );
    expect(desk.items.some((i) => i.id === "JDL-0588")).toBe(false);
    expect(desk.items.every((i) => i.actions.map((a) => a.kind).join() === "approve,amend")).toBe(true);
  });

  it("ranks Riverside, then Cherwell, then the tomatoes, with the owner's wording", () => {
    const urgent = rankUrgent(desk.items);
    expect(urgent.slice(0, 3).map((u) => [u.name, u.action, u.when])).toEqual([
      ["Riverside Café", "Ask for £1,800 early.", "Act by noon today to catch Monday's payment run."],
      ["Cherwell Packaging", "Request a £1,500 extension from Tuesday to Friday.", "Agree by noon Monday."],
      ["Surplus vine tomatoes", "Review a buyer for 40 kg before Friday's pickup window closes, while the lot is still available.", "Ember & Basil Pizza collects Fri 4 Dec, 15:00–17:00."],
    ]);
    expect(urgent).toHaveLength(5);
    expect(urgent.every((u) => u.mine)).toBe(true);
  });

  it("opens Riverside's history with the AI's original suggestion", () => {
    const thread = item("RIV-1042").thread;
    expect(thread).toHaveLength(1);
    expect(thread[0]).toMatchObject({ time: "08:00", actor: "Cash Crew", status: "Suggested", text: "Riverside owes £4,500 on RIV-1042. I suggest asking for £1,800 on Monday. Their payment run closes at noon today." });
    expect(item("RIV-1042").proposal?.summary).toBe("Ask for £1,800 in Monday's payment run");
    expect(item("PKG-209").proposal?.summary).toBe("Move payment to Fri 11 Dec (no fee)");
    expect(item("LOT-TOM-1203").proposal?.summary).toBe("Sell 40 kg to Ember & Basil Pizza for £48");
  });

  it("records each new suggestion once", () => {
    expect(desk.record.map((r) => r.id).sort()).toEqual(desk.items.map((i) => `${i.id}-v1-suggested`).sort());
    const again = buildDesk(inputs({ events: desk.record.map((r, seq) => ({ ...r, seq })) }));
    expect(again.record).toEqual([]);
  });
});

describe("Riverside: amend, approve, counteroffer", () => {
  it("revises to £1,500 with the exact message, the new impact and the note kept internal", () => {
    const events = riversideHistory();
    const revised = events.find((e) => e.kind === "revised")!.proposal!;
    expect(revised.explain).toBe("I've changed the request to £1,500 for Monday, with the remaining £3,000 expected Wednesday.");
    expect(revised.message?.text).toContain("Could you include £1,500 of invoice RIV-1042 in your Monday payment run (Mon 7 Dec)? The remaining £3,000 would stay due on Wed 9 Dec as invoiced.");
    expect(revised.message?.text).not.toMatch(/helped us/i);
    expect(revised.impact).toEqual({ date: "2026-12-08", beforeMinor: gbp(500), afterMinor: gbp(2_000) });
  });

  it("waits for the approved version before anything is sent", () => {
    const events = riversideHistory().slice(0, 3);
    expect(pendingRevision(events)?.version).toBe(2);
    const item = buildDesk(inputs({ now: at("08:05"), events })).items.find((i) => i.id === "RIV-1042")!;
    expect(item.stage).toBe("proposal");
    expect(item.label).toBe("Ongoing");
    expect(item.actions).toEqual([
      { kind: "approve", label: "Approve", version: 2 },
      { kind: "amend", label: "Amend" },
    ]);
    expect(item.thread.map((t) => [t.time, t.actor, t.status, t.internal ?? false])).toEqual([
      ["08:00", "Cash Crew", "Suggested", false],
      ["08:04", "You", "Revision requested", true],
      ["08:04", "Cash Crew", "Revised draft", false],
    ]);
  });

  it("shows who owes the next reply once the message is sent", () => {
    const deals = [riv("proposed", 1_500, at("08:06"), "Owner asked Riverside Café: £1,500 of RIV-1042 on Mon 7 Dec.")];
    const desk = buildDesk(inputs({ now: at("08:10"), deals, events: riversideHistory() }));
    const item = desk.items.find((i) => i.id === "RIV-1042")!;
    expect(item).toMatchObject({ stage: "waiting", nextFrom: "Riverside Café", actions: [], decided: true, label: "Ongoing" });
    const sent = item.thread.at(-1)!;
    expect(sent).toMatchObject({ status: "Sent to Riverside", message: { label: "Delivered to Riverside Café", note: "Your note stayed internal." } });
    expect(sent.message!.text).not.toMatch(/helped us/i);
    expect(rankUrgent(desk.items).find((u) => u.itemId === "RIV-1042")).toMatchObject({ status: "Waiting on Riverside Café", mine: false, action: "Asked for £1,500 by Monday." });
  });

  it("turns the urgent row into a review of the £1,000 counteroffer", () => {
    const counter = "We can send £1,000 Monday and pay the rest Wednesday.";
    const deals = [riv("proposed", 1_500, at("08:06"), "Owner asked Riverside Café: £1,500 of RIV-1042 on Mon 7 Dec."), riv("countered", 1_000, at("09:05"), counter)];
    const events: ItemEvent[] = [...riversideHistory(), { id: "c1", itemId: "RIV-1042", at: at("09:05"), seq: 5, kind: "reply", actor: "counterparty", status: "Counteroffer", text: counter }];
    const desk = buildDesk(inputs({ now: at("09:05"), deals, events }));
    const item = desk.items.find((i) => i.id === "RIV-1042")!;
    expect(item.stage).toBe("decision");
    expect(item.actions.map((a) => a.label)).toEqual(["Accept £1,000 counteroffer", "Ask AI to revise"]);
    expect(item.thread.map((t) => t.status)).toEqual(["Suggested", "Revision requested", "Revised draft", "Approved", "Sent to Riverside", "Counteroffer"]);
    expect(item.thread.at(-1)).toMatchObject({ time: "09:05", actor: "Riverside Café", text: `“${counter}”` });
    expect(rankUrgent(desk.items)[0]).toMatchObject({ itemId: "RIV-1042", action: "Review Riverside's £1,000 counteroffer.", mine: true });
  });

  it("goes back for more with a counter-proposal when asked to revise", () => {
    const deals = [riv("proposed", 1_500, at("08:06"), "asked"), riv("countered", 1_000, at("09:05"), "We can send £1,000 Monday and pay the rest Wednesday.")];
    const input = inputs({ now: at("09:10"), deals, events: riversideHistory() });
    const f = buildDesk(input).finalized.find((x) => x.core.id === "RIV-1042")!;
    const ctx = assistContext(input, f);
    expect(ctx.allowed).toEqual(["ask", "accept", "decline"]);
    const rev = buildRevision(input, f, parseInstruction(ctx, "Ask for £1,300 instead"), "Ask for £1,300 instead", 3);
    expect(rev.ok && rev.proposal.explain).toBe("I'll go back to Riverside asking for £1,300 on Monday instead of their £1,000, with the remaining £3,200 expected Wednesday.");
    expect(parseInstruction(ctx, "Accept it").action).toBe("accept");
  });

  it("explains why an impossible amount can't be asked for", () => {
    const input = inputs();
    const f = buildDesk(input).finalized.find((x) => x.core.id === "RIV-1042")!;
    const rev = buildRevision(input, f, parseInstruction(assistContext(input, f), "Ask for £6,000"), "Ask for £6,000", 2);
    expect(rev).toEqual({ ok: false, reason: "That's more than the £4,500 outstanding on RIV-1042." });
  });
});

describe("assistant helpers", () => {
  it("reads amounts, dates and quantities the way owners write them", () => {
    expect(parseMoney("ask for £1,500 instead")).toBe(gbp(1_500));
    expect(parseMoney("make it 1.2k")).toBe(gbp(1_200));
    expect(parseMoney("a thousand on Monday")).toBe(gbp(1_000));
    expect(parseMoney("fifteen hundred")).toBe(gbp(1_500));
    expect(parseMoney("sell at £1.30/kg")).toBeUndefined();
    expect(parseDate("move it to Thursday", "2026-12-04")).toBe("2026-12-10");
    expect(parseDate("Friday 11th", "2026-12-04")).toBe("2026-12-11");
    expect(parseDate("Monday", "2026-12-04")).toBe("2026-12-07");
  });

  it("offers surplus to another buyer on request", () => {
    const input = inputs();
    const f = buildDesk(input).finalized.find((x) => x.core.id === "LOT-TOM-1203")!;
    const answer = parseInstruction(assistContext(input, f), "Offer it to Magpie instead");
    expect(answer).toMatchObject({ action: "offer", terms: { buyerId: "magpie-soup", quantityKg: 25, pricePerKgPence: 90 } });
    const rev = buildRevision(input, f, answer, "Offer it to Magpie instead", 2);
    expect(rev.ok && rev.proposal.summary).toBe("Sell 25 kg to Magpie Soup Co. for £22.50");
  });

  it("falls back to the built-in parser when OpenAI is unavailable, and says why", async () => {
    const input = inputs();
    const f = buildDesk(input).finalized.find((x) => x.core.id === "RIV-1042")!;
    const noCredits = (async () => new Response(JSON.stringify({ error: { message: "You have no credits remaining." } }), { status: 429 })) as unknown as typeof fetch;
    const answer = await interpret(assistContext(input, f), "Ask for £1,500 instead", { OPENAI_API_KEY: "test" }, noCredits);
    expect(answer).toMatchObject({ engine: "rules", action: "ask", terms: { amountMinor: gbp(1_500), effectiveDate: "2026-12-07" } });
    expect(answer.notice).toBe("The OpenAI account has no credits, so the built-in assistant handled this.");
  });

  it("refuses messages that leak the owner's note or our cash position", () => {
    const note = "Ask for £1,500 instead. They helped us out last month.";
    expect(privateLeak("Since you helped us out last month, could you pay £1,500?", note, [gbp(1_500)])).toBe("it repeats your private note");
    expect(privateLeak("Could you pay £1,500 on Monday? Our buffer is low.", note, [gbp(1_500)])).toBe("it mentions our own cash position");
    expect(privateLeak("Could you pay £1,500 on Monday? We have £10,000 in the bank.", note, [gbp(1_500)])).toBe("it mentions an amount that isn't part of the deal");
    expect(privateLeak("Could you include £1,500 of RIV-1042 in Monday's run? The remaining £3,000 stays due Wednesday.", note, [gbp(1_500), gbp(3_000)])).toBeNull();
  });
});

describe("ranking and chart", () => {
  it("puts a critical supplier payment due today ahead of a bigger invoice due next week", () => {
    const ctx = { now: at("08:00"), gapMinor: gbp(3_000) };
    const supplierToday = urgencyScore({ deadline: at("12:00"), bufferMinor: 0, ops: 1, waiting: false }, ctx);
    const invoiceNextWeek = urgencyScore({ deadline: "2026-12-11T12:00:00Z", bufferMinor: gbp(800), ops: 0, waiting: false }, ctx);
    expect(supplierToday).toBeGreaterThan(invoiceNextWeek);
  });

  it("aggregates 28 days into four weeks of lowest balances", () => {
    const days: DayPoint[] = Array.from({ length: 28 }, (_, i) => {
      const date = `2026-12-${String(4 + i).padStart(2, "0")}`;
      return { date, currentMinor: date === "2026-12-08" ? gbp(-1_000) : gbp(3_000 + i), planMinor: gbp(2_300), inMinor: gbp(1), outMinor: gbp(2), lines: [], changes: [] };
    });
    const weeks = chartPoints(days, 28, "weekly");
    expect(weeks.map((w) => [w.short, w.lowDate])).toEqual([
      ["4–10 Dec", "2026-12-08"],
      ["11–17 Dec", "2026-12-11"],
      ["18–24 Dec", "2026-12-18"],
      ["25–31 Dec", "2026-12-25"],
    ]);
    expect(weeks[0]).toMatchObject({ currentMinor: gbp(-1_000), inMinor: gbp(7), outMinor: gbp(14) });
    expect(chartPoints(days, 14, "daily")).toHaveLength(14);
  });
});

describe("renegotiation and debt extension", () => {
  const ev = (itemId: string, seq: number, hhmm: string, e: Partial<ItemEvent>): ItemEvent => ({ id: `${itemId}-${seq}`, itemId, at: at(hhmm), seq, kind: "note", actor: "crew", text: "", ...e }) as ItemEvent;

  it("finds the market price and suggests asking Vale Fresh for less", () => {
    const item = buildDesk(inputs()).items.find((i) => i.id === "VFP-TOM-PRICE")!;
    expect(item.proposal?.summary).toBe("Ask for £1.35/kg from Mon 14 Dec, saving £30 a week");
    expect(item.thread[0].text).toContain("Defra's wholesale price has been £1.30/kg in the last 3 reports (26 Oct, 9 Nov, 23 Nov), so you're paying 19% over market.");
    expect(item.thread[0].impact).toBe("Saves £30 a week: £90 by Thu 31 Dec");
  });

  it("takes a counteroffer through to a new price in the forecast", () => {
    const id = "VFP-TOM-PRICE";
    const events = [
      ev(id, 0, "08:10", { kind: "approved", actor: "owner", text: "Approved." }),
      ev(id, 1, "08:10", { kind: "sent", text: "Emailed.", terms: { pricePerKgPence: 135, effectiveDate: "2026-12-14" } }),
      ev(id, 2, "08:30", { kind: "reply", actor: "counterparty", status: "Counteroffer", text: "We can do £1.45/kg.", terms: { pricePerKgPence: 145, effectiveDate: "2026-12-14" } }),
    ];
    const deciding = buildDesk(inputs({ now: at("08:31"), events })).items.find((i) => i.id === id)!;
    expect(deciding.actions.map((a) => a.label)).toEqual(["Accept £1.45/kg", "Ask AI to revise"]);
    const agreed = [...events, ev(id, 3, "08:32", { kind: "accepted", actor: "owner", text: "Accepted £1.45/kg." })];
    expect(buildDesk(inputs({ now: at("08:33"), events: agreed })).items.find((i) => i.id === id)!.statusText).toBe("Agreed: £1.45/kg from Mon 14 Dec · saves £15 a week");
    const days = longForecast(inputs().briefing, currentEffects(agreed)).days;
    expect(days.find((d) => d.date === "2026-12-31")!.closingMinor).toBe(gbp(4_200) - gbp(1_500) + 3 * gbp(15));
  });

  it("moves the loan repayment to the first date that keeps the buffer", () => {
    const item = buildDesk(inputs()).items.find((i) => i.id === "RBF-2207")!;
    expect(item.proposal?.summary).toBe("Move the repayment to Wed 23 Dec (£25 fee)");
    expect(item.thread[0].text).toContain("due Mon 21 Dec, when your balance would fall to £1,600, £400 below your buffer");
    expect(item.thread[0].impact).toBe("Lowest balance £1,600 → £2,425 (Tue 29 Dec)");
    const f = buildDesk(inputs()).finalized.find((x) => x.core.id === "RBF-2207")!;
    expect(f.effects).toEqual({ current: { id: "RBF-2207", kind: "debt", date: "2026-12-21" }, plan: { id: "RBF-2207", kind: "debt", date: "2026-12-23" } });
  });

  it("checks a revised repayment date against the loan's terms", () => {
    const input = inputs();
    const f = buildDesk(input).finalized.find((x) => x.core.id === "RBF-2207")!;
    const ctx = assistContext(input, f);
    const late = buildRevision(input, f, parseInstruction(ctx, "Move it to 4 January"), "Move it to 4 January", 2);
    expect(late.ok).toBe(false);
    const rev = buildRevision(input, f, parseInstruction(ctx, "Move it to Tuesday 29th"), "Move it to Tuesday 29th", 2);
    expect(rev.ok && [rev.proposal.summary, rev.proposal.explain]).toEqual(["Move the repayment to Tue 29 Dec (£25 fee)", "I've changed the request to Tuesday 29 Dec. Every day stays above your buffer."]);
    const price = buildRevision(inputs(), buildDesk(inputs()).finalized.find((x) => x.core.id === "VFP-TOM-PRICE")!, parseInstruction(assistContext(input, buildDesk(input).finalized.find((x) => x.core.id === "VFP-TOM-PRICE")!), "Ask for £1.30 instead"), "Ask for £1.30 instead", 2);
    expect(price.ok && price.proposal.summary).toBe("Ask for £1.30/kg from Mon 14 Dec, saving £37.50 a week");
  });
});
