import { describe, expect, it } from "vitest";
import { compareToBenchmark, VINE_TOMATO_BENCHMARK } from "./benchmark";
import { actionable, applyGroupBuy, economics, seedGroupBuy, stillNeeded, unitPrice } from "./groupBuy";
import { rankNearby, SNAPSHOT_META } from "./nearby";
import { buyerView, borrowerView, participantView } from "./privacy";
import { applyIou, availableToLend, iouStatus, seedIou } from "./stockIou";
import { applySurplus, explainBest, featured, rankCandidates, seedSurplus, surplusKg } from "./surplus";

const FRI_9 = "2026-12-04T09:00:00Z";
const FRI_1630 = "2026-12-04T16:30:00Z";

describe("surplus sale: 40 kg of vine tomatoes", () => {
  it("computes 40 kg surplus after reservations and forecast demand, and £48 proceeds at £1.20/kg", () => {
    const s = seedSurplus();
    expect(surplusKg(s.lot)).toBe(40);
    expect(surplusKg({ ...s.lot, reservedKg: 15 })).toBe(25);
    const f = featured(s);
    expect(f).toMatchObject({ title: "40 kg of surplus vine tomatoes", availableKg: 40, pricePerKgPence: 120, proceedsPence: 4800, buyer: "Ember & Basil Pizza", pickup: "Fri 4 Dec, 15:00–17:00" });
  });

  it("compares the offer with the dated Defra benchmark of £1.30/kg on 23 Nov 2026", () => {
    expect(VINE_TOMATO_BENCHMARK).toMatchObject({ pencePerKg: 130, date: "2026-11-23" });
    expect(compareToBenchmark(120)).toEqual({ diffPence: -10, diffPct: -8 });
    expect(featured(seedSurplus()).benchmark).toMatchObject({ pencePerKg: 130, date: "2026-11-23", diffPence: -10 });
  });

  it("ranks the pizza shop first and rules out unsuitable buyers with reasons", () => {
    const ranked = rankCandidates(seedSurplus());
    expect(ranked.map((e) => [e.candidate.id, e.eligible])).toEqual([
      ["ember-basil", true],
      ["magpie-soup", true],
      ["summertown-bistro", false],
      ["jericho-deli", false],
    ]);
    expect(ranked.find((e) => e.candidate.id === "summertown-bistro")!.reasons.join(" ")).toMatch(/after the usable window/);
    expect(ranked.find((e) => e.candidate.id === "jericho-deli")!.reasons.join(" ")).toMatch(/Needs firm tomatoes/);
    expect(explainBest(seedSurplus(), ranked[0])).toBe(
      "Ember & Basil Pizza is the best match: it can use all 40 kg of the same ripe vine tomatoes for weekend sauce prep, collects Fri 4 Dec, 15:00–17:00 from 0.6 km away, and pays £48.00 on collection.",
    );
  });

  it("never promises the same stock twice and records the transfer against the source lot", () => {
    let s = seedSurplus();
    const offer = applySurplus(s, { action: "offer", candidateId: "ember-basil" }, FRI_9);
    expect(offer.ok).toBe(true);
    s = (offer as { state: typeof s }).state;
    const again = applySurplus(s, { action: "offer", candidateId: "magpie-soup" }, FRI_9);
    expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/already promised to Ember & Basil Pizza/) });
    expect(applySurplus(s, { action: "collect" }, FRI_1630).ok).toBe(false);
    for (const step of [{ action: "buyer-confirm" }, { action: "owner-confirm" }, { action: "collect" }] as const) {
      const r = applySurplus(s, step, FRI_1630);
      expect(r.ok).toBe(true);
      s = (r as { state: typeof s }).state;
    }
    expect(s.transfers).toEqual([expect.objectContaining({ lotId: "LOT-TOM-1203", quantityKg: 40, proceedsPence: 4800, to: "Ember & Basil Pizza" })]);
    expect(s.lot.onHandKg).toBe(60);
    expect(surplusKg(s.lot)).toBe(0);
  });

  it("won't record collection before the pickup window opens", () => {
    let s = seedSurplus();
    for (const step of [{ action: "offer", candidateId: "ember-basil" }, { action: "buyer-confirm" }, { action: "owner-confirm" }] as const) s = (applySurplus(s, step, FRI_9) as { state: typeof s }).state;
    expect(applySurplus(s, { action: "collect" }, FRI_9)).toMatchObject({ ok: false, error: expect.stringMatching(/Collection opens Fri 4 Dec, 15:00/) });
  });
});

