import type { Pence } from "@/cash/money";
import type { Instant } from "@/cash/time";
import type { DeskItem, UrgentRow } from "./types";

export interface UrgencyInput {
  /** When the decision has to be made. */
  deadline?: Instant;
  /** How much the item lifts the lowest balance while there is a shortfall. */
  bufferMinor: Pence;
  /** Operational consequence of missing it, 0–1: 1 = deliveries stop, 0.5 = stock spoils, 0.2 = a dispute drags on. */
  ops: number;
  /** Someone else owes the next reply. */
  waiting: boolean;
}

const WEIGHTS = { buffer: 0.55, deadline: 0.3, ops: 0.15 } as const;
const WAITING_FACTOR = 0.6;
/** Hours at which deadline pressure halves. */
const HALF_LIFE_HOURS = 12;

/**
 * Rank by effect on the cash buffer first, then how soon the decision is due, then what breaks if it slips.
 * A critical supplier payment due today (deadline + ops) still beats a bigger invoice due next week.
 */
export function urgencyScore(u: UrgencyInput, ctx: { now: Instant; gapMinor: Pence }): number {
  const hours = u.deadline ? Math.max(0, (Date.parse(u.deadline) - Date.parse(ctx.now)) / 3_600_000) : undefined;
  const deadline = hours === undefined ? 0.05 : 1 / (1 + hours / HALF_LIFE_HOURS);
  const buffer = ctx.gapMinor > 0 ? Math.min(1, Math.max(0, u.bufferMinor) / ctx.gapMinor) : 0;
  const score = WEIGHTS.buffer * buffer + WEIGHTS.deadline * deadline + WEIGHTS.ops * Math.min(1, Math.max(0, u.ops));
  return Math.round(score * (u.waiting ? WAITING_FACTOR : 1) * 1000) / 1000;
}

/** The short list beside the chart: decisions first by score, including items waiting on someone else. */
export function rankUrgent(items: readonly DeskItem[], limit = 5): UrgentRow[] {
  return items
    .filter((i) => i.urgent && (i.stage === "proposal" || i.stage === "decision" || i.stage === "waiting"))
    .sort((a, b) => b.urgent!.score - a.urgent!.score || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((i) => ({
      ...i.urgent!,
      itemId: i.id,
      section: i.section,
      name: i.name,
      mine: i.stage !== "waiting",
      status: i.stage === "waiting" ? `Waiting on ${i.nextFrom}` : "Your decision",
    }));
}
