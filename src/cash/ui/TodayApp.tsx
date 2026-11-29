"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { Briefing, EventDraft, Explain } from "../briefing";
import type { DemoStep } from "../demo";
import { buildForecast, closeAt } from "../forecast";
import { formatGBP } from "../money";
import { dayName, formatDay } from "../time";
import type { DealEvent } from "../types";
import { badCaseForecasts } from "../scenario";
import type { AgentView } from "../server/agents";
import { dayBreakdown } from "../whatif";
import { postBankLine, postDealEvent, resetDemoData, type ApiResult } from "./client";
import { AgentsPanel, CasesTable, FilterChips, ForecastTable, PayablesTable, ReceivablesTable } from "./parts";
import { ActionToggles, DayBreakdownCard } from "./today/actions-panel";
import { AgentNetwork } from "./today/agent-network";
import { ExplainSheet } from "./today/explain-sheet";
import { DayPicker, ForecastChart, forecastDates } from "./today/forecast-chart";
import { InvoiceSheet } from "./today/invoice-sheet";
import { FollowUps, Headline, HiddenEventsNote, TopBar } from "./today/top";

type Toast = { id: number; text: string; error?: boolean };

/** Same decision at the same demo time → same eventId, so retries and double clicks are safe. */
function ownerEventId(d: EventDraft, now: string) {
  return `owner-${d.caseId}-${d.status}-${d.amountMinor}-${d.effectiveDate}-${now.replace(/\D/g, "").slice(0, 12)}`;
}

const panel = "rounded-lg border border-border bg-background p-5";

