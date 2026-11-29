import { BUSINESS } from "./cases";
import { formatGBP, multiplyPence, type Pence } from "./money";
import { formatInstant, isAfter, londonInstant, type Instant } from "./time";

/** FICTIONAL DEMO DATA for consolidated purchasing. Savings are price differences, never cash receipts. */
export interface Participant {
  id: string;
  name: string;
  owner: boolean;
  cases: number;
  freightSharePence: Pence;
  status: "joined" | "dropped" | "invited";
  acceptedVersion?: number;
}

export interface GroupBuyState {
  id: string;
  supplier: string;
  product: string;
  spec: string;
  soloUnitPence: Pence;
  tier: { minCases: number; unitPence: Pence };
  depositBps: number;
  depositDue: Instant;
  quoteExpires: Instant;
  delivery: string;
  termsVersion: number;
  participants: Participant[];
  order?: { placedAt: Instant; termsVersion: number; cases: number; unitPence: Pence };
  log: { at: Instant; text: string }[];
}

export function seedGroupBuy(): GroupBuyState {
  return {
    id: "GB-PKG-1204",
    supplier: "Thames Valley Packaging",
    product: "Kraft carrier bags",
    spec: "Case of 250 recycled kraft carrier bags, 32 × 42 cm",
    soloUnitPence: 1200,
    tier: { minCases: 50, unitPence: 1050 },
    depositBps: 2_000,
    depositDue: londonInstant("2026-12-07", "12:00"),
    quoteExpires: londonInstant("2026-12-07", "17:00"),
    delivery: `One consolidated delivery to ${BUSINESS.name} on Thu 10 Dec, 07:00–09:00; partners collect their cases by Fri 11 Dec, 17:00.`,
    termsVersion: 1,
    participants: [
      { id: BUSINESS.id, name: BUSINESS.name, owner: true, cases: 30, freightSharePence: 1_500, status: "joined" },
      { id: "kiln-hearth", name: "Kiln & Hearth Bakery", owner: false, cases: 20, freightSharePence: 1_000, status: "joined", acceptedVersion: 1 },
      { id: "fieldfare-kitchen", name: "Fieldfare Kitchen", owner: false, cases: 20, freightSharePence: 1_000, status: "invited" },
    ],
    log: [],
  };
}

const joined = (s: GroupBuyState) => s.participants.filter((p) => p.status === "joined");
export const totalCases = (s: GroupBuyState) => joined(s).reduce((n, p) => n + p.cases, 0);
export const tierMet = (s: GroupBuyState) => totalCases(s) >= s.tier.minCases;
export const unitPrice = (s: GroupBuyState) => (tierMet(s) ? s.tier.unitPence : s.soloUnitPence);

export interface Economics {
  soloPence: Pence;
  unitPence: Pence;
  goodsPence: Pence;
  freightPence: Pence;
  groupPence: Pence;
  savingPence: Pence;
  depositPence: Pence;
}

/** Each party's own delivered cost: goods at the shared unit price plus its consolidated-freight share. */
export function economics(s: GroupBuyState, p: Participant): Economics {
  const soloPence = multiplyPence(p.cases, s.soloUnitPence);
  const unitPence = unitPrice(s);
  const goodsPence = multiplyPence(p.cases, unitPence);
  const freightPence = tierMet(s) ? p.freightSharePence : 0;
  const groupPence = goodsPence + freightPence;
  return { soloPence, unitPence, goodsPence, freightPence, groupPence, savingPence: soloPence - groupPence, depositPence: Math.round((goodsPence * s.depositBps) / 10_000) };
}

export function stillNeeded(s: GroupBuyState): number {
  return Math.max(0, s.tier.minCases - totalCases(s));
}

