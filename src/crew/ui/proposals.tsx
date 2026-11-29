"use client";

import { ArrowDownLeft, ArrowUpRight, Check, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatDeadline, formatInstant, type Instant } from "@/cash/time";
import type { AgentDecision, AgentLogEntry, NegotiationResult } from "../negotiator";

export function Direction({ direction }: { direction?: "in" | "out" }) {
  if (!direction) return null;
  return direction === "in" ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#e6f3eb] px-2 py-0.5 text-[11px] font-medium text-[#1d7a4c]">
      <ArrowDownLeft aria-hidden className="size-3" /> Money in
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
      <ArrowUpRight aria-hidden className="size-3" /> Money out
    </span>
  );
}

const KIND_LABEL: Record<AgentDecision["kind"], string> = { send: "Agent negotiates on Cash Crew", accept: "Accept offer", draft: "Agent drafted it, you send", escalate: "Needs your call" };

/** The agents drive: each card is a proposal the owner approves with one tap. */
export function AgentProposals(props: {
  proposals: AgentDecision[];
  now: Instant;
  busy: boolean;
  title: string;
  summary: string;
  /** hero = headline and "Approve all"; list = the proposal cards beside the chart. */
  show: "hero" | "list";
  onApprove: (ids: string[]) => void;
  onOpenParty: (name: string) => void;
}) {
  const approvable = props.proposals.filter((p) => p.kind !== "escalate");
  if (props.show === "list") {
    return (
      <section aria-labelledby="proposed-title">
        <h2 id="proposed-title" className="text-base font-medium">
          Proposed actions
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{props.proposals.length ? "Approve and your agents carry them out." : "Nothing to approve right now."}</p>
        <ProposalCards {...props} />
      </section>
    );
  }
  return (
    <section aria-labelledby="agents-propose">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            <Sparkles aria-hidden className="size-3.5" /> Your agents
          </div>
          <h1 id="agents-propose" className="mt-1 font-serif text-[30px] leading-[1.15] tracking-[-0.01em] md:text-[38px]">
            {props.title}
          </h1>
          <p className="mt-2 text-[15px] text-muted-foreground">{props.summary}</p>
        </div>
        {approvable.length > 1 && (
          <Button disabled={props.busy} onClick={() => props.onApprove(approvable.map((p) => p.id))} className="shrink-0">
            Approve all {approvable.length}
          </Button>
        )}
      </div>
    </section>
  );
}

function ProposalCards(props: { proposals: AgentDecision[]; now: Instant; busy: boolean; onApprove: (ids: string[]) => void; onOpenParty: (name: string) => void }) {
  return (
    <>
      {props.proposals.length === 0 ? null : (
        <ul className="mt-3 space-y-2">
          {props.proposals.map((p) => {
            const soon = p.deadline && Date.parse(p.deadline) - Date.parse(props.now) <= 86_400_000;
            return (
              <li key={p.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Direction direction={p.direction} />
                      <span className="text-[11px] text-muted-foreground">{KIND_LABEL[p.kind]}</span>
                    </div>
                    <div className="mt-1 text-sm font-medium">{p.title}</div>
                    {p.context && <div className="text-xs text-muted-foreground">{p.context}</div>}
                  </div>
                  {p.deadline && (
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", soon ? "bg-warning-soft text-warning" : "text-muted-foreground")}>
                      by {formatDeadline(p.deadline, props.now)}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{p.reason}</p>
                {p.kind === "draft" && <blockquote className="mt-2 border-l-2 border-border pl-3 text-sm italic text-muted-foreground">{p.draft}</blockquote>}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  {p.impact && p.impact.afterMinor !== p.impact.beforeMinor ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      Lowest balance {formatGBP(p.impact.beforeMinor)} → <span className="text-foreground">{formatGBP(p.impact.afterMinor)}</span>
                    </span>
                  ) : (
                    <span />
                  )}
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={() => props.onOpenParty(p.counterparty)}>
                      {p.counterparty}
                    </Button>
                    {p.kind !== "escalate" && (
                      <Button size="sm" disabled={props.busy} onClick={() => props.onApprove([p.id])}>
                        <Check aria-hidden className="size-3.5" /> {p.kind === "draft" ? "Approve, I sent it" : "Approve"}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export function AgentLog({ log }: { log: AgentLogEntry[] }) {
  if (!log.length) return null;
  return (
    <section aria-labelledby="agents-did">
      <h2 id="agents-did" className="text-base font-medium">
        What your agents did
      </h2>
      <ol className="mt-2 divide-y divide-border border-y border-border text-sm">
        {log.map((e, i) => (
          <li key={i} className="py-2">
            <div className="text-xs text-muted-foreground">{formatInstant(e.at)}</div>
            <div>{e.text}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const RESULT_TONE: Record<NegotiationResult["status"], string> = { countered: "text-warning", agreed: "text-foreground", declined: "text-destructive", needs_info: "text-warning" };

/** What the crew answered. The owner approves, asks for more, or declines. */
export function NegotiationResults({ results, busy, onChoose, onOpenParty }: { results: NegotiationResult[]; busy: boolean; onChoose: (id: string) => void; onOpenParty: (name: string) => void }) {
  if (!results.length) return null;
  return (
    <section aria-labelledby="results-title">
      <h2 id="results-title" className="text-base font-medium">
        Negotiation results
      </h2>
      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {results.map((r) => (
          <li key={r.id} className="rounded-lg border border-border p-4">
            <Direction direction={r.direction} />
            <div className="mt-1.5 flex items-baseline justify-between gap-3">
              <button type="button" onClick={() => onOpenParty(r.counterparty)} className="font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">
                {r.counterparty}
              </button>
              <span className={cn("text-xs font-medium", RESULT_TONE[r.status])}>{r.outcome}</span>
            </div>
            {r.reply && <blockquote className="mt-2 border-l-2 border-border pl-3 text-sm italic">“{r.reply}”</blockquote>}
            <p className="mt-2 text-sm text-muted-foreground">{r.assessment}</p>
            {r.options.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {r.options.map((o) => (
                  <Button key={o.id} size="sm" variant={o.primary ? "default" : "outline"} disabled={busy} onClick={() => onChoose(o.id)}>
                    {o.primary && <Check aria-hidden className="size-3.5" />} {o.label}
                  </Button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
