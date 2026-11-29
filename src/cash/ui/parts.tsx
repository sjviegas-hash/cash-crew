"use client";

import { useState } from "react";
import type { AgentSummary, CaseView, EventDraft, Explain, ExplainRow, PayableRow, ReceivableRow } from "../briefing";
import type { Forecast, ForecastDay, ForecastLine } from "../forecast";
import { formatGBP, type Pence } from "../money";
import { formatDay, formatInstant, weekday, type ISODate } from "../time";
import type { DealEvent, DealStatus } from "../types";
import styles from "./today.module.css";

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

function Party({ name, onOpen }: { name: string; onOpen?: () => void }) {
  return onOpen ? (
    <button type="button" className={styles.party} onClick={onOpen}>
      {name}
    </button>
  ) : (
    <strong>{name}</strong>
  );
}

export function Money({ value, signed }: { value: Pence; signed?: boolean }) {
  return <span className={value < 0 ? styles.neg : undefined}>{formatGBP(value, { signed })}</span>;
}

export function Figure({ value, label, explain, onExplain, signed }: { value: Pence; label: string; explain: () => Explain; onExplain: (e: Explain) => void; signed?: boolean }) {
  return (
    <button type="button" className={styles.figure} onClick={() => onExplain(explain())} aria-label={`${label}: ${formatGBP(value)}. Show what makes up this figure`}>
      <Money value={value} signed={signed} />
    </button>
  );
}

function lineNote(l: ForecastLine): string {
  const dates =
    l.side === "receivable"
      ? `${l.dueDate ? `due ${formatDay(l.dueDate)} (contract)` : "no due date"}; expected ${l.originalDate ? formatDay(l.originalDate) : "n/a"}`
      : `due ${l.dueDate ? formatDay(l.dueDate) : "n/a"}; scheduled ${l.originalDate ? formatDay(l.originalDate) : "n/a"}`;
  const how =
    l.basis === "moved"
      ? ` · moved here from ${l.originalDate ? formatDay(l.originalDate) : "later"} (${l.termsBasis === "agreed" ? "agreed" : l.termsBasis === "plan" ? "recommended, not agreed" : "proposal or counteroffer, not agreed"})`
      : l.basis === "settled"
        ? " · settled by bank data"
        : l.basis === "fee"
          ? " · fee for moving the bill"
          : "";
  return `${l.description}: ${dates}${how}`;
}

export function dayExplain(f: Forecast, date: ISODate, what: "in" | "out" | "close", viewLabel: string): Explain {
  const day = f.days.find((d) => d.date === date);
  if (!day) return { title: `${formatDay(date)} (${viewLabel})`, summary: "No movements after the last changed payment date.", rows: [] };
  const lines = day.lines.filter((l) => what === "close" || l.direction === what);
  const rows: ExplainRow[] = lines.map((l) => ({
    date: l.date,
    party: l.counterpartyName,
    ref: l.sourceId,
    amountMinor: l.direction === "in" ? l.amountMinor : -l.amountMinor,
    note: lineNote(l),
  }));
  const title = `${formatDay(date)}: ${what === "in" ? "money in" : what === "out" ? "money out" : "closing balance"} (${viewLabel})`;
  if (what !== "close") return { title, summary: `${formatGBP(what === "in" ? day.inMinor : day.outMinor)} from ${lines.length} item${lines.length === 1 ? "" : "s"}.`, rows };
  return {
    title,
    summary: `${formatGBP(day.openingMinor)} opening + ${formatGBP(day.inMinor)} in − ${formatGBP(day.outMinor)} out = ${formatGBP(day.closingMinor)}${day.gapToBufferMinor ? `, ${formatGBP(day.gapToBufferMinor)} below the ${formatGBP(f.minimumMinor)} buffer` : ""}.`,
    rows: [{ date, note: `Opening balance ${formatGBP(day.openingMinor)}` }, ...rows, { date, note: `Closing balance ${formatGBP(day.closingMinor)}` }],
  };
}

