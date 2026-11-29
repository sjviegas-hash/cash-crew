import { describe, expect, it } from "vitest";
import { runCashflowAgent } from "./agents/cashflow";
import { buildBriefing } from "./briefing";
import { closingOn, remainingOnOriginalDate } from "./forecast";
import { gbp } from "./money";
import { book, cases, cloneBook, event, packagingAgreed, riversideCounter } from "./test-helpers";
import type { CashBook, DealEvent } from "./types";

const FRI_0800 = "2026-12-04T08:00:00Z";
const FRI_1201 = "2026-12-04T12:01:00Z";

const plan = (events: DealEvent[] = [], now = FRI_0800, b: CashBook = book) => runCashflowAgent({ book: b, bankLines: b.bankLines, now, cases: cases(events, [...b.bankLines], b) });
const briefing = (events: DealEvent[] = [], now = FRI_0800) => buildBriefing({ book, events, now });

describe("cash-flow agent at 08:00 Friday", () => {
  const report = plan();

  it("finds the first day below the buffer and the gap", () => {
    expect(report.need).toMatchObject({ date: "2026-12-08", landBy: "2026-12-07", gapMinor: gbp(3_000), cushionMinor: gbp(300) });
  });

  it("moves the packaging bill first, then asks Riverside for £1,800 through Monday's run", () => {
    expect(report.steps.map((s) => [s.candidate.caseId, s.amountMinor, s.candidate.fromDate, s.candidate.toDate])).toEqual([
      ["extend-packaging", gbp(1_500), "2026-12-08", "2026-12-11"],
      ["collect-riverside", gbp(1_800), "2026-12-09", "2026-12-07"],
    ]);
    const riverside = report.steps[1];
    expect(riverside.candidate).toMatchObject({ route: "payment_run", actBy: "2026-12-04T12:00:00Z" });
    expect(riverside.minimumToKeepBufferMinor).toBe(gbp(1_500));
    expect(riverside.roomToConcedeMinor).toBe(gbp(300));
    expect(report.steps[0].candidate.actBy).toBe("2026-12-07T12:00:00Z");
  });

  it("projects the combined plan: lowest £2,300 on Tuesday, next Friday £5,000", () => {
    expect(report.plan.lowest).toEqual({ date: "2026-12-08", closingMinor: gbp(2_300) });
    expect(report.plan.finalClosingMinor).toBe(gbp(5_000));
    expect(report.remainingGapMinor).toBe(0);
  });

  it("explains why other customers and bills are not used", () => {
    expect(report.receivables.notChased.find((n) => n.sourceId === "NGT-310")?.reason).toMatch(/only pays on Fridays.*late on 5 of its last 6/);
    expect(report.payables.fixed.find((f) => f.sourceId === "PAY-1207")?.reason).toMatch(/never deferred/);
    const produce = report.payables.options.find((o) => o.sourceId === "VFP-7740");
    expect(produce).toMatchObject({ severity: "high" });
    expect(produce?.consequences.join(" ")).toMatch(/Wednesday's 05:00 delivery/);
  });
});

describe("Act by: Riverside's Monday run closes at noon", () => {
  it("at 08:00 recommends Monday's payment run, acting by 12:00", () => {
    const rec = briefing().recommendations[0];
    expect(rec).toMatchObject({ caseId: "collect-riverside", actBy: "2026-12-04T12:00:00Z", countdown: "4h 0m left" });
    expect(rec.ask).toMatch(/Monday payment run/);
  });

  it("at 12:01 without an agreement surfaces the next viable action and the next run", () => {
    const b = briefing([], FRI_1201);
    const riverside = b.recommendations.find((r) => r.caseId === "collect-riverside" && r.role === "primary")!;
    expect(riverside.actBy).toBe("2026-12-07T15:00:00Z");
    expect(riverside.ask).toMatch(/payment link/);
    expect(riverside.likelihood?.pct).toBe(50);
    const missed = b.alerts.find((a) => a.id === "missed:collect-riverside")!;
    expect(missed.title).toMatch(/Monday payment run closed Fri 4 Dec, 12:00 without an agreement/);
    expect(missed.body).toMatch(/Their next run is Wed 9 Dec .*too late for Tue 8 Dec\. Next viable action: Collect £1,800 from Riverside Café by payment link, act by 15:00 Monday/);
    expect(b.recommendations.some((r) => r.role === "backup" && r.caseId === "collect-jericho-deli")).toBe(true);
  });

  it("keeps the Monday plan after noon when Riverside agreed before the cutoff", () => {
    const agreed = event({ eventId: "a1", status: "agreed", recordedAt: "2026-12-04T09:05:00Z" });
    const b = briefing([packagingAgreed, agreed], FRI_1201);
    expect(b.alerts.some((a) => a.id.startsWith("missed:"))).toBe(false);
    expect(closingOn(b.forecasts.agreed, "2026-12-08")).toBe(gbp(2_300));
  });
});

describe("Partial reply: Riverside counters £1,000", () => {
  const events = [event(), packagingAgreed, riversideCounter];

  it("shows the counteroffer only in the preview until it is accepted", () => {
    const b = briefing(events, "2026-12-04T09:10:00Z");
    expect(closingOn(b.forecasts.agreed, "2026-12-08")).toBe(gbp(500));
    const counterOnly = buildBriefing({ book, events, now: "2026-12-04T09:10:00Z" }).previewItems.filter((p) => p.status === "countered");
    expect(counterOnly).toHaveLength(1);
    expect(counterOnly[0].terms.amountMinor).toBe(gbp(1_000));
  });

  it("surfaces the remaining £500 gap and the next feasible action", () => {
    const b = briefing(events, "2026-12-04T09:10:00Z");
    const alert = b.alerts.find((a) => a.id === "partial:collect-riverside")!;
    expect(alert.title).toBe("Riverside Café offered £1,000 of the £1,800 asked: £500 still to find");
    expect(alert.body).toMatch(/Next feasible action: Collect £800 from Jericho Deli \(at least £500\), act by 15:00 Monday\./);
    const live = b.recommendations.find((r) => r.role === "live")!;
    expect(live.primaryEvent).toMatchObject({ status: "agreed", amountMinor: gbp(1_000), effectiveDate: "2026-12-07" });
  });

  it("after acceptance: Tuesday £1,500, £500 below the buffer, Wednesday keeps £3,500 of RIV-1042", () => {
    const accepted = event({ eventId: "accept", status: "agreed", amountMinor: 100_000, recordedAt: "2026-12-04T09:20:00Z" });
    const b = briefing([...events, accepted], "2026-12-04T09:30:00Z");
    expect(closingOn(b.forecasts.agreed, "2026-12-08")).toBe(gbp(1_500));
    expect(b.forecasts.agreed.firstBreach?.gapMinor).toBe(gbp(500));
    expect(remainingOnOriginalDate(b.forecasts.agreed, "RIV-1042")).toBe(gbp(3_500));
    expect(b.forecasts.agreed.finalClosingMinor).toBe(gbp(5_000));
    expect(b.kpis.find((k) => k.id === "needed")?.value).toBe("£500");
  });
});

describe("Why is this late?", () => {
  const diagnoses = plan().receivables.diagnoses;
  const find = (id: string) => diagnoses.find((d) => d.sourceId === id)!;

  it("missing PO: send the PO before the payment-run cutoff", () => {
    const d = find("OCK-221");
    expect(d).toMatchObject({ primary: "missing_paperwork", reasons: ["missing_paperwork"] });
    expect(d.action).toMatchObject({ kind: "send_document", label: "Send the PO before the cutoff", actBy: "2026-12-08T12:00:00Z", immediateCashImpactMinor: 0 });
    expect(d.action?.impactNote).toMatch(/slips to Thu 17 Dec/);
  });

  it("Northgate: payment-run timing plus repeat late payment triggers a terms review with zero immediate cash impact", () => {
    const d = find("NGT-310");
    expect(d.primary).toBe("repeat_late_payment");
    expect(d.reasons).toEqual(["repeat_late_payment", "payment_run_timing"]);
    expect(d.pattern).toMatchObject({ total: 6, late: 5, extensionRequests: 3, averageDaysLate: 8 });
    expect(d.action).toMatchObject({ kind: "review_terms", actBy: "2026-12-09T17:00:00Z", immediateCashImpactMinor: 0 });
    expect(d.termsReview?.options.map((o) => o.label)).toEqual(["Deposit", "Exposure limit", "Payment terms"]);
    expect(d.termsReview?.options[0].detail).toMatch(/25% \(£1,000\)/);
  });

  it("distinguishes a dispute and flags an unknown reason for confirmation", () => {
    expect(find("IFT-104")).toMatchObject({ primary: "dispute", action: { kind: "resolve_dispute", actBy: "2026-12-07T12:00:00Z" } });
    expect(find("SBS-061")).toMatchObject({ primary: "unknown", needsConfirmation: true, action: { kind: "confirm_reason", actBy: "2026-12-04T17:00:00Z" } });
    expect(find("RIV-1042").primary).toBe("on_time");
  });
});

describe("results are computed from the inputs", () => {
  it("a bigger packaging bill shrinks the Riverside ask", () => {
    const b = cloneBook();
    b.payables.find((p) => p.id === "PKG-209")!.amountMinor = gbp(2_000);
    b.payables.find((p) => p.id === "VFP-7740")!.amountMinor = gbp(3_500);
    const steps = plan([], FRI_0800, b).steps;
    expect(steps.map((s) => [s.candidate.caseId, s.amountMinor])).toEqual([
      ["extend-packaging", gbp(2_000)],
      ["collect-riverside", gbp(1_300)],
    ]);
  });

  it("moving Riverside's cutoff to 10:00 moves the deadline", () => {
    const b = cloneBook();
    b.buyers.find((x) => x.id === "riverside-cafe")!.paymentRuns[0].cutoff.time = "10:00";
    expect(plan([], FRI_0800, b).steps[1].candidate.actBy).toBe("2026-12-04T10:00:00Z");
  });
});

describe("briefing basics", () => {
  it("never changes today's bank balance because of promises", () => {
    const b = briefing([packagingAgreed, event({ eventId: "a", status: "agreed", recordedAt: "2026-12-04T09:05:00Z" })], "2026-12-04T09:30:00Z");
    expect(b.kpis[0]).toMatchObject({ id: "bank", value: "£10,000" });
    for (const f of Object.values(b.forecasts)) expect(f.openingMinor).toBe(gbp(10_000));
    expect(b.kpis.find((k) => k.id === "shortfall")?.value).toBe("None");
  });

  it("hides events recorded after the demo clock", () => {
    const b = briefing([riversideCounter], FRI_0800);
    expect(b.events).toEqual([]);
    expect(b.hiddenEvents).toEqual({ count: 1, earliest: "2026-12-04T09:05:00Z" });
  });

  it("orders actions by deadline and gives each a counterparty, invoice, ask, deadline, reason and impact", () => {
    const recs = briefing().recommendations;
    const times = recs.map((r) => Date.parse(r.actBy));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const r of recs) {
      expect(r.counterparty && r.sourceId && r.ask && r.actByLabel && r.reason && r.impact.note).toBeTruthy();
    }
  });
});
