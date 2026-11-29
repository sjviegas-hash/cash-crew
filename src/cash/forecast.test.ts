import { describe, expect, it } from "vitest";
import { FRIDAY_BOOK } from "./fixtures/friday-grocer";
import { DECEMBER_PROJECTIONS, FORECAST_THROUGH } from "./fixtures/projections";
import { buildForecast, closingOn, remainingOnOriginalDate } from "./forecast";
import { gbp } from "./money";
import type { Terms } from "./types";

const packaging: Terms = { caseId: "extend-packaging", sourceId: "PKG-209", kind: "supplier_extension", amountMinor: gbp(1_500), effectiveDate: "2026-12-11", basis: "agreed", label: "test" };
const riverside = (pounds: number): Terms => ({ caseId: "collect-riverside", sourceId: "RIV-1042", kind: "collection", amountMinor: gbp(pounds), effectiveDate: "2026-12-07", basis: "agreed", label: "test" });

const closes = (terms: Terms[]) => buildForecast(FRIDAY_BOOK, { view: "agreed", terms }).days.map((d) => [d.date, d.closingMinor / 100]);

describe("Friday scenario forecast (integer pence)", () => {
  it("reproduces every baseline closing balance", () => {
    expect(closes([])).toEqual([
      ["2026-12-04", 8_500],
      ["2026-12-05", 8_500],
      ["2026-12-06", 8_500],
      ["2026-12-07", 4_500],
      ["2026-12-08", -1_000],
      ["2026-12-09", 2_500],
      ["2026-12-10", 3_500],
      ["2026-12-11", 5_000],
    ]);
  });

  it("flags Tuesday as £1,000 overdrawn and £3,000 below the £2,000 buffer", () => {
    const f = buildForecast(FRIDAY_BOOK, { view: "baseline" });
    expect(f.firstBreach).toEqual({ date: "2026-12-08", closingMinor: gbp(-1_000), gapMinor: gbp(3_000) });
    expect(f.lowest).toEqual({ date: "2026-12-08", closingMinor: gbp(-1_000) });
  });

  it("matches the daily in/out totals of the shared table", () => {
    const f = buildForecast(FRIDAY_BOOK, { view: "baseline" });
    expect(f.days.map((d) => [d.inMinor / 100, d.outMinor / 100])).toEqual([
      [3_000, 4_500], [0, 0], [0, 0], [2_000, 6_000], [0, 5_500], [4_500, 1_000], [2_500, 1_500], [4_000, 2_500],
    ]);
  });

  it.each([
    ["packaging extension alone", [packaging], 500, 4_500],
    ["packaging + full £1,800 Riverside collection", [packaging, riverside(1_800)], 2_300, 2_700],
    ["packaging + accepted £1,000 counteroffer", [packaging, riverside(1_000)], 1_500, 3_500],
  ])("%s", (_name, terms, tuesday, riversideWednesday) => {
    const f = buildForecast(FRIDAY_BOOK, { view: "agreed", terms });
    expect(closingOn(f, "2026-12-08")).toBe(gbp(tuesday));
    expect(closingOn(f, "2026-12-11")).toBe(gbp(5_000));
    expect(remainingOnOriginalDate(f, "RIV-1042")).toBe(gbp(riversideWednesday));
    expect(f.openingMinor).toBe(gbp(10_000));
    for (const d of f.days) expect(Number.isSafeInteger(d.closingMinor)).toBe(true);
  });
});

describe("forecast edge cases", () => {
  it("forecasts through the last changed payment date so a moved bill stays visible", () => {
    const f = buildForecast(FRIDAY_BOOK, { view: "agreed", terms: [{ ...packaging, effectiveDate: "2026-12-18" }] });
    expect(f.endDate).toBe("2026-12-18");
    expect(f.extended?.reason).toBe("PKG-209 moved to Fri 18 Dec");
    expect(closingOn(f, "2026-12-18")).toBe(gbp(5_000));
  });

  it("uses bank settlements as actual cash without double counting the agreement", () => {
    const paid = { id: "b1", bookedOn: "2026-12-07", amountMinor: gbp(1_800), sourceId: "RIV-1042", description: "Riverside", origin: "demo_bank_feed" as const };
    const f = buildForecast(FRIDAY_BOOK, { view: "agreed", terms: [packaging, riverside(1_800)], bankLines: [...FRIDAY_BOOK.bankLines, paid] });
    const monday = f.days.find((d) => d.date === "2026-12-07")!;
    expect(monday.lines.filter((l) => l.sourceId === "RIV-1042").map((l) => [l.basis, l.amountMinor])).toEqual([["settled", gbp(1_800)]]);
    expect(closingOn(f, "2026-12-08")).toBe(gbp(2_300));
    expect(remainingOnOriginalDate(f, "RIV-1042")).toBe(gbp(2_700));
  });

  it("leaves disputed and unexplained invoices out of the forecast", () => {
    const f = buildForecast(FRIDAY_BOOK, { view: "baseline" });
    expect(f.notForecast.map((n) => n.sourceId)).toEqual(["IFT-104", "SBS-061"]);
  });
});

describe("28-day forecast with projected recurring flows", () => {
  const long = (terms: Terms[] = []) =>
    buildForecast(FRIDAY_BOOK, { view: "agreed", terms, through: FORECAST_THROUGH, projections: DECEMBER_PROJECTIONS });

  it("runs from Fri 4 to Thu 31 Dec without changing the first week", () => {
    const f = long();
    expect(f.days).toHaveLength(28);
    expect(f.endDate).toBe("2026-12-31");
    expect(f.days.slice(0, 8).map((d) => d.closingMinor)).toEqual(buildForecast(FRIDAY_BOOK, { view: "agreed" }).days.map((d) => d.closingMinor));
  });

  it("keeps Tuesday 8 Dec as the only day below the buffer", () => {
    const f = long();
    expect(f.days.filter((d) => d.closingMinor < FRIDAY_BOOK.minimumBalanceMinor).map((d) => d.date)).toEqual(["2026-12-08"]);
    expect(Math.min(...f.days.slice(8).map((d) => d.closingMinor))).toBe(gbp(3_100));
    expect(f.finalClosingMinor).toBe(gbp(4_200));
  });

  it("labels projected lines and leaves bank holidays empty", () => {
    const f = long();
    expect(f.days.find((d) => d.date === "2026-12-14")!.lines.every((l) => l.basis === "projected")).toBe(true);
    for (const holiday of ["2026-12-25", "2026-12-28"]) expect(f.days.find((d) => d.date === holiday)!.lines).toEqual([]);
  });

  it("moves agreed terms the same way over the long horizon", () => {
    expect(closingOn(long([packaging, riverside(1_000)]), "2026-12-08")).toBe(gbp(1_500));
    expect(long([packaging, riverside(1_000)]).finalClosingMinor).toBe(gbp(4_200));
  });
});