export const closeAt = (f: Forecast, date: ISODate) => f.days.find((d) => d.date === date)?.closingMinor ?? f.finalClosingMinor;

export function unionDates(...forecasts: Forecast[]): ISODate[] {
  return [...new Set(forecasts.flatMap((f) => f.days.map((d) => d.date)))].sort();
}

export function ForecastTable({ baseline, preview, agreed, onExplain }: { baseline: Forecast; preview: Forecast; agreed: Forecast; onExplain: (e: Explain) => void }) {
  const dates = unionDates(baseline, agreed, preview);
  const views: [Forecast, string, string][] = [
    [baseline, "books only", "Books only"],
    [preview, "with the plan", "With plan"],
    [agreed, "current forecast", "Current"],
  ];
  const day = (f: Forecast, d: ISODate): ForecastDay | undefined => f.days.find((x) => x.date === d);
  return (
    <div className={styles.tableWrap}>
      <table className={cx(styles.table, styles.stack)}>
        <thead>
          <tr>
            <th>Day</th>
            <th className={styles.num}>Money in</th>
            <th className={styles.num}>Money out</th>
            <th className={styles.num}>Books only</th>
            <th className={styles.num}>With plan</th>
            <th className={styles.num}>Current</th>
            <th className={styles.num}>Below buffer</th>
          </tr>
        </thead>
        <tbody>
          {dates.map((d) => {
            const a = day(agreed, d);
            const weekend = weekday(d) === 0 || weekday(d) === 6;
            return (
              <tr key={d} className={cx(weekend && styles.rowWeekend, (a?.gapToBufferMinor ?? 0) > 0 && styles.belowBuffer)}>
                <td data-label="Day">{formatDay(d)}</td>
                <td data-label="Money in" className={styles.num}>
                  <Figure value={a?.inMinor ?? 0} label={`Money in ${formatDay(d)}`} onExplain={onExplain} explain={() => dayExplain(agreed, d, "in", "current forecast")} />
                </td>
                <td data-label="Money out" className={styles.num}>
                  <Figure value={-(a?.outMinor ?? 0)} label={`Money out ${formatDay(d)}`} onExplain={onExplain} explain={() => dayExplain(agreed, d, "out", "current forecast")} />
                </td>
                {views.map(([f, label, short]) => (
                  <td key={label} data-label={`Close: ${short.toLowerCase()}`} className={styles.num}>
                    <Figure value={closeAt(f, d)} label={`Closing balance ${label}, ${formatDay(d)}`} onExplain={onExplain} explain={() => dayExplain(f, d, "close", label)} />
                  </td>
                ))}
                <td data-label="Below buffer" className={styles.num}>
                  {a && a.gapToBufferMinor > 0 ? <span className={styles.neg}>{formatGBP(a.gapToBufferMinor)}</span> : "–"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const STATUS_TEXT: Record<CaseView["status"], string> = {
  not_started: "Not asked yet",
  proposed: "Waiting for reply",
  countered: "Counteroffer received",
  agreed: "Agreed",
  declined: "Declined",
};

export function parsePounds(text: string): number | null {
  const clean = text.replace(/[£,\s]/g, "");
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

function CaseRow({ c, busy, onRecord, onExplain, onOpen }: { c: CaseView; busy: boolean; onRecord: (d: EventDraft) => void; onExplain: (e: Explain) => void; onOpen?: (id: string) => void }) {
  const latest = c.history.at(-1);
  const seed = c.countered && c.status === "countered" ? c.countered : (c.agreed ?? c.proposed);
  const [status, setStatus] = useState<DealStatus>(c.status === "countered" ? "agreed" : "agreed");
  const [amount, setAmount] = useState(((seed?.amountMinor ?? c.suggested?.amountMinor ?? 0) / 100).toString());
  const [date, setDate] = useState(seed?.effectiveDate ?? c.suggested?.effectiveDate ?? c.limits.earliestDate);
  const [evidence, setEvidence] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const pence = parsePounds(amount);
    if (pence === null || pence <= 0) return setError("Enter an amount in pounds, e.g. 1800 or 1,800.50");
    if (!evidence.trim()) return setError("Add a note of who agreed and how (email, phone, in person).");
    setError(null);
    onRecord({ caseId: c.caseId, sourceId: c.sourceId, kind: c.kind, status, amountMinor: pence, effectiveDate: date, evidence: evidence.trim() });
  };
  const amountCell = (ev: DealEvent | undefined, label: string) =>
    ev ? (
      <>
        <Figure
          value={ev.amountMinor}
          label={`${label} ${c.sourceId}`}
          onExplain={onExplain}
          explain={() => ({ title: `${label}: ${c.sourceId}`, summary: `${c.counterparty}, ${formatGBP(ev.amountMinor)} on ${formatDay(ev.effectiveDate)}.`, rows: [{ date: ev.effectiveDate, party: c.counterparty, ref: ev.eventId, amountMinor: ev.amountMinor, note: `${ev.status} at ${formatInstant(ev.recordedAt)}: ${ev.evidence}` }] })}
        />
        <div className={cx(styles.small, styles.muted)}>{formatDay(ev.effectiveDate)}</div>
      </>
    ) : (
      "–"
    );
  return (
    <>
      <tr>
        <td data-label="Counterparty">
          <Party name={c.counterparty} onOpen={onOpen && (() => onOpen(c.sourceId))} />
          <div className={cx(styles.small, styles.muted)}>
            {c.kind === "collection" ? "Collect early" : "Move bill"} · {c.caseId}
          </div>
        </td>
        <td data-label="Invoice / bill">
          {c.sourceId}
          <div className={cx(styles.small, styles.muted)}>
            {formatGBP(c.outstandingMinor)} outstanding · {c.kind === "collection" ? "expected" : "scheduled"} {c.originalDate ? formatDay(c.originalDate) : "n/a"}
          </div>
        </td>
        <td data-label="Proposed" className={styles.num}>
          {amountCell(c.proposed, "Proposed")}
        </td>
        <td data-label="Counteroffer" className={styles.num}>
          {amountCell(c.countered, "Counteroffer")}
        </td>
        <td data-label="Agreed" className={styles.num}>
          {amountCell(c.agreed, "Agreed")}
        </td>
        <td data-label="Settled (bank)" className={styles.num}>
          <Money value={c.settledMinor} />
          <div className={cx(styles.small, styles.muted)}>{c.settledMinor ? "bank data" : "waiting for bank"}</div>
        </td>
        <td data-label="Status">
          {STATUS_TEXT[c.status]}
          {latest && <div className={cx(styles.small, styles.muted)}>{formatInstant(latest.recordedAt)}</div>}
        </td>
      </tr>
      <tr>
        <td colSpan={7} data-label="">
          <details className={styles.details}>
            <summary>
              History ({c.history.length}) and record a reply or off-platform agreement
            </summary>
            {c.history.length > 0 ? (
              <ol className={styles.evidence}>
                {c.history.map((e) => (
                  <li key={e.eventId}>
                    {formatInstant(e.recordedAt)} · <strong>{e.status}</strong> {formatGBP(e.amountMinor)} for {formatDay(e.effectiveDate)}: “{e.evidence}” <span className={styles.muted}>({e.eventId})</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className={cx(styles.small, styles.muted)}>No events yet.</p>
            )}
            <form className={styles.form} onSubmit={submit}>
              <label>
                Status
                <select value={status} onChange={(e) => setStatus(e.target.value as DealStatus)}>
                  <option value="agreed">Agreed</option>
                  <option value="countered">Counteroffer</option>
                  <option value="proposed">Proposed</option>
                  <option value="declined">Declined</option>
                </select>
              </label>
              <label>
                Amount (£)
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby={`${c.caseId}-limits`} />
              </label>
              <label>
                {c.kind === "collection" ? "Money arrives on" : "New payment date"}
                <input type="date" value={date} min={c.limits.earliestDate} max={c.limits.latestDate} onChange={(e) => setDate(e.target.value)} />
              </label>
              <span id={`${c.caseId}-limits`} className={cx(styles.small, styles.muted)}>
                Up to {formatGBP(c.limits.maxAmountMinor)} outstanding
              </span>
              <label className={styles.formWide}>
                Evidence (who agreed, how, when)
                <input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. Agreed by phone with their accounts team, 09:40" />
              </label>
              <button type="submit" className={styles.button} disabled={busy}>
                Record
              </button>
              {c.networkHref && (
                <a className={cx(styles.button, styles.buttonSecondary)} href={c.networkHref}>
                  Open matching case in Network
                </a>
              )}
              {error && <span className={styles.neg}>{error}</span>}
            </form>
          </details>
        </td>
      </tr>
    </>
  );
}

export function CasesTable({ cases, busy, onRecord, onExplain, onOpen }: { cases: CaseView[]; busy: boolean; onRecord: (d: EventDraft) => void; onExplain: (e: Explain) => void; onOpen?: (id: string) => void }) {
  return (
    <div className={styles.tableWrap}>
      <table className={cx(styles.table, styles.stack)}>
        <thead>
          <tr>
            <th>Counterparty</th>
            <th>Invoice / bill</th>
            <th className={styles.num}>Proposed</th>
            <th className={styles.num}>Counteroffer</th>
            <th className={styles.num}>Agreed</th>
            <th className={styles.num}>Settled (bank)</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <CaseRow key={`${c.caseId}:${c.history.length}`} c={c} busy={busy} onRecord={onRecord} onExplain={onExplain} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FilterChips({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className={styles.filters} role="group" aria-label={`${label} filter`}>
      <span className={styles.muted}>{label}:</span>
      {["All", ...options].map((o) => (
        <button key={o} type="button" aria-pressed={value === o} className={cx(styles.filterChip, value === o && styles.filterChipOn)} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

export function ReceivablesTable({ rows, onExplain, onOpen }: { rows: ReceivableRow[]; onExplain: (e: Explain) => void; onOpen?: (id: string) => void }) {
  return (
    <div className={styles.tableWrap}>
      <table className={cx(styles.table, styles.stack)}>
        <thead>
          <tr>
            <th>Customer</th>
            <th className={styles.num}>Outstanding</th>
            <th>Due (contract)</th>
            <th>Expected</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td data-label="Customer">
                <Party name={r.counterparty} onOpen={onOpen && (() => onOpen(r.id))} />
                <div className={cx(styles.small, styles.muted)}>
                  {r.id} · {r.description} · {r.project}
                </div>
              </td>
              <td data-label="Outstanding" className={styles.num}>
                <Figure
                  value={r.outstandingMinor}
                  label={`Outstanding on ${r.id}`}
                  onExplain={onExplain}
                  explain={() => ({
                    title: `${r.id}: ${r.counterparty}`,
                    summary: `Invoiced ${formatGBP(r.amountMinor)}; paid ${formatGBP(r.paidMinor)} per bank; ${formatGBP(r.outstandingMinor)} outstanding.`,
                    rows: [
                      ...(r.dueDate ? [{ date: r.dueDate, ref: r.id, note: "Contractual due date" }] : []),
                      { date: r.expectedDate ?? undefined, ref: r.id, note: `Expected settlement: ${r.expectedBasis}` },
                      ...r.bankLines.map((l) => ({ date: l.bookedOn, ref: l.id, amountMinor: l.amountMinor, note: `${l.description} (${l.origin === "demo_bank_feed" ? "simulated bank feed" : "bank feed"})` })),
                    ],
                  })}
                />
                {r.paidMinor > 0 && <div className={cx(styles.small, styles.muted)}>of {formatGBP(r.amountMinor)}</div>}
              </td>
              <td data-label="Due (contract)">{r.dueDate ? formatDay(r.dueDate) : r.kind === "card_settlement" ? "Card payout" : "–"}</td>
              <td data-label="Expected">
                {r.expectedDate ? formatDay(r.expectedDate) : <span className={styles.muted}>Not forecast</span>}
                {r.movedNote && <div className={cx(styles.small, styles.muted)}>{r.movedNote}</div>}
              </td>
              <td data-label="Status">
                {r.diagnosis ? (
                  <details>
                    <summary className={r.diagnosis.primary === "on_time" ? undefined : styles.neg}>{r.diagnosis.primary === "on_time" ? "On time" : `Why is this late? ${r.diagnosis.title}`}</summary>
                    <p className={styles.small}>{r.diagnosis.explanation}</p>
                    {r.diagnosis.action && (
                      <p className={styles.small}>
                        <strong>{r.diagnosis.action.label}</strong> by {formatInstant(r.diagnosis.action.actBy)}: {r.diagnosis.action.detail} <em>{r.diagnosis.action.impactNote}</em>
                      </p>
                    )}
                    {r.diagnosis.termsReview && (
                      <ul className={styles.evidence}>
                        {r.diagnosis.termsReview.options.map((o) => (
                          <li key={o.label}>
                            <strong>{o.label}:</strong> {o.detail} <span className={styles.muted}>(illustrative)</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <ul className={styles.evidence}>
                      {r.diagnosis.evidence.map((e, i) => (
                        <li key={i}>
                          <strong>{e.label}:</strong> {e.detail}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  <span className={styles.muted}>{r.expectedBasis}</span>
                )}
                {r.slip && r.kind === "invoice" && r.diagnosis?.primary !== "missing_paperwork" && (
                  <div className={cx(styles.small, styles.muted)}>
                    Can slip {formatGBP(r.slip.headroomMinor)} before a buffer breach (tightest day {formatDay(r.slip.tightestDate)})
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PayablesTable({ rows, onOpen }: { rows: PayableRow[]; onOpen?: (id: string) => void }) {
  return (
    <div className={styles.tableWrap}>
      <table className={cx(styles.table, styles.stack)}>
        <thead>
          <tr>
            <th>Supplier</th>
            <th className={styles.num}>Amount</th>
            <th>Due</th>
            <th>Scheduled</th>
            <th>Can it move?</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td data-label="Supplier">
                <Party name={p.counterparty} onOpen={onOpen && (() => onOpen(p.id))} />
                <div className={cx(styles.small, styles.muted)}>
                  {p.id} · {p.description} · {p.project}
                </div>
              </td>
              <td data-label="Amount" className={styles.num}>
                {formatGBP(p.outstandingMinor)}
              </td>
              <td data-label="Due">{formatDay(p.dueDate)}</td>
              <td data-label="Scheduled">
                {formatDay(p.scheduledDate)}
                {p.movedNote && <div className={cx(styles.small, styles.muted)}>{p.movedNote}</div>}
              </td>
              <td data-label="Can it move?">
                {p.status}
                {p.notes.length > 0 && <div className={cx(styles.small, styles.muted)}>{p.notes.join(" · ")}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const POINT_CLASS = { good: styles.pointGood, warn: styles.pointWarn, bad: styles.pointBad } as const;

export function AgentsPanel({ agents }: { agents: AgentSummary[] }) {
  return (
    <div className={styles.agents}>
      {agents.map((a) => (
        <section key={a.name} className={styles.card} aria-label={`${a.name} agent`}>
          <div className={styles.agentName}>{a.name} agent</div>
          <div className={styles.agentHeadline}>{a.headline}</div>
          <ul className={styles.agentPoints}>
            {a.points.map((p, i) => (
              <li key={i} className={p.tone ? POINT_CLASS[p.tone] : styles.pointPlain}>
                <strong>{p.label}.</strong> {p.detail}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
