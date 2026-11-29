"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

const JUMPS = [
  { label: "08:45", at: "2026-12-04T08:45" },
  { label: "09:05", at: "2026-12-04T09:05" },
  { label: "11:59", at: "2026-12-04T11:59" },
  { label: "12:01", at: "2026-12-04T12:01" },
  { label: "15:30", at: "2026-12-04T15:30" },
  { label: "Mon 12:01", at: "2026-12-07T12:01" },
];

/** Demo-only controls (?demo=1): start the Friday story again or move the clock. */
export function DemoBar({ busy, onReset, onClock }: { busy: boolean; onReset: () => void; onClock: (at: string) => void }) {
  const [open, setOpen] = useState(false);
  const chip = "rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50";
  return (
    <div className="fixed bottom-4 left-16 z-50">
      {open && (
        <div className="mb-2 w-[min(340px,calc(100vw-32px))] rounded-lg border border-border bg-background p-3 text-sm shadow-lg">
          <div className="text-xs text-muted-foreground">Demo clock (London, Friday 4 December)</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {JUMPS.map((j) => (
              <button key={j.at} type="button" disabled={busy} className={chip} onClick={() => onClock(j.at)}>
                {j.label}
              </button>
            ))}
          </div>
          <button type="button" disabled={busy} className={cn(chip, "mt-3 w-full border-destructive/40 text-destructive")} onClick={onReset}>
            Reset the demo to 08:00
          </button>
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium shadow-sm hover:bg-muted">
        Demo
      </button>
    </div>
  );
}
