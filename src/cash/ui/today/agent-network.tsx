"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { AgentMessage } from "../../agents/negotiator";
import { formatGBP } from "../../money";
import type { AgentView } from "../../server/agents";
import { formatDay, formatInstant } from "../../time";

const INTENT: Record<AgentMessage["intent"], { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  request: { label: "Ask", variant: "outline" },
  counter: { label: "Counteroffer", variant: "secondary" },
  accept: { label: "Accepted", variant: "default" },
  decline: { label: "Declined", variant: "destructive" },
  escalate: { label: "Needs you", variant: "destructive" },
};

const chip = "rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent";

/** Agents of other Cash Crew businesses negotiate with the owner's agent. Each store sees only its own side. */
export function AgentNetwork({ initial, now, onDone, onError }: { initial: AgentView; now: string; onDone: (clock: string, text: string) => void; onError: (text: string) => void }) {
  const [autopilot, setAutopilot] = useState(true);
  const [viewer, setViewer] = useState(initial.viewer);
  const [other, setOther] = useState<AgentView | null>(null);
  const [busy, setBusy] = useState(false);
  const view = viewer === initial.viewer ? initial : other?.viewer === viewer ? other : null;
  const names = new Map(initial.stores.map((s) => [s.id, s.name]));
  const isOwner = viewer === initial.ledgerOwner;
  const who = (id: string) => (id === viewer ? "Your agent" : `${names.get(id) ?? id}\u2019s agent`);

  const show = async (id: string) => {
    setViewer(id);
    if (id === initial.viewer) return;
    const res = await fetch(`/api/agents?store=${encodeURIComponent(id)}&at=${encodeURIComponent(now)}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) setOther(await res.json());
    else onError("Couldn't load that store's view.");
  };

  const negotiate = async () => {
    setBusy(true);
    const res = await fetch("/api/agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "negotiate", at: now, autopilot }), cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return onError(`Agents: ${body.error ?? "network error, nothing was recorded"}`);
    const n = body.messages.length;
    onDone(body.clock, n ? `Agents exchanged ${n} message${n === 1 ? "" : "s"}` : "Agents: nothing left to negotiate");
  };

  const threads = new Map<string, AgentMessage[]>();
  for (const m of view?.messages ?? []) threads.set(m.caseId, [...(threads.get(m.caseId) ?? []), m]);

  return (
    <section className="mt-12" aria-labelledby="agent-network-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agent-network-title" className="text-base font-medium">
          Agent network
        </h2>
        <span className="text-xs text-muted-foreground">Your agent negotiates with the agents of other Cash Crew businesses. They see the terms, never your balances.</span>
      </div>
      <div className="rounded-lg border border-border bg-background p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div role="group" aria-label="View as" className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">View as</span>
            {initial.stores.map((s) => (
              <button key={s.id} type="button" aria-pressed={viewer === s.id} onClick={() => show(s.id)} className={cn(chip, viewer === s.id && "bg-foreground text-background hover:bg-foreground")}>
                {s.id === initial.ledgerOwner ? `${s.name} (you)` : s.name}
              </button>
            ))}
          </div>
          {isOwner && (
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Switch checked={autopilot} onCheckedChange={setAutopilot} />
                Autopilot: accept offers that keep my buffer
              </label>
              <Button disabled={busy} onClick={negotiate}>
                {busy ? "Negotiating…" : "Let agents negotiate"}
              </Button>
            </div>
          )}
        </div>

        {!view ? (
          <p className="mt-5 text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div>
              <div className="text-xs text-muted-foreground">{isOwner ? "Your plan (only you see this)" : `${view.plan.name}\u2019s own plan (only ${view.plan.name} sees this)`}</div>
              <div className={cn("mt-1 text-sm font-medium", view.plan.firstBreach && "text-destructive")}>{view.plan.headline}</div>
              <div className="mt-1 text-xs text-muted-foreground">{view.plan.description}</div>
              <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
                {view.plan.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
            <div>
              {threads.size === 0 ? (
                <p className="text-sm text-muted-foreground">{isOwner ? "No agent conversations yet. Let agents negotiate to send your plan's asks to stores that run Cash Crew." : "No conversations with this store yet."}</p>
              ) : (
                [...threads.entries()].map(([caseId, msgs]) => (
                  <div key={caseId} className="mb-4 last:mb-0">
                    <div className="text-xs font-medium text-muted-foreground">{msgs[0].sourceId}</div>
                    <ol className="mt-1 divide-y divide-border border-y border-border">
                      {msgs.map((m) => (
                        <li key={m.messageId} className="py-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {who(m.from)} → {m.from === m.to ? "you" : who(m.to)} · {formatInstant(m.sentAt)}
                            </span>
                            <span className="flex items-center gap-2">
                              {m.terms && (
                                <span className="text-foreground tabular-nums">
                                  {formatGBP(m.terms.amountMinor)} · {formatDay(m.terms.effectiveDate)}
                                </span>
                              )}
                              <Badge variant={INTENT[m.intent].variant}>{INTENT[m.intent].label}</Badge>
                            </span>
                          </div>
                          <p className="mt-1 text-sm">{m.text}</p>
                          {m.privateNote && <p className="mt-1 text-xs text-muted-foreground">Only {isOwner ? "you" : view.plan.name} can see this: {m.privateNote}</p>}
                          {m.ledger && (
                            <p className={cn("mt-1 text-xs", m.ledger.error ? "text-destructive" : "text-muted-foreground")}>
                              {m.ledger.error ? `Not saved: ${m.ledger.error}` : m.ledger.duplicate ? "Already in the ledger" : "Saved to the ledger"}
                            </p>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
