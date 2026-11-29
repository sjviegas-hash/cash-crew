"use client";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { Explain } from "../../briefing";
import { formatGBP } from "../../money";
import { formatDay } from "../../time";

/** Drill-down for any figure: the dates, parties and invoices that produced it. */
export function ExplainSheet({ explain, onClose }: { explain: Explain | null; onClose: () => void }) {
  return (
    <Sheet open={explain !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-[520px]">
        {explain && (
          <>
            <SheetHeader className="border-b border-border pb-4">
              <SheetTitle className="text-base font-medium">{explain.title}</SheetTitle>
              <SheetDescription>{explain.summary}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto px-4 pb-6">
              <ul className="divide-y divide-border text-sm">
                {explain.rows.map((r, i) => (
                  <li key={i} className="flex items-start justify-between gap-4 py-2.5">
                    <div className="min-w-0">
                      <div>
                        {[r.date ? formatDay(r.date) : null, r.party, r.ref].filter(Boolean).join(" · ") || r.note}
                      </div>
                      {(r.date || r.party || r.ref) && <div className="text-xs text-muted-foreground">{r.note}</div>}
                    </div>
                    {r.amountMinor !== undefined && <span className={cn("shrink-0 tabular-nums", r.amountMinor < 0 && "text-destructive")}>{formatGBP(r.amountMinor, { signed: true })}</span>}
                  </li>
                ))}
              </ul>
              {explain.footnote && <p className="mt-4 text-xs text-muted-foreground">{explain.footnote}</p>}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
