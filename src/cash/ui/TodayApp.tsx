"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import type { Briefing, EventDraft, Explain } from "../briefing";
import type { DemoStep } from "../demo";
import { buildForecast, closeAt } from "../forecast";
import { formatGBP } from "../money";
import { dayName, formatDay } from "../time";
import type { DealEvent } from "../types";
import { dayBreakdown } from "../whatif";
import { postBankLine, postDealEvent, resetDemoData, type ApiResult } from "./client";
import { AgentsPanel, CasesTable, FilterChips, ForecastTable, PayablesTable, ReceivablesTable } from "./parts";
import { DayBreakdownCard } from "./today/actions-panel";
import { AgentLog, AgentProposals, NegotiationResults } from "@/crew/ui/proposals";
import { ExplainSheet } from "./today/explain-sheet";
import { DayPicker, ForecastChart, forecastDates } from "./today/forecast-chart";
import { InvoiceSheet } from "./today/invoice-sheet";
import { FollowUps, HiddenEventsNote, TopBar } from "./today/top";
import type { CrewHome } from "@/crew/home";
import { postNegotiation, postWorkflow, resetNetwork } from "@/crew/ui/client";
import { CrewList, NearbyLeads } from "@/crew/ui/crew-list";
import { NetworkOpportunities } from "@/crew/ui/network-opportunities";
import { SectorNav, SectorView, type View } from "@/crew/ui/sectors";
import { CrewSheet } from "@/crew/ui/crew-sheet";

type Toast = { id: number; text: string; error?: boolean };

/** Same decision at the same demo time → same eventId, so retries and double clicks are safe. */
function ownerEventId(d: EventDraft, now: string) {
  return `owner-${d.caseId}-${d.status}-${d.amountMinor}-${d.effectiveDate}-${now.replace(/\D/g, "").slice(0, 12)}`;
}

const panel = "rounded-lg border border-border bg-background p-5";

