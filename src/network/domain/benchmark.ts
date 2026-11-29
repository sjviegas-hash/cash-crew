import defra from "../data/defra-vine-tomatoes.json";
import type { Pence } from "./money";
import { formatDay, type ISODate } from "./time";

/** Dated Defra wholesale benchmark (cached snapshot, works offline). */
export interface Benchmark {
  item: string;
  pencePerKg: Pence;
  date: ISODate;
  label: string;
  source: string;
  dataset: string;
  markets: string;
  attribution: string;
  licence: string;
  licenceUrl: string;
}

const latest = defra.series[0];

export const VINE_TOMATO_BENCHMARK: Benchmark = {
  item: defra.item,
  pencePerKg: latest.pencePerKg,
  date: latest.date,
  label: `Defra wholesale, ${formatDay(latest.date)} ${latest.date.slice(0, 4)}`,
  source: defra.source,
  dataset: defra.dataset,
  markets: defra.markets,
  attribution: defra.attribution,
  licence: defra.licence,
  licenceUrl: defra.licenceUrl,
};

export function compareToBenchmark(pencePerKg: Pence, benchmark: Benchmark = VINE_TOMATO_BENCHMARK) {
  const diffPence = pencePerKg - benchmark.pencePerKg;
  return { diffPence, diffPct: Math.round((diffPence / benchmark.pencePerKg) * 100) };
}
