"use client";

import { useState } from "react";
import { formatCountdown, formatInstant } from "../domain/time";
import type { NetworkSnapshot } from "../server/service";
import { api } from "./api";
import type { Runner } from "./NetworkApp";
import styles from "./network.module.css";

export function StockIouPanel({ snapshot, run, busy }: { snapshot: NetworkSnapshot; run: Runner; busy: boolean }) {
  const [qty, setQty] = useState<Record<string, string>>({});
  const [asBorrower, setAsBorrower] = useState(false);
  const iou = snapshot.iou;
  const s = iou.state;
  const act = (body: Record<string, unknown>) => run(() => api.workflow({ workflow: "iou", ...body }));
  const preview = iou.borrowerPreview;
  const movements = s.ious.flatMap((i) => i.movements).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  return (
    <div className={styles.section} style={{ marginTop: 16 }}>
      <div className={styles.sectionHead}>
        <div>
          <h2 className={styles.sectionTitle}>Stock IOU · {s.spec.description}</h2>
          <span className={styles.sectionHint}>Bilateral and in kind: identical stock back, no cash lending, guarantees or automatic charges.</span>
        </div>
        <div className={styles.segmented} role="group" aria-label="Perspective">
          <button className={!asBorrower ? styles.segOn : ""} onClick={() => setAsBorrower(false)} aria-pressed={!asBorrower}>
            You (lender)
          </button>
          <button className={asBorrower ? styles.segOn : ""} onClick={() => setAsBorrower(true)} aria-pressed={asBorrower}>
            {preview?.viewer} view
          </button>
        </div>
      </div>

      {asBorrower && preview ? (
        <div className={styles.preview}>
          <span className={styles.previewTag}>What {preview.viewer} sees · preview</span>
          <div className={styles.grid3}>
            <div>
              <div className={styles.label}>Borrowed from {preview.lender}</div>
              <div className={styles.value}>{preview.quantity} sleeves</div>
              <div className={styles.sub}>{preview.spec.condition}</div>
            </div>
            <div>
              <div className={styles.label}>Return by</div>
              <div className={styles.valueSm}>{formatInstant(preview.dueAt)}</div>
            </div>
            <div>
              <div className={styles.label}>Still to return</div>
              <div className={styles.value}>{preview.status === "handed_over" ? preview.outstanding : preview.status === "returned" ? 0 : preview.quantity}</div>
              <div className={styles.sub}>{preview.returned} returned so far</div>
            </div>
          </div>
          <p className={styles.sub}>Not shared with {preview.viewer}: your stock on hand, your own demand or other loans.</p>
        </div>
      ) : (
        <>
          <div className={styles.grid3}>
            <div className={styles.card}>
              <div className={styles.label}>On hand</div>
              <div className={styles.value}>{s.lender.onHandSleeves} sleeves</div>
              <div className={styles.sub}>{s.spec.sku} · 50 boxes per sleeve</div>
            </div>
            <div className={styles.card}>
              <div className={styles.label}>Your own demand this weekend</div>
              <div className={styles.value}>{s.lender.ownDemandSleeves} sleeves</div>
              <div className={styles.sub}>Kept back for the deli counter</div>
            </div>
            <div className={styles.card}>
              <div className={styles.label}>Free to lend now</div>
              <div className={styles.value}>{iou.available} {iou.available === 1 ? "sleeve" : "sleeves"}</div>
              <div className={styles.sub}>After your demand and loans already promised</div>
            </div>
          </div>

          <div className={styles.thread} style={{ marginTop: 12 }}>
            {s.ious.map((i) => {
              const row = iou.rows.find((r) => r.id === i.id)!;
              return (
                <div key={i.id} className={styles.card}>
                  <div className={styles.detailHead}>
                    <div>
                      <div className={styles.label}>
                        {i.id} · requested {formatInstant(i.requestedAt)}
                      </div>
                      <div className={styles.valueSm}>
                        {i.borrower.name} (fictional) borrows {i.quantity} unopened sleeves
                      </div>
                      <div className={styles.sub}>{i.reason}</div>
                    </div>
                    <span className={`${styles.tag} ${styles[`tag-${row.status.tone}`]}`}>{row.status.label}</span>
                  </div>
                  <div className={styles.rows} style={{ marginTop: 8 }}>
                    <div className={styles.row}><span className={styles.muted}>Replacement due</span><span>{formatInstant(i.dueAt)} · {formatCountdown(i.dueAt, snapshot.clock.now)}</span></div>
                    <div className={styles.row}><span className={styles.muted}>Accepted</span><span>{i.acceptedAt ? formatInstant(i.acceptedAt) : "—"}</span></div>
                    <div className={styles.row}><span className={styles.muted}>Handed over</span><span>{i.handedOverAt ? formatInstant(i.handedOverAt) : "—"}</span></div>
                    <div className={styles.row}><span className={styles.muted}>Returned</span><span>{i.returnedQty} of {i.quantity} · {row.outstanding} outstanding</span></div>
                  </div>
                  <div className={styles.buttonRow} style={{ marginTop: 8 }}>
                    {i.status === "requested" && (
                      <>
                        <button className={styles.button} disabled={busy} onClick={() => act({ action: "accept", iouId: i.id })}>
                          Accept request
                        </button>
                        <button className={`${styles.button} ${styles.buttonDanger}`} disabled={busy} onClick={() => act({ action: "decline", iouId: i.id })}>
                          Decline
                        </button>
                      </>
                    )}
                    {i.status === "accepted" && (
                      <button className={styles.button} disabled={busy} onClick={() => act({ action: "handover", iouId: i.id })}>
                        Record handover
                      </button>
                    )}
                    {i.status === "handed_over" && (
                      <>
                        <input
                          className={styles.input}
                          style={{ width: 70 }}
                          inputMode="numeric"
                          aria-label="Sleeves returned"
                          value={qty[i.id] ?? String(i.quantity - i.returnedQty)}
                          onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })}
                        />
                        <button className={styles.button} disabled={busy} onClick={() => act({ action: "return", iouId: i.id, quantity: Number(qty[i.id] ?? i.quantity - i.returnedQty) })}>
                          Record return
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className={styles.card} style={{ marginTop: 12 }}>
            <div className={styles.label}>Stock movements</div>
            {movements.length ? (
              <ul className={styles.log} style={{ marginTop: 6 }}>
                {movements.map((m) => (
                  <li key={m.id}>
                    {formatInstant(m.at)} · {m.type === "handover" ? "Out" : "Back"} {m.quantity} · {m.from} → {m.to} · {m.note}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.sub}>No stock has moved yet.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
