"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { formatGBP, type Pence } from "@/cash/money";
import { formatDay, formatLongDate } from "@/cash/time";
import { chartPoints, RANGES, type ChartPoint, type Granularity, type Range } from "../series";
import type { DayPoint } from "../types";
import { BalanceChart } from "./balance-chart";

export function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; label: string; disabled?: boolean }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-border p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            o.value === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const versus = (value: Pence, minimum: Pence) => (value >= minimum ? `${formatGBP(value - minimum)} above` : `${formatGBP(minimum - value)} below`);

function Breakdown({ point, granularity, minimumMinor }: { point: ChartPoint; granularity: Granularity; minimumMinor: Pence }) {
  const row = "flex items-baseline justify-between gap-4 border-b border-border py-1.5 text-sm";
  if (granularity === "weekly") {
    const changes = point.planMinor !== point.currentMinor;
    return (
      <div>
        <h3 className="text-sm font-medium">
          {formatDay(point.from)} – {formatDay(point.to)}
        </h3>
        <div className="mt-2">
          <div className={row}>
            <span className="text-muted-foreground">Money in</span>
            <span className="tabular-nums">{formatGBP(point.inMinor)}</span>
          </div>
          <div className={row}>
            <span className="text-muted-foreground">Money out</span>
            <span className="tabular-nums">{formatGBP(-point.outMinor)}</span>
          </div>
          <div className={row}>
            <span className="text-muted-foreground">Closing balance ({formatDay(point.to)})</span>
            <span className="tabular-nums">{formatGBP(point.closeMinor)}</span>
          </div>
          <div className={cn(row, "font-medium")}>
            <span>Lowest balance ({formatDay(point.lowDate)})</span>
            <span className={cn("tabular-nums", point.currentMinor < minimumMinor && "text-destructive")}>{formatGBP(point.currentMinor)}</span>
          </div>
          {changes && (
            <div className={row}>
              <span className="text-muted-foreground">Lowest with pending moves</span>
              <span className="tabular-nums">{formatGBP(point.planMinor)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
            <span className="text-destructive">{formatGBP(minimumMinor)} buffer</span>
            <span className="tabular-nums">{versus(changes ? point.planMinor : point.currentMinor, minimumMinor)}</span>
          </div>
        </div>
      </div>
    );
  }
  const day = point.days[0];
  return (
    <div>
      <h3 className="text-sm font-medium">{formatLongDate(day.date)}</h3>
      <div className="mt-2">
        {day.lines.length === 0 && <div className={cn(row, "text-muted-foreground")}>No money in or out</div>}
        {day.lines.map((l, i) => (
          <div key={i} className={row}>
            <span className="min-w-0">
              {l.label} <span className="text-muted-foreground">{l.ref}</span>
              {l.tag && <span className="ml-1.5 rounded bg-muted px-1 py-px text-[11px] text-muted-foreground">{l.tag}</span>}
            </span>
            <span className={cn("shrink-0 tabular-nums", l.amountMinor < 0 && "text-muted-foreground")}>{formatGBP(l.amountMinor, { signed: true })}</span>
          </div>
        ))}
        <div className={cn(row, "font-medium")}>
          <span>Closing balance</span>
          <span className={cn("tabular-nums", day.currentMinor < minimumMinor && "text-destructive")}>{formatGBP(day.currentMinor)}</span>
        </div>
        {day.changes.map((c, i) => (
          <div key={i} className={row}>
            <span className="text-muted-foreground">{c.label}</span>
            <span className="tabular-nums">{formatGBP(c.amountMinor, { signed: true })}</span>
          </div>
        ))}
        {day.changes.length > 0 && (
          <div className={cn(row, "font-medium")}>
            <span>With pending moves</span>
            <span className="tabular-nums">{formatGBP(day.planMinor)}</span>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
          <span className="text-destructive">{formatGBP(minimumMinor)} buffer</span>
          <span className="tabular-nums">{versus(day.changes.length ? day.planMinor : day.currentMinor, minimumMinor)}</span>
        </div>
      </div>
    </div>
  );
}

/** The forecast: up to 28 days, daily or weekly, with the money behind the selected day or week. */
export function ForecastPanel({ days, minimumMinor }: { days: DayPoint[]; minimumMinor: Pence }) {
  const [range, setRange] = useState<Range>(14);
  const [granularity, setGranularity] = useState<Granularity>("daily");
  const [picked, setPicked] = useState<string | null>(null);
  const g: Granularity = range === 7 ? "daily" : granularity;
  const points = useMemo(() => chartPoints(days, range, g), [days, range, g]);
  if (!points.length) return null;
  const lowest = points.reduce((a, b) => (b.currentMinor < a.currentMinor ? b : a));
  const selected = points.find((p) => p.key === picked) ?? lowest;
  const showPlan = points.some((p) => p.planMinor !== p.currentMinor);
  return (
    <section className="rounded-lg border border-border bg-background p-5" aria-labelledby="forecast-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="forecast-title" className="text-base font-medium">
          Cash forecast
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Range" options={RANGES.map((r) => ({ value: r, label: `${r} days` }))} value={range} onChange={(r) => { setRange(r); setPicked(null); }} />
          <Segmented
            label="View"
            options={[
              { value: "daily" as const, label: "Daily" },
              { value: "weekly" as const, label: "Weekly", disabled: range === 7 },
            ]}
            value={g}
            onChange={(v) => { setGranularity(v); setPicked(null); }}
          />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 border-t-2 border-chart-1" /> {g === "weekly" ? "Lowest balance each week" : "Current forecast"}
        </span>
        {showPlan && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 border-t-2 border-dashed border-chart-2" /> With pending moves
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 border-t border-dashed border-chart-3" /> Buffer
        </span>
      </div>
      <div className="mt-3">
        <BalanceChart points={points} granularity={g} minimumMinor={minimumMinor} selected={selected.key} onSelect={setPicked} />
      </div>
      <div className="mt-4 border-t border-border pt-4">
        <Breakdown point={selected} granularity={g} minimumMinor={minimumMinor} />
      </div>
    </section>
  );
}
