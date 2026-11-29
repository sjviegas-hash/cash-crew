"use client";

import { Check, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatDeadline, formatInstant, type Instant } from "@/cash/time";
import type { AgentDecision, AgentLogEntry } from "../negotiator";

const KIND_LABEL: Record<AgentDecision["kind"], string> = { send: "Agent negotiates on Cash Crew", accept: "Accept offer", draft: "Agent drafted it, you send", escalate: "Needs your call" };

/** The agents drive: each card is a proposal the owner approves with one tap. */
export function AgentProposals(props: {
  proposals: AgentDecision[];
  now: Instant;
  busy: boolean;
  title: string;
  summary: string;
  onApprove: (ids: string[]) => void;
  onOpenParty: (name: string) => void;
}) {
  const approvable = props.proposals.filter((p) => p.kind !== "escalate");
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
      {props.proposals.length === 0 ? (
        <p className="mt-3 rounded-md border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">Nothing needs your approval. Your agents are waiting for replies and will bring you the next decision.</p>
      ) : (
        <ul className="mt-5 grid gap-3 md:grid-cols-2">
          {props.proposals.map((p) => {
            const soon = p.deadline && Date.parse(p.deadline) - Date.parse(props.now) <= 86_400_000;
            return (
              <li key={p.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{KIND_LABEL[p.kind]}</div>
                    <div className="mt-0.5 text-sm font-medium">{p.title}</div>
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
    </section>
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
