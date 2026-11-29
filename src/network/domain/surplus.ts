import { BUSINESS } from "./cases";
import { compareToBenchmark, VINE_TOMATO_BENCHMARK } from "./benchmark";
import { formatGBP, formatPerKg, multiplyPence, type Pence } from "./money";
import { formatDay, formatInstant, isAfter, isBefore, londonDate, londonInstant, londonTime, type Instant } from "./time";

/** FICTIONAL DEMO DATA for the surplus-sale workflow. Quantities are whole kilograms; money is pence. */
export interface Lot {
  id: string;
  product: string;
  variety: "vine";
  ripeness: "ripe";
  onHandKg: number;
  reservedKg: number;
  forecastDemandKg: number;
  usableUntil: Instant;
}

export interface Candidate {
  id: string;
  name: string;
  fictional: true;
  member: boolean;
  category: string;
  distanceKm: number;
  needs: { variety: "vine" | "any"; ripeness: "ripe" | "firm"; use: string };
  quantityKg: number;
  pricePerKgPence: Pence;
  pickup: { from: Instant; to: Instant };
  payment: { label: string; days: number };
  usualPricePerKgPence?: Pence;
}

export type MatchStatus = "offered" | "buyer_confirmed" | "confirmed" | "collected" | "cancelled";

export interface Match {
  id: string;
  lotId: string;
  candidateId: string;
  quantityKg: number;
  pricePerKgPence: Pence;
  pickup: { from: Instant; to: Instant };
  status: MatchStatus;
  offeredAt: Instant;
  buyerConfirmedAt?: Instant;
  ownerConfirmedAt?: Instant;
  collectedAt?: Instant;
  collectionSlot?: string;
}

export interface TransferRecord {
  id: string;
  matchId: string;
  lotId: string;
  from: string;
  to: string;
  product: string;
  quantityKg: number;
  pricePerKgPence: Pence;
  proceedsPence: Pence;
  collectedAt: Instant;
  payment: string;
}

export interface SurplusState {
  lot: Lot;
  candidates: Candidate[];
  match?: Match;
  transfers: TransferRecord[];
}

export const PARTICIPANT_ID = "ember-basil";

export function seedSurplus(): SurplusState {
  return {
    lot: {
      id: "LOT-TOM-1203",
      product: "Vine tomatoes",
      variety: "vine",
      ripeness: "ripe",
      onHandKg: 100,
      reservedKg: 0,
      forecastDemandKg: 60,
      usableUntil: londonInstant("2026-12-05", "18:00"),
    },
    candidates: [
      {
        id: PARTICIPANT_ID,
        name: "Ember & Basil Pizza",
        fictional: true,
        member: true,
        category: "Pizza restaurant",
        distanceKm: 0.6,
        needs: { variety: "vine", ripeness: "ripe", use: "weekend sauce prep" },
        quantityKg: 40,
        pricePerKgPence: 120,
        pickup: { from: londonInstant("2026-12-04", "15:00"), to: londonInstant("2026-12-04", "17:00") },
        payment: { label: "Pays on collection", days: 0 },
        usualPricePerKgPence: 165,
      },
      {
        id: "magpie-soup",
        name: "Magpie Soup Co.",
        fictional: true,
        member: true,
        category: "Soup kitchen and caterer",
        distanceKm: 2.1,
        needs: { variety: "any", ripeness: "ripe", use: "tomato soup batches" },
        quantityKg: 25,
        pricePerKgPence: 90,
        pickup: { from: londonInstant("2026-12-05", "09:00"), to: londonInstant("2026-12-05", "11:00") },
        payment: { label: "Pays within 14 days", days: 14 },
      },
      {
        id: "summertown-bistro",
        name: "Summertown Bistro",
        fictional: true,
        member: true,
        category: "Bistro",
        distanceKm: 3.2,
        needs: { variety: "vine", ripeness: "ripe", use: "Monday's specials" },
        quantityKg: 40,
        pricePerKgPence: 130,
        pickup: { from: londonInstant("2026-12-07", "10:00"), to: londonInstant("2026-12-07", "11:00") },
        payment: { label: "Pays within 7 days", days: 7 },
      },
      {
        id: "jericho-deli",
        name: "Jericho Deli",
        fictional: true,
        member: true,
        category: "Deli",
        distanceKm: 2.4,
        needs: { variety: "any", ripeness: "firm", use: "sandwich slicing" },
        quantityKg: 15,
        pricePerKgPence: 140,
        pickup: { from: londonInstant("2026-12-04", "16:00"), to: londonInstant("2026-12-04", "18:00") },
        payment: { label: "Pays on collection", days: 0 },
      },
    ],
    transfers: [],
  };
}

const ACTIVE: MatchStatus[] = ["offered", "buyer_confirmed", "confirmed"];

export function heldKg(state: SurplusState): number {
  return state.match && ACTIVE.includes(state.match.status) ? state.match.quantityKg : 0;
}

