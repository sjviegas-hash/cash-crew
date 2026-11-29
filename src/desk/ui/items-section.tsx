"use client";

import { useState } from "react";
import { Check, ChevronDown, Lock, MessageSquareText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SECTIONS, type DeskItem, type ItemAction, type Section, type ThreadEntry } from "../types";

export interface ItemHandlers {
  busy: string | null;
  expanded: ReadonlySet<string>;
  amending: string | null;
  ai: "openai" | "rules";
  onToggle: (id: string) => void;
  onAction: (item: DeskItem, action: ItemAction) => void;
  onAmend: (item: DeskItem, instruction: string, mode: "revise" | "execute") => void;
  onCancelAmend: () => void;
  onSimulate: (item: DeskItem, preset: string) => void;
  /** Item whose approval is outside the owner's limits and needs a reason. */
  reasoning: { itemId: string; action: ItemAction } | null;
  onApproveWithReason: (item: DeskItem, action: ItemAction, reason: string) => void;
  onCancelReason: () => void;
  onSetLimit: (item: DeskItem, valueMinor: number) => void;
}

/** The owner's limit for this item, how the pending terms compare, and an inline editor. */
function LimitBar({ item, h }: { item: DeskItem; h: ItemHandlers }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const l = item.limit;
  if (!l) return null;
  const price = l.kind === "price";
  const shown = price ? (l.valueMinor >= 100 ? `£${(l.valueMinor / 100).toFixed(2)}/kg` : `${l.valueMinor}p/kg`) : `£${(l.valueMinor / 100).toLocaleString("en-GB")}`;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
      <span className="text-muted-foreground">{l.label}:</span>
      {editing ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(value.replace(/[£,\s]/g, ""));
            if (!Number.isFinite(n) || n < 0) return;
            h.onSetLimit(item, Math.round(price ? n : n * 100));
            setEditing(false);
          }}
        >
          <input
            autoFocus
            aria-label={l.label}
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={price ? "pence per kg" : "£"}
            className="w-28 rounded-md border border-input bg-background px-2 py-1 text-sm"
          />
          <Button type="submit" size="sm">
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <span className="font-medium tabular-nums">{shown}</span>
          <span className="text-xs text-muted-foreground">{l.source === "you" ? "set by you" : l.hint}</span>
          <button
            type="button"
            className="text-xs underline underline-offset-4"
            onClick={(e) => {
              e.stopPropagation();
              setValue(price ? String(l.valueMinor) : String(l.valueMinor / 100));
              setEditing(true);
            }}
          >
            Edit
          </button>
        </>
      )}
      {l.check && (
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-medium ${l.check.within ? "bg-[#e6f3eb] text-[#1d7a4c]" : "bg-[#fbf1df] text-[#9a5b0a]"}`}>{l.check.text}</span>
      )}
    </div>
  );
}

/** Approving outside the owner's limits needs a reason; it is recorded in the history and never sent. */
function ReasonBox({ item, h }: { item: DeskItem; h: ItemHandlers }) {
  const [text, setText] = useState("");
  const action = h.reasoning!.action;
  return (
    <form
      className="space-y-2 rounded-md border border-[#e9c98f] bg-[#fbf1df]/60 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) h.onApproveWithReason(item, action, text.trim());
      }}
    >
      <div className="text-sm font-medium">Outside your limits: {item.limit?.check?.text}.</div>
      <label className="block text-xs text-muted-foreground" htmlFor={`reason-${item.id}`}>
        Why go ahead anyway? Your reason is kept in the history and never sent.
      </label>
      <textarea id={`reason-${item.id}`} value={text} onChange={(e) => setText(e.target.value)} rows={2} className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm" />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!text.trim() || h.busy === item.id}>
          <Check aria-hidden /> {action.kind === "accept" ? "Accept anyway" : "Approve anyway"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={h.onCancelReason}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const GRID = "lg:grid lg:grid-cols-[84px_118px_104px_minmax(0,1.2fr)_minmax(0,1.5fr)_208px] lg:items-start lg:gap-4";

function LabelChip({ label }: { label: DeskItem["label"] }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium",
        label === "New" ? "bg-foreground text-background" : label === "Ongoing" ? "border border-foreground/40 text-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

const compact = (a: ItemAction) => (a.kind === "accept" ? a.label.replace(/ counteroffer$/, "") : a.kind === "revise" ? "Revise" : a.label);

function ActionButtons({ item, h, full }: { item: DeskItem; h: ItemHandlers; full?: boolean }) {
  const busy = h.busy === item.id;
  if (!item.actions.length) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled>
          {item.decided ? <Check aria-hidden /> : null} {item.decided ? "Approved" : "Approve"}
        </Button>
        <Button size="sm" variant="outline" disabled>
          Amend
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {item.actions.map((a) => (
        <Button
          key={a.kind}
          size="sm"
          variant={a.kind === "approve" || a.kind === "accept" ? "default" : "outline"}
          disabled={!!h.busy || (h.amending === item.id && (a.kind === "amend" || a.kind === "revise"))}
          onClick={(e) => {
            e.stopPropagation();
            h.onAction(item, a);
          }}
        >
          {(a.kind === "approve" || a.kind === "accept") && <Check aria-hidden />}
          {busy && (a.kind === "approve" || a.kind === "accept") ? "Working…" : full ? a.label : compact(a)}
        </Button>
      ))}
    </div>
  );
}

function AmendBox({ item, h, deciding }: { item: DeskItem; h: ItemHandlers; deciding: boolean }) {
  const [text, setText] = useState("");
  const busy = h.busy === item.id;
  const placeholder = deciding
    ? item.kind === "surplus"
      ? "e.g. Offer it to Magpie instead"
      : item.kind === "renegotiation"
        ? "e.g. Ask for £1.40/kg instead, or accept it"
        : item.kind === "debt_extension"
          ? "e.g. Accept it, or ask for Tuesday 29th"
          : "e.g. Ask for £1,300 instead, or accept it"
    : item.kind === "renegotiation"
      ? "e.g. Ask for £1.30/kg instead"
      : item.kind === "debt_extension"
        ? "e.g. Move it to Tuesday 29th"
      : item.kind === "collection"
      ? "e.g. Ask for £1,500 instead. They helped us out last month."
      : item.kind === "extension"
        ? "e.g. Only move £750 to Friday"
        : item.kind === "surplus"
          ? "e.g. Only sell 30 kg, at £1.30/kg"
          : item.kind === "group_buy"
            ? "e.g. Join, or pass on it"
            : "e.g. Make it friendlier and offer a call this afternoon";
  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3" onClick={(e) => e.stopPropagation()}>
      <label htmlFor={`amend-${item.id}`} className="flex items-center gap-1.5 text-sm font-medium">
        <MessageSquareText aria-hidden className="size-4" /> Tell Cash Crew what to do instead
      </label>
      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
        <Lock aria-hidden className="size-3" /> Internal: {item.counterparty} never sees your note. Revise to review a new draft first, or Execute to let Cash Crew act now.
      </p>
      <textarea
        id={`amend-${item.id}`}
        autoFocus
        rows={3}
        value={text}
        maxLength={1000}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        className="mt-2 w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={!text.trim() || !!h.busy} onClick={() => h.onAmend(item, text, "revise")}>
          Revise
        </Button>
        <Button size="sm" disabled={!text.trim() || !!h.busy} onClick={() => h.onAmend(item, text, "execute")}>
          <Sparkles aria-hidden /> Execute
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={h.onCancelAmend}>
          Cancel
        </Button>
        {busy && <span className="text-xs text-muted-foreground">Cash Crew is working on it…</span>}
        {h.ai === "rules" && !busy && <span className="text-xs text-muted-foreground">Built-in assistant: understands amounts, dates, buyers and quantities.</span>}
      </div>
    </div>
  );
}

function Thread({ entries }: { entries: ThreadEntry[] }) {
  return (
    <ol className="relative space-y-3 before:absolute before:top-3 before:bottom-3 before:left-[calc(4.5rem+5.5px)] before:w-px before:bg-border">
      {entries.map((t) => (
        <li key={t.id} className="relative grid grid-cols-[3.75rem_12px_minmax(0,1fr)] gap-x-3">
          <span className="pt-2 text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums">{t.time}</span>
          <span aria-hidden className="flex justify-center pt-2.5">
            <span className={cn("size-2 rounded-full ring-4 ring-background", t.role === "crew" ? "bg-foreground" : t.role === "owner" ? "bg-chart-2" : "bg-warning")} />
          </span>
          <div>
            <div className={cn("rounded-md px-3 py-2", t.role === "owner" ? "bg-muted/60" : t.role === "counterparty" ? "border border-warning/30 bg-warning-soft/40" : "border border-border")}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="font-medium text-foreground">{t.actor}</span>
                <span className="text-muted-foreground">·</span>
                <span className="text-muted-foreground">{t.status}</span>
                {t.internal && (
                  <span className="inline-flex items-center gap-1 rounded bg-background px-1.5 py-px text-[11px] text-muted-foreground">
                    <Lock aria-hidden className="size-3" /> Internal
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm">{t.text}</p>
              {t.message && (
                <div className="mt-2 rounded-md border border-border bg-background px-3 py-2">
                  <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{t.message.label}</div>
                  <p className="mt-1 text-sm whitespace-pre-line">{t.message.text}</p>
                  {t.message.note && (
                    <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
                      <Lock aria-hidden className="size-3" /> {t.message.note}
                    </p>
                  )}
                </div>
              )}
              {t.impact && <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">Cash impact: {t.impact}</p>}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function ItemDetail({ item, h }: { item: DeskItem; h: ItemHandlers }) {
  const amending = h.amending === item.id;
  const deciding = item.stage === "decision";
  return (
    <div id={`detail-${item.id}`} className="border-t border-border bg-muted/20 px-4 pt-3 pb-5 lg:px-5" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium tabular-nums">{item.ref}</span>
        <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs">{item.statusText}</span>
        <span className="text-muted-foreground tabular-nums">
          {item.amount.main}
          {item.amount.sub ? ` ${item.amount.sub}` : ""}
        </span>
        {item.deadline && <span className="text-muted-foreground">{item.deadline.text}</span>}
        {item.nextFrom && (
          <span className="text-muted-foreground">
            Next response: <span className="text-foreground">{item.nextFrom}</span>
          </span>
        )}
      </div>
      <h4 className="mt-4 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Conversation</h4>
      <Thread entries={item.thread} />
      {(item.actions.length > 0 || amending) && (
        <div className="mt-4 space-y-3 pl-0 sm:pl-24">
          <LimitBar item={item} h={h} />
          {h.reasoning?.itemId === item.id && !amending ? <ReasonBox item={item} h={h} /> : !amending && <ActionButtons item={item} h={h} full />}
          {amending && <AmendBox item={item} h={h} deciding={deciding} />}
        </div>
      )}
      {item.demo.length > 0 && (
        <div className="mt-4 rounded-md border border-dashed border-border px-3 py-2 sm:ml-24">
          <div className="text-xs text-muted-foreground">Demo: simulate {item.counterparty}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {item.demo.map((d) => (
              <button key={d.id} type="button" disabled={!!h.busy} onClick={() => h.onSimulate(item, d.id)} className="rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50">
                {d.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {item.details.length > 0 && (
        <details className="mt-4 sm:ml-24">
          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Details</summary>
          <dl className="mt-2 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[180px_minmax(0,1fr)]">
            {item.details.map((d, i) => (
              <div key={i} className="contents">
                <dt className="text-muted-foreground">{d.label}</dt>
                <dd>{d.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}

function ItemRow({ item, h }: { item: DeskItem; h: ItemHandlers }) {
  const open = h.expanded.has(item.id);
  const waiting = item.stage === "waiting" && item.nextFrom;
  return (
    <li id={`item-${item.id}`} className={cn("scroll-mt-24 border-b border-border last:border-b-0", open && "bg-background")}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={`detail-${item.id}`}
        onClick={() => h.onToggle(item.id)}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault();
            h.onToggle(item.id);
          }
        }}
        className={cn("grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3 text-sm transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none lg:px-5", GRID)}
      >
        <div className="flex items-center gap-2 lg:block">
          <LabelChip label={item.label} />
          <span className="text-xs text-muted-foreground lg:hidden">{item.type}</span>
        </div>
        <div className="hidden text-muted-foreground lg:block">{item.type}</div>
        <div className="col-start-2 row-start-1 text-right tabular-nums lg:col-auto lg:row-auto lg:text-left">
          <div className="font-medium">{item.amount.main}</div>
          {item.amount.sub && <div className="text-xs text-muted-foreground">{item.amount.sub}</div>}
        </div>
        <div className="col-span-2 min-w-0 lg:col-auto">
          <div className="flex items-center gap-1.5 font-medium">
            <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
            <span className="truncate">{item.name}</span>
          </div>
          <div className="mt-0.5 pl-5 text-xs text-muted-foreground">
            {item.ref} · {item.description}
          </div>
        </div>
        <div className="col-span-2 min-w-0 lg:col-auto">
          <div>{item.summary}</div>
          <div className={cn("mt-0.5 text-xs", waiting ? "text-foreground" : "text-muted-foreground")}>
            {item.stage === "proposal"
              ? `${item.proposal?.revised ? `Revised draft v${item.proposal.version} · ` : ""}${item.deadline?.text ?? "Your decision"}`
              : item.stage === "decision"
                ? `Your decision${item.deadline ? ` · ${item.deadline.text}` : ""}`
                : waiting
                  ? `Waiting on ${item.nextFrom}`
                  : ""}
          </div>
        </div>
        <div className="col-span-2 lg:col-auto lg:justify-self-end">
          <ActionButtons item={item} h={h} />
        </div>
      </div>
      {open && <ItemDetail item={item} h={h} />}
    </li>
  );
}

export function ItemsSection({ section, items, h }: { section: Section; items: DeskItem[]; h: ItemHandlers }) {
  const def = SECTIONS.find((s) => s.id === section)!;
  const mine = items.filter((i) => i.section === section && (i.stage === "proposal" || i.stage === "decision")).length;
  const ongoing = items.filter((i) => i.section === section && i.label === "Ongoing").length;
  return (
    <section id={section} className="mt-14 scroll-mt-16" aria-labelledby={`${section}-title`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
        <h2 id={`${section}-title`} className="font-serif text-[28px] leading-tight tracking-[-0.01em]">
          {def.label}
        </h2>
        <span className="text-sm text-muted-foreground">
          {mine} waiting for you · {ongoing} ongoing
        </span>
      </div>
      {def.categories.map((cat) => {
        const list = items.filter((i) => i.section === section && i.category === cat.id);
        return (
          <div key={cat.id} className="mt-6">
            <h3 className="mb-2 text-sm font-medium">
              {cat.label} <span className="font-normal text-muted-foreground tabular-nums">{list.length}</span>
            </h3>
            <div className="overflow-hidden rounded-lg border border-border">
              <div className={cn("hidden border-b border-border bg-muted/40 px-5 py-2 text-xs text-muted-foreground", GRID)}>
                <span>Status</span>
                <span>Type</span>
                <span>Amount</span>
                <span>Description</span>
                <span>AI proposal</span>
                <span className="justify-self-end">Approve / Amend</span>
              </div>
              {list.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted-foreground">Nothing here needs a decision.</p>
              ) : (
                <ul>
                  {list.map((item) => (
                    <ItemRow key={item.id} item={item} h={h} />
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
