"use client";

import { useState, type ReactNode } from "react";
import { formatGBP, formatPerKg } from "../domain/money";
import { formatInstant, isBefore } from "../domain/time";
import type { NetworkSnapshot } from "../server/service";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { api, type Runner } from "./api";
import styles from "./network.module.css";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "23 Nov 2026" */
export const longDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={styles.fact}>
      <div className={styles.label}>{label}</div>
      <div className={styles.factValue}>{value}</div>
      {sub && <div className={styles.sub}>{sub}</div>}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span>{label}</span>
      <span>{children}</span>
    </div>
  );
}

export function FeaturedOpportunity({ snapshot, onReview }: { snapshot: NetworkSnapshot; onReview: () => void }) {
  const sp = snapshot.surplus;
  const f = sp.featured;
  const lot = sp.state.lot;
  const transfer = sp.state.transfers.at(-1);
  const match = sp.state.match;
  const kg = transfer?.quantityKg ?? f.availableKg;
  const [day, time] = f.pickup.split(", ");
  const status = transfer
    ? `Collected by ${transfer.to} · ${formatGBP(transfer.proceedsPence, { pence: true })} ${transfer.payment.toLowerCase()}`
    : match && match.status !== "cancelled" && match.status !== "collected"
      ? `${match.quantityKg} kg held for ${f.buyer}`
      : null;
  return (
    <section className={styles.featured} aria-labelledby="featured-title">
      <div className={styles.featuredHead}>
        <div>
          <div className={styles.label}>Featured opportunity · surplus sale · lot {lot.id}</div>
          <h2 id="featured-title" className={styles.featuredTitle}>
            {kg} kg of surplus vine tomatoes
          </h2>
          <div className={styles.sub}>
            Ripe, best used by {formatInstant(lot.usableUntil)} · best match {f.buyer}, {sp.ranked[0].candidate.distanceKm.toFixed(1)} km away
          </div>
          {status && (
            <div className={styles.tags}>
              <span className={`${styles.tag} ${styles[transfer ? "tag-good" : "tag-warn"]}`}>{status}</span>
            </div>
          )}
        </div>
        <button className={`${styles.button} ${styles.buttonLarge}`} onClick={onReview}>
          Review match
        </button>
      </div>
      <div className={styles.featuredFacts}>
        <Fact label="Available" value={`${kg} kg`} sub={`${transfer ? lot.onHandKg + transfer.quantityKg : lot.onHandKg} kg on hand − ${lot.forecastDemandKg} kg forecast sales`} />
        <Fact label="Pickup window" value={time ?? f.pickup} sub={`${day} · buyer collects`} />
        <Fact label="Offer" value={f.pricePerKg} sub={f.buyer} />
        <Fact label="Proceeds" value={formatGBP(transfer?.proceedsPence ?? f.proceedsPence, { pence: true })} sub={`${kg} kg × ${f.pricePerKg}`} />
        <Fact
          label={`Defra benchmark · ${longDate(f.benchmark.date)}`}
          value={formatPerKg(f.benchmark.pencePerKg)}
          sub={`Vine tomatoes, wholesale · offer ${Math.abs(f.benchmark.diffPct)}% ${f.benchmark.diffPence < 0 ? "below" : "above"}`}
        />
      </div>
    </section>
  );
}