export default function TodayApp({ home, clock, initialCase, showDemo, initialView }: { home: CrewHome; clock: string; initialCase: string | null; showDemo: boolean; initialView: View }) {
  const [view, setView] = useState<View>(initialView);
  const briefing: Briefing = home.briefing;
  const router = useRouter();
  const caseParty = (caseId: string | null) =>
    caseId ? (home.cases.find((c) => c.caseId === caseId)?.counterparty.id ?? home.crew.find((c) => c.caseId === caseId)?.id ?? null) : null;
  const [crewSheet, setCrewSheet] = useState<string | null>(caseParty(initialCase));
  const [explain, setExplain] = useState<Explain | null>(null);
  const [sheetSource, setSheetSource] = useState<string | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [industry, setIndustry] = useState("All");
  const [project, setProject] = useState("All");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();
  const toastId = useRef(0);

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);
  const go = useCallback(
    (next: { at?: string; standalone?: boolean }) => {
      const q = new URLSearchParams({ at: next.at ?? clock });
      if (next.standalone ?? home.standalone) q.set("mode", "standalone");
      if (showDemo) q.set("demo", "1");
      startTransition(() => router.replace(`/?${q.toString()}`, { scroll: false }));
    },
    [router, clock, home.standalone, showDemo],
  );
  const setClock = useCallback((at: string) => go({ at }), [go]);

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

  /** Network cases (asks, replies, decisions) go through the network engine, which writes the ledger event. */
  const negotiate = async (body: Record<string, unknown>) => {
    setBusy(true);
    const res = await postNegotiation(body);
    setBusy(false);
    toast(res.ok ? (res.message ?? "Done") : `${res.error ?? `HTTP ${res.status}`}`, !res.ok);
    if (res.ok) refresh();
  };

  /** The owner approves agent proposals; the agents carry them out through the network engine. */
  const approve = async (ids: string[]) => {
    setBusy(true);
    const res = (await fetch("/api/crew/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, at: clock, mode: home.standalone ? "standalone" : undefined }),
    })
      .then((r) => r.json())
      .catch(() => ({ error: "Network error: nothing was approved. Try again." }))) as { error?: string; done?: { ok: boolean; message: string }[]; clock?: string };
    setBusy(false);
    if (res.error) toast(res.error, true);
    for (const d of res.done ?? []) toast(d.message, !d.ok);
    // Replies from the crew's agents arrive just after the approval: show the page as of then.
    if (res.clock && Date.parse(res.clock) > Date.parse(briefing.now)) go({ at: res.clock });
    else refresh();
  };

  /** The owner denied a result with a note; the agent acts on it. */
  const deny = async (target: string, comment: string) => {
    setBusy(true);
    const res = (await fetch("/api/crew/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deny: { target, comment }, at: clock, mode: home.standalone ? "standalone" : undefined }),
    })
      .then((r) => r.json())
      .catch(() => ({ ok: false, message: "Network error: nothing was sent. Try again." }))) as { ok?: boolean; message?: string; error?: string; clock?: string };
    setBusy(false);
    toast(res.error ?? res.message ?? "Sent to your agent", !res.ok);
    if (res.clock && Date.parse(res.clock) > Date.parse(briefing.now)) go({ at: res.clock });
    else refresh();
  };

  const workflow = async (body: Record<string, unknown>) => {
    setBusy(true);
    const res = await postWorkflow(body);
    setBusy(false);
    toast(res.ok ? (res.message ?? "Done") : `${res.error ?? `HTTP ${res.status}`}`, !res.ok);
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
    await resetNetwork();
    await fetch("/api/crew/approve", { method: "DELETE" }).catch(() => undefined);
    const res = await resetDemoData();
    toast(res.ok ? "Demo reset: deal events and simulated bank lines cleared" : `Reset failed: ${res.body.error}`, !res.ok);
    setOff([]);
    setPicked(null);
    go({ at: "2026-12-04T08:00" });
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

  const { book, forecasts, headline } = briefing;
  const isOn = (id: string) => !off.includes(id);
  const selectedItems = briefing.previewItems.filter((p) => isOn(p.id));
  const plan = useMemo(
    () => buildForecast(book, { view: "preview", terms: [...briefing.agreedTerms, ...selectedItems.map((p) => p.terms)], bankLines: briefing.bankLines }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [briefing, off],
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
  const matches = (row: { industry: string; project: string }) => (industry === "All" || row.industry === industry) && (project === "All" || row.project === project);

  const counts = {
    assets: home.strategy.items.filter((x) => x.sector === "assets").length + home.strategy.results.filter((x) => x.sector === "assets" && (x.approveId || x.denyTarget)).length,
    liabilities: home.strategy.items.filter((x) => x.sector === "liabilities").length + home.strategy.results.filter((x) => x.sector === "liabilities" && (x.approveId || x.denyTarget)).length,
  };
  const openParty = (name: string) => setCrewSheet(home.crew.find((c) => c.name === name)?.id ?? null);
  const approvable = home.proposals.filter((p) => p.kind !== "escalate");
  const low = forecasts.agreed.lowest;
  const isShort = low.closingMinor < book.minimumBalanceMinor;
  const lowDay = dayName(low.date);
  const heroTitle = !isShort
    ? "You're covered this week"
    : approvable.length
      ? `Approve ${approvable.length === 1 ? "one move" : `${approvable.length} moves`} to keep ${lowDay} above ${formatGBP(book.minimumBalanceMinor)}`
      : `${lowDay} is ${formatGBP(book.minimumBalanceMinor - low.closingMinor)} short while your crew replies`;
  const heroSummary = !isShort
    ? `Lowest close ${formatGBP(low.closingMinor)} on ${lowDay}. Your agents keep watching your crew and bring you anything that needs a decision.`
    : `${lowDay} closes at ${formatGBP(low.closingMinor)} as things stand${plan.lowest.closingMinor !== low.closingMinor ? `, and at ${formatGBP(plan.lowest.closingMinor)} once your crew agrees` : ""}. Your agents run the conversations and come back only for decisions.`;

  return (
    <div className="flex-1 bg-background">
      <div className="mx-auto w-full max-w-[1280px] px-4 pb-20 md:px-8">
        <TopBar
          business={book.business.name}
          dateLine={briefing.dateLine}
          clock={clock}
          busy={busy}
          showDemo={showDemo}
          bankMinor={headline.bankMinor}
          standalone={home.standalone}
          onStandalone={(on) => go({ standalone: on })}
          recordedIds={new Set(briefing.events.map((e) => e.eventId))}
          onClock={setClock}
          onStep={playStep}
          onReplay={replayLast}
          onBank={simulateBank}
          onReset={reset}
        />
        <HiddenEventsNote count={briefing.hiddenEvents.count} earliest={briefing.hiddenEvents.earliest} onShow={setClock} />
        <SectorNav view={view} counts={counts} onChange={setView} />
        {view !== "working-capital" ? (
          <SectorView sector={view} items={home.strategy.items} results={home.strategy.results} now={briefing.now} busy={busy} onApprove={approve} onDeny={deny} />
        ) : (
          <>
        <section className="mt-6 border-b border-border pb-8">
          <AgentProposals show="hero" proposals={home.proposals} now={briefing.now} busy={busy} title={heroTitle} summary={heroSummary} onApprove={approve} onOpenParty={openParty} />
        </section>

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
                  <span className="inline-block w-4 border-t-2 border-dashed border-chart-2" /> If you approve
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-4 border-t border-dashed border-chart-3" /> Buffer
                </span>
              </div>
            </div>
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
            <div className="mt-4">
              <DayBreakdownCard breakdown={breakdown} onOpen={setSheetSource} sourceFor={(id) => briefing.previewItems.find((p) => p.id === id)?.sourceId} />
            </div>
            <details className="mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">View daily figures</summary>
              <ForecastTable baseline={forecasts.baseline} preview={plan} agreed={forecasts.agreed} onExplain={setExplain} />
            </details>
          </section>

          <div className="flex flex-col gap-6 max-lg:contents">
            <section className={cn(panel, "space-y-6 max-lg:order-1")}>
              <div>
                <h2 className="text-base font-medium">Waiting for you</h2>
                <ul className="mt-2 divide-y divide-border border-y border-border text-sm">
                  {(["assets", "liabilities"] as const).map((sec) => (
                    <li key={sec}>
                      <button type="button" onClick={() => setView(sec)} className="flex w-full items-center justify-between py-2.5 text-left hover:bg-accent">
                        <span>{sec === "assets" ? "Current assets" : "Current liabilities"}</span>
                        <span className="text-muted-foreground tabular-nums">{counts[sec]} to review →</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <AgentLog log={home.log} />
            </section>
          </div>
        </div>

        {home.results.length > 0 && (
          <div className="mt-12">
            <NegotiationResults results={home.results} busy={busy} onChoose={(id) => approve([id])} onOpenParty={openParty} />
          </div>
        )}

        <section className="mt-12" aria-labelledby="crew-title">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="crew-title" className="text-base font-medium">
              Your crew
            </h2>
            <span className="text-xs text-muted-foreground">
              {home.standalone ? "Standalone: nobody is on Cash Crew, so your agents draft and you send." : `${home.crew.filter((c) => c.membership === "member").length} of ${home.crew.length} businesses are on Cash Crew`}
            </span>
          </div>
          <div className={panel}>
            <CrewList crew={home.crew} onOpen={setCrewSheet} />
          </div>
        </section>

        <section className="mt-12" aria-labelledby="network-title">
          <h2 id="network-title" className="mb-1 text-base font-medium">
            Across the network
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">Your agents found these with businesses on Cash Crew. Approve to move each one forward.</p>
          <NetworkOpportunities home={home} busy={busy} showDemo={showDemo} onWorkflow={workflow} onOpenParty={setCrewSheet} />
        </section>

        <section className="mt-12 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div>
            <h2 className="mb-3 text-base font-medium">Nearby businesses</h2>
            <div className={panel}>
              <p className="mb-2 text-xs text-muted-foreground">Potential matches from the FSA register (Open Government Licence). None has joined yet.</p>
              <NearbyLeads nearby={home.nearby} />
            </div>
          </div>
        </section>

        <details className="mt-12 rounded-lg border border-border p-5">
          <summary className="cursor-pointer text-base font-medium">Books, ledger and how the plan was built</summary>
          <div className="mt-4 space-y-8">
            <div>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-medium">Ledger</h3>
                <span className="text-xs text-muted-foreground">
                  Proposed {formatGBP(briefing.dealTotals.proposedMinor)} · Agreed {formatGBP(briefing.dealTotals.agreedMinor)} · Settled by bank {formatGBP(briefing.dealTotals.settledMinor)}
                </span>
              </div>
              <CasesTable cases={briefing.cases} busy={busy} onRecord={record} onExplain={setExplain} onOpen={setSheetSource} />
            </div>
            <div>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="text-sm font-medium">Who owes you, and what you owe</h3>
                <div className="flex flex-wrap gap-4">
                  <FilterChips label="Industry" options={briefing.filters.industries} value={industry} onChange={setIndustry} />
                  <FilterChips label="Project" options={briefing.filters.projects} value={project} onChange={setProject} />
                </div>
              </div>
              <ReceivablesTable rows={briefing.receivables.filter(matches)} onExplain={setExplain} onOpen={setSheetSource} />
              <PayablesTable rows={briefing.payables.filter(matches)} onOpen={setSheetSource} />
            </div>
            <div>
              <FollowUps items={briefing.followUps} onOpen={setSheetSource} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-medium">How the plan was built</h3>
              <AgentsPanel agents={briefing.agents} />
            </div>
          </div>
        </details>
          </>
        )}

      </div>

      <CrewSheet home={home} partyId={crewSheet} busy={busy} onClose={() => setCrewSheet(null)} onNegotiate={negotiate} onOpenInvoice={(id) => { setCrewSheet(null); setSheetSource(id); }} />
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
