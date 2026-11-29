"use client";

import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { AgreedItem, PreviewItem } from "../../briefing";
import { formatGBP } from "../../money";
import { formatDay, formatLongDate } from "../../time";
import type { DayBreakdown } from "../../whatif";

export function Deadline({ text, urgency }: { text?: string; urgency?: "soon" | "later" | "passed" }) {
  if (!text) return null;
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded-full text-xs font-medium",
        urgency === "soon" ? "bg-warning-soft px-2 py-0.5 text-warning" : urgency === "passed" ? "text-muted-foreground line-through" : "text-muted-foreground",
      )}
    >
      {text}
    </span>
  );
}

export function CounterpartyLink({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="text-left font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
      {name}
    </button>
  );
}

/** Switches beside the chart: each one adds or removes an action from the what-if forecast. */
export function ActionToggles(props: {
  items: PreviewItem[];
  agreed: AgreedItem[];
  isOn: (id: string) => boolean;
  onToggle: (id: string, on: boolean) => void;
  onOpen: (sourceId: string) => void;
  summary: string;
}) {
  return (
    <section aria-labelledby="actions-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="actions-title" className="text-base font-medium">
          Actions
        </h2>
        <span className="text-xs text-muted-foreground">{props.summary}</span>
      </div>
      <ul className="mt-2 divide-y divide-border border-y border-border">
        {props.items.map((item) => {
          const id = `toggle-${item.id.replace(/[^a-z0-9]/gi, "-")}`;
          return (
            <li key={item.id} className="flex gap-3 py-3">
              <Switch id={id} className="mt-0.5" checked={props.isOn(item.id)} onCheckedChange={(on) => props.onToggle(item.id, on)} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor={id} className="cursor-pointer text-sm font-medium">
                    {item.toggleLabel}
                  </label>
                  <span className="text-sm tabular-nums">{formatGBP(item.terms.amountMinor)}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <CounterpartyLink name={item.counterparty} onOpen={() => props.onOpen(item.sourceId)} />
                  <span aria-hidden>·</span>
                  <span>
                    {item.terms.kind === "collection" ? "lands" : "paid"} {formatDay(item.terms.effectiveDate)}
                  </span>
                  {item.deadline && <span aria-hidden>·</span>}
                  <Deadline text={item.deadline} urgency={item.urgency} />
                  {item.status !== "recommended" && (
                    <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                      {item.status === "countered" ? "Counteroffer" : "Asked"}
                    </Badge>
                  )}
                </div>
              </div>
            </li>
          );
        })}
        {props.agreed.map((a) => (
          <li key={a.caseId} className="flex gap-3 py-3">
            <Switch className="mt-0.5" checked disabled aria-label={`${a.toggleLabel} (agreed)`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium">{a.toggleLabel}</span>
                <span className="text-sm tabular-nums">{formatGBP(a.amountMinor)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <CounterpartyLink name={a.counterparty} onOpen={() => props.onOpen(a.sourceId)} />
                <span aria-hidden>·</span>
                <span>agreed for {formatDay(a.effectiveDate)}</span>
                <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                  In current forecast
                </Badge>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Exactly how the switched-on actions change the selected day's close, against the buffer. */
export function DayBreakdownCard({ breakdown, onOpen, sourceFor }: { breakdown: DayBreakdown; onOpen: (sourceId: string) => void; sourceFor: (id: string) => string | undefined }) {
  const b = breakdown;
  const above = b.versusBufferMinor >= 0;
  return (
    <section aria-labelledby="day-title" aria-live="polite">
      <h3 id="day-title" className="text-sm font-medium">
        {formatLongDate(b.date)}: closing balance
      </h3>
      <dl className="mt-2 text-sm">
        <div className="flex justify-between border-b border-border py-2">
          <dt className="text-muted-foreground">Current forecast</dt>
          <dd className={cn("tabular-nums", b.baseMinor < 0 && "text-destructive")}>{formatGBP(b.baseMinor)}</dd>
        </div>
        {b.rows.map((r) => {
          const source = sourceFor(r.id);
          return (
            <div key={r.id} className={cn("flex justify-between gap-3 border-b border-border py-2", !r.on && "text-muted-foreground")}>
              <dt>
                {source ? (
                  <button type="button" className="text-left underline decoration-border underline-offset-4 hover:decoration-foreground" onClick={() => onOpen(source)}>
                    {r.label}
                  </button>
                ) : (
                  r.label
                )}
              </dt>
              <dd className="text-right tabular-nums">{r.on ? formatGBP(r.changeMinor, { signed: true }) : `Off (would add ${formatGBP(r.changeMinor)})`}</dd>
            </div>
          );
        })}
        <div className="flex justify-between border-b border-foreground/80 py-2 font-medium">
          <dt>With selected actions</dt>
          <dd className={cn("tabular-nums", b.finalMinor < 0 && "text-destructive")}>{formatGBP(b.finalMinor)}</dd>
        </div>
        <div className="flex justify-between py-2">
          <dt className="text-destructive">{formatGBP(b.minimumMinor)} buffer</dt>
          <dd className={cn("tabular-nums font-medium", above ? "text-foreground" : "text-destructive")}>
            {above ? `${formatGBP(b.versusBufferMinor)} above` : `${formatGBP(-b.versusBufferMinor)} below`}
          </dd>
        </div>
      </dl>
    </section>
  );
}
