"use client";

import { Fragment, useState } from "react";
import type { CaseId } from "../domain/cases";
import { formatGBP, type Pence } from "../domain/money";
import type { CaseStatus, ThreadEntry } from "../domain/negotiation";
import { REASON_LABELS, type Interpretation } from "../domain/replyParser";
import { formatDay, formatInstant, londonTime } from "../domain/time";
import type { CaseView, NetworkSnapshot } from "../server/service";
import { api } from "./api";
import type { Runner } from "./NetworkApp";
import styles from "./network.module.css";

type Tone = "good" | "warn" | "bad" | "info" | "neutral";
const tag = (tone: Tone) => `${styles.tag} ${styles[`tag-${tone}`]}`;

const STATUS: Record<CaseStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  proposed: { label: "Proposed", tone: "info" },
  countered: { label: "Countered · preview", tone: "warn" },
  agreed: { label: "Agreed", tone: "good" },
  declined: { label: "Declined", tone: "bad" },
  needs_info: { label: "Needs amount & date", tone: "warn" },
  blocked: { label: "Blocked · missing PO", tone: "bad" },
};

const INTENT: Record<Interpretation["intent"], { label: string; tone: Tone }> = {
  accept: { label: "Accepts", tone: "good" },
  counter: { label: "Counteroffer", tone: "warn" },
  decline: { label: "Declines", tone: "bad" },
  needs_info: { label: "Incomplete", tone: "warn" },
  blocker: { label: "Blocker", tone: "bad" },
  extension_request: { label: "Extension request", tone: "warn" },
  payment_claim: { label: "Payment claim", tone: "info" },
};

const CHANNELS: Record<ThreadEntry["channel"], string> = {
  demo_inbox: "demo inbox (simulated)",
  email: "email · logged by you",
  phone: "phone · logged by you",
  in_person: "in person · logged by you",
  today_screen: "Today screen",
  system: "system",
};

