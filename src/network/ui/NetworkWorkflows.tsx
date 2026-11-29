"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { NetworkSnapshot } from "../server/service";
import { api, type Runner } from "./api";
import { GroupBuyPanel } from "./GroupBuyPanel";
import { NearbyPanel } from "./NearbyPanel";
import { StockIouPanel } from "./StockIouPanel";
import { FeaturedOpportunity, MatchSheet } from "./SurplusMatch";
import styles from "./network.module.css";

const TABS = [
  { id: "nearby", label: "Nearby businesses" },
  { id: "group-buying", label: "Group buying" },
  { id: "stock-iou", label: "Stock IOU" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/**
 * Network workflows on the crew home: the featured surplus match (Review match sheet), nearby businesses
 * from the cached FSA register, group buying and stock IOUs. Negotiations live in the crew UI above.
 * `clock` is the home's demo time; the network engine shares it, so a clock change reloads this section.
 */
export default function NetworkWorkflows({ clock }: { clock: string }) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [tab, setTab] = useState<TabId>("nearby");
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string; error: boolean }[]>([]);

  useEffect(() => {
    let cancelled = false;
    api.state().then((res) => {
      if (!cancelled && res.ok) setSnapshot(res.body as unknown as NetworkSnapshot);
    });
    return () => {
      cancelled = true;
    };
  }, [clock]);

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
      if (res.ok) router.refresh();
      return res;
    },
    [router, toast],
  );

  const setClock = (at: string) => {
    const params = new URLSearchParams(window.location.search);
    params.set("at", at);
    router.replace(`/?${params}`, { scroll: false });
  };

  if (!snapshot) return null;

  return (
    <div className={styles.page} id="network">
      <div className={styles.wrap}>
        <section aria-labelledby="network-title" className={styles.section}>
          <div className={styles.sectionHead}>
            <h2 id="network-title" className={styles.sectionTitle}>
              Network opportunities
            </h2>
            <span className={styles.sectionHint}>Surplus sales, group buying and stock IOUs with nearby businesses. Network members are fictional; the FSA register is real.</span>
          </div>
          <FeaturedOpportunity snapshot={snapshot} onReview={() => setSheetOpen(true)} />
          <nav className={styles.tabs} role="tablist" aria-label="Network workflows">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className={`${styles.tab} ${tab === t.id ? styles.tabActive : ""}`} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>
          <div role="tabpanel">
            {tab === "nearby" && <NearbyPanel onReview={() => setSheetOpen(true)} />}
            {tab === "group-buying" && <GroupBuyPanel snapshot={snapshot} run={run} busy={busy} />}
            {tab === "stock-iou" && <StockIouPanel snapshot={snapshot} run={run} busy={busy} />}
          </div>
        </section>
      </div>
      <MatchSheet snapshot={snapshot} open={sheetOpen} onOpenChange={setSheetOpen} run={run} busy={busy} onSetClock={setClock} />
      <div className={styles.toasts} aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={styles.toast} style={t.error ? { background: "var(--destructive)" } : undefined}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
