import { describe, expect, it } from "vitest";
import { FRIDAY_BOOK as book } from "@/cash/fixtures/friday-grocer";
import { gbp } from "@/cash/money";
import { VINE_TOMATO_BENCHMARK } from "@/network/domain/benchmark";
import { checkLimit, defaultLimit, limitView } from "./limits";

const riverside = { id: "RIV-1042", ref: "RIV-1042", kind: "collection" as const };
const cherwell = { id: "PKG-209", ref: "PKG-209", kind: "extension" as const };
const tomatoes = { id: "LOT-TOM-1203", ref: "LOT-TOM-1203", kind: "surplus" as const };

describe("owner limits", () => {
  it("defaults Riverside's floor to the amount that still keeps the £2,000 buffer", () => {
    expect(defaultLimit(riverside, book)).toMatchObject({ kind: "floor", valueMinor: gbp(1_500) });
  });

  it("flags a £1,000 counteroffer as below the floor and passes £1,500", () => {
    const floor = { kind: "floor" as const, valueMinor: gbp(1_500) };
    expect(checkLimit(floor, riverside, { amountMinor: gbp(1_000) }, book)).toEqual({ within: false, text: "£1,000 is below your £1,500 minimum" });
    expect(checkLimit(floor, riverside, { amountMinor: gbp(1_500) }, book)?.within).toBe(true);
  });

  it("defaults the surplus price floor to half the Defra price and flags 10p/kg", () => {
    const limit = defaultLimit(tomatoes, book)!;
    expect(limit).toMatchObject({ kind: "price", valueMinor: Math.ceil(VINE_TOMATO_BENCHMARK.pencePerKg / 2) });
    expect(checkLimit(limit, tomatoes, { pricePerKgPence: 10 }, book)?.within).toBe(false);
    expect(checkLimit(limit, tomatoes, { pricePerKgPence: 120 }, book)?.within).toBe(true);
  });

  it("allows no fees on extensions by default; Cherwell's move costs nothing", () => {
    const limit = defaultLimit(cherwell, book)!;
    expect(limit).toMatchObject({ kind: "fee", valueMinor: 0 });
    expect(checkLimit(limit, cherwell, { amountMinor: gbp(1_500) }, book)).toEqual({ within: true, text: "No fee, within your limit" });
  });

  it("uses the owner's own value when set", () => {
    const view = limitView(riverside, book, { "RIV-1042": gbp(900) }, { amountMinor: gbp(1_000) });
    expect(view).toMatchObject({ source: "you", valueMinor: gbp(900), check: { within: true } });
  });
});
