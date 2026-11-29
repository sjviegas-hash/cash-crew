"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { Briefing, EventDraft, Recommendation } from "../../briefing";
import { formatGBP } from "../../money";
import { formatDay, formatInstant } from "../../time";
import { Deadline } from "./actions-panel";

const CASH_ROLES: Recommendation["role"][] = ["live", "primary", "backup"];

function Row({ label, children, tone }: { label: string; children: React.ReactNode; tone?: "bad" }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-border py-2.5 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={cn("text-right", tone === "bad" && "text-destructive")}>{children}</span>
    </div>
  );
}

/** Ready-to-send message for the ask, with a copy button. */
function DraftBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => undefined,
    );
  return (
    <section className="mt-6">
      <div className="flex items-center justify-between gap-4">
        <h4 className="text-sm font-medium">Message to send</h4>
        <Button size="sm" variant="outline" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="mt-1.5 rounded-md border border-border bg-muted/40 p-3 text-sm whitespace-pre-wrap">{text}</p>
    </section>
  );
}

/** Invoice or bill detail: reason, deadline, evidence and the existing action for that counterparty. */
export function InvoiceSheet({ briefing, sourceId, onClose, busy, onRecord }: { briefing: Briefing; sourceId: string | null; onClose: () => void; busy: boolean; onRecord: (d: EventDraft) => void }) {
  const receivable = briefing.receivables.find((r) => r.id === sourceId);
  const payable = briefing.payables.find((p) => p.id === sourceId);
  const item = receivable ?? payable;
  const recs = briefing.recommendations.filter((r) => r.sourceId === sourceId);
  const rec = CASH_ROLES.map((role) => recs.find((r) => r.role === role)).find(Boolean);
  const advice = recs.find((r) => r.role === "advisory");
  const action = rec ?? advice;
  const kase = briefing.cases.find((c) => c.sourceId === sourceId);
  const diagnosis = receivable?.diagnosis;
  const status =
    kase?.agreed ? "Agreed" : kase?.status === "countered" ? "Counteroffer" : kase?.status === "proposed" ? "Asked" : rec ? "Recommended" : diagnosis && diagnosis.primary !== "on_time" ? diagnosis.title : diagnosis ? "On time" : payable?.status;
  const reason = rec?.reason ?? (diagnosis && diagnosis.primary !== "on_time" ? `${diagnosis.title}. ${diagnosis.explanation}` : advice?.reason ?? diagnosis?.explanation ?? payable?.notes.join(" · "));
  const evidence = [...(rec?.evidence ?? []), ...(!rec ? (diagnosis?.evidence ?? []) : [])];

  return (
    <Sheet open={sourceId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-[520px]">
        {item && (
          <>
            <SheetHeader className="border-b border-border pb-4">
              <div className="text-xs text-muted-foreground">
                {receivable ? (receivable.kind === "card_settlement" ? "Card settlement" : "Invoice") : "Bill"} {item.id}
              </div>
              <SheetTitle className="text-lg font-medium">{item.counterparty}</SheetTitle>
              <SheetDescription>{item.description}</SheetDescription>
              <div className="mt-3 flex items-end justify-between gap-4">
                <div>
                  <div className="text-[28px] leading-none font-medium tabular-nums">{formatGBP(item.outstandingMinor)}</div>
                  <div className="mt-1.5 text-xs text-muted-foreground">
                    {receivable && receivable.paidMinor > 0 ? `of ${formatGBP(receivable.amountMinor)} · ${formatGBP(receivable.paidMinor)} already paid per bank` : receivable ? "outstanding" : "to pay"}
                  </div>
                </div>
                {status && <Badge variant={status === "Recommended" || status === "Agreed" ? "default" : "outline"}>{status}</Badge>}
              </div>
            </SheetHeader>

            <div className="flex-1 overflow-y-auto px-4 pb-6">
              <div className="mt-2">
                {item.dueDate && <Row label="Due (contract)">{formatDay(item.dueDate)}</Row>}
                {receivable && <Row label="Expected">{receivable.expectedDate ? formatDay(receivable.expectedDate) : "Not forecast"}</Row>}
                {payable && <Row label="Scheduled">{formatDay(payable.scheduledDate)}</Row>}
                {action && (
                  <Row label="Deadline">
                    <Deadline text={`Act by ${formatInstant(action.actBy)}`} urgency={action.countdown.includes("passed") ? "passed" : Date.parse(action.actBy) - Date.parse(briefing.now) <= 86_400_000 ? "soon" : "later"} />
                    <div className="mt-1 text-xs text-muted-foreground">{action.actByLabel}</div>
                  </Row>
                )}
                {rec && <Row label="Ask">{rec.ask}</Row>}
                {rec?.likelihood && (
                  <Row label="Likelihood">
                    About {rec.likelihood.pct}%
                    <div className="mt-1 text-xs text-muted-foreground">{rec.likelihood.basis} (illustrative)</div>
                  </Row>
                )}
                {rec && rec.amountMinor > 0 && (
                  <Row label="Lowest balance">
                    {formatGBP(rec.impact.beforeMinor)} → {formatGBP(rec.impact.afterMinor)}
                    <div className="mt-1 text-xs text-muted-foreground">{rec.impact.note}</div>
                  </Row>
                )}
                {rec?.minimumToKeepBufferMinor !== undefined && (
                  <Row label="Room to negotiate">
                    {formatGBP(rec.minimumToKeepBufferMinor)} keeps the buffer; up to {formatGBP(rec.roomToConcedeMinor ?? 0)} can stay on its date
                  </Row>
                )}
                {receivable?.movedNote && <Row label="Agreed">{receivable.movedNote}</Row>}
                {payable?.movedNote && <Row label="Agreed">{payable.movedNote}</Row>}
              </div>

              {action?.draft && <DraftBox key={action.id} text={action.draft} />}

              {reason && (
                <section className="mt-6">
                  <h4 className="text-sm font-medium">Reason</h4>
                  <p className="mt-1.5 text-sm text-muted-foreground">{reason}</p>
                  {rec?.consequences.length ? <p className="mt-1.5 text-sm text-muted-foreground">Consequences: {rec.consequences.join(" · ")}</p> : null}
                </section>
              )}

              {diagnosis?.termsReview && (
                <section className="mt-6">
                  <h4 className="text-sm font-medium">Terms review options (illustrative)</h4>
                  <ul className="mt-1.5 space-y-1 text-sm text-muted-foreground">
                    {diagnosis.termsReview.options.map((o) => (
                      <li key={o.label}>
                        <span className="text-foreground">{o.label}:</span> {o.detail}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {(evidence.length > 0 || (receivable?.bankLines.length ?? 0) > 0) && (
                <section className="mt-6">
                  <h4 className="text-sm font-medium">Evidence</h4>
                  <ul className="mt-1.5 divide-y divide-border border-y border-border text-sm">
                    {evidence.map((e, i) => (
                      <li key={i} className="py-2">
                        <span className="text-muted-foreground">{e.label}:</span> {e.detail}
                      </li>
                    ))}
                    {receivable?.bankLines.map((l) => (
                      <li key={l.id} className="flex justify-between gap-4 py-2">
                        <span>
                          <span className="text-muted-foreground">Bank {formatDay(l.bookedOn)}:</span> {l.description}
                        </span>
                        <span className="tabular-nums">{formatGBP(l.amountMinor, { signed: true })}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {kase && kase.history.length > 0 && (
                <section className="mt-6">
                  <h4 className="text-sm font-medium">History</h4>
                  <ol className="mt-1.5 divide-y divide-border border-y border-border text-sm">
                    {kase.history.map((e) => (
                      <li key={e.eventId} className="py-2">
                        <div className="flex justify-between gap-4">
                          <span className="capitalize">{e.status}</span>
                          <span className="tabular-nums">
                            {formatGBP(e.amountMinor)} · {formatDay(e.effectiveDate)}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {formatInstant(e.recordedAt)} · “{e.evidence}”
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>

            {(action?.primaryEvent || action?.secondaryEvent || action?.networkHref) && (
              <SheetFooter className="flex-row flex-wrap items-center gap-2 border-t border-border">
                {action.primaryEvent && (
                  <Button disabled={busy} onClick={() => onRecord(action.primaryEvent!)}>
                    {action.primaryEvent.buttonLabel}
                  </Button>
                )}
                {action.secondaryEvent && (
                  <Button variant="outline" disabled={busy} onClick={() => onRecord(action.secondaryEvent!)}>
                    {action.secondaryEvent.buttonLabel}
                  </Button>
                )}
                {action.networkHref && (
                  <a className="text-sm underline underline-offset-4" href={action.networkHref}>
                    Open the matching case in Network
                  </a>
                )}
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