/** Actionable only when every joined participant accepted the current terms version, before expiry. */
export function actionable(s: GroupBuyState, now: Instant): { ok: boolean; reason: string } {
  if (s.order) return { ok: false, reason: "Order already placed." };
  if (isAfter(now, s.quoteExpires)) return { ok: false, reason: `Quote expired ${formatInstant(s.quoteExpires)}.` };
  const waiting = joined(s).filter((p) => p.acceptedVersion !== s.termsVersion);
  if (waiting.length) return { ok: false, reason: `Waiting for ${waiting.map((p) => p.name).join(" and ")} to accept terms v${s.termsVersion}.` };
  if (!tierMet(s)) return { ok: false, reason: `${stillNeeded(s)} more cases needed to unlock ${formatGBP(s.tier.unitPence, { pence: true })}/case. At ${formatGBP(s.soloUnitPence, { pence: true })}/case there is no saving from grouping.` };
  return { ok: true, reason: "Everyone accepted the same terms." };
}

export type GroupBuyAction =
  | { action: "accept"; participantId: string }
  | { action: "drop"; participantId: string }
  | { action: "join"; participantId: string }
  | { action: "place-order" };

export type GroupBuyResult = { ok: true; state: GroupBuyState; message: string } | { ok: false; error: string };

function reprice(s: GroupBuyState, now: Instant, why: string) {
  const before = unitPrice({ ...s, participants: s.participants });
  s.termsVersion += 1;
  s.log.push({ at: now, text: `${why} Terms v${s.termsVersion}: ${totalCases(s)} cases at ${formatGBP(unitPrice(s), { pence: true })}/case${before !== unitPrice(s) ? " (repriced)" : ""}. Everyone must accept again.` });
}

export function applyGroupBuy(prev: GroupBuyState, input: GroupBuyAction, now: Instant): GroupBuyResult {
  const s = structuredClone(prev);
  if (s.order) return { ok: false, error: "The order is already placed." };
  const p = "participantId" in input ? s.participants.find((x) => x.id === input.participantId) : undefined;
  if ("participantId" in input && !p) return { ok: false, error: "Unknown participant." };
  switch (input.action) {
    case "accept":
      if (p!.status !== "joined") return { ok: false, error: `${p!.name} isn't in the order.` };
      if (isAfter(now, s.quoteExpires)) return { ok: false, error: "The quote has expired." };
      p!.acceptedVersion = s.termsVersion;
      s.log.push({ at: now, text: `${p!.name} accepted terms v${s.termsVersion}.` });
      return { ok: true, state: s, message: `${p!.name} accepted terms v${s.termsVersion}.` };
    case "drop":
      if (p!.owner) return { ok: false, error: "Use the order screen to withdraw your own order." };
      if (p!.status !== "joined") return { ok: false, error: `${p!.name} isn't in the order.` };
      p!.status = "dropped";
      p!.acceptedVersion = undefined;
      reprice(s, now, `${p!.name} dropped out.`);
      return { ok: true, state: s, message: `${p!.name} dropped out: repriced to ${formatGBP(unitPrice(s), { pence: true })}/case.` };
    case "join":
      if (p!.status === "joined") return { ok: false, error: `${p!.name} is already in.` };
      p!.status = "joined";
      p!.acceptedVersion = undefined;
      reprice(s, now, `${p!.name} joined.`);
      p!.acceptedVersion = s.termsVersion;
      return { ok: true, state: s, message: `${p!.name} joined and accepted terms v${s.termsVersion}.` };
    case "place-order": {
      const check = actionable(s, now);
      if (!check.ok) return { ok: false, error: check.reason };
      s.order = { placedAt: now, termsVersion: s.termsVersion, cases: totalCases(s), unitPence: unitPrice(s) };
      s.log.push({ at: now, text: `Order placed with ${s.supplier}: ${totalCases(s)} cases at ${formatGBP(unitPrice(s), { pence: true })}/case. No cash event is sent; the saving lowers the bill.` });
      return { ok: true, state: s, message: "Order placed (simulated). Deposits are due by the date shown." };
    }
  }
}