/** Surplus = available stock after reservations and forecast demand, minus quantity already promised. */
export function surplusKg(lot: Lot, held = 0): number {
  return Math.max(0, lot.onHandKg - lot.reservedKg - lot.forecastDemandKg - held);
}

export interface Evaluation {
  candidate: Candidate;
  eligible: boolean;
  fit: "exact" | "compatible" | "unsuitable";
  usableKg: number;
  proceedsPence: Pence;
  reasons: string[];
  factors: { label: string; value: string; ok: boolean }[];
}

const window = (p: { from: Instant; to: Instant }) =>
  londonDate(p.from) === londonDate(p.to) ? `${formatDay(londonDate(p.from))}, ${londonTime(p.from)}–${londonTime(p.to)}` : `${formatInstant(p.from)} – ${formatInstant(p.to)}`;

export const pickupWindow = window;

export function evaluate(lot: Lot, c: Candidate, availableKg: number): Evaluation {
  const reasons: string[] = [];
  const productOk = c.needs.ripeness === lot.ripeness && (c.needs.variety === "any" || c.needs.variety === lot.variety);
  if (!productOk) reasons.push(`Needs ${c.needs.ripeness} tomatoes for ${c.needs.use}; this lot is ${lot.ripeness} ${lot.variety} tomatoes.`);
  const pickupOk = !isAfter(c.pickup.to, lot.usableUntil);
  if (!pickupOk) reasons.push(`Collects ${window(c.pickup)}, after the usable window ends ${formatInstant(lot.usableUntil)}.`);
  const usableKg = productOk && pickupOk ? Math.min(c.quantityKg, availableKg) : 0;
  if (productOk && pickupOk && usableKg === 0) reasons.push("No surplus left to offer.");
  const eligible = productOk && pickupOk && usableKg > 0;
  return {
    candidate: c,
    eligible,
    fit: !productOk ? "unsuitable" : c.needs.variety === lot.variety ? "exact" : "compatible",
    usableKg,
    proceedsPence: multiplyPence(usableKg, c.pricePerKgPence),
    reasons,
    factors: [
      { label: "Product", value: productOk ? (c.needs.variety === lot.variety ? "Same variety, ripe is right for the use" : "Any ripe tomatoes") : `Needs ${c.needs.ripeness}`, ok: productOk },
      { label: "Quantity", value: `${Math.min(c.quantityKg, availableKg)} of ${availableKg} kg`, ok: c.quantityKg >= availableKg },
      { label: "Distance", value: `${c.distanceKm.toFixed(1)} km`, ok: c.distanceKm <= 3 },
      { label: "Pickup", value: window(c.pickup), ok: pickupOk },
      { label: "Payment", value: c.payment.label, ok: c.payment.days === 0 },
    ],
  };
}

/** Eligible buyers first, ranked by product fit, usable quantity, distance, pickup deadline, payment timing. */
export function rankCandidates(state: SurplusState): Evaluation[] {
  const available = surplusKg(state.lot);
  const evals = state.candidates.map((c) => evaluate(state.lot, c, available));
  const fitRank = { exact: 0, compatible: 1, unsuitable: 2 };
  return evals.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      fitRank[a.fit] - fitRank[b.fit] ||
      b.usableKg - a.usableKg ||
      a.candidate.distanceKm - b.candidate.distanceKm ||
      Date.parse(a.candidate.pickup.to) - Date.parse(b.candidate.pickup.to) ||
      a.candidate.payment.days - b.candidate.payment.days,
  );
}

export function explainBest(state: SurplusState, best: Evaluation | undefined): string {
  if (!best?.eligible) return "No eligible buyer can use this lot before quality declines.";
  const c = best.candidate;
  const all = best.usableKg === surplusKg(state.lot) ? `all ${best.usableKg} kg` : `${best.usableKg} kg`;
  return `${c.name} is the best match: it can use ${all} of the same ripe ${state.lot.variety} tomatoes for ${c.needs.use}, collects ${window(c.pickup)} from ${c.distanceKm.toFixed(1)} km away, and ${c.payment.days === 0 ? `pays ${formatGBP(best.proceedsPence, { pence: true })} on collection` : `pays ${formatGBP(best.proceedsPence, { pence: true })} within ${c.payment.days} days`}.`;
}

export interface Featured {
  title: string;
  lotId: string;
  availableKg: number;
  pickup: string;
  buyer: string;
  pricePerKg: string;
  pricePerKgPence: Pence;
  proceedsPence: Pence;
  benchmark: { pencePerKg: Pence; date: string; label: string; diffPence: Pence; diffPct: number };
}

