import type { Pence } from "@/cash/money";
import { formatDay, type ISODate } from "@/cash/time";
import type { DayPoint } from "./types";

export type Granularity = "daily" | "weekly";
export const RANGES = [7, 14, 28] as const;
export type Range = (typeof RANGES)[number];

/** One point on the chart: a day, or a week of seven days starting today. */
export interface ChartPoint {
  key: string;
  label: string;
  /** Axis label: "Fri 4" or "4–10 Dec". */
  short: string;
  from: ISODate;
  to: ISODate;
  /** Daily: the closing balance. Weekly: the lowest close in the week, since that is what the buffer cares about. */
  currentMinor: Pence;
  planMinor: Pence;
  inMinor: Pence;
  outMinor: Pence;
  closeMinor: Pence;
  lowDate: ISODate;
  days: DayPoint[];
}

const dayMonth = (d: ISODate) => formatDay(d).split(" ").slice(1).join(" ");

export function chartPoints(all: readonly DayPoint[], range: Range, granularity: Granularity): ChartPoint[] {
  const days = all.slice(0, range);
  if (granularity === "daily") {
    return days.map((d) => ({
      key: d.date,
      label: formatDay(d.date),
      short: formatDay(d.date).split(" ").slice(0, 2).join(" "),
      from: d.date,
      to: d.date,
      currentMinor: d.currentMinor,
      planMinor: d.planMinor,
      inMinor: d.inMinor,
      outMinor: d.outMinor,
      closeMinor: d.currentMinor,
      lowDate: d.date,
      days: [d],
    }));
  }
  const weeks: ChartPoint[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7);
    const low = week.reduce((a, b) => (b.currentMinor < a.currentMinor ? b : a));
    const from = week[0].date;
    const to = week[week.length - 1].date;
    const sameMonth = from.slice(0, 7) === to.slice(0, 7);
    weeks.push({
      key: from,
      label: `Week of ${formatDay(from)}`,
      short: sameMonth ? `${Number(from.slice(8))}–${dayMonth(to)}` : `${dayMonth(from)}–${dayMonth(to)}`,
      from,
      to,
      currentMinor: low.currentMinor,
      planMinor: Math.min(...week.map((d) => d.planMinor)),
      inMinor: week.reduce((t, d) => t + d.inMinor, 0),
      outMinor: week.reduce((t, d) => t + d.outMinor, 0),
      closeMinor: week[week.length - 1].currentMinor,
      lowDate: low.date,
      days: week,
    });
  }
  return weeks;
}
