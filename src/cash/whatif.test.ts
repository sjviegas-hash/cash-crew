import { describe, expect, it } from "vitest";
import { buildBriefing } from "./briefing";
import { gbp } from "./money";
import { book, event, packagingAgreed, riversideCounter } from "./test-helpers";
import { dayBreakdown } from "./whatif";

const opening = buildBriefing({ book, events: [], now: "2026-12-04T08:00:00Z" });
const items = (on: boolean) => opening.previewItems.map((p) => ({ id: p.id, label: p.toggleLabel, terms: p.terms, on }));

describe("Tuesday what-if breakdown (engine-backed)", () => {
  it("names the two actions beside the chart", () => {
    expect(opening.previewItems.map((p) => p.toggleLabel)).toEqual(["Collect Riverside early", "Extend Cherwell payment"]);
  });

  it("with both switches off: current forecast only, £3,000 below the buffer", () => {
    const b = dayBreakdown(book, { date: "2026-12-08", agreedTerms: opening.agreedTerms, items: items(false), bankLines: opening.bankLines });
    expect(b.baseMinor).toBe(gbp(-1_000));
    expect(b.finalMinor).toBe(gbp(-1_000));
    expect(b.versusBufferMinor).toBe(gbp(-3_000));
    expect(b.rows.map((r) => [r.label, r.on, r.changeMinor])).toEqual([
      ["Collect Riverside early", false, gbp(1_800)],
      ["Extend Cherwell payment", false, gbp(1_500)],
    ]);
  });

  it("with both switches on: −£1,000 + £1,500 + £1,800 = £2,300, £300 above the buffer", () => {
    const b = dayBreakdown(book, { date: "2026-12-08", agreedTerms: opening.agreedTerms, items: items(true), bankLines: opening.bankLines });
    expect(b.baseMinor + b.rows.reduce((t, r) => t + r.changeMinor, 0)).toBe(b.finalMinor);
    expect(b.finalMinor).toBe(gbp(2_300));
    expect(b.versusBufferMinor).toBe(gbp(300));
  });

  it("never moves today's bank balance and keeps next Friday at £5,000", () => {
    const fri = dayBreakdown(book, { date: "2026-12-11", agreedTerms: opening.agreedTerms, items: items(true), bankLines: opening.bankLines });
    expect(fri.finalMinor).toBe(gbp(5_000));
    expect(opening.headline.bankMinor).toBe(gbp(10_000));
  });

  it("after the £1,000 counteroffer and Cherwell are agreed, the current forecast shows £1,500, £500 below", () => {
    const accepted = event({ eventId: "acc", status: "agreed", amountMinor: 100_000, recordedAt: "2026-12-04T09:20:00Z" });
    const b = buildBriefing({ book, events: [event(), packagingAgreed, riversideCounter, accepted], now: "2026-12-04T09:30:00Z" });
    const tue = dayBreakdown(book, { date: "2026-12-08", agreedTerms: b.agreedTerms, items: [], bankLines: b.bankLines });
    expect(tue.finalMinor).toBe(gbp(1_500));
    expect(tue.versusBufferMinor).toBe(gbp(-500));
    expect(b.headline.text).toBe("Tuesday\u2019s cash is £500 below your buffer.");
    expect(b.agreedItems.map((a) => a.toggleLabel)).toEqual(["Collect Riverside early", "Extend Cherwell payment"]);
  });
});