export function featured(state: SurplusState): Featured {
  const available = surplusKg(state.lot);
  const best = rankCandidates(state)[0];
  const c = best.candidate;
  const cmp = compareToBenchmark(c.pricePerKgPence);
  return {
    title: `${available} kg of surplus vine tomatoes`,
    lotId: state.lot.id,
    availableKg: available,
    pickup: window(c.pickup),
    buyer: c.name,
    pricePerKg: formatPerKg(c.pricePerKgPence),
    pricePerKgPence: c.pricePerKgPence,
    proceedsPence: best.proceedsPence,
    benchmark: { pencePerKg: VINE_TOMATO_BENCHMARK.pencePerKg, date: VINE_TOMATO_BENCHMARK.date, label: VINE_TOMATO_BENCHMARK.label, ...cmp },
  };
}

export type SurplusAction =
  | { action: "offer"; candidateId: string; quantityKg?: number; pricePerKgPence?: Pence }
  | { action: "buyer-confirm"; slot?: string }
  | { action: "owner-confirm" }
  | { action: "collect" }
  | { action: "cancel" };

export type SurplusResult = { ok: true; state: SurplusState; message: string } | { ok: false; error: string };

export function applySurplus(prev: SurplusState, input: SurplusAction, now: Instant): SurplusResult {
  const state = structuredClone(prev);
  const m = state.match;
  const active = m && ACTIVE.includes(m.status);
  switch (input.action) {
    case "offer": {
      const c = state.candidates.find((x) => x.id === input.candidateId);
      if (!c) return { ok: false, error: "Unknown buyer." };
      if (active) {
        const holder = state.candidates.find((x) => x.id === m!.candidateId)!;
        return { ok: false, error: `All ${m!.quantityKg} kg are already promised to ${holder.name}. Cancel that offer before promising the stock again.` };
      }
      const available = surplusKg(state.lot, heldKg(state));
      const ev = evaluate(state.lot, c, available);
      if (!ev.eligible) return { ok: false, error: `${c.name} isn't eligible: ${ev.reasons.join(" ")}` };
      const qty = input.quantityKg ?? ev.usableKg;
      if (!Number.isSafeInteger(qty) || qty <= 0 || qty > ev.usableKg) return { ok: false, error: `Offer between 1 and ${ev.usableKg} kg.` };
      if (isAfter(now, c.pickup.to)) return { ok: false, error: `${c.name}'s pickup window has closed.` };
      const price = input.pricePerKgPence ?? c.pricePerKgPence;
      if (!Number.isSafeInteger(price) || price < 1) return { ok: false, error: "The price must be a whole number of pence per kg, at least 1p." };
      state.match = { id: `MATCH-${state.lot.id}-${c.id}`, lotId: state.lot.id, candidateId: c.id, quantityKg: qty, pricePerKgPence: price, pickup: c.pickup, status: "offered", offeredAt: now };
      return { ok: true, state, message: `${qty} kg held for ${c.name} until ${formatInstant(c.pickup.to)}.` };
    }
    case "buyer-confirm":
      if (!m || m.status !== "offered") return { ok: false, error: "There is no open offer for the buyer to confirm." };
      Object.assign(m, { status: "buyer_confirmed", buyerConfirmedAt: now, collectionSlot: input.slot?.slice(0, 40) || londonTime(m.pickup.to) });
      return { ok: true, state, message: "Buyer confirmed quantity and collection (simulated network member reply)." };
    case "owner-confirm":
      if (!m || m.status !== "buyer_confirmed") return { ok: false, error: "Wait for the buyer to confirm first." };
      Object.assign(m, { status: "confirmed", ownerConfirmedAt: now });
      return { ok: true, state, message: "Both parties confirmed. Stock stays held until collection." };
    case "collect": {
      if (!m || m.status !== "confirmed") return { ok: false, error: "Both parties must confirm before collection." };
      if (isBefore(now, m.pickup.from)) return { ok: false, error: `Collection opens ${formatInstant(m.pickup.from)}. Move the demo clock forward to record it.` };
      const c = state.candidates.find((x) => x.id === m.candidateId)!;
      Object.assign(m, { status: "collected", collectedAt: now });
      state.lot.onHandKg -= m.quantityKg;
      state.lot.forecastDemandKg = Math.min(state.lot.forecastDemandKg, state.lot.onHandKg);
      state.transfers.push({
        id: `TRF-${state.lot.id}-${String(state.transfers.length + 1).padStart(2, "0")}`,
        matchId: m.id,
        lotId: state.lot.id,
        from: BUSINESS.name,
        to: c.name,
        product: `${state.lot.product} (${state.lot.ripeness})`,
        quantityKg: m.quantityKg,
        pricePerKgPence: m.pricePerKgPence,
        proceedsPence: multiplyPence(m.quantityKg, m.pricePerKgPence),
        collectedAt: now,
        payment: c.payment.label,
      });
      return { ok: true, state, message: `Collected: ${m.quantityKg} kg transferred from ${state.lot.id}.` };
    }
    case "cancel":
      if (!active) return { ok: false, error: "Nothing to cancel." };
      m!.status = "cancelled";
      return { ok: true, state, message: "Offer cancelled; stock released." };
  }
}