describe("group buying: 30 + 20 cases of packaging", () => {
  it("shows the grocer £360 alone vs £330 delivered in the group: a £30 saving", () => {
    const s = seedGroupBuy();
    const me = economics(s, s.participants[0]);
    expect(me).toEqual({ soloPence: 36000, unitPence: 1050, goodsPence: 31500, freightPence: 1500, groupPence: 33000, savingPence: 3000, depositPence: 6300 });
    expect(stillNeeded(s)).toBe(0);
  });

  it("reprices when the partner drops out and needs everyone to accept the new terms", () => {
    const s0 = seedGroupBuy();
    const dropped = applyGroupBuy(s0, { action: "drop", participantId: "kiln-hearth" }, FRI_9);
    expect(dropped.ok).toBe(true);
    const s = (dropped as { state: typeof s0 }).state;
    expect(unitPrice(s)).toBe(1200);
    expect(economics(s, s.participants[0])).toMatchObject({ groupPence: 36000, freightPence: 0, savingPence: 0 });
    expect(stillNeeded(s)).toBe(20);
    expect(s.termsVersion).toBe(2);
    const joined = (applyGroupBuy(s, { action: "join", participantId: "fieldfare-kitchen" }, FRI_9) as { state: typeof s }).state;
    expect(unitPrice(joined)).toBe(1050);
    expect(actionable(joined, FRI_9)).toMatchObject({ ok: false, reason: expect.stringMatching(/Fennel & Fig Grocers to accept terms v3/) });
    const accepted = (applyGroupBuy(joined, { action: "accept", participantId: "fennel-and-fig" }, FRI_9) as { state: typeof s }).state;
    expect(actionable(accepted, FRI_9).ok).toBe(true);
    const placed = applyGroupBuy(accepted, { action: "place-order" }, FRI_9);
    expect(placed).toMatchObject({ ok: true });
    expect((placed as { state: typeof s }).state.order).toMatchObject({ cases: 50, unitPence: 1050, termsVersion: 3 });
  });

  it("is not actionable while acceptances are for an older version or after expiry", () => {
    const s = seedGroupBuy();
    expect(actionable(s, FRI_9).ok).toBe(false);
    const accepted = (applyGroupBuy(s, { action: "accept", participantId: "fennel-and-fig" }, FRI_9) as { state: typeof s }).state;
    expect(actionable(accepted, FRI_9).ok).toBe(true);
    expect(actionable(accepted, "2026-12-07T17:30:00Z")).toMatchObject({ ok: false, reason: expect.stringMatching(/expired/) });
  });
});

describe("stock IOU: five sleeves of 12-inch pizza boxes", () => {
  it("tracks availability, acceptance, handover, due date and partial then full return", () => {
    let s = seedIou();
    expect(availableToLend(s)).toBe(6);
    s = (applyIou(s, { action: "accept", iouId: "IOU-BOX12-EMB" }, FRI_9) as { state: typeof s }).state;
    expect(availableToLend(s)).toBe(1);
    expect(applyIou(s, { action: "accept", iouId: "IOU-BOX12-FLD" }, FRI_9)).toMatchObject({ ok: false, error: expect.stringMatching(/Only 1 sleeve free/) });
    s = (applyIou(s, { action: "handover", iouId: "IOU-BOX12-EMB" }, FRI_9) as { state: typeof s }).state;
    const loan = () => s.ious.find((i) => i.id === "IOU-BOX12-EMB")!;
    expect(s.lender.onHandSleeves).toBe(7);
    expect(iouStatus(loan(), FRI_9).label).toBe("On loan · due Mon 7 Dec, 17:00");
    s = (applyIou(s, { action: "return", iouId: "IOU-BOX12-EMB", quantity: 3 }, "2026-12-07T10:00:00Z") as { state: typeof s }).state;
    expect(iouStatus(loan(), "2026-12-07T10:00:00Z")).toEqual({ label: "Partly returned: 2 of 5 outstanding", tone: "warn" });
    expect(iouStatus(loan(), "2026-12-07T18:00:00Z")).toEqual({ label: "Overdue: 2 of 5 sleeves outstanding", tone: "bad" });
    expect(applyIou(s, { action: "return", iouId: "IOU-BOX12-EMB", quantity: 3 }, "2026-12-07T18:00:00Z").ok).toBe(false);
    s = (applyIou(s, { action: "return", iouId: "IOU-BOX12-EMB", quantity: 2 }, "2026-12-08T09:00:00Z") as { state: typeof s }).state;
    expect(loan()).toMatchObject({ status: "returned", returnedQty: 5 });
    expect(s.lender.onHandSleeves).toBe(12);
    expect(loan().movements.map((m) => [m.type, m.quantity])).toEqual([
      ["handover", 5],
      ["return", 3],
      ["return", 2],
    ]);
  });
});

describe("nearby businesses from the cached FSA snapshot", () => {
  it("ranks real Oxford City pizza and Italian kitchens first, all labelled potential match, with attribution", () => {
    const { businesses, total } = rankNearby({ radiusKm: 2, limit: 30 });
    expect(total).toBeGreaterThan(100);
    expect(businesses[0]).toMatchObject({ name: "Tops Pizza Oxford", group: "pizza", label: "Potential match" });
    expect(businesses.every((b) => b.label === "Potential match" && Number.isFinite(b.lat) && Number.isFinite(b.lon))).toBe(true);
    const tiers = businesses.map((b) => (b.group === "pizza" ? 0 : 1));
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    expect(SNAPSHOT_META.attribution).toMatch(/Open Government Licence v3\.0/);
    expect(SNAPSHOT_META.counts.directory).toBe(1514);
  });
});

describe("each party sees only its own economics", () => {
  it("hides the seller's stock, other participants' costs and the lender's stock", () => {
    const buyer = JSON.stringify(buyerView(seedSurplus(), "ember-basil"));
    expect(buyer).not.toMatch(/onHand|forecast|reserved|magpie|Summertown/i);
    const partner = participantView(seedGroupBuy(), "kiln-hearth")!;
    expect(partner.yourEconomics).toMatchObject({ soloPence: 24000, groupPence: 22000, savingPence: 2000 });
    expect(JSON.stringify(partner)).not.toMatch(/36000|33000|31500|6300|"cases":30/);
    expect(JSON.stringify(borrowerView(seedIou(), "IOU-BOX12-EMB"))).not.toMatch(/onHand|ownDemand|Fieldfare/i);
  });
});
