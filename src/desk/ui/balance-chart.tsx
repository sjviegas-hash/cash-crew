"use client";

import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { formatGBP, type Pence } from "@/cash/money";
import { formatDay } from "@/cash/time";
import type { ChartPoint, Granularity } from "../series";

const chartConfig = {
  current: { label: "Current forecast", color: "var(--chart-1)" },
  plan: { label: "With pending moves", color: "var(--chart-2)" },
} satisfies ChartConfig;

const STEPS = [50_000, 100_000, 200_000, 250_000, 500_000, 1_000_000, 2_500_000];

function niceTicks(lo: number, hi: number): number[] {
  const step = STEPS.find((s) => s >= (hi - lo) / 4) ?? STEPS[STEPS.length - 1];
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step; v += step) ticks.push(v);
  return ticks;
}

type LabelBox = { x?: number; y?: number; width?: number; height?: number };

function PointLabel({ viewBox, text, color, above, alignEnd }: { viewBox?: LabelBox; text: string; color: string; above?: boolean; alignEnd?: boolean }) {
  if (!viewBox || viewBox.x === undefined || viewBox.y === undefined) return null;
  const cx = viewBox.x + (viewBox.width ?? 0) / 2;
  const cy = viewBox.y + (viewBox.height ?? 0) / 2;
  return (
    <text x={alignEnd ? cx - 10 : cx + 10} y={above ? cy - 10 : cy + 5} textAnchor={alignEnd ? "end" : "start"} fill={color} fontSize={13} fontWeight={600} stroke="#ffffff" strokeWidth={4} strokeLinejoin="round" paintOrder="stroke">
      {text}
    </text>
  );
}

type TooltipRow = { dataKey?: string | number; value?: number | string; payload?: ChartPoint & { current: number; plan?: number } };

function Tip({ active, payload, granularity, showPlan }: { active?: boolean; payload?: TooltipRow[]; granularity: Granularity; showPlan: boolean }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="min-w-48 rounded-md border bg-background px-3 py-2 text-xs shadow-sm">
      <div className="mb-1 font-medium">{p.label}</div>
      <Row label={granularity === "weekly" ? `Lowest (${formatDay(p.lowDate)})` : "Closing balance"} value={p.currentMinor} />
      {showPlan && p.planMinor !== p.currentMinor && <Row label="With pending moves" value={p.planMinor} />}
      <Row label="Money in" value={p.inMinor} muted />
      <Row label="Money out" value={-p.outMinor} muted />
    </div>
  );
}

const Row = ({ label, value, muted }: { label: string; value: Pence; muted?: boolean }) => (
  <div className="flex justify-between gap-6">
    <span className="text-muted-foreground">{label}</span>
    <span className={muted ? "text-muted-foreground tabular-nums" : "tabular-nums"}>{formatGBP(value)}</span>
  </div>
);

/** Closing balance by day, or each week's lowest balance. Every value comes from the forecast engine. */
export function BalanceChart(props: { points: ChartPoint[]; granularity: Granularity; minimumMinor: Pence; selected: string; onSelect: (key: string) => void }) {
  const { points, minimumMinor, granularity } = props;
  const showPlan = points.some((p) => p.planMinor !== p.currentMinor);
  const data = points.map((p) => ({ ...p, current: p.currentMinor, plan: showPlan ? p.planMinor : undefined }));
  const values = [...points.flatMap((p) => [p.currentMinor, p.planMinor]), minimumMinor, 0];
  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const sel = points.find((p) => p.key === props.selected) ?? points[0];
  const index = points.indexOf(sel);
  const alignEnd = index >= points.length - Math.max(2, Math.round(points.length / 4));
  const lowest = points.reduce((a, b) => (b.currentMinor < a.currentMinor ? b : a), points[0]);
  const colour = (v: Pence) => (v < minimumMinor ? "var(--chart-3)" : "var(--chart-1)");
  const name = granularity === "weekly" ? sel.short : formatDay(sel.key).split(" ")[0];
  return (
    <ChartContainer config={chartConfig} className="aspect-auto h-[280px] w-full">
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
        <XAxis dataKey="key" tickLine={false} axisLine={false} tickMargin={10} minTickGap={18} tickFormatter={(k: string) => points.find((p) => p.key === k)?.short ?? k} />
        <YAxis domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} tickLine={false} axisLine={false} width={66} tickFormatter={(v: number) => formatGBP(v)} />
        <ChartTooltip cursor={{ stroke: "var(--border)" }} content={<Tip granularity={granularity} showPlan={showPlan} />} />
        <ReferenceLine y={minimumMinor} stroke="var(--chart-3)" strokeDasharray="4 4" label={{ value: `${formatGBP(minimumMinor)} buffer`, position: "insideTopRight", fill: "var(--chart-3)", fontSize: 12, fontWeight: 600 }} />
        <ReferenceLine x={sel.key} stroke="var(--foreground)" strokeOpacity={0.15} />
        {showPlan && <Line dataKey="plan" type="linear" stroke="var(--color-plan)" strokeWidth={2} strokeDasharray="6 5" dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />}
        <Line dataKey="current" type="linear" stroke="var(--color-current)" strokeWidth={2.25} dot={granularity === "weekly" ? { r: 3 } : false} activeDot={{ r: 4 }} isAnimationActive={false} />
        <ReferenceDot
          x={sel.key}
          y={sel.currentMinor}
          r={4.5}
          fill={colour(sel.currentMinor)}
          stroke="#ffffff"
          strokeWidth={2}
          label={<PointLabel text={`${formatGBP(sel.currentMinor)} ${sel.key === lowest.key ? `${name} low` : name}`} color={colour(sel.currentMinor)} alignEnd={alignEnd} />}
        />
        {showPlan && sel.planMinor !== sel.currentMinor && (
          <ReferenceDot x={sel.key} y={sel.planMinor} r={4} fill="#ffffff" stroke="var(--chart-4)" strokeWidth={2} label={<PointLabel text={`${formatGBP(sel.planMinor)} with pending moves`} color="var(--chart-4)" above alignEnd={alignEnd} />} />
        )}
      </LineChart>
    </ChartContainer>
  );
}
