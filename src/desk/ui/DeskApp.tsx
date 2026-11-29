"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import type { DeskItem, DeskView, ItemAction, UrgentRow } from "../types";
import { postDemo, postItem, type ActionResult } from "./client";
import { DemoBar } from "./demo-bar";
import { ForecastPanel } from "./forecast-panel";
import { Header } from "./header";
import { ItemsSection, type ItemHandlers } from "./items-section";
import { UrgentList } from "./urgent-list";

type Toast = { id: number; text: string; error?: boolean };
type Queued = { itemId: string; name: string; instruction: string; sendAt: number };

/** Execute skips review, so it waits this long with an Undo before anything is sent. */
const UNDO_MS = 10_000;

function UndoBar({ queued, onUndo, onSendNow }: { queued: Queued; onUndo: () => void; onSendNow: () => void }) {
  const [left, setLeft] = useState(UNDO_MS);
  useEffect(() => {
    const id = window.setInterval(() => setLeft(Math.max(0, queued.sendAt - Date.now())), 250);
    return () => window.clearInterval(id);
  }, [queued]);
  return (
    <div role="status" className="fixed bottom-4 left-1/2 z-[70] flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-lg bg-foreground px-4 py-3 text-sm text-background shadow-lg">
      <span className="min-w-0 flex-1">
        Cash Crew will act on “{queued.instruction}” for {queued.name} in {Math.ceil(left / 1000)}s.
      </span>
      <button type="button" onClick={onUndo} className="rounded-md bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted">
        Undo
      </button>
      <button type="button" onClick={onSendNow} className="text-xs underline underline-offset-2 opacity-80 hover:opacity-100">
        Send now
      </button>
    </div>
  );
}

/** The live demo clock keeps running between server renders. */
function useClock(view: DeskView) {
  const [tick, setTick] = useState({ base: view.now, ms: 0 });
  useEffect(() => {
    if (!view.live) return;
    const start = Date.now();
    const id = window.setInterval(() => setTick({ base: view.now, ms: Date.now() - start }), 15_000);
    return () => window.clearInterval(id);
  }, [view.now, view.live]);
  return view.live && tick.base === view.now ? new Date(Date.parse(view.now) + tick.ms).toISOString() : view.now;
}