export function MatchSheet({ snapshot, open, onOpenChange, run, busy, onSetClock }: { snapshot: NetworkSnapshot; open: boolean; onOpenChange: (open: boolean) => void; run: Runner; busy: boolean; onSetClock: (at: string) => void }) {
  const [asBuyer, setAsBuyer] = useState(false);
  const sp = snapshot.surplus;
  const lot = sp.state.lot;
  const best = sp.ranked[0];
  const match = sp.state.match;
  const transfer = sp.state.transfers.at(-1);
  const c = sp.state.candidates.find((x) => x.id === (match?.candidateId ?? best.candidate.id)) ?? best.candidate;
  const evaluation = sp.ranked.find((e) => e.candidate.id === c.id) ?? best;
  const kg = transfer?.quantityKg ?? match?.quantityKg ?? evaluation.usableKg;
  const proceeds = kg * c.pricePerKgPence;
  const bench = sp.benchmark;
  const diff = sp.featured.benchmark;
  const onHand = transfer ? lot.onHandKg + transfer.quantityKg : lot.onHandKg;
  const surplus = onHand - lot.reservedKg - lot.forecastDemandKg;
  const tooEarly = match?.status === "confirmed" && isBefore(snapshot.clock.now, match.pickup.from);
  const buyer = sp.buyerPreview;
  const others = sp.ranked.filter((e) => e.candidate.id !== c.id);
  const status = transfer ? "Collected" : match && match.status !== "cancelled" ? { offered: "Offered", buyer_confirmed: "Buyer confirmed", confirmed: "Confirmed", collected: "Collected", cancelled: "" }[match.status] : "Best match";
  const act = (body: Record<string, unknown>) => run(() => api.workflow({ workflow: "surplus", ...body }));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className={`${styles.tokens} w-full gap-0 sm:max-w-[520px]`}>
        <SheetHeader className="border-b border-border pb-4">
          <div className={styles.label}>
            Surplus lot {lot.id} · {lot.product.toLowerCase()}
          </div>
          <SheetTitle className="text-lg font-medium">{c.name}</SheetTitle>
          <SheetDescription>
            {c.category} · fictional network member · needs {c.needs.ripeness} tomatoes for {c.needs.use}
          </SheetDescription>
          <div className={styles.sheetHeadAmount}>
            <div>
              <div className={styles.sheetAmount}>{formatGBP(proceeds, { pence: true })}</div>
              <div className={styles.sub} style={{ marginTop: 6 }}>
                {kg} kg × {formatPerKg(c.pricePerKgPence)} · {c.payment.label.toLowerCase()}
              </div>
            </div>
            {status && <span className={`${styles.tag} ${styles["tag-good"]}`}>{status}</span>}
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 pb-6">
          <div className={styles.segmented} role="group" aria-label="Perspective" style={{ margin: "8px 0 4px" }}>
            <button className={!asBuyer ? styles.segOn : ""} onClick={() => setAsBuyer(false)} aria-pressed={!asBuyer}>
              You (seller)
            </button>
            <button className={asBuyer ? styles.segOn : ""} onClick={() => setAsBuyer(true)} aria-pressed={asBuyer}>
              {c.name} view
            </button>
          </div>

          {asBuyer && buyer ? (
            <section className={styles.sheetSection} style={{ marginTop: 8 }}>
              <div className={styles.previewTag}>What {buyer.viewer} sees</div>
              <div className={styles.rows}>
                <Row label="From">{buyer.seller}</Row>
                <Row label="Product">{buyer.product}</Row>
                <Row label="Quantity">{buyer.quantityKg || kg} kg</Row>
                <Row label="Price">{formatPerKg(buyer.pricePerKgPence)}</Row>
                <div className={`${styles.row} ${styles.rowTotal}`}>
                  <span>Your cost</span>
                  <span>{formatGBP((buyer.quantityKg || kg) * buyer.pricePerKgPence, { pence: true })}</span>
                </div>
                {c.usualPricePerKgPence && (
                  <Row label={`Saving vs your usual ${formatPerKg(c.usualPricePerKgPence)}`}>
                    {formatGBP((buyer.quantityKg || kg) * (c.usualPricePerKgPence - c.pricePerKgPence), { pence: true })}
                  </Row>
                )}
                <Row label="Collection">{buyer.pickup}</Row>
              </div>
              <p>Not shared with {buyer.viewer}: your stock on hand, forecast sales, margins or other buyers&apos; offers.</p>
            </section>
          ) : (
            <>
              <div className={styles.rows}>
                <Row label="Buyer fit">
                  {evaluation === best ? "Best of " : ""}
                  {evaluation === best ? `${sp.ranked.filter((e) => e.eligible).length} eligible buyers` : evaluation.eligible ? "Eligible" : "Not eligible"}
                  <div className={styles.sub}>{evaluation.factors.filter((f) => f.ok).length} of 5 factors met</div>
                </Row>
                <Row label="Quantity">
                  {kg} kg of {surplus} kg surplus
                  <div className={styles.sub}>
                    {onHand} kg on hand − {lot.reservedKg} kg reserved − {lot.forecastDemandKg} kg forecast sales
                  </div>
                </Row>
                <Row label="Pickup window">
                  <span className={styles.deadlineChip}>{sp.featured.pickup}</span>
                  <div className={styles.sub}>
                    {c.name} collects · lot usable until {formatInstant(lot.usableUntil)} {snapshot.clock.zone}
                  </div>
                </Row>
                <Row label="Offer price">
                  {formatPerKg(c.pricePerKgPence)}
                  <div className={styles.sub}>
                    {formatGBP(proceeds, { pence: true })} proceeds · {c.payment.label.toLowerCase()}
                  </div>
                </Row>
                <Row label="Defra benchmark">
                  {formatPerKg(bench.pencePerKg)} on {longDate(bench.date)}
                  <div className={styles.sub}>
                    Offer {formatGBP(Math.abs(diff.diffPence), { pence: true })}/kg ({Math.abs(diff.diffPct)}%) {diff.diffPence < 0 ? "below" : "above"} wholesale
                  </div>
                </Row>
                <Row label="Distance">{c.distanceKm.toFixed(1)} km</Row>
              </div>

              <section className={styles.sheetSection}>
                <h4>Why this buyer</h4>
                <p>{sp.best}</p>
                <div style={{ marginTop: 6 }}>
                  {evaluation.factors.map((f) => (
                    <div key={f.label} className={styles.factor}>
                      <span className={f.ok ? styles.tick : styles.cross} aria-label={f.ok ? "meets" : "check"}>
                        {f.ok ? "✓" : "!"}
                      </span>
                      <span className={styles.muted}>{f.label}</span>
                      <span>{f.value}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className={styles.sheetSection}>
                <h4>Benchmark</h4>
                <p>
                  {bench.item}: national average wholesale price of home-grown produce, week of {longDate(bench.date)}. {bench.markets}.
                </p>
                <p className={styles.attribution}>
                  <a href={bench.dataset} target="_blank" rel="noreferrer">
                    Defra wholesale fruit and vegetable prices
                  </a>
                  , cached for offline use. {bench.attribution}
                </p>
              </section>

              <section className={styles.sheetSection}>
                <h4>Other network members</h4>
                <ul className={styles.log} style={{ marginTop: 8 }}>
                  {others.map((e) => (
                    <li key={e.candidate.id}>
                      <strong>{e.candidate.name}</strong> · {e.eligible ? `eligible, ${e.usableKg} kg at ${formatPerKg(e.candidate.pricePerKgPence)}, ${e.candidate.distanceKm.toFixed(1)} km, ${e.candidate.payment.label.toLowerCase()}` : `not eligible: ${e.reasons.join(" ")}`}
                    </li>
                  ))}
                </ul>
                <p>Ranked by product fit, quantity they can use, distance, pickup deadline and payment timing. Category helps discovery; stated product needs decide eligibility.</p>
              </section>

              {transfer && (
                <section className={styles.sheetSection}>
                  <h4>Transfer record</h4>
                  <div className={styles.rows}>
                    <Row label="Reference">
                      <span className={styles.mono}>{transfer.id}</span>
                    </Row>
                    <Row label="Source lot">{transfer.lotId}</Row>
                    <Row label="Moved">
                      {transfer.quantityKg} kg · {transfer.from} → {transfer.to}
                    </Row>
                    <Row label="Collected">{formatInstant(transfer.collectedAt)}</Row>
                    <Row label="Proceeds">
                      {formatGBP(transfer.proceedsPence, { pence: true })} · {transfer.payment.toLowerCase()}
                    </Row>
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        <SheetFooter className="border-t border-border">
          {!match || match.status === "cancelled" ? (
            <>
              <button className={styles.button} disabled={busy || !best.eligible} onClick={() => act({ action: "offer", candidateId: c.id })}>
                Offer {evaluation.usableKg} kg to {c.name}
              </button>
              <span className={styles.footerNote}>Holds the stock so it can&apos;t be promised twice. Proceeds aren&apos;t sent to the cash forecast; cash counts when paid.</span>
            </>
          ) : match.status === "offered" ? (
            <>
              <button className={styles.button} disabled={busy} onClick={() => act({ action: "buyer-confirm", slot: "16:30" })}>
                {c.name} confirms quantity and collection (simulated)
              </button>
              <button className={`${styles.button} ${styles.buttonSecondary}`} disabled={busy} onClick={() => act({ action: "cancel" })}>
                Cancel offer and release stock
              </button>
              <span className={styles.footerNote}>
                {match.quantityKg} kg held until {formatInstant(match.pickup.to)}.
              </span>
            </>
          ) : match.status === "buyer_confirmed" ? (
            <>
              <button className={styles.button} disabled={busy} onClick={() => act({ action: "owner-confirm" })}>
                Confirm {match.quantityKg} kg, collection at {match.collectionSlot}
              </button>
              <span className={styles.footerNote}>{c.name} confirmed. Both sides must confirm the same quantity and collection.</span>
            </>
          ) : match.status === "confirmed" ? (
            <>
              <button className={styles.button} disabled={busy || tooEarly} onClick={() => act({ action: "collect" })}>
                Record collection
              </button>
              {tooEarly && (
                <button className={`${styles.button} ${styles.buttonSecondary}`} disabled={busy} onClick={() => onSetClock("2026-12-04T16:30")}>
                  Move demo clock to 16:30
                </button>
              )}
              <span className={styles.footerNote}>{tooEarly ? `Collection opens ${formatInstant(match.pickup.from)}.` : "Records the stock movement and transfer against the lot."}</span>
            </>
          ) : (
            <span className={styles.footerNote}>
              Completed · transfer {transfer?.id} recorded against lot {lot.id}.
            </span>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
