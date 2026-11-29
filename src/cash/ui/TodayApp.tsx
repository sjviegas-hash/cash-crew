"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { Briefing, EventDraft, Explain } from "../briefing";
import { CLOCK_PRESETS, DEMO_STEPS, type DemoStep } from "../demo";
import { buildForecast } from "../forecast";
import { formatGBP } from "../money";
import { formatDay, formatInstant } from "../time";
import type { DealEvent } from "../types";
import { postBankLine, postDealEvent, resetDemoData, type ApiResult } from "./client";
import { ActionCard, AgentsPanel, AlertList, CasesTable, Drawer, FilterChips, ForecastChart, ForecastTable, KpiRow, PayablesTable, ReceivablesTable } from "./parts";
import styles from "./today.module.css";

type Toast = { id: number; text: string; error?: boolean };

/** Same decision at the same demo time → same eventId, so retries and double clicks are safe. */
function ownerEventId(d: EventDraft, now: string) {
  return `owner-${d.caseId}-${d.status}-${d.amountMinor}-${d.effectiveDate}-${now.replace(/\D/g, "").slice(0, 12)}`;
}

export default function TodayApp({ briefing, clock }: { briefing: Briefing; clock: string }) {
  const router = useRouter();
  const [explain, setExplain] = useState<Explain | null>(null);
  const [previewOff, setPreviewOff] = useState<string[]>([]);
  const [industry, setIndustry] = useState("All");
  const [project, setProject] = useState("All");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const toastId = useRef(0);

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);
  const setClock = useCallback((at: string) => startTransition(() => router.replace(`/?at=${encodeURIComponent(at)}`, { scroll: false })), [router]);

  // Reread agreements whenever the owner comes back to the tab.
  useEffect(() => {
    const onFocus = () => document.visibilityState === "visible" && refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);

  const toast = (text: string, error = false) => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 7000);
  };

  const describe = (res: ApiResult, what: string) =>
    res.ok ? (res.body.duplicate ? `${what}: duplicate ignored (already recorded)` : `${what}: recorded`) : `${what}: ${res.body.error ?? `HTTP ${res.status}`}`;

  const record = async (draft: EventDraft) => {
    const event: DealEvent = {
      eventId: ownerEventId(draft, briefing.now),
      caseId: draft.caseId,
      sourceId: draft.sourceId,
      kind: draft.kind,
      status: draft.status,
      amountMinor: draft.amountMinor,
      effectiveDate: draft.effectiveDate,
      recordedAt: briefing.now,
      evidence: draft.evidence,
    };
    setBusy(true);
    const res = await postDealEvent(event);
    setBusy(false);
    toast(describe(res, `${draft.sourceId} ${draft.status} ${formatGBP(draft.amountMinor)}`), !res.ok);
    if (res.ok) refresh();
  };

  const playStep = async (step: DemoStep) => {
    setBusy(true);
    const results = [];
    for (const e of step.events) results.push(await postDealEvent(e));
    setBusy(false);
    const failed = results.find((r) => !r.ok);
    if (failed) toast(`${step.label}: ${failed.body.error}${step.alternativeTo ? " (reset to switch endings)" : ""}`, true);
    else toast(`${step.label}: ${results.filter((r) => !r.body.duplicate).length} recorded, ${results.filter((r) => r.body.duplicate).length} duplicate`);
    setClock(step.clock);
  };

  const replayLast = async () => {
    const last = briefing.events.at(-1);
    if (!last) return toast("Nothing to replay yet.", true);
    const res = await postDealEvent(last);
    toast(describe(res, `Replayed ${last.eventId}`), !res.ok);
    refresh();
  };

  const reset = async () => {
    const res = await resetDemoData();
    toast(res.ok ? "Demo reset: deal events and simulated bank lines cleared" : `Reset failed: ${res.body.error}`, !res.ok);
    setPreviewOff([]);
    setClock("2026-12-04T08:00");
    refresh();
  };

  const simulateBank = async () => {
    const due = briefing.cases.filter((c) => c.agreed && c.settledMinor < c.agreed.amountMinor);
    if (!due.length) return toast("No agreed amounts waiting for the bank.", true);
    for (const c of due) {
      const amount = c.agreed!.amountMinor - c.settledMinor;
      const res = await postBankLine({
        id: `demo-bank-${c.agreed!.eventId}`,
        bookedOn: c.agreed!.effectiveDate,
        amountMinor: c.kind === "collection" ? amount : -amount,
        sourceId: c.sourceId,
        description: c.kind === "collection" ? `${c.counterparty}: payment for ${c.sourceId}` : `Payment to ${c.counterparty} for ${c.sourceId}`,
      });
      toast(res.ok ? `Simulated bank line: ${c.sourceId} ${formatGBP(amount)} on ${formatDay(c.agreed!.effectiveDate)}` : `${c.sourceId}: ${res.body.error}`, !res.ok);
    }
    refresh();
  };

  const preview = useMemo(
    () =>
      buildForecast(briefing.book, {
        view: "preview",
        terms: [...briefing.agreedTerms, ...briefing.previewItems.filter((p) => !previewOff.includes(p.id)).map((p) => p.terms)],
        bankLines: briefing.bankLines,
      }),
    [briefing, previewOff],
  );

  const matches = (row: { industry: string; project: string }) => (industry === "All" || row.industry === industry) && (project === "All" || row.project === project);
  const recordedIds = new Set(briefing.events.map((e) => e.eventId));
  const { forecasts } = briefing;

  return (
    <div className={styles.page}>
      <div className={styles.demoBar}>
        <div className={`${styles.wrap} ${styles.demoInner}`}>
          <span className={styles.demoTag}>Fictional demo data</span>
          <div className={styles.demoGroup}>
            <span className={styles.demoLabel}>Demo clock (London):</span>
            {CLOCK_PRESETS.map((p) => (
              <button key={p.at} type="button" className={`${styles.demoButton} ${clock === p.at ? styles.demoButtonActive : ""}`} onClick={() => setClock(p.at)}>
                {p.label}
              </button>
            ))}
            <input
              aria-label="Set demo clock"
              className={styles.demoInput}
              type="datetime-local"
              value={clock}
              min="2026-12-04T08:00"
              max="2026-12-11T23:59"
              onChange={(e) => e.target.value && setClock(e.target.value)}
            />
          </div>
          <div className={styles.demoGroup}>
            <span className={styles.demoLabel}>Rehearse:</span>
            {DEMO_STEPS.map((s) => (
              <button key={s.id} type="button" disabled={busy} className={`${styles.demoButton} ${s.events.every((e) => recordedIds.has(e.eventId)) ? styles.demoButtonActive : ""}`} onClick={() => playStep(s)}>
                {s.label}
              </button>
            ))}
          </div>
          <div className={styles.demoGroup}>
            <button type="button" className={styles.demoButton} disabled={busy} onClick={replayLast}>
              Replay last event
            </button>
            <button type="button" className={styles.demoButton} disabled={busy} onClick={simulateBank}>
              Simulate bank feed
            </button>
            <button type="button" className={styles.demoButton} disabled={busy} onClick={reset}>
              Reset demo
            </button>
          </div>
        </div>
      </div>

      <main className={styles.wrap}>
        <header className={styles.header}>
          <div>
            <h1 className={styles.title}>Friday briefing · {briefing.book.business.name}</h1>
            <p className={styles.subtitle}>
              {briefing.book.business.location} · books and bank as at {formatInstant(briefing.asOf)} · demo clock {briefing.nowLabel}
              {refreshing ? " · updating…" : ""}
            </p>
          </div>
          <p className={`${styles.small} ${styles.muted}`}>Click any figure to see the dates, parties and invoices behind it.</p>
        </header>

        {briefing.hiddenEvents.count > 0 && (
          <div className={styles.hiddenNote}>
            {briefing.hiddenEvents.count} recorded event{briefing.hiddenEvents.count === 1 ? " is" : "s are"} dated after the demo clock and not shown yet.{" "}
            <button type="button" className={styles.linkButton} onClick={() => briefing.hiddenEvents.earliest && setClock(briefing.hiddenEvents.earliest.slice(0, 16))}>
              Move the clock to {briefing.hiddenEvents.earliest ? formatInstant(briefing.hiddenEvents.earliest) : "them"}
            </button>
          </div>
        )}

        <KpiRow kpis={briefing.kpis} onExplain={setExplain} />
        <AlertList alerts={briefing.alerts} onExplain={setExplain} />

        <section className={styles.section} aria-labelledby="actions-title">
          <div className={styles.sectionHead}>
            <h2 id="actions-title" className={styles.sectionTitle}>
              Top actions
            </h2>
            <span className={styles.sectionHint}>Ordered by deadline, then cash impact. Deadlines come from payment runs, supplier deadlines and collection times.</span>
          </div>
          <div className={styles.actions}>
            {briefing.recommendations.map((r) => (
              <ActionCard key={r.id} rec={r} now={briefing.now} busy={busy} onRecord={record} />
            ))}
            {briefing.recommendations.length === 0 && <p className={styles.muted}>Nothing needs doing.</p>}
          </div>
        </section>

        <section className={styles.section} aria-labelledby="forecast-title">
          <div className={styles.sectionHead}>
            <h2 id="forecast-title" className={styles.sectionTitle}>
              Money in and out
            </h2>
            <span className={styles.sectionHint}>
              Forecast to {formatDay(preview.endDate > forecasts.agreed.endDate ? preview.endDate : forecasts.agreed.endDate)}
              {(preview.extended ?? forecasts.agreed.extended) ? ` (extended: ${(preview.extended ?? forecasts.agreed.extended)!.reason})` : ""}. Promises never change today&apos;s bank balance.
            </span>
          </div>
          <div className={styles.forecastLayout}>
            <div className={styles.card}>
              <ForecastChart baseline={forecasts.baseline} agreed={forecasts.agreed} preview={preview} minimum={briefing.book.minimumBalanceMinor} />
              <ForecastTable baseline={forecasts.baseline} preview={preview} agreed={forecasts.agreed} onExplain={setExplain} />
            </div>
            <div className={styles.card}>
              <h3 className={styles.sectionTitle} style={{ fontSize: 16 }}>
                What-if preview
              </h3>
              <p className={`${styles.small} ${styles.muted}`} style={{ margin: "4px 0 10px" }}>
                Agreed terms always count. Tick what else to preview: open proposals, counteroffers and recommended asks. Only agreed terms reach the forecast.
              </p>
              <div className={styles.toggles}>
                {briefing.previewItems.map((p) => (
                  <label key={p.id} className={styles.toggle}>
                    <input
                      type="checkbox"
                      checked={!previewOff.includes(p.id)}
                      onChange={(e) => setPreviewOff((off) => (e.target.checked ? off.filter((x) => x !== p.id) : [...off, p.id]))}
                    />
                    <span>{p.label}</span>
                  </label>
                ))}
                {briefing.previewItems.length === 0 && <span className={styles.muted}>Nothing open: the preview equals the agreed forecast.</span>}
              </div>
              <p className={styles.small} style={{ marginTop: 12 }}>
                Preview lowest: <strong>{formatGBP(preview.lowest.closingMinor)}</strong> on {formatDay(preview.lowest.date)} · next Friday {formatGBP(preview.finalClosingMinor)}
              </p>
              <p className={styles.small}>
                Agreed lowest: <strong>{formatGBP(forecasts.agreed.lowest.closingMinor)}</strong> on {formatDay(forecasts.agreed.lowest.date)} · gap to buffer{" "}
                {formatGBP(Math.max(0, briefing.book.minimumBalanceMinor - forecasts.agreed.lowest.closingMinor))}
              </p>
            </div>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="deals-title">
          <div className={styles.sectionHead}>
            <h2 id="deals-title" className={styles.sectionTitle}>
              Negotiations
            </h2>
            <span className={styles.sectionHint}>
              Proposed {formatGBP(briefing.dealTotals.proposedMinor)} · Agreed {formatGBP(briefing.dealTotals.agreedMinor)} · Settled by bank {formatGBP(briefing.dealTotals.settledMinor)}. Not on Cash Crew? Record
              the reply or an existing off-platform agreement here.
            </span>
          </div>
          <div className={styles.card}>
            <CasesTable cases={briefing.cases} busy={busy} onRecord={record} onExplain={setExplain} />
          </div>
        </section>

        <section className={styles.section} aria-labelledby="who-title">
          <div className={styles.sectionHead}>
            <h2 id="who-title" className={styles.sectionTitle}>
              Who owes what, and what you have to pay
            </h2>
            <div className={styles.filters}>
              <FilterChips label="Industry" options={briefing.filters.industries} value={industry} onChange={setIndustry} />
              <FilterChips label="Project" options={briefing.filters.projects} value={project} onChange={setProject} />
            </div>
          </div>
          <p className={`${styles.small} ${styles.muted}`} style={{ marginBottom: 8 }}>
            Filters narrow these lists only. The company has one bank balance, so the forecast always covers everything.
          </p>
          <div className={styles.split}>
            <div className={styles.card}>
              <h3 className={styles.sectionTitle} style={{ fontSize: 16 }}>
                Who owes you
              </h3>
              <ReceivablesTable rows={briefing.receivables.filter(matches)} onExplain={setExplain} />
            </div>
            <div className={styles.card}>
              <h3 className={styles.sectionTitle} style={{ fontSize: 16 }}>
                What you need to pay
              </h3>
              <PayablesTable rows={briefing.payables.filter(matches)} />
            </div>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="agents-title">
          <div className={styles.sectionHead}>
            <h2 id="agents-title" className={styles.sectionTitle}>
              How the plan was built
            </h2>
            <span className={styles.sectionHint}>Three agents read the books and each other&apos;s output. All money is calculated in whole pence by deterministic code.</span>
          </div>
          <AgentsPanel agents={briefing.agents} />
        </section>

        <p className={styles.fictional}>
          All businesses, people, invoices, messages and amounts are fictional demo data. Likelihoods, the ±15% card-takings cushion and suggested deposit or credit limits are illustrative assumptions.
        </p>
      </main>

      <Drawer explain={explain} onClose={() => setExplain(null)} />
      <div className={styles.toasts} aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`${styles.toast} ${t.error ? styles.toastError : ""}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