export default function DeskApp({ view, initialItem }: { view: DeskView; initialItem: string | null }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialItem ? [initialItem] : []));
  const [amending, setAmending] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [queued, setQueued] = useState<Queued | null>(null);
  const queueTimer = useRef<number | null>(null);
  const toastId = useRef(0);
  const now = useClock(view);

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);
  const toast = useCallback((text: string, error?: boolean) => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, error }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 7_000 : 4_000);
  }, []);

  // Keep deadlines and replies current while the page is open.
  useEffect(() => {
    if (!view.live) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible" && !busy) refresh();
    }, 60_000);
    const onFocus = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [view.live, busy, refresh]);

  const reveal = useCallback((id: string) => {
    setExpanded((s) => new Set(s).add(id));
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => document.getElementById(`item-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })));
  }, []);

  useEffect(() => {
    if (initialItem) document.getElementById(`item-${initialItem}`)?.scrollIntoView({ block: "start" });
  }, [initialItem]);

  const run = async (itemId: string, body: Record<string, unknown>): Promise<ActionResult> => {
    setBusy(itemId);
    const res = await postItem({ ...body, itemId, ...(view.frozenAt ? { at: view.frozenAt } : {}) });
    setBusy(null);
    toast(res.ok ? (res.message ?? "Done") : (res.error ?? "Something went wrong."), !res.ok);
    refresh();
    return res;
  };

  const sendQueued = (q: Queued) => {
    if (queueTimer.current) window.clearTimeout(queueTimer.current);
    queueTimer.current = null;
    setQueued(null);
    void run(q.itemId, { action: "amend", instruction: q.instruction, mode: "execute" });
  };

  const [reasoning, setReasoning] = useState<{ itemId: string; action: ItemAction } | null>(null);
  const handlers: ItemHandlers = {
    busy: busy ?? (queued ? queued.itemId : null),
    expanded,
    amending,
    ai: view.ai,
    onToggle: (id) =>
      setExpanded((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    reasoning,
    onAction: (item: DeskItem, action: ItemAction) => {
      if (action.kind === "amend" || action.kind === "revise") {
        setAmending(item.id);
        reveal(item.id);
        return;
      }
      if ((action.kind === "approve" || action.kind === "accept") && item.limit?.check?.within === false) {
        setReasoning({ itemId: item.id, action });
        reveal(item.id);
        return;
      }
      void run(item.id, action.kind === "approve" ? { action: "approve", version: action.version } : { action: "accept" });
    },
    onApproveWithReason: async (item, action, reason) => {
      const res = await run(item.id, action.kind === "approve" ? { action: "approve", version: action.version, reason } : { action: "accept", reason });
      if (res.ok) setReasoning(null);
    },
    onCancelReason: () => setReasoning(null),
    onSetLimit: (item, valueMinor) => void run(item.id, { action: "limit", valueMinor }),
    onAmend: async (item, instruction, mode) => {
      if (mode === "execute") {
        const q = { itemId: item.id, name: item.name, instruction, sendAt: Date.now() + UNDO_MS };
        setAmending(null);
        setQueued(q);
        queueTimer.current = window.setTimeout(() => sendQueued(q), UNDO_MS);
        return;
      }
      const res = await run(item.id, { action: "amend", instruction, mode });
      if (res.ok) setAmending(null);
    },
    onCancelAmend: () => setAmending(null),
    onSimulate: (item, preset) => void run(item.id, { action: "simulate", preset }),
  };

  const demo = async (body: Record<string, unknown>) => {
    setBusy("demo");
    const res = await postDemo(body);
    setBusy(null);
    toast(res.ok ? (res.message ?? "Done") : (res.error ?? "Something went wrong."), !res.ok);
    if (res.ok && body.action === "reset") {
      setExpanded(new Set());
      setAmending(null);
    }
    refresh();
  };

  const counts = {
    assets: view.items.filter((i) => i.section === "assets" && (i.stage === "proposal" || i.stage === "decision")).length,
    liabilities: view.items.filter((i) => i.section === "liabilities" && (i.stage === "proposal" || i.stage === "decision")).length,
  };

  return (
    <div className="flex-1 bg-background">
      <Header business={view.business} now={now} live={view.live} bankMinor={view.bankMinor} counts={counts} />
      <main className="mx-auto w-full max-w-[1280px] px-4 pb-24 md:px-8">
        <section id="home" className="scroll-mt-16 pt-6" aria-label="Home">
          <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
            <ForecastPanel days={view.days} minimumMinor={view.minimumMinor} />
            <UrgentList rows={view.urgent} onOpen={(row: UrgentRow) => reveal(row.itemId)} />
          </div>
        </section>
        <ItemsSection section="assets" items={view.items} h={handlers} />
        <ItemsSection section="liabilities" items={view.items} h={handlers} />
      </main>
      {queued && (
        <UndoBar
          queued={queued}
          onSendNow={() => sendQueued(queued)}
          onUndo={() => {
            if (queueTimer.current) window.clearTimeout(queueTimer.current);
            queueTimer.current = null;
            setQueued(null);
            setAmending(queued.itemId);
            toast("Cancelled. Nothing was sent.");
          }}
        />
      )}
      {view.demo && <DemoBar busy={busy !== null} onReset={() => demo({ action: "reset" })} onClock={(at) => demo({ action: "clock", at })} />}
      <div className="fixed right-4 bottom-4 z-[60] grid max-w-[min(420px,calc(100vw-32px))] gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cn("rounded-md px-3.5 py-2.5 text-sm text-white shadow-lg", t.error ? "bg-destructive" : "bg-foreground")}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
