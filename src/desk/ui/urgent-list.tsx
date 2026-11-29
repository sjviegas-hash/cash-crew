"use client";

import { cn } from "@/lib/utils";
import type { UrgentRow } from "../types";

/** The most urgent decisions, ranked by deadline, effect on the buffer and what breaks if they slip. */
export function UrgentList({ rows, onOpen }: { rows: UrgentRow[]; onOpen: (row: UrgentRow) => void }) {
  return (
    <section className="rounded-lg border border-border bg-background p-5" aria-labelledby="urgent-title">
      <h2 id="urgent-title" className="text-base font-medium">
        Urgent
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">Ranked by deadline, effect on your buffer and what breaks if it slips.</p>
      {rows.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">Nothing urgent. Your agents keep watching.</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {rows.map((r, i) => (
            <li key={r.itemId}>
              <button
                type="button"
                onClick={() => onOpen(r)}
                className="group w-full rounded-lg border border-border p-3 text-left transition-colors hover:border-foreground/30 hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                    <span className="truncate font-medium">{r.name}</span>
                  </span>
                  <span className="shrink-0 text-sm tabular-nums">{r.amount}</span>
                </div>
                <p className="mt-0.5 pl-4 text-sm">{r.action}</p>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 pl-4 text-xs">
                  <span className="text-muted-foreground">{r.when}</span>
                  <span className={cn("rounded-full px-2 py-0.5 font-medium", r.mine ? "bg-warning-soft text-warning" : "border border-border text-muted-foreground")}>{r.status}</span>
                </div>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
