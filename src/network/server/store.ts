import { CASE_IDS, DEMO_START, type CaseId } from "../domain/cases";
import { seedGroupBuy, type GroupBuyState } from "../domain/groupBuy";
import { SEED_HISTORY, type HistoryEntry } from "../domain/history";
import { initialCaseState, type CaseState } from "../domain/negotiation";
import { seedIou, type IouState } from "../domain/stockIou";
import { seedSurplus, type SurplusState } from "../domain/surplus";
import type { Instant } from "../domain/time";
import type { FaultMode, OutboxEntry } from "./eventWriter";

/** In-memory demo state (one Node process). Reset from the demo bar; the cash ledger keeps its own store. */
export interface NetworkStore {
  clock: Instant;
  fault: FaultMode;
  cases: Record<CaseId, CaseState>;
  outbox: OutboxEntry[];
  history: HistoryEntry[];
  surplus: SurplusState;
  groupBuy: GroupBuyState;
  iou: IouState;
}

export function seedStore(): NetworkStore {
  return {
    clock: DEMO_START,
    fault: "none",
    cases: Object.fromEntries(CASE_IDS.map((id) => [id, initialCaseState(id)])) as Record<CaseId, CaseState>,
    outbox: [],
    history: structuredClone(SEED_HISTORY),
    surplus: seedSurplus(),
    groupBuy: seedGroupBuy(),
    iou: seedIou(),
  };
}

const g = globalThis as typeof globalThis & { __networkStore?: NetworkStore };

export const getStore = (): NetworkStore => (g.__networkStore ??= seedStore());

export function resetStore(): NetworkStore {
  g.__networkStore = seedStore();
  return g.__networkStore;
}
