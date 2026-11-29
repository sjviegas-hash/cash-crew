import { describe, expect, it } from "vitest";
import { buildBriefing } from "./briefing";
import { closingOn } from "./forecast";
import { gbp } from "./money";
import { badCaseForecasts } from "./scenario";
import { book, event, packagingAgreed } from "./test-helpers";

describe("bad case: forecast card takings come in at the low end", () => {
  it("cuts each forecast card settlement by its stated variance and nothing else", () => {
    const b = badCaseForecasts(buildBriefing({ book, events: [], now: "2026-12-04T08:00:00Z" }));
    expect(b.shortfallMinor).toBe(gbp(300) + gbp(240));
    expect(closingOn(b.forecasts.baseline, "2026-12-08")).toBe(-gbp(1_300));
    expect(b.book.receivables.find((r) => r.id === "CARD-1203")!.amountMinor).toBe(gbp(3_000));
    expect(b.forecasts.agreed.openingMinor).toBe(gbp(10_000));
  });

  it("shows the risk left after the agents' deals: Tuesday drops below the buffer", () => {
    const riverside = event({ eventId: "riv-agree", status: "agreed", amountMinor: gbp(1_500), recordedAt: "2026-12-04T09:00:00Z" });
    const briefing = buildBriefing({ book, events: [packagingAgreed, riverside], now: "2026-12-04T09:30:00Z" });
    expect(closingOn(briefing.forecasts.agreed, "2026-12-08")).toBe(gbp(2_000));
    expect(closingOn(badCaseForecasts(briefing).forecasts.agreed, "2026-12-08")).toBe(gbp(1_700));
  });
});
