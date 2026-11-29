"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { CaseId } from "../domain/cases";
import type { NetworkSnapshot } from "../server/service";
import { api, type ApiResult } from "./api";
import { GroupBuyPanel } from "./GroupBuyPanel";
import { NearbyPanel } from "./NearbyPanel";
import { NegotiationsPanel } from "./NegotiationsPanel";
import { StockIouPanel } from "./StockIouPanel";
import { FeaturedOpportunity, MatchSheet } from "./SurplusMatch";
import styles from "./network.module.css";

export type Runner = (fn: () => Promise<ApiResult>, options?: { quiet?: boolean }) => Promise<ApiResult>;

const TABS = [
  { id: "negotiations", label: "Negotiations" },
  { id: "nearby", label: "Nearby businesses" },
  { id: "group-buying", label: "Group buying" },
  { id: "stock-iou", label: "Stock IOU" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const CLOCK_PRESETS = [
  { label: "Fri 08:00", at: "2026-12-04T08:00" },
  { label: "Fri 11:55", at: "2026-12-04T11:55" },
  { label: "Fri 12:05", at: "2026-12-04T12:05" },
  { label: "Fri 15:30", at: "2026-12-04T15:30" },
  { label: "Mon 18:00", at: "2026-12-07T18:00" },
];

const FAULTS = [
  { mode: "none", label: "Normal" },
  { mode: "outage", label: "Outage" },
  { mode: "lost-ack", label: "Lost ack" },
] as const;

export default function NetworkApp() {
  const params = useSearchParams();
  const caseParam = params.get("case");
  const viewParam = params.get("view");
  const atParam = params.get("at");
  const [tab, setTab] = useState<TabId>(caseParam ? "negotiations" : (TABS.find((t) => t.id === viewParam)?.id ?? "negotiations"));
  const [caseId, setCaseId] = useState<CaseId>(caseParam === "extend-packaging" ? "extend-packaging" : "collect-riverside");
  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string; error: boolean }[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = atParam ? await api.demo({ action: "clock", at: atParam }) : await api.state();
      const snap = atParam ? res.body.snapshot : (res.body as unknown as NetworkSnapshot);
      if (cancelled) return;
      if (res.ok && snap) setSnapshot(snap);
      else setLoadError(res.body.error ?? "Could not load the Network screen.");
    })();
    return () => {
      cancelled = true;
    };
  }, [atParam]);

  const toast = useCallback((text: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 8_000 : 5_000);
  }, []);

  const run: Runner = useCallback(
    async (fn, options = {}) => {
      setBusy(true);
      const res = await fn();
      setBusy(false);
      if (res.body?.snapshot) setSnapshot(res.body.snapshot);
      if (!options.quiet) toast(res.ok ? (res.body.message ?? "Done.") : (res.body.error ?? `Request failed (${res.status}).`), !res.ok);
      return res;
    },
    [toast],
  );

  const syncUrl = (next: { tab: TabId; caseId: CaseId }) => {
    const q = next.tab === "negotiations" ? `case=${next.caseId}` : `view=${next.tab}`;
    window.history.replaceState(null, "", `/network?${q}`);
  };
  const selectTab = (t: TabId) => {
    setTab(t);
    syncUrl({ tab: t, caseId });
  };
  const selectCase = (id: CaseId) => {
    setCaseId(id);
    setTab("negotiations");
    syncUrl({ tab: "negotiations", caseId: id });
  };

  if (!snapshot) {
    return (
      <div className={styles.page}>
        <div className={styles.wrap}>
          <p className={styles.skeleton}>{loadError ?? "Loading the network…"}</p>
        </div>
      </div>
    );
  }

  const live = snapshot.ledger.target === "live";
  const openCases = snapshot.cases.filter((c) => c.state.status !== "agreed" && c.state.status !== "declined").length;
  const counts: Partial<Record<TabId, number>> = {
    negotiations: snapshot.cases.filter((c) => c.state.status !== "agreed").length,
    "stock-iou": snapshot.iou.state.ious.filter((i) => i.status !== "returned" && i.status !== "declined").length,
  };

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <div className={styles.top}>
          <div>
            <div className={styles.business}>{snapshot.business.name}</div>
            <div className={styles.dateline}>
              {snapshot.business.location} · {snapshot.clock.label} {snapshot.clock.zone}
            </div>
          </div>
          <div className={styles.topRight}>
            <span className={styles.demoTag}>Demo</span>
            <details className={styles.demoControls}>
              <summary>Demo controls</summary>
              <div className={styles.demoPanel}>
                <div>
                  <div className={styles.demoLabel}>Demo clock (Europe/London)</div>
                  <div className={styles.demoGroup}>
                    {CLOCK_PRESETS.map((p) => (
                      <button
                        key={p.at}
                        className={`${styles.demoButton} ${snapshot.clock.param === p.at ? styles.demoButtonActive : ""}`}
                        disabled={busy}
                        onClick={() => run(() => api.demo({ action: "clock", at: p.at }))}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className={styles.demoLabel}>Next ledger submission</div>
                  <div className={styles.demoGroup}>
                    {FAULTS.map((f) => (
                      <button
                        key={f.mode}
                        className={`${styles.demoButton} ${snapshot.fault === f.mode ? styles.demoButtonActive : ""}`}
                        disabled={busy}
                        onClick={() => run(() => api.demo({ action: "fault", mode: f.mode }))}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className={styles.demoLabel}>Cash ledger</div>
                  <span className={live ? styles.ledgerLive : styles.ledgerDemo}>{live ? "Connected: /api/deal-events" : "Demo ledger (cash ledger not reachable)"}</span>
                  <div className={styles.sub} style={{ marginTop: 4 }}>
                    {snapshot.ledger.reason}
                  </div>
                </div>
                <div>
                  <button
                    className={`${styles.button} ${styles.buttonSecondary}`}
                    disabled={busy}
                    onClick={() => {
                      setSheetOpen(false);
                      run(() => api.demo({ action: "reset" }));
                    }}
                  >
                    Reset demo
                  </button>
                  <div className={styles.sub} style={{ marginTop: 4 }}>
                    Clears network threads, workflows and the demo deal-event ledger.
                  </div>
                </div>
              </div>
            </details>
          </div>
        </div>

        <header className={styles.header}>
          <div>
            <Link href={snapshot.todayHref} className={styles.back}>
              ← Back to Today
            </Link>
            <h1 className={styles.title}>Your Oxford network.</h1>
            <p className={styles.subtitle}>
              {openCases} {openCases === 1 ? "negotiation" : "negotiations"} to settle · {snapshot.surplus.featured.availableKg} kg of surplus vine tomatoes to place · nearby
              food businesses from the FSA directory
            </p>
          </div>
          <div className={styles.clock}>
            Demo clock · Europe/London
            <span className={styles.clockValue}>
              {snapshot.clock.label} {snapshot.clock.zone}
            </span>
          </div>
        </header>

        <FeaturedOpportunity snapshot={snapshot} onReview={() => setSheetOpen(true)} />

        <nav className={styles.tabs} role="tablist" aria-label="Network workflows">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`${styles.tab} ${tab === t.id ? styles.tabActive : ""}`} onClick={() => selectTab(t.id)}>
              {t.label}
              {counts[t.id] ? <span className={styles.tabCount}>{counts[t.id]}</span> : null}
            </button>
          ))}
        </nav>

        <div role="tabpanel">
          {tab === "negotiations" && <NegotiationsPanel snapshot={snapshot} caseId={caseId} onSelectCase={selectCase} run={run} busy={busy} />}
          {tab === "nearby" && <NearbyPanel onReview={() => setSheetOpen(true)} />}
          {tab === "group-buying" && <GroupBuyPanel snapshot={snapshot} run={run} busy={busy} />}
          {tab === "stock-iou" && <StockIouPanel snapshot={snapshot} run={run} busy={busy} />}
        </div>

        <footer className={styles.fictional}>
          <span>
            Fictional demo data: {snapshot.business.name}, its customers, suppliers, network members, invoices, messages and amounts. The counterparty inbox is simulated: no
            emails are sent and no payments are made.
          </span>
          <span>Nearby businesses are real Food Standards Agency directory entries (Open Government Licence v3.0), shown only as potential matches.</span>
        </footer>
      </div>

      <MatchSheet snapshot={snapshot} open={sheetOpen} onOpenChange={setSheetOpen} run={run} busy={busy} />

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
