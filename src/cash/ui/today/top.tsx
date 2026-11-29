"use client";

import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Explain, Headline as HeadlineData, Move, Notice } from "../../briefing";
import { CLOCK_PRESETS, DEMO_STEPS, type DemoStep } from "../../demo";
import { formatGBP } from "../../money";
import { formatInstant } from "../../time";
import { Deadline } from "./actions-panel";

const chip = "rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent disabled:opacity-50";

export function TopBar(props: {
  business: string;
  dateLine: string;
  clock: string;
  busy: boolean;
  showDemo: boolean;
  bankMinor: number;
  standalone: boolean;
  onStandalone: (on: boolean) => void;
  recordedIds: Set<string>;
  onClock: (at: string) => void;
  onStep: (s: DemoStep) => void;
  onReplay: () => void;
  onBank: () => void;
  onReset: () => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent | KeyboardEvent) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <header className="flex items-start justify-between gap-4 pt-5">
      <div className="min-w-0">
        <div className="text-[15px] font-medium">{props.business}</div>
        <div className="text-sm text-muted-foreground">{props.dateLine}</div>
      </div>
      <div className="flex shrink-0 items-center gap-4">
        <div className="text-right">
          <div className="text-xs text-muted-foreground">In the bank today</div>
          <div className="text-base font-medium tabular-nums">{formatGBP(props.bankMinor)}</div>
        </div>
        {props.showDemo && (
        <details ref={ref} className="relative">
          <summary className="cursor-pointer list-none rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
            Scenario
          </summary>
          <div className="absolute top-full right-0 z-30 mt-2 grid w-[min(380px,calc(100vw-32px))] gap-4 rounded-lg border border-border bg-background p-4 text-sm shadow-lg">
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">Clock (London)</div>
              <div className="flex flex-wrap gap-1.5">
                {CLOCK_PRESETS.map((p) => (
                  <button key={p.at} type="button" className={cn(chip, props.clock === p.at && "bg-foreground text-background hover:bg-foreground")} onClick={() => props.onClock(p.at)}>
                    {p.label}
                  </button>
                ))}
                <input
                  aria-label="Set demo clock"
                  className="rounded-md border border-border px-2 py-0.5 text-xs"
                  type="datetime-local"
                  value={props.clock}
                  min="2026-12-04T08:00"
                  max="2026-12-11T23:59"
                  onChange={(e) => e.target.value && props.onClock(e.target.value)}
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">Replies (reset to switch endings)</div>
              <div className="flex flex-wrap gap-1.5">
                {DEMO_STEPS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={props.busy}
                    className={cn(chip, s.events.every((e) => props.recordedIds.has(e.eventId)) && "border-foreground")}
                    onClick={() => props.onStep(s)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">Who is on Cash Crew</div>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={cn(chip, !props.standalone && "bg-foreground text-background hover:bg-foreground")} onClick={() => props.onStandalone(false)}>
                  Crew on Cash Crew
                </button>
                <button type="button" className={cn(chip, props.standalone && "bg-foreground text-background hover:bg-foreground")} onClick={() => props.onStandalone(true)}>
                  Standalone business
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip} disabled={props.busy} onClick={props.onReplay}>
                Replay last event
              </button>
              <button type="button" className={chip} disabled={props.busy} onClick={props.onBank}>
                Simulate bank feed
              </button>
              <button type="button" className={chip} disabled={props.busy} onClick={props.onReset}>
                Reset
              </button>
            </div>
          </div>
        </details>
        )}
      </div>
    </header>
  );
}

export function Headline({ data, notices, onExplain }: { data: HeadlineData; notices: Notice[]; onExplain: (e: Explain) => void }) {
  return (
    <section aria-label="Briefing" className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 border-b border-border pt-6 pb-6">
      <div className="min-w-0 max-w-3xl">
        <h1 className="font-serif text-[32px] leading-[1.15] tracking-[-0.01em] md:text-[40px]">
          {data.parts[0]}
          {data.parts[1] && <span className={data.tone === "good" ? undefined : "text-destructive"}>{data.parts[1]}</span>}
          {data.parts[2]}
        </h1>
        <p className="mt-2 text-[15px] text-muted-foreground">
          {data.tone === "good" ? "Lowest close " : "Projected close "}
          <button type="button" className={cn("tabular-nums underline decoration-border underline-offset-4 hover:decoration-foreground", data.closeMinor < 0 && "text-destructive")} onClick={() => onExplain(data.closeExplain)}>
            {formatGBP(data.closeMinor)}
          </button>
          {` · Minimum buffer ${formatGBP(data.minimumMinor)} · `}
          <button type="button" className="underline decoration-border underline-offset-4 hover:decoration-foreground" onClick={() => onExplain(data.sources)}>
            Sources
          </button>
        </p>
        {notices.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-muted-foreground" aria-live="polite">
            {notices.map((n) => (
              <li key={n.id} className="flex gap-2">
                <span aria-hidden className={cn("mt-2 size-1.5 shrink-0 rounded-full", n.tone === "bad" ? "bg-destructive" : n.tone === "warn" ? "bg-warning" : "bg-foreground")} />
                <span>
                  {n.text}{" "}
                  {n.sources.rows.length > 0 && (
                    <button type="button" className="underline underline-offset-4" onClick={() => onExplain(n.sources)}>
                      Sources
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" onClick={() => onExplain(data.bankExplain)} className="text-left md:text-right" aria-label={`In the bank today ${formatGBP(data.bankMinor)}. Show details`}>
        <div className="text-xs text-muted-foreground">In the bank today</div>
        <div className="text-2xl font-medium tabular-nums">{formatGBP(data.bankMinor)}</div>
        <div className="text-xs text-muted-foreground">Fixed: actions don&apos;t change it</div>
      </button>
    </section>
  );
}

export function FollowUps({ items, onOpen }: { items: Move[]; onOpen: (sourceId: string) => void }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="follow-title">
      <h2 id="follow-title" className="text-base font-medium">
        Other follow-ups
      </h2>
      <ul className="mt-2 divide-y divide-border border-y border-border">
        {items.map((m) => (
          <li key={m.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
            <div className="min-w-0">
              {m.tag && (
                <Badge variant="secondary" className="mr-2 h-5 px-1.5 text-[11px] font-normal">
                  {m.tag}
                </Badge>
              )}
              <button type="button" className="text-left underline decoration-border underline-offset-4 hover:decoration-foreground" onClick={() => onOpen(m.rec.sourceId)}>
                {m.title}
              </button>
            </div>
            <Deadline text={m.deadline.replace("Act by ", "by ")} urgency={m.urgency} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HiddenEventsNote({ count, earliest, onShow }: { count: number; earliest?: string; onShow: (at: string) => void }) {
  if (!count) return null;
  return (
    <p className="mt-3 text-sm text-muted-foreground">
      {count} recorded event{count === 1 ? " is" : "s are"} dated after the demo clock and not shown yet.{" "}
      <button type="button" className="underline underline-offset-4" onClick={() => earliest && onShow(earliest.slice(0, 16))}>
        Show from {earliest ? formatInstant(earliest) : "then"}
      </button>
    </p>
  );
}
