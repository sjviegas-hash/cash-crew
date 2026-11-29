"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, CircleAlert, MessageSquareReply } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatDeadline, type Instant } from "@/cash/time";
import { CATEGORY_LABEL, type Category, type ResultItem, type Sector, type StrategyItem } from "../strategy";

export type View = "working-capital" | Sector;

const VIEWS: { id: View; label: string }[] = [
  { id: "working-capital", label: "Working capital" },
  { id: "assets", label: "Current assets" },
  { id: "liabilities", label: "Current liabilities" },
];

export function SectorNav({ view, counts, onChange }: { view: View; counts: Record<Sector, number>; onChange: (v: View) => void }) {
  return (
    <nav aria-label="Sections" className="mt-5 flex gap-1 border-b border-border">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          onClick={() => onChange(v.id)}
          aria-current={view === v.id ? "page" : undefined}
          className={cn("-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm", view === v.id ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
        >
          {v.label}
          {v.id !== "working-capital" && counts[v.id] > 0 && <span className="rounded-full bg-foreground px-1.5 text-[11px] leading-5 text-background tabular-nums">{counts[v.id]}</span>}
        </button>
      ))}
    </nav>
  );
}

const CATEGORIES: Record<Sector, Category[]> = { assets: ["receivables", "inventory"], liabilities: ["warnings", "urgent", "extensions"] };

const ICON: Record<Category, typeof Check> = { receivables: ArrowDownLeft, inventory: ArrowDownLeft, urgent: ArrowUpRight, extensions: ArrowUpRight, warnings: CircleAlert };

function StrategyCard({ item, now, busy, onApprove }: { item: StrategyItem; now: Instant; busy: boolean; onApprove: (ids: string[]) => void }) {
  const soon = item.deadline && Date.parse(item.deadline) - Date.parse(now) <= 86_400_000;
  const warn = item.category === "warnings";
  return (
    <li className={cn("flex flex-col rounded-lg border p-4", warn ? "border-destructive/40 bg-destructive/[0.03]" : "border-border")}>
      <div className="flex items-start justify-between gap-3">
        <div className={cn("font-medium", warn && "text-destructive")}>{item.title}</div>
        {item.deadline && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", soon ? "bg-warning-soft text-warning" : "text-muted-foreground")}>by {formatDeadline(item.deadline, now)}</span>}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">{item.context}</div>
      <p className="mt-2 text-sm text-muted-foreground">{item.reason}</p>
      {item.draft && <blockquote className="mt-2 border-l-2 border-border pl-3 text-sm text-muted-foreground italic">{item.draft}</blockquote>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
        {item.impact && item.impact.afterMinor !== item.impact.beforeMinor ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            Lowest balance {formatGBP(item.impact.beforeMinor)} → <span className="text-foreground">{formatGBP(item.impact.afterMinor)}</span>
          </span>
        ) : (
          <span />
        )}
        <Button size="sm" disabled={busy || (warn && !item.approves?.length)} onClick={() => onApprove(item.approves?.length ? item.approves : [item.id])}>
          <Check aria-hidden className="size-3.5" /> {item.approveLabel}
        </Button>
      </div>
    </li>
  );
}

function ResultCard({ item, busy, onApprove, onDeny }: { item: ResultItem; busy: boolean; onApprove: (ids: string[]) => void; onDeny: (target: string, comment: string) => void }) {
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState("");
  return (
    <li className="flex flex-col rounded-lg border border-border p-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{item.counterparty}</span>
        <span className="text-right text-xs font-medium">{item.outcome}</span>
      </div>
      {item.reply && <blockquote className="mt-2 border-l-2 border-border pl-3 text-sm italic">“{item.reply}”</blockquote>}
      <p className="mt-2 text-sm text-muted-foreground">{item.assessment}</p>
      {(item.approveId || item.denyTarget) && !denying && (
        <div className="mt-auto flex flex-wrap gap-2 pt-3">
          {item.approveId && (
            <Button size="sm" disabled={busy} onClick={() => onApprove([item.approveId!])}>
              <Check aria-hidden className="size-3.5" /> {item.approveLabel ?? "Approve"}
            </Button>
          )}
          {item.denyTarget && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setDenying(true)}>
              <MessageSquareReply aria-hidden className="size-3.5" /> Deny with a note
            </Button>
          )}
        </div>
      )}
      {denying && item.denyTarget && (
        <form
          className="mt-3 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onDeny(item.denyTarget!, note);
            setDenying(false);
            setNote("");
          }}
        >
          <label className="text-xs text-muted-foreground" htmlFor={`deny-${item.id}`}>
            Tell your agent what to do instead
          </label>
          <textarea
            id={`deny-${item.id}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder={item.denyTarget === "surplus" ? "e.g. Find another buyer" : "e.g. Ask for £1,600, or decline"}
            className="rounded-md border border-input px-2.5 py-1.5 text-sm"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !note.trim()}>
              Send to agent
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDenying(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

/** Current assets or current liabilities: proposed strategies to approve, then results to approve or deny. */
export function SectorView(props: {
  sector: Sector;
  items: StrategyItem[];
  results: ResultItem[];
  now: Instant;
  busy: boolean;
  onApprove: (ids: string[]) => void;
  onDeny: (target: string, comment: string) => void;
}) {
  const items = props.items.filter((i) => i.sector === props.sector);
  const results = props.results.filter((r) => r.sector === props.sector);
  const [tab, setTab] = useState<"proposed" | "results">(items.length || !results.length ? "proposed" : "results");
  const groups = CATEGORIES[props.sector];
  return (
    <section className="mt-6">
      <div role="tablist" aria-label="Stage" className="inline-flex rounded-lg border border-border p-0.5">
        {(
          [
            ["proposed", `Proposed strategy`, items.length],
            ["results", "Results", results.length],
          ] as const
        ).map(([id, label, n]) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("rounded-md px-3 py-1.5 text-sm", tab === id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
            {label} <span className="tabular-nums opacity-70">{n}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {tab === "proposed" ? "New items your agents found, with the strategy they propose. Approve and they carry it out." : "What came back after your agents acted. Approve it, or deny with a note telling them what to do."}
      </p>
      {groups.map((cat) => {
        const Icon = ICON[cat];
        const list = tab === "proposed" ? items.filter((i) => i.category === cat) : results.filter((r) => r.category === cat);
        if (!list.length) return null;
        return (
          <div key={cat} className="mt-6">
            <h3 className="flex items-center gap-1.5 text-sm font-medium">
              <Icon aria-hidden className="size-4" /> {CATEGORY_LABEL[cat]}
            </h3>
            <ul className="mt-2 grid gap-3 md:grid-cols-2">
              {tab === "proposed"
                ? (list as StrategyItem[]).map((i) => <StrategyCard key={i.id} item={i} now={props.now} busy={props.busy} onApprove={props.onApprove} />)
                : (list as ResultItem[]).map((r) => <ResultCard key={r.id} item={r} busy={props.busy} onApprove={props.onApprove} onDeny={props.onDeny} />)}
            </ul>
          </div>
        );
      })}
      {(tab === "proposed" ? items : results).length === 0 && (
        <p className="mt-6 rounded-md border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{tab === "proposed" ? "Nothing new to approve. Your agents keep watching." : "No results yet. They appear here once your agents have acted."}</p>
      )}
    </section>
  );
}
