import { runCashflowAgent } from "@/cash/agents/cashflow";
import { foldCases } from "@/cash/deals";
import { formatGBP, type Pence } from "@/cash/money";
import type { CashBook } from "@/cash/types";
import { VINE_TOMATO_BENCHMARK } from "@/network/domain/benchmark";
import type { Core } from "./items";
import type { LimitCheck, LimitView, Terms } from "./types";

/**
 * The owner's limits. Each item gets a sensible default from the cash engine or a public benchmark,
 * and the owner can change it. The AI never sets or changes a limit.
 * - Money owed to us: the lowest amount the owner will accept (default: what keeps the buffer).
 * - Bills we pay late: the most the owner will pay in fees to move a date (default: no fee).
 * - Stock we sell off: the lowest price per kg (default: half the Defra wholesale price).
 */
const morning = new WeakMap<CashBook, ReturnType<typeof runCashflowAgent>["steps"]>();
function morningSteps(book: CashBook) {
  let steps = morning.get(book);
  if (!steps) {
    steps = runCashflowAgent({ book, bankLines: book.bankLines, now: book.asOf, cases: foldCases(book, [], book.bankLines) }).steps;
    morning.set(book, steps);
  }
  return steps;
}

const perKg = (p: Pence) => (p >= 100 ? `${formatGBP(p)}/kg` : `${p}p/kg`);

export function defaultLimit(core: Pick<Core, "id" | "ref" | "kind">, book: CashBook): Omit<LimitView, "source" | "check"> | undefined {
  if (core.kind === "collection") {
    const step = morningSteps(book).find((s) => s.candidate.sourceId === core.id || s.candidate.sourceId === core.ref);
    if (!step) return undefined;
    const spare = Math.max(0, step.lowestAfterMinor - book.minimumBalanceMinor);
    return { kind: "floor", valueMinor: Math.max(100, step.amountMinor - spare), label: "Lowest you'll accept", hint: `keeps your ${formatGBP(book.minimumBalanceMinor)} buffer` };
  }
  if (core.kind === "extension") return { kind: "fee", valueMinor: 0, label: "Most you'll pay to delay", hint: "no fees unless you allow them" };
  if (core.kind === "surplus") return { kind: "price", valueMinor: Math.ceil(VINE_TOMATO_BENCHMARK.pencePerKg / 2), label: "Lowest price per kg", hint: "half the Defra wholesale price" };
  return undefined;
}

export function formatLimit(kind: LimitView["kind"], valueMinor: Pence): string {
  return kind === "price" ? perKg(valueMinor) : formatGBP(valueMinor);
}

/** Inside or outside the owner's limit, in words the owner reads before approving. */
export function checkLimit(limit: Pick<LimitView, "kind" | "valueMinor">, core: Pick<Core, "id" | "ref">, terms: Terms | undefined, book: CashBook): LimitCheck | undefined {
  if (!terms) return undefined;
  if (limit.kind === "floor" && terms.amountMinor !== undefined) {
    return terms.amountMinor >= limit.valueMinor
      ? { within: true, text: `Within your limit: at least ${formatGBP(limit.valueMinor)}` }
      : { within: false, text: `${formatGBP(terms.amountMinor)} is below your ${formatGBP(limit.valueMinor)} minimum` };
  }
  if (limit.kind === "price" && terms.pricePerKgPence !== undefined) {
    return terms.pricePerKgPence >= limit.valueMinor
      ? { within: true, text: `Within your limit: at least ${perKg(limit.valueMinor)}` }
      : { within: false, text: `${perKg(terms.pricePerKgPence)} is below your ${perKg(limit.valueMinor)} minimum` };
  }
  if (limit.kind === "fee" && terms.amountMinor !== undefined) {
    const bill = book.payables.find((p) => p.id === core.id || p.id === core.ref);
    const fee = Math.round((terms.amountMinor * (bill?.negotiable?.lateFeeBps ?? 0)) / 10_000);
    return fee <= limit.valueMinor
      ? { within: true, text: fee ? `${formatGBP(fee)} fee, within your ${formatGBP(limit.valueMinor)} limit` : "No fee, within your limit" }
      : { within: false, text: `Costs a ${formatGBP(fee)} fee; your limit is ${formatGBP(limit.valueMinor)}` };
  }
  return undefined;
}

/** The limit for an item (the owner's value if set, else the default) and how the given terms compare. */
export function limitView(core: Pick<Core, "id" | "ref" | "kind">, book: CashBook, overrides: Readonly<Record<string, Pence>>, terms: Terms | undefined): LimitView | undefined {
  const base = defaultLimit(core, book);
  if (!base) return undefined;
  const own = overrides[core.id];
  const limit = own !== undefined ? { ...base, valueMinor: own } : base;
  return { ...limit, source: own !== undefined ? "you" : "default", check: checkLimit(limit, core, terms, book) };
}
