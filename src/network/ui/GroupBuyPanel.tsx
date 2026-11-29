"use client";

import { useState } from "react";
import { formatGBP } from "../domain/money";
import { formatInstant } from "../domain/time";
import type { NetworkSnapshot } from "../server/service";
import { api } from "./api";
import type { Runner } from "./NetworkApp";
import styles from "./network.module.css";

const per = (p: number) => `${formatGBP(p, { pence: true })}/case`;

export function GroupBuyPanel({ snapshot, run, busy }: { snapshot: NetworkSnapshot; run: Runner; busy: boolean }) {
  const [asPartner, setAsPartner] = useState(false);
  const gb = snapshot.groupBuy;
  const s = gb.state;
  const owner = gb.parties.find((p) => p.owner)!;
  const e = owner.economics;
  const partner = gb.partnerPreview;
  const act = (body: Record<string, unknown>) => run(() => api.workflow({ workflow: "group-buy", ...body }));
  const pct = Math.min(100, Math.round((gb.totalCases / s.tier.minCases) * 100));

  return (
    <div className={styles.section} style={{ marginTop: 16 }}>
      <div className={styles.sectionHead}>
        <div>
          <h2 className={styles.sectionTitle}>Group buying · {s.product}</h2>
          <span className={styles.sectionHint}>
            Purchasing view · quote {s.id} from {s.supplier} (fictional) · terms v{s.termsVersion}
          </span>
        </div>
        <div className={styles.segmented} role="group" aria-label="Perspective">
          <button className={!asPartner ? styles.segOn : ""} onClick={() => setAsPartner(false)} aria-pressed={!asPartner}>
            You
          </button>
          <button className={asPartner ? styles.segOn : ""} onClick={() => setAsPartner(true)} aria-pressed={asPartner}>
            {partner?.viewer} view
          </button>
        </div>
      </div>

      {asPartner && partner ? (
        <div className={styles.preview}>
          <span className={styles.previewTag}>What {partner.viewer} sees · preview</span>
          <div className={styles.economics}>
            <div>
              <div className={styles.label}>Alone</div>
              <div className={styles.value}>{formatGBP(partner.yourEconomics.soloPence)}</div>
              <div className={styles.sub}>{partner.yourCases} cases</div>
            </div>
            <div>
              <div className={styles.label}>Together, delivered</div>
              <div className={styles.value}>{formatGBP(partner.yourEconomics.groupPence)}</div>
              <div className={styles.sub}>Incl. {formatGBP(partner.yourEconomics.freightPence)} freight share</div>
            </div>
            <div>
              <div className={styles.label}>Saving</div>
              <div className={`${styles.value} ${styles.saving}`}>{formatGBP(partner.yourEconomics.savingPence)}</div>
              <div className={styles.sub}>Deposit {formatGBP(partner.yourEconomics.depositPence, { pence: true })}</div>
            </div>
          </div>
          <div className={styles.small}>
            {partner.committedCases} of {partner.tierCases} cases committed · {partner.youAccepted ? "you accepted" : "awaiting your acceptance"} of terms v{partner.termsVersion}
          </div>
          <p className={styles.sub}>Not shared with {partner.viewer}: other participants&apos; costs, freight shares or deposits.</p>
        </div>
      ) : (
        <>
          <div className={styles.economics}>
            <div className={styles.card}>
              <div className={styles.label}>Buying alone</div>
              <div className={styles.value}>{formatGBP(e.soloPence)}</div>
              <div className={styles.sub}>
                {owner.cases} cases × {per(s.soloUnitPence)}
              </div>
            </div>
            <div className={styles.card}>
              <div className={styles.label}>In the group, delivered</div>
              <div className={styles.value}>{formatGBP(e.groupPence)}</div>
              <div className={styles.sub}>
                {owner.cases} × {per(e.unitPence)} = {formatGBP(e.goodsPence)}
                {e.freightPence ? ` + ${formatGBP(e.freightPence)} extra freight share` : " · no consolidated freight"}
              </div>
            </div>
            <div className={styles.card}>
              <div className={styles.label}>Net saving</div>
              <div className={`${styles.value} ${e.savingPence > 0 ? styles.saving : ""}`}>{formatGBP(e.savingPence)}</div>
              <div className={styles.sub}>A lower bill, never sent to the cash ledger as a receipt</div>
            </div>
          </div>

          <div className={styles.grid2} style={{ marginTop: 12 }}>
            <div className={styles.card}>
              <div className={styles.label}>Quote and terms</div>
              <div className={styles.rows} style={{ marginTop: 6 }}>
                <div className={styles.row}><span className={styles.muted}>Product</span><span>{s.spec}</span></div>
                <div className={styles.row}><span className={styles.muted}>Price alone</span><span>{per(s.soloUnitPence)}</span></div>
                <div className={styles.row}><span className={styles.muted}>Price at {s.tier.minCases}+ cases</span><span>{per(s.tier.unitPence)}</span></div>
                <div className={styles.row}><span className={styles.muted}>Quote expires</span><span>{formatInstant(s.quoteExpires)}</span></div>
                <div className={styles.row}><span className={styles.muted}>Your deposit ({s.depositBps / 100}% of goods)</span><span>{formatGBP(e.depositPence, { pence: true })} by {formatInstant(s.depositDue)}</span></div>
              </div>
              <p className={styles.small} style={{ marginTop: 8 }}>
                <span className={styles.muted}>Delivery: </span>
                {s.delivery}
              </p>
            </div>
            <div className={styles.card}>
              <div className={styles.label}>Order progress</div>
              <div className={styles.value}>
                {gb.totalCases} / {s.tier.minCases} cases
              </div>
              <div className={styles.progress}>
                <div className={`${styles.progressBar} ${gb.stillNeeded ? styles.progressShort : ""}`} style={{ width: `${pct}%` }} />
              </div>
              <div className={styles.sub}>{gb.stillNeeded ? `${gb.stillNeeded} more cases needed for ${per(s.tier.unitPence)}` : `Quantity still needed: 0 · ${per(gb.unitPence)} unlocked`}</div>
              <div className={`${styles.alert} ${styles[gb.actionable.ok ? "alert-good" : "alert-warn"]}`} style={{ marginTop: 8 }}>
                {s.order ? `Order placed ${formatInstant(s.order.placedAt)}: ${s.order.cases} cases at ${per(s.order.unitPence)}.` : gb.actionable.reason}
              </div>
              <div className={styles.buttonRow} style={{ marginTop: 8 }}>
                {!s.order && (
                  <button className={`${styles.button} ${styles.buttonSecondary}`} disabled={busy || owner.accepted} onClick={() => act({ action: "accept", participantId: owner.id })}>
                    {owner.accepted ? `You accepted v${s.termsVersion}` : `Accept terms v${s.termsVersion}`}
                  </button>
                )}
                <button className={styles.button} disabled={busy || !gb.actionable.ok} onClick={() => act({ action: "place-order" })}>
                  Place order (simulated)
                </button>
              </div>
            </div>
          </div>

          <div className={styles.card} style={{ marginTop: 12 }}>
            <div className={styles.label}>Participants</div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Business</th>
                    <th className={styles.num}>Cases</th>
                    <th>Status</th>
                    <th>Terms v{s.termsVersion}</th>
                    <th>Simulate</th>
                  </tr>
                </thead>
                <tbody>
                  {gb.parties.map((p) => (
                    <tr key={p.id}>
                      <td>
                        {p.name}
                        {p.owner ? " (you)" : " (fictional)"}
                      </td>
                      <td className={styles.num}>{p.cases}</td>
                      <td>{p.status === "joined" ? "In the order" : p.status === "dropped" ? "Dropped out" : "Invited"}</td>
                      <td>{p.status === "joined" ? (p.accepted ? "Accepted" : "Not yet") : "—"}</td>
                      <td>
                        {!p.owner && !s.order && (
                          <div className={styles.buttonRow}>
                            {p.status === "joined" && !p.accepted && (
                              <button className={styles.chip} disabled={busy} onClick={() => act({ action: "accept", participantId: p.id })}>
                                Accepts
                              </button>
                            )}
                            {p.status === "joined" ? (
                              <button className={styles.chip} disabled={busy} onClick={() => act({ action: "drop", participantId: p.id })}>
                                Drops out
                              </button>
                            ) : (
                              <button className={styles.chip} disabled={busy} onClick={() => act({ action: "join", participantId: p.id })}>
                                Joins
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {s.log.length > 0 && (
              <ul className={styles.log} style={{ marginTop: 10 }}>
                {s.log.map((l, i) => (
                  <li key={i}>
                    {formatInstant(l.at)} · {l.text}
                  </li>
                ))}
              </ul>
            )}
            <p className={styles.sub} style={{ marginTop: 8 }}>
              The order is actionable only when every participant accepts the same terms version. A dropout reprices the offer and asks everyone to accept again.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
