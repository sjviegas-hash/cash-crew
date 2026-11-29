"use client";

import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import { closeAt, type Forecast } from "../../forecast";
import { formatGBP, type Pence } from "../../money";
import { dayName, formatDay, weekday, type ISODate } from "../../time";

const chartConfig = {
  current: { label: "Current forecast", color: "var(--chart-1)" },
  plan: { label: "With selected actions", color: "var(--chart-2)" },
} satisfies ChartConfig;

const STEPS = [50_000, 100_000, 200_000, 250_000, 500_000, 1_000_000, 2_500_000];

function niceTicks(lo: number, hi: number): number[] {
  const step = STEPS.find((s) => s >= (hi - lo) / 4) ?? STEPS[STEPS.length - 1];
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step; v += step) ticks.push(v);
  return ticks;
}

export const shortDay = (d: ISODate) => formatDay(d).split(" ").slice(0, 2).join(" ");

export function forecastDates(...forecasts: Forecast[]): ISODate[] {
  return [...new Set(forecasts.flatMap((f) => f.days.map((d) => d.date)))].sort();
}

type LabelBox = { x?: number; y?: number; width?: number; height?: number };

function PointLabel({ viewBox, text, color, above, alignEnd }: { viewBox?: LabelBox; text: string; color: string; above?: boolean; alignEnd?: boolean }) {
  if (!viewBox || viewBox.x === undefined || viewBox.y === undefined) return null;
  const cx = viewBox.x + (viewBox.width ?? 0) / 2;
  const cy = viewBox.y + (viewBox.height ?? 0) / 2;
  return (
    <text
      x={alignEnd ? cx - 10 : cx + 10}
      y={above ? cy - 10 : cy + 5}
      textAnchor={alignEnd ? "end" : "start"}
      fill={color}
      fontSize={13}
      fontWeight={600}
      stroke="#ffffff"
      strokeWidth={4}
      strokeLinejoin="round"
      paintOrder="stroke"
    >
      {text}
    </text>
  );
}

type TooltipRow = { dataKey?: string | number; value?: number | string };

function ForecastTooltip({ active, payload, label, showPlan }: { active?: boolean; payload?: TooltipRow[]; label?: string | number; showPlan: boolean }) {
  if (!active || !payload?.length || label === undefined) return null;
  const value = (key: string) => payload.find((p) => p.dataKey === key)?.value;
  const current = value("current");
  const plan = value("plan");
  return (
    <div className="min-w-44 rounded-md border bg-background px-3 py-2 text-xs shadow-sm">
      <div className="mb-1 font-medium">{formatDay(String(label))}</div>
      <div className="flex justify-between gap-6">
        <span className="text-muted-foreground">Current forecast</span>
        <span className="tabular-nums">{typeof current === "number" ? formatGBP(current) : "–"}</span>
      </div>
      {showPlan && typeof plan === "number" && (
        <div className="flex justify-between gap-6">
          <span className="text-muted-foreground">With selected actions</span>
          <span className="tabular-nums">{formatGBP(plan)}</span>
        </div>
      )}
    </div>
  );
}

/** Closing balance by day. Every plotted value comes straight from the forecast engine (pence). */
export function ForecastChart(props: {
  current: Forecast;
  plan: Forecast;
  showPlan: boolean;
  planLabel: string;
  minimumMinor: Pence;
  selected: ISODate;
  onSelect: (date: ISODate) => void;
}) {
  const { current, plan, showPlan, minimumMinor, selected } = props;
  const dates = forecastDates(current, plan);
  const data = dates.map((date) => ({ date, current: closeAt(current, date), plan: showPlan ? closeAt(plan, date) : undefined }));
  const values = [...data.flatMap((r) => [r.current, r.plan ?? r.current]), minimumMinor, 0];
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const selCurrent = closeAt(current, selected);
  const selPlan = closeAt(plan, selected);
  const alignEnd = dates.indexOf(selected) >= dates.length - 3;
  const isLow = selected === current.lowest.date;
  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[290px] w-full">
      <LineChart
        data={data}
        margin={{ top: 22, right: 12, bottom: 0, left: 4 }}
        onClick={(state) => {
          const label = state?.activeLabel;
          if (label !== undefined && label !== null) props.onSelect(String(label));
        }}
        style={{ cursor: "pointer" }}
      >
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={10} tickFormatter={(d: string) => shortDay(d)} />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickLine={false} axisLine={false} width={66} tickFormatter={(v: number) => formatGBP(v)} />
        <ChartTooltip cursor={{ stroke: "var(--border)" }} content={<ForecastTooltip showPlan={showPlan} />} />
        <ReferenceLine
          y={minimumMinor}
          stroke="var(--chart-3)"
          strokeDasharray="4 4"
          label={{ value: `${formatGBP(minimumMinor)} buffer`, position: "insideTopRight", fill: "var(--chart-3)", fontSize: 12, fontWeight: 600 }}
        />
        <ReferenceLine x={selected} stroke="var(--foreground)" strokeOpacity={0.15} />
        {showPlan && <Line dataKey="plan" type="linear" stroke="var(--color-plan)" strokeWidth={2} strokeDasharray="6 5" dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />}
        <Line dataKey="current" type="linear" stroke="var(--color-current)" strokeWidth={2.25} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
        <ReferenceDot
          x={selected}
          y={selCurrent}
          r={4.5}
          fill={selCurrent < minimumMinor ? "var(--chart-3)" : "var(--chart-1)"}
          stroke="#ffffff"
          strokeWidth={2}
          label={<PointLabel text={`${formatGBP(selCurrent)} ${isLow ? `${dayName(selected)} low` : dayName(selected)}`} color={selCurrent < minimumMinor ? "var(--chart-3)" : "var(--chart-1)"} alignEnd={alignEnd} />}
        />
        {showPlan && selPlan !== selCurrent && (
          <ReferenceDot
            x={selected}
            y={selPlan}
            r={4}
            fill="#ffffff"
            stroke="var(--chart-4)"
            strokeWidth={2}
            label={<PointLabel text={`${formatGBP(selPlan)} ${props.planLabel}`} color="var(--chart-4)" above alignEnd={alignEnd} />}
          />
        )}
      </LineChart>
    </ChartContainer>
  );
}

export function DayPicker({ dates, selected, onSelect, belowBuffer }: { dates: ISODate[]; selected: ISODate; onSelect: (d: ISODate) => void; belowBuffer: (d: ISODate) => boolean }) {
  return (
    <div role="radiogroup" aria-label="Select a day" className="flex flex-wrap gap-1">
      {dates.map((d) => (
        <button
          key={d}
          type="button"
          role="radio"
          aria-checked={d === selected}
          onClick={() => onSelect(d)}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs tabular-nums transition-colors",
            d === selected ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            d !== selected && belowBuffer(d) && "text-destructive",
            d !== selected && (weekday(d) === 0 || weekday(d) === 6) && "opacity-60",
          )}
        >
          {shortDay(d)}
        </button>
      ))}
    </div>
  );
}