const toPence = (s: string): Pence | undefined => {
  const n = Number(s.replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : undefined;
};
const toPounds = (p?: Pence) => (p === undefined ? "" : (p / 100).toFixed(p % 100 ? 2 : 0));

function describeTerms(view: CaseView, t: { amountMinor: Pence; effectiveDate: string }) {
  if (view.kind === "collection") {
    const rest = view.outstandingMinor - t.amountMinor;
    return `${formatGBP(t.amountMinor)} on ${formatDay(t.effectiveDate)}${rest > 0 ? ` · ${formatGBP(rest)} stays due ${formatDay(view.source.contractualDate)}` : ""}`;
  }
  const rest = view.outstandingMinor - t.amountMinor;
  return `${formatGBP(t.amountMinor)} moved from ${formatDay(view.source.contractualDate)} to ${formatDay(t.effectiveDate)}${rest > 0 ? ` · ${formatGBP(rest)} stays ${formatDay(view.source.contractualDate)}` : ""}`;
}

export function NegotiationsPanel({ snapshot, caseId, onSelectCase, run, busy }: { snapshot: NetworkSnapshot; caseId: CaseId; onSelectCase: (id: CaseId) => void; run: Runner; busy: boolean }) {
  const view = snapshot.cases.find((c) => c.caseId === caseId) ?? snapshot.cases[0];
  const [perspective, setPerspective] = useState<"owner" | "counterparty">("owner");
  return (
    <div className={styles.negLayout}>
      <div className={styles.caseList}>
        {snapshot.cases.map((c) => (
          <button key={c.caseId} className={`${styles.caseCard} ${c.caseId === view.caseId ? styles.caseCardActive : ""}`} onClick={() => onSelectCase(c.caseId)} aria-pressed={c.caseId === view.caseId}>
            <span className={styles.label}>
              {c.counterparty.role === "buyer" ? "Customer" : "Supplier"} · {c.source.id}
            </span>
            <span className={styles.caseName}>{c.counterparty.name}</span>
            <span className={styles.small}>{c.title}</span>
            <span className={styles.tags}>
              <span className={tag(STATUS[c.state.status].tone)}>{STATUS[c.state.status].label}</span>
              <span className={`${styles.deadlineChip} ${c.actBy.state === "closed" ? styles.deadlineClosed : c.actBy.state === "met" ? styles.deadlineMet : ""}`}>
                {c.actBy.state === "met" ? "Agreed in time" : c.actBy.state === "closed" ? "Cutoff passed" : `Act by ${formatInstant(c.actBy.at)}`}
              </span>
            </span>
          </button>
        ))}
        <HistoryCard snapshot={snapshot} counterpartyId={view.counterparty.id} />
      </div>

      <div className={styles.detail}>
        <div className={styles.card}>
          <div className={styles.detailHead}>
            <div>
              <div className={styles.label}>
                {view.counterparty.name} · {view.counterparty.industry}
              </div>
              <h2 className={styles.detailTitle}>{view.title}</h2>
            </div>
            <div className={styles.segmented} role="group" aria-label="Perspective">
              <button className={perspective === "owner" ? styles.segOn : ""} onClick={() => setPerspective("owner")} aria-pressed={perspective === "owner"}>
                You (owner)
              </button>
              <button className={perspective === "counterparty" ? styles.segOn : ""} onClick={() => setPerspective("counterparty")} aria-pressed={perspective === "counterparty"}>
                {view.counterparty.name} view
              </button>
            </div>
          </div>
        </div>
        {perspective === "owner" ? <OwnerDetail key={view.caseId} view={view} snapshot={snapshot} run={run} busy={busy} /> : <CounterpartyPreview view={view} />}
      </div>
    </div>
  );
}

function OwnerDetail({ view, snapshot, run, busy }: { view: CaseView; snapshot: NetworkSnapshot; run: Runner; busy: boolean }) {
  const s = view.state;
  const status = STATUS[s.status];
  const openTasks = s.tasks.filter((t) => t.status === "open");
  return (
    <>
      <div className={styles.facts}>
        <div className={styles.card}>
          <div className={styles.label}>Source {view.source.type}</div>
          <div className={styles.valueSm}>
            {view.source.id} · {formatGBP(view.source.totalMinor)}
          </div>
          <div className={styles.sub}>{view.source.description}</div>
          <div className={styles.sub}>
            {view.source.settledMinor ? `${formatGBP(view.source.settledMinor)} already paid (bank) · ` : ""}
            <strong>{formatGBP(view.outstandingMinor)} outstanding</strong>
          </div>
          <div className={styles.sub}>{view.source.status}</div>
        </div>
        <div className={styles.card}>
          <div className={styles.label}>Contractual date</div>
          <div className={styles.valueSm}>{formatDay(view.source.contractualDate)}</div>
          <div className={styles.sub}>{view.kind === "collection" ? "When Riverside pays if nothing changes" : "When the bill is paid if nothing changes"}</div>
        </div>
        <div className={styles.card}>
          <div className={styles.label}>Proposed change</div>
          <div className={styles.valueSm}>{describeTerms(view, s.proposal ?? view.ask).split(" · ")[0]}</div>
          <div className={styles.sub}>{describeTerms(view, s.proposal ?? view.ask).split(" · ")[1] ?? "Full amount moves"}</div>
        </div>
        <div className={styles.card}>
          <div className={styles.label}>Act by</div>
          <div className={styles.valueSm}>
            {formatInstant(view.actBy.at)} {snapshot.clock.zone}
          </div>
          <span className={`${styles.deadlineChip} ${view.actBy.state === "closed" ? styles.deadlineClosed : view.actBy.state === "met" ? styles.deadlineMet : ""}`}>
            {view.actBy.state === "met" ? "Agreed before the cutoff" : view.actBy.countdown}
          </span>
          <div className={styles.sub}>{view.actBy.text}</div>
        </div>
      </div>

      <div className={`${styles.alert} ${styles[`alert-${status.tone === "neutral" ? "info" : status.tone}`]}`}>
        <span className={tag(status.tone)}>{status.label}</span> <span className={styles.alertTitle}>Next: </span>
        {view.nextAction}
        <div className={styles.sub}>Why (private): {view.internalNote}</div>
      </div>

      {s.pendingReconfirm && (
        <div className={`${styles.alert} ${styles["alert-bad"]}`}>
          <div className={styles.alertTitle}>
            Not published: {formatGBP(s.pendingReconfirm.amountMinor)} on {formatDay(s.pendingReconfirm.effectiveDate)} needs fresh confirmation
          </div>
          {s.pendingReconfirm.reason}
        </div>
      )}

      {openTasks.map((t) => (
        <TaskCard key={t.id} view={view} task={t} run={run} busy={busy} />
      ))}

      <TermsCard view={view} run={run} busy={busy} />

      <div className={styles.card}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>Thread</h3>
          <span className={styles.sectionHint}>Original replies are kept verbatim; extracted terms sit beside them.</span>
        </div>
        <Thread view={view} />
      </div>

      <div className={styles.card}>
        {s.status === "draft" ? (
          <ProposalForm view={view} run={run} busy={busy} />
        ) : (
          <>
            <ReplyBox view={view} run={run} busy={busy} />
            {s.status !== "agreed" && (
              <details className={styles.small} style={{ marginTop: 10 }}>
                <summary className={styles.linkButton}>Propose different terms</summary>
                <div style={{ marginTop: 8 }}>
                  <ProposalForm view={view} run={run} busy={busy} />
                </div>
              </details>
            )}
          </>
        )}
      </div>

      <div className={styles.card}>
        <div className={styles.sectionHead}>
          <h3 className={styles.sectionTitle}>Cash ledger</h3>
          <span className={styles.sectionHint}>{snapshot.ledger.displayCheck}</span>
        </div>
        <LedgerEvents view={view} run={run} busy={busy} />
      </div>
    </>
  );
}

function TaskCard({ view, task, run, busy }: { view: CaseView; task: CaseView["state"]["tasks"][number]; run: Runner; busy: boolean }) {
  const [reference, setReference] = useState("");
  return (
    <div className={styles.task}>
      <div className={styles.buttonRow} style={{ justifyContent: "space-between" }}>
        <span className={styles.alertTitle}>{task.title}</span>
        <span className={styles.deadlineChip}>Due {formatInstant(task.dueAt)}</span>
      </div>
      <div className={styles.small}>{task.detail}</div>
      <div className={styles.draft}>{task.draft}</div>
      <div className={styles.buttonRow}>
        {task.kind === "send_po" && (
          <input className={styles.input} placeholder="PO number, e.g. RC-7781" value={reference} onChange={(e) => setReference(e.target.value)} aria-label="PO number" />
        )}
        <button
          className={styles.button}
          disabled={busy}
          onClick={() => run(() => api.negotiation({ caseId: view.caseId, action: "complete-task", taskId: task.id, reference: reference || undefined }))}
        >
          {task.kind === "send_po" ? (reference ? "Send PO (simulated)" : "Send request (simulated)") : "Send (simulated)"}
        </button>
      </div>
    </div>
  );
}

function TermsCard({ view, run, busy }: { view: CaseView; run: Runner; busy: boolean }) {
  const s = view.state;
  if (s.status === "countered" && s.counter) {
    return (
      <div className={`${styles.alert} ${styles["alert-warn"]}`}>
        <div className={styles.label}>Counteroffer · preview only, not agreed</div>
        <div className={styles.value}>
          {formatGBP(s.counter.amountMinor)} on {formatDay(s.counter.effectiveDate)}
        </div>
        <div className={styles.sub}>{describeTerms(view, s.counter)}</div>
        <div className={styles.sub}>“{s.counter.evidence}”</div>
        <div className={styles.buttonRow} style={{ marginTop: 8 }}>
          <button className={styles.button} disabled={busy || !!s.pendingReconfirm} onClick={() => run(() => api.negotiation({ caseId: view.caseId, action: "accept" }))}>
            {s.pendingReconfirm ? "Waiting for fresh confirmation" : "Accept counteroffer"}
          </button>
          <button className={`${styles.button} ${styles.buttonDanger}`} disabled={busy} onClick={() => run(() => api.negotiation({ caseId: view.caseId, action: "decline" }))}>
            Decline
          </button>
        </div>
      </div>
    );
  }
  if (s.agreement) {
    return (
      <div className={`${styles.alert} ${styles["alert-good"]}`}>
        <div className={styles.label}>Agreed terms · forecast input</div>
        <div className={styles.value}>
          {formatGBP(s.agreement.amountMinor)} on {formatDay(s.agreement.effectiveDate)}
        </div>
        <div className={styles.sub}>{describeTerms(view, s.agreement)}</div>
        <div className={styles.sub}>An agreement changes the forecast; only a bank settlement is actual cash.</div>
      </div>
    );
  }
  return null;
}

function LedgerEvents({ view, run, busy }: { view: CaseView; run: Runner; busy: boolean }) {
  if (!view.events.length) return <p className={styles.sub}>Nothing sent yet. Proposals, counteroffers and decisions are posted to /api/deal-events as they happen.</p>;
  return (
    <div className={styles.events}>
      {view.events.map((e) => (
        <div key={e.event.eventId} className={styles.event}>
          <div>
            <div>
              <span className={tag(e.event.status === "agreed" ? "good" : e.event.status === "declined" ? "bad" : e.event.status === "countered" ? "warn" : "info")}>{e.event.status}</span>{" "}
              {formatGBP(e.event.amountMinor)} · {formatDay(e.event.effectiveDate)} · recorded {formatInstant(e.event.recordedAt)}
            </div>
            <div className={styles.mono}>{e.event.eventId}</div>
            <div className={styles.tags}>
              <span className={tag(e.tone)}>{e.label}</span>
              {e.attempts.some((a) => a.simulated) && <span className={tag("neutral")}>includes simulated failure</span>}
            </div>
            {e.error && <div className={styles.sub}>{e.error}</div>}
            <details className={styles.small}>
              <summary className={styles.linkButton}>
                {e.attempts.length} attempt{e.attempts.length === 1 ? "" : "s"} · payload
              </summary>
              <ul className={styles.log} style={{ margin: "6px 0" }}>
                {e.attempts.map((a, i) => (
                  <li key={i}>
                    #{i + 1} {a.target} · {a.outcome}
                    {a.httpStatus ? ` · HTTP ${a.httpStatus}` : ""} · {a.message}
                  </li>
                ))}
              </ul>
              <pre className={styles.mono} style={{ whiteSpace: "pre-wrap" }}>
                {JSON.stringify(e.event, null, 2)}
              </pre>
            </details>
          </div>
          <div>
            {e.state === "failed" && (
              <button className={styles.button} disabled={busy} onClick={() => run(() => api.negotiation({ caseId: view.caseId, action: "retry", eventId: e.event.eventId }))}>
                Retry
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function Thread({ view }: { view: CaseView }) {
  if (!view.state.thread.length) return <p className={styles.sub}>No messages yet. Send the proposal below.</p>;
  return (
    <div className={styles.thread}>
      {view.state.thread.map((e) => {
        if (e.author === "system") {
          return (
            <div key={e.id} className={`${styles.msg} ${styles.msgSystem}`}>
              <div className={`${styles.systemLine} ${e.kind === "prompt" ? styles.systemPrompt : ""}`}>
                {londonTime(e.at)} · {e.text}
                {e.draft && <div className={styles.draft} style={{ marginTop: 4 }}>Suggested reply: {e.draft}</div>}
              </div>
            </div>
          );
        }
        const owner = e.author === "owner";
        return (
          <div key={e.id} className={`${styles.msg} ${owner ? styles.msgOwner : styles.msgCounterparty}`}>
            <div className={styles.msgMeta}>
              {owner ? "You" : view.counterparty.name} · {formatInstant(e.at)} · {CHANNELS[e.channel]}
            </div>
            <div className={styles.bubble}>{e.text}</div>
            {e.interpretation && <Extracted i={e.interpretation} />}
          </div>
        );
      })}
    </div>
  );
}

function Extracted({ i, errors = [] }: { i: Interpretation; errors?: string[] }) {
  const intent = INTENT[i.intent];
  const basis = (b?: string) => (b === "from-request" ? " (from your request)" : b === "whole-balance" ? " (whole balance)" : b === "owner" ? " (edited by you)" : "");
  return (
    <div className={styles.extracted}>
      <div className={styles.tags}>
        <span className={tag(intent.tone)}>{intent.label}</span>
        <span className={styles.sub}>{i.summary}</span>
      </div>
      <dl className={styles.kv}>
        {i.amountMinor !== undefined && (
          <>
            <dt>Amount</dt>
            <dd>
              {formatGBP(i.amountMinor)} GBP{basis(i.amountBasis)}
            </dd>
          </>
        )}
        {i.effectiveDate && (
          <>
            <dt>Date</dt>
            <dd>
              {formatDay(i.effectiveDate)}
              {basis(i.dateBasis)}
            </dd>
          </>
        )}
        {i.remainder && (
          <>
            <dt>Remainder</dt>
            <dd>
              {formatGBP(i.remainder.amountMinor)} stays due {formatDay(i.remainder.date)}
            </dd>
          </>
        )}
        {i.missing.length > 0 && (
          <>
            <dt>Missing</dt>
            <dd>{i.missing.join(" and ")}</dd>
          </>
        )}
        <dt>Evidence</dt>
        <dd>“{i.evidence}”</dd>
        {i.reasons.map((r) => (
          <Fragment key={r.category}>
            <dt>Reason</dt>
            <dd>
              {REASON_LABELS[r.category]}: {r.text}
            </dd>
          </Fragment>
        ))}
      </dl>
      {[...i.confirm, ...i.notes].map((n) => (
        <div key={n} className={styles.sub}>
          {n}
        </div>
      ))}
      {errors.map((n) => (
        <div key={n} className={styles.sub} style={{ color: "var(--bad)" }}>
          {n}
        </div>
      ))}
    </div>
  );
}

function defaultMessage(view: CaseView, amountMinor: Pence | undefined, date: string) {
  if (amountMinor === view.ask.amountMinor && date === view.ask.effectiveDate) return view.proposalText;
  if (!amountMinor || !date) return view.proposalText;
  const first = view.counterparty.name.split(" ")[0];
  if (view.kind === "collection") {
    const rest = view.outstandingMinor - amountMinor;
    return `Hi ${first} team, could you pay ${formatGBP(amountMinor)} of invoice ${view.source.id} on ${formatDay(date)}?${rest > 0 ? ` The remaining ${formatGBP(rest)} would stay due on ${formatDay(view.source.contractualDate)} as invoiced.` : ""} Thank you!`;
  }
  return `Hi ${first} team, could we move ${formatGBP(amountMinor)} of bill ${view.source.id} from ${formatDay(view.source.contractualDate)} to ${formatDay(date)}? Thanks for your flexibility.`;
}

function ProposalForm({ view, run, busy }: { view: CaseView; run: Runner; busy: boolean }) {
  const [amount, setAmount] = useState(toPounds(view.state.proposal?.amountMinor ?? view.ask.amountMinor));
  const [date, setDate] = useState(view.state.proposal?.effectiveDate ?? view.ask.effectiveDate);
  const [message, setMessage] = useState<string | null>(null);
  const text = message ?? defaultMessage(view, toPence(amount), date);
  return (
    <div className={styles.composer}>
      <div className={styles.sectionHead}>
        <h3 className={styles.sectionTitle}>Propose terms to {view.counterparty.name}</h3>
        <span className={styles.sectionHint}>Checked against {view.source.id} on the server before sending.</span>
      </div>
      <div className={styles.form}>
        <label>
          Amount (£)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          {view.kind === "collection" ? "Pay on" : "Move to"}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className={styles.formWide}>
          Message (simulated, no email is sent)
          <textarea value={text} onChange={(e) => setMessage(e.target.value)} />
        </label>
      </div>
      <div className={styles.buttonRow}>
        <button
          className={styles.button}
          disabled={busy}
          onClick={() => run(() => api.negotiation({ caseId: view.caseId, action: "propose", amountMinor: toPence(amount), effectiveDate: date, message: text }))}
        >
          Send proposal
        </button>
      </div>
    </div>
  );
}

function ReplyBox({ view, run, busy }: { view: CaseView; run: Runner; busy: boolean }) {
  const [text, setText] = useState("");
  const [channel, setChannel] = useState("demo_inbox");
  const [preview, setPreview] = useState<{ interpretation: Interpretation; errors: string[] } | null>(null);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [edited, setEdited] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const overrides = () => (edited ? { amountMinor: toPence(amount), effectiveDate: date || undefined } : {});

  const interpret = async (value: string, withOverrides = false) => {
    const res = await api.negotiation<{ interpretation: Interpretation; errors: string[] }>({ caseId: view.caseId, action: "interpret", text: value, ...(withOverrides ? overrides() : {}) });
    if (!res.ok) return;
    setPreview({ interpretation: res.body.interpretation, errors: res.body.errors ?? [] });
    if (!withOverrides) {
      setAmount(toPounds(res.body.interpretation.amountMinor));
      setDate(res.body.interpretation.effectiveDate ?? "");
      setEdited(false);
    }
    setConfirmed(false);
  };

  const record = async () => {
    const res = await run(() => api.negotiation({ caseId: view.caseId, action: "reply", text, channel, confirmed, ...overrides() }));
    if (res.ok) {
      setText("");
      setPreview(null);
      setConfirmed(false);
      setEdited(false);
    } else if (res.body.interpretation) {
      setPreview({ interpretation: res.body.interpretation as Interpretation, errors: (res.body.errors as string[] | undefined) ?? [] });
    }
  };

  const i = preview?.interpretation;
  const termsIntent = i && (i.intent === "accept" || i.intent === "counter");
  return (
    <div className={styles.composer}>
      <div className={styles.sectionHead}>
        <h3 className={styles.sectionTitle}>Record {view.counterparty.name}&apos;s reply</h3>
        <span className={styles.inboxBanner}>Demo inbox · simulated {view.counterparty.name}. No emails are sent.</span>
      </div>
      <div className={styles.presets} aria-label="Reply presets">
        {view.presets.map((p) => (
          <button
            key={p.id}
            className={`${styles.chip} ${text === p.text ? styles.chipOn : ""}`}
            onClick={() => {
              setText(p.text);
              interpret(p.text);
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className={styles.form}>
        <label className={styles.formWide}>
          Reply text (kept verbatim as counterparty data)
          <textarea
            value={text}
            maxLength={2000}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
            }}
            placeholder={`Paste or type ${view.counterparty.name}'s reply`}
          />
        </label>
        <label>
          Received via
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            <option value="demo_inbox">Demo inbox (simulated)</option>
            <option value="email">Email, off-platform</option>
            <option value="phone">Phone, off-platform</option>
            <option value="in_person">In person</option>
          </select>
        </label>
        <div className={styles.buttonRow}>
          <button className={`${styles.button} ${styles.buttonSecondary}`} disabled={!text.trim()} onClick={() => interpret(text)}>
            Extract terms
          </button>
        </div>
      </div>
      {i && (
        <div className={styles.grid2}>
          <div>
            <div className={styles.label}>Reply</div>
            <div className={styles.bubble} style={{ background: "#f2f4f7", border: "1px solid var(--border)" }}>
              {text}
            </div>
          </div>
          <div>
            <div className={styles.label}>Extracted terms</div>
            <Extracted i={i} errors={preview.errors} />
          </div>
        </div>
      )}
      {i && termsIntent && (
        <div className={styles.form}>
          <label>
            Amount (£)
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setEdited(true);
              }}
            />
          </label>
          <label>
            Date
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setEdited(true);
              }}
            />
          </label>
          <div className={styles.buttonRow}>
            {edited && (
              <button className={`${styles.button} ${styles.buttonSecondary}`} onClick={() => interpret(text, true)}>
                Re-check terms
              </button>
            )}
          </div>
        </div>
      )}
      {i && (i.needsConfirmation || edited) && termsIntent && (
        <label className={styles.small} style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I confirm these terms match what {view.counterparty.name} said
        </label>
      )}
      <div className={styles.buttonRow}>
        <button className={styles.button} disabled={busy || !text.trim()} onClick={record}>
          Record reply
        </button>
        <span className={styles.sub}>Preset and typed replies go through the same server-side checks and event writer.</span>
      </div>
    </div>
  );
}

function CounterpartyPreview({ view }: { view: CaseView }) {
  const p = view.counterpartyPreview;
  return (
    <div className={styles.preview}>
      <span className={styles.previewTag}>What {p.viewer} sees · preview</span>
      <div className={styles.grid2}>
        <div>
          <div className={styles.label}>Your {p.document.type}</div>
          <div className={styles.valueSm}>
            {p.document.id} · {formatGBP(p.document.outstandingMinor)} outstanding
          </div>
          <div className={styles.sub}>
            {p.document.description} · due {formatDay(p.document.contractualDate)}
          </div>
        </div>
        <div>
          <div className={styles.label}>Request from {p.from}</div>
          <div className={styles.valueSm}>{p.request ? `${formatGBP(p.request.amountMinor)} on ${formatDay(p.request.effectiveDate)}` : "No request yet"}</div>
          <div className={styles.sub}>
            {p.status}
            {p.yourCutoff ? ` · ${p.yourCutoff}` : ""}
          </div>
        </div>
      </div>
      {p.counteroffer && <div className={styles.small}>Your counteroffer: {formatGBP(p.counteroffer.amountMinor)} on {formatDay(p.counteroffer.effectiveDate)}</div>}
      {p.agreed && (
        <div className={styles.small}>
          Agreed: {formatGBP(p.agreed.amountMinor)} on {formatDay(p.agreed.effectiveDate)}
        </div>
      )}
      <div className={styles.thread}>
        {p.messages.map((m, idx) => (
          <div key={idx} className={`${styles.msg} ${m.from === "you" ? styles.msgOwner : styles.msgCounterparty}`}>
            <div className={styles.msgMeta}>
              {m.from === "you" ? "You" : p.from} · {formatInstant(m.at)}
            </div>
            <div className={styles.bubble}>{m.text}</div>
          </div>
        ))}
      </div>
      <p className={styles.sub}>Not shared with {p.viewer}: your bank balance, payroll, other customers and suppliers, internal notes, cash target or terms-review history.</p>
    </div>
  );
}

function HistoryCard({ snapshot, counterpartyId }: { snapshot: NetworkSnapshot; counterpartyId: string }) {
  const entries = snapshot.history.entries.filter((e) => e.relationshipId === counterpartyId).slice().reverse();
  return (
    <div className={styles.card}>
      <div className={styles.label}>Terms review evidence</div>
      <ul className={styles.log} style={{ margin: "6px 0" }}>
        {snapshot.history.summaries.map((s) => (
          <li key={s.relationshipId}>
            <strong>{s.counterparty}</strong>: {s.extensionRequests} extension request{s.extensionRequests === 1 ? "" : "s"}
            {s.paymentBlockers ? `, ${s.paymentBlockers} payment blocker${s.paymentBlockers === 1 ? "" : "s"}` : ""}{" "}
            {s.repeat && <span className={tag("warn")}>Repeated · review terms</span>}
          </li>
        ))}
      </ul>
      {entries.length > 0 && (
        <ul className={styles.log}>
          {entries.map((e) => (
            <li key={e.id}>
              {formatDay(e.requestedOn)} · {e.sourceId} · {e.type === "extension_request" ? `asked +${e.extraDays ?? "?"} days` : "blocker"} · {e.reason}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.buttonRow} style={{ marginTop: 8 }}>
        <a className={styles.linkButton} href={`/network/api/history?relationship=${counterpartyId}`} target="_blank" rel="noreferrer">
          JSON
        </a>
        <a className={styles.linkButton} href="/network/api/history?format=csv">
          Export CSV
        </a>
      </div>
      <p className={styles.sub}>Read-only, keyed by the same caseId and sourceId as the deal events.</p>
    </div>
  );
}