export default function TodayApp({ briefing, clock, agents }: { briefing: Briefing; clock: string; agents: AgentView }) {
  const router = useRouter();
  const [explain, setExplain] = useState<Explain | null>(null);
  const [sheetSource, setSheetSource] = useState<string | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [industry, setIndustry] = useState("All");
  const [project, setProject] = useState("All");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const [badCase, setBadCase] = useState(false);
  const [, startTransition] = useTransition();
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
    setOff([]);
    setPicked(null);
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

  const scenario = useMemo(() => (badCase ? badCaseForecasts(briefing) : null), [badCase, briefing]);
  const { headline } = briefing;
  const book = scenario?.book ?? briefing.book;
  const forecasts = scenario?.forecasts ?? briefing.forecasts;
  const isOn = (id: string) => !off.includes(id);
  const selectedItems = briefing.previewItems.filter((p) => isOn(p.id));
  const plan = useMemo(
    () => buildForecast(book, { view: "preview", terms: [...briefing.agreedTerms, ...selectedItems.map((p) => p.terms)], bankLines: briefing.bankLines }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [briefing, off, book],
  );
  const dates = forecastDates(forecasts.agreed, plan);
  const selected = picked && dates.includes(picked) ? picked : forecasts.agreed.lowest.date;
  const breakdown = useMemo(
    () =>
      dayBreakdown(book, {
        date: selected,
        agreedTerms: briefing.agreedTerms,
        items: briefing.previewItems.map((p) => ({ id: p.id, label: p.toggleLabel, terms: p.terms, on: !off.includes(p.id) })),
        bankLines: briefing.bankLines,
      }),
    [book, briefing, off, selected],
  );
  const short = (counterparty: string) => counterparty.replace(/ (Café|Packaging|Produce|Hotels)$/, "");
  const planLabel = selectedItems.length === 1 ? `if ${short(selectedItems[0].counterparty)} agrees` : selectedItems.length === 2 ? "if both agree" : "if all agree";
  const summary = selectedItems.length
    ? `Lowest with ${selectedItems.length === briefing.previewItems.length && selectedItems.length === 2 ? "both" : "selected"}: ${formatGBP(plan.lowest.closingMinor)} ${dayName(plan.lowest.date)}`
    : "All off: current forecast only";
  const matches = (row: { industry: string; project: string }) => (industry === "All" || row.industry === industry) && (project === "All" || row.project === project);

  return (
    <div className="flex-1 bg-background">
      <div className="mx-auto w-full max-w-[1280px] px-4 pb-20 md:px-8">
        <TopBar
          business={book.business.name}
          dateLine={briefing.dateLine}
          clock={clock}
          busy={busy}
          recordedIds={new Set(briefing.events.map((e) => e.eventId))}
          onClock={setClock}
          onStep={playStep}
          onReplay={replayLast}
          onBank={simulateBank}
          onReset={reset}
        />
        <HiddenEventsNote count={briefing.hiddenEvents.count} earliest={briefing.hiddenEvents.earliest} onShow={setClock} />
        {briefing.storage && !briefing.storage.persistent && (
          <p className="mt-3 text-sm text-muted-foreground">Demo storage on this deployment is temporary: recorded asks and replies may reset. Connect Upstash Redis to keep them.</p>
        )}
        <Headline data={headline} notices={briefing.notices} onExplain={setExplain} />

        <div className="mt-6 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
          <section className={cn(panel, "max-lg:order-2")} aria-labelledby="forecast-title">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
              <h2 id="forecast-title" className="text-base font-medium">
                Cash forecast
              </h2>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-4 border-t-2 border-chart-1" /> Current forecast
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-4 border-t-2 border-dashed border-chart-2" /> With selected actions
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-4 border-t border-dashed border-chart-3" /> Buffer
                </span>
              </div>
            </div>
            <label className="mt-2 flex w-fit cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <Switch size="sm" checked={badCase} onCheckedChange={setBadCase} />
              Bad case: forecast card takings come in at the low end
              {scenario && <span className="text-destructive">{formatGBP(-scenario.shortfallMinor)} this week; the headline and asks still use the expected case</span>}
            </label>
            <div className="mt-3">
              <ForecastChart
                current={forecasts.agreed}
                plan={plan}
                showPlan={selectedItems.length > 0}
                planLabel={planLabel}
                minimumMinor={book.minimumBalanceMinor}
                selected={selected}
                onSelect={setPicked}
              />
            </div>
            <div className="mt-3 border-t border-border pt-3">
              <DayPicker dates={dates} selected={selected} onSelect={setPicked} belowBuffer={(d) => closeAt(forecasts.agreed, d) < book.minimumBalanceMinor} />
            </div>
            <details className="mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">View daily figures</summary>
              <ForecastTable baseline={forecasts.baseline} preview={plan} agreed={forecasts.agreed} onExplain={setExplain} />
              <p className="mt-2 text-xs text-muted-foreground">
                Forecast to {formatDay(plan.endDate > forecasts.agreed.endDate ? plan.endDate : forecasts.agreed.endDate)}
                {(plan.extended ?? forecasts.agreed.extended) ? `, extended because ${(plan.extended ?? forecasts.agreed.extended)!.reason}` : ""}. Agreements move money between days; only bank data changes the
                balance in the bank.
              </p>
            </details>
          </section>

          <div className="flex flex-col gap-6 max-lg:contents">
            <section className={cn(panel, "max-lg:order-1")}>
              <ActionToggles
                items={briefing.previewItems}
                agreed={briefing.agreedItems}
                isOn={isOn}
                onToggle={(id, on) => setOff((o) => (on ? o.filter((x) => x !== id) : [...o, id]))}
                onOpen={setSheetSource}
                summary={briefing.previewItems.length ? summary : briefing.movesSummary}
              />
              <div className="mt-5">
                <DayBreakdownCard
                  breakdown={breakdown}
                  onOpen={setSheetSource}
                  sourceFor={(id) => briefing.previewItems.find((p) => p.id === id)?.sourceId}
                />
              </div>
            </section>
            {briefing.followUps.length > 0 && (
              <section className={cn(panel, "max-lg:order-3")}>
                <FollowUps items={briefing.followUps} onOpen={setSheetSource} />
              </section>
            )}
          </div>
        </div>

        <AgentNetwork
          initial={agents}
          now={briefing.now}
          onDone={(at, text) => {
            toast(text);
            setClock(at);
          }}
          onError={(text) => toast(text, true)}
        />

        <section className="mt-12" aria-labelledby="deals-title">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="deals-title" className="text-base font-medium">
              Negotiations
            </h2>
            <span className="text-xs text-muted-foreground">
              Proposed {formatGBP(briefing.dealTotals.proposedMinor)} · Agreed {formatGBP(briefing.dealTotals.agreedMinor)} · Settled by bank {formatGBP(briefing.dealTotals.settledMinor)}
            </span>
          </div>
          <div className={panel}>
            <CasesTable cases={briefing.cases} busy={busy} onRecord={record} onExplain={setExplain} onOpen={setSheetSource} />
          </div>
        </section>

        <section className="mt-12" aria-labelledby="who-title">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="who-title" className="text-base font-medium">
              Who owes you, and what you owe
            </h2>
            <div className="flex flex-wrap gap-4">
              <FilterChips label="Industry" options={briefing.filters.industries} value={industry} onChange={setIndustry} />
              <FilterChips label="Project" options={briefing.filters.projects} value={project} onChange={setProject} />
            </div>
          </div>
          <div className="grid gap-6">
            <div className={panel}>
              <h3 className="text-sm font-medium">Who owes you</h3>
              <ReceivablesTable rows={briefing.receivables.filter(matches)} onExplain={setExplain} onOpen={setSheetSource} />
            </div>
            <div className={panel}>
              <h3 className="text-sm font-medium">What you need to pay</h3>
              <PayablesTable rows={briefing.payables.filter(matches)} onOpen={setSheetSource} />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Filters narrow these lists. The company has one bank balance, so the forecast always covers everything.</p>
        </section>

        <section className="mt-12" aria-labelledby="agents-title">
          <h2 id="agents-title" className="mb-3 text-base font-medium">
            How the plan was built
          </h2>
          <AgentsPanel agents={briefing.agents} />
        </section>

        <p className="mt-12 text-xs text-muted-foreground">
          All businesses, people, invoices, messages and amounts are fictional demo data. Likelihoods, the ±15% card-takings cushion and suggested deposits or credit limits are illustrative assumptions.
          Money is calculated in whole pence.
        </p>
      </div>

      <InvoiceSheet briefing={briefing} sourceId={sheetSource} onClose={() => setSheetSource(null)} busy={busy} onRecord={record} />
      <ExplainSheet explain={explain} onClose={() => setExplain(null)} />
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
