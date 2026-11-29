import { runCashflowAgent, type CashflowReport, type LiveAssessment, type PlanStep } from "./agents/cashflow";
import { asOfDate, caseRegistry, findSource, findSupplier, outstandingMinor, party, settledMinor, settlingLines, shortName } from "./book";
import { foldCases, type CaseState } from "./deals";
import type { Diagnosis } from "./diagnosis";
import { adviceDraft, askText, letter } from "./drafts";
import { NETWORK_CASE_IDS } from "./fixtures/friday-grocer";
import { buildForecast, slipHeadroom, type Forecast } from "./forecast";
import { formatGBP, type Pence } from "./money";
import { dayName, formatCountdown, formatDay, formatDeadline, formatInstant, formatLongDate, isAfter, londonDate, londonTime, relativeDay, type ISODate, type Instant } from "./time";
import type { BankLine, CashBook, DealEvent, DealStatus, Evidence, NegotiationKind, Terms } from "./types";

export interface ExplainRow {
  date?: ISODate;
  party?: string;
  ref?: string;
  amountMinor?: Pence;
  note: string;
}

export interface Explain {
  title: string;
  summary: string;
  rows: ExplainRow[];
  footnote?: string;
}

export interface Kpi {
  id: string;
  label: string;
  value: string;
  sub: string;
  tone: "neutral" | "good" | "warn" | "bad";
  explain: Explain;
}

export interface Alert {
  id: string;
  tone: "bad" | "warn" | "info" | "good";
  issuedAt: Instant;
  title: string;
  body: string;
  sources: ExplainRow[];
}

export interface EventDraft {
  caseId: string;
  sourceId: string;
  kind: NegotiationKind;
  status: DealStatus;
  amountMinor: Pence;
  effectiveDate: ISODate;
  evidence: string;
}

export interface Recommendation {
  id: string;
  agent: "Receivables" | "Payables" | "Cash flow";
  role: "primary" | "backup" | "live" | "advisory";
  title: string;
  /** Owner-facing one-liner, e.g. "Collect £1,800 from Riverside Café". */
  shortTitle: string;
  counterparty: string;
  sourceId: string;
  ask: string;
  amountMinor: Pence;
  actBy: Instant;
  actByLabel: string;
  countdown: string;
  reason: string;
  impact: { beforeMinor: Pence; afterMinor: Pence; date: ISODate; note: string };
  likelihood?: { pct: number; basis: string };
  consequences: string[];
  minimumToKeepBufferMinor?: Pence;
  roomToConcedeMinor?: Pence;
  evidence: Evidence[];
  caseId?: string;
  networkHref?: string;
  /** Event the owner records when the ask has been sent or a counteroffer is accepted. */
  primaryEvent?: EventDraft & { buttonLabel: string };
  secondaryEvent?: EventDraft & { buttonLabel: string };
  /** Message the owner can copy and send. */
  draft?: string;
  lastResort: boolean;
}

export interface CaseView {
  caseId: string;
  sourceId: string;
  kind: NegotiationKind;
  counterparty: string;
  description: string;
  status: CaseState["status"];
  proposed?: DealEvent;
  countered?: DealEvent;
  agreed?: DealEvent;
  settledMinor: Pence;
  outstandingMinor: Pence;
  history: DealEvent[];
  networkHref?: string;
  limits: { earliestDate: ISODate; latestDate: ISODate; maxAmountMinor: Pence };
  originalDate: ISODate | null;
  suggested?: { amountMinor: Pence; effectiveDate: ISODate };
}

export interface PreviewItem {
  id: string;
  label: string;
  /** "Collect Riverside early" / "Extend Cherwell payment" */
  toggleLabel: string;
  counterparty: string;
  sourceId: string;
  status: "proposed" | "countered" | "recommended";
  terms: Terms;
  defaultOn: boolean;
  deadline?: string;
  urgency?: "soon" | "later" | "passed";
  actBy?: Instant;
}

export interface AgreedItem {
  caseId: string;
  toggleLabel: string;
  counterparty: string;
  sourceId: string;
  amountMinor: Pence;
  effectiveDate: ISODate;
}

export interface ReceivableRow {
  id: string;
  kind: "invoice" | "card_settlement";
  counterparty: string;
  industry: string;
  project: string;
  description: string;
  amountMinor: Pence;
  paidMinor: Pence;
  outstandingMinor: Pence;
  dueDate?: ISODate;
  expectedDate: ISODate | null;
  expectedBasis: string;
  diagnosis?: Diagnosis;
  slip?: { headroomMinor: Pence; tightestDate: ISODate };
  movedNote?: string;
  bankLines: BankLine[];
}

export interface PayableRow {
  id: string;
  kind: string;
  counterparty: string;
  industry: string;
  project: string;
  description: string;
  amountMinor: Pence;
  outstandingMinor: Pence;
  dueDate: ISODate;
  scheduledDate: ISODate;
  status: string;
  notes: string[];
  movedNote?: string;
}

export interface AgentSummary {
  name: "Receivables" | "Payables" | "Cash flow";
  headline: string;
  points: { label: string; detail: string; tone?: "good" | "warn" | "bad" }[];
}

export interface Headline {
  tone: "bad" | "warn" | "good";
  text: string;
  /** text split around the amount so it can be emphasised: [before, amount, after] */
  parts: [string, string, string];
  /** e.g. "Projected close −£1,000 · Minimum buffer £2,000" */
  detail: string;
  closeMinor: Pence;
  gapMinor: Pence;
  minimumMinor: Pence;
  date: ISODate;
  bankMinor: Pence;
  closeExplain: Explain;
  bankExplain: Explain;
  sources: Explain;
}

export interface Move {
  id: string;
  title: string;
  deadline: string;
  /** soon = within 24 hours of the demo clock */
  urgency: "soon" | "later" | "passed";
  support: string;
  /** Short reason for follow-ups, e.g. "Missing PO". */
  tag?: string;
  rec: Recommendation;
}

export interface Notice {
  id: string;
  tone: Alert["tone"];
  text: string;
  sources: Explain;
}

export interface Briefing {
  book: CashBook;
  bankLines: BankLine[];
  now: Instant;
  nowLabel: string;
  asOf: Instant;
  hiddenEvents: { count: number; earliest?: Instant };
  events: DealEvent[];
  dateLine: string;
  headline: Headline;
  moves: Move[];
  movesSummary: string;
  followUps: Move[];
  notices: Notice[];
  kpis: Kpi[];
  alerts: Alert[];
  forecasts: { baseline: Forecast; agreed: Forecast; preview: Forecast; plan: Forecast };
  agreedTerms: Terms[];
  agreedItems: AgreedItem[];
  previewItems: PreviewItem[];
  recommendations: Recommendation[];
  cases: CaseView[];
  receivables: ReceivableRow[];
  payables: PayableRow[];
  agents: AgentSummary[];
  dealTotals: { proposedMinor: Pence; agreedMinor: Pence; settledMinor: Pence };
  /** Set by the server: whether recorded events survive restarts on this deployment. */
  storage?: { kind: "redis" | "file"; persistent: boolean };
  filters: { industries: string[]; projects: string[] };
}

export interface BriefingInput {
  book: CashBook;
  events: readonly DealEvent[];
  demoBankLines?: readonly BankLine[];
  now: Instant;
}

const networkHref = (caseId: string) =>
  (NETWORK_CASE_IDS as readonly string[]).includes(caseId) ? `/network?case=${encodeURIComponent(caseId)}` : undefined;

const money = (p: Pence) => formatGBP(p);
const possessive = (name: string) => `${name}\u2019s`;

/** Build the Friday briefing. Events recorded after the demo clock are not yet known. */
export function buildBriefing(input: BriefingInput): Briefing {
  const { book, now } = input;
  const bankLines = [...book.bankLines, ...(input.demoBankLines ?? [])];
  const visible = input.events.filter((e) => !isAfter(e.recordedAt, now));
  const hidden = input.events.filter((e) => isAfter(e.recordedAt, now));
  const cases = foldCases(book, visible, bankLines);
  const report = runCashflowAgent({ book, bankLines, now, cases });

  const recommendations = buildRecommendations(book, report, cases, now);
  const previewItems = buildPreviewItems(book, cases, report, now);
  const preview = buildForecast(book, {
    view: "preview",
    terms: [...agreedTermsOnly(cases), ...previewItems.filter((p) => p.defaultOn).map((p) => p.terms)],
    bankLines,
  });

  const caseViews = caseRegistry(book).map((def) => buildCaseView(book, cases.get(def.caseId)!, bankLines, report));
  const kpis = buildKpis(book, report, recommendations, now);
  const alerts = buildAlerts(book, report, cases, recommendations, now);
  const { moves, followUps } = buildMoves(book, report, recommendations, now);
  return {
    book,
    bankLines,
    now,
    nowLabel: formatInstant(now),
    asOf: book.asOf,
    hiddenEvents: { count: hidden.length, earliest: hidden.map((e) => e.recordedAt).sort()[0] },
    events: visible,
    dateLine: `${formatLongDate(londonDate(now))} · ${londonTime(now)}`,
    headline: buildHeadline(book, report, kpis, alerts),
    moves,
    movesSummary: summariseMoves(book, report, moves),
    followUps,
    notices: alerts
      .filter((a) => a.id !== "shortfall" && a.id !== "plan" && a.id !== "clear")
      .map((a) => ({ id: a.id, tone: a.tone, text: `${a.title}. ${a.body}`, sources: { title: a.title, summary: a.body, rows: a.sources } })),
    kpis,
    alerts,
    forecasts: { baseline: report.baseline, agreed: report.agreed, preview, plan: report.plan },
    agreedTerms: agreedTermsOnly(cases),
    agreedItems: [...cases.values()]
      .filter((c) => c.agreement)
      .map((c) => ({
        caseId: c.def.caseId,
        toggleLabel: actionLabel(book, c.def.kind, c.def.counterpartyId),
        counterparty: party(book, c.def.counterpartyId).name,
        sourceId: c.def.sourceId,
        amountMinor: c.agreement!.amountMinor,
        effectiveDate: c.agreement!.effectiveDate,
      })),
    previewItems,
    recommendations,
    cases: caseViews,
    receivables: buildReceivableRows(book, report, bankLines),
    payables: buildPayableRows(book, report, bankLines),
    agents: buildAgentSummaries(book, report),
    dealTotals: {
      proposedMinor: caseViews.reduce((t, c) => t + (c.status === "proposed" || c.status === "countered" ? (c.proposed?.amountMinor ?? 0) : 0), 0),
      agreedMinor: caseViews.reduce((t, c) => t + (c.agreed?.amountMinor ?? 0), 0),
      settledMinor: caseViews.reduce((t, c) => t + c.settledMinor, 0),
    },
    filters: {
      industries: [...new Set([...book.receivables, ...book.payables].map((x) => party(book, x.counterpartyId).industry))].sort(),
      projects: [...new Set([...book.receivables, ...book.payables].map((x) => x.project))].sort(),
    },
  };
}

function agreedTermsOnly(cases: Map<string, CaseState>): Terms[] {
  return [...cases.values()]
    .filter((c) => c.agreement)
    .map((c) => ({
      caseId: c.def.caseId,
      sourceId: c.def.sourceId,
      kind: c.def.kind,
      amountMinor: c.agreement!.amountMinor,
      effectiveDate: c.agreement!.effectiveDate,
      basis: "agreed" as const,
      label: `Agreed (${c.agreement!.eventId})`,
    }));
}

export function actionLabel(book: CashBook, kind: NegotiationKind, counterpartyId: string): string {
  return kind === "collection" ? `Collect ${shortName(book, counterpartyId)} early` : `Extend ${shortName(book, counterpartyId)} payment`;
}

function buildPreviewItems(book: CashBook, cases: Map<string, CaseState>, report: CashflowReport, now: Instant): PreviewItem[] {
  const live: PreviewItem[] = [...cases.values()]
    .filter((c) => c.inFlight)
    .map((c) => {
      const a = report.liveCases.find((x) => x.state === c);
      return {
      id: `live:${c.def.caseId}`,
      label: `${c.inFlight!.status === "countered" ? "Counteroffer" : "Proposal"}: ${c.def.sourceId} ${money(c.inFlight!.amountMinor)} on ${formatDay(c.inFlight!.effectiveDate)}`,
      toggleLabel: actionLabel(book, c.def.kind, c.def.counterpartyId),
      counterparty: party(book, c.def.counterpartyId).name,
      sourceId: c.def.sourceId,
      deadline: a?.actBy ? `Act by ${formatDeadline(a.actBy, now)}` : undefined,
      urgency: a?.actBy ? urgency(a.actBy, now) : undefined,
      actBy: a?.actBy,
      status: c.inFlight!.status as "proposed" | "countered",
      terms: {
        caseId: c.def.caseId,
        sourceId: c.def.sourceId,
        kind: c.def.kind,
        amountMinor: c.inFlight!.amountMinor,
        effectiveDate: c.inFlight!.effectiveDate,
        basis: "preview" as const,
        label: `${c.inFlight!.status} (${c.inFlight!.eventId})`,
      },
      defaultOn: true,
      };
    });
  const drafts: PreviewItem[] = report.steps.map((s) => ({
    id: `plan:${s.candidate.caseId}`,
    label: `Recommended: ${s.candidate.sourceId} ${money(s.amountMinor)} to ${formatDay(s.candidate.toDate)}`,
    toggleLabel: actionLabel(book, s.candidate.kind, s.candidate.counterpartyId),
    counterparty: s.candidate.counterpartyName,
    sourceId: s.candidate.sourceId,
    deadline: `Act by ${formatDeadline(s.candidate.actBy, now)}`,
    urgency: urgency(s.candidate.actBy, now),
    actBy: s.candidate.actBy,
    status: "recommended" as const,
    terms: { caseId: s.candidate.caseId, sourceId: s.candidate.sourceId, kind: s.candidate.kind, amountMinor: s.amountMinor, effectiveDate: s.candidate.toDate, basis: "plan" as const, label: `Recommended ask` },
    defaultOn: true,
  }));
  // Most urgent first: the order the owner should act in.
  return [...live, ...drafts].sort((a, b) => Date.parse(a.actBy ?? "9999-12-31") - Date.parse(b.actBy ?? "9999-12-31"));
}

function stepRecommendation(book: CashBook, s: PlanStep, now: Instant, assumes: PlanStep[] = []): Recommendation {
  const c = s.candidate;
  const isCollection = c.kind === "collection";
  const remaining = c.maxMinor - s.amountMinor;
  const title =
    (s.role === "backup" ? `Backup: ` : s.lastResort ? "Last resort: " : "") +
    (isCollection
      ? `Ask ${c.counterpartyName} for ${money(s.amountMinor)} of ${c.sourceId} by ${dayName(c.toDate)}`
      : `Ask ${c.counterpartyName} to move ${money(s.amountMinor)} of ${c.sourceId} from ${dayName(c.fromDate)} to ${formatDay(c.toDate)}`);
  const ask = isCollection
    ? c.route === "payment_run"
      ? `Include ${money(s.amountMinor)} in ${c.counterpartyName}'s ${dayName(c.toDate)} payment run.${remaining > 0 ? ` The remaining ${money(remaining)} stays on ${formatDay(c.fromDate)}.` : ""}`
      : `Send a payment link for ${money(s.amountMinor)} to land on ${formatDay(c.toDate)}.${remaining > 0 ? ` The remaining ${money(remaining)} stays on ${formatDay(c.fromDate)}.` : ""}`
    : `Pay ${money(s.amountMinor)} on ${formatDay(c.toDate)} instead of ${formatDay(c.fromDate)}.${s.costMinor ? ` Costs ${money(s.costMinor)}.` : ""}`;
  const today = asOfDate(book);
  const shortTitle = isCollection
    ? `Collect ${money(s.amountMinor)} from ${c.counterpartyName}`
    : `Move ${possessive(shortName(book, c.counterpartyId))} ${money(s.amountMinor)} payment to ${relativeDay(c.toDate, today)}`;
  const evidenceText = isCollection
    ? `Owner asked ${c.counterpartyName} to pay ${money(s.amountMinor)} of ${c.sourceId} on ${formatDay(c.toDate)}.`
    : `Owner asked ${c.counterpartyName} to take ${money(s.amountMinor)} of ${c.sourceId} on ${formatDay(c.toDate)}.`;
  return {
    id: `${s.role}:${c.caseId}`,
    agent: isCollection ? "Receivables" : "Payables",
    role: s.role,
    title,
    shortTitle,
    counterparty: c.counterpartyName,
    sourceId: c.sourceId,
    ask,
    amountMinor: s.amountMinor,
    actBy: c.actBy,
    actByLabel: c.actByLabel,
    countdown: formatCountdown(c.actBy, now),
    reason: s.role === "backup" ? `If ${s.backupFor === undefined ? "the main ask" : caseName(book, s.backupFor)} says no. ${c.reason}` : c.reason,
    impact: {
      beforeMinor: s.lowestBeforeMinor,
      afterMinor: s.lowestAfterMinor,
      date: s.lowestDateAfter,
      note:
        `Lowest day ${formatDay(s.lowestDateAfter)}` +
        (assumes.length
          ? `, assuming ${assumes.map((a) => `${a.candidate.counterpartyName} ${a.candidate.kind === "collection" ? "pays" : "moves"} ${a.candidate.sourceId}`).join(" and ")}`
          : ""),
    },
    likelihood: { pct: c.likelihoodPct, basis: c.likelihoodBasis },
    consequences: c.consequences,
    minimumToKeepBufferMinor: s.minimumToKeepBufferMinor,
    roomToConcedeMinor: s.roomToConcedeMinor,
    evidence: c.evidence,
    caseId: c.caseId,
    networkHref: networkHref(c.caseId),
    draft: letter(book, c.counterpartyName, askText(c, s.amountMinor)),
    primaryEvent: {
      buttonLabel: "Mark ask as sent",
      caseId: c.caseId,
      sourceId: c.sourceId,
      kind: c.kind,
      status: "proposed",
      amountMinor: s.amountMinor,
      effectiveDate: c.toDate,
      evidence: evidenceText,
    },
    lastResort: s.lastResort,
  };
}

function caseName(book: CashBook, caseId: string) {
  const def = caseRegistry(book).find((c) => c.caseId === caseId);
  return def ? party(book, def.counterpartyId).name : caseId;
}

function liveRecommendation(book: CashBook, a: LiveAssessment, now: Instant, next?: Recommendation): Recommendation | null {
  if (!a.feasible || !a.actBy) return null;
  const e = a.event;
  const name = party(book, a.state.def.counterpartyId).name;
  const asked = a.state.lastProposal?.amountMinor;
  const countered = e.status === "countered";
  const draft = (status: DealStatus, evidence: string): EventDraft => ({
    caseId: e.caseId,
    sourceId: e.sourceId,
    kind: e.kind,
    status,
    amountMinor: e.amountMinor,
    effectiveDate: e.effectiveDate,
    evidence,
  });
  return {
    id: `live:${e.caseId}`,
    agent: "Cash flow",
    role: "live",
    title: countered
      ? `Decide on ${name}'s counteroffer: ${money(e.amountMinor)} on ${formatDay(e.effectiveDate)}`
      : `Waiting for ${name}: ${money(e.amountMinor)} ${e.kind === "collection" ? "by" : "moved to"} ${formatDay(e.effectiveDate)}`,
    shortTitle: countered ? `Accept ${possessive(name)} ${money(e.amountMinor)} offer` : `Waiting for ${name}`,
    counterparty: name,
    sourceId: e.sourceId,
    ask: countered
      ? `${name} offered ${money(e.amountMinor)}${asked ? ` instead of the ${money(asked)} asked` : ""}: "${e.evidence}"`
      : `Proposal sent ${formatInstant(e.recordedAt)}. Record their reply here, or it arrives from the Network screen.`,
    amountMinor: e.amountMinor,
    actBy: a.actBy,
    actByLabel: a.actByLabel,
    countdown: formatCountdown(a.actBy, now),
    reason: countered
      ? `Accepting lifts the lowest balance from ${money(a.lowestWithoutMinor)} to ${money(a.lowestWithMinor)}.` +
        (a.remainingGapIfAcceptedMinor > 0
          ? ` That still leaves ${money(a.remainingGapIfAcceptedMinor)} below your buffer.${next ? ` Next: ${next.shortTitle}.` : ""}`
          : " That keeps you above your buffer.")
      : `${a.note} Estimated ${a.likelihoodPct}% chance: ${a.likelihoodBasis} (illustrative).`,
    impact: {
      beforeMinor: a.lowestWithoutMinor,
      afterMinor: a.lowestWithMinor,
      date: e.effectiveDate,
      note: `If ${countered ? "accepted" : "agreed"}; other open positions as they stand`,
    },
    likelihood: { pct: a.likelihoodPct, basis: a.likelihoodBasis },
    consequences: [],
    evidence: [{ label: countered ? "Counteroffer" : "Proposal", detail: `${e.eventId} at ${formatInstant(e.recordedAt)}: ${e.evidence}` }],
    caseId: e.caseId,
    networkHref: networkHref(e.caseId),
    draft: countered ? letter(book, name, `Thanks, ${money(e.amountMinor)} of ${e.sourceId} on ${formatDay(e.effectiveDate)} works for us.`) : undefined,
    primaryEvent: countered
      ? { ...draft("agreed", `Owner accepted ${name}'s counteroffer of ${money(e.amountMinor)} (${e.eventId}).`), buttonLabel: `Accept ${money(e.amountMinor)}` }
      : undefined,
    secondaryEvent: countered ? { ...draft("declined", `Owner declined ${name}'s counteroffer (${e.eventId}).`), buttonLabel: "Decline" } : undefined,
    lastResort: false,
  };
}

function diagnosisRecommendation(book: CashBook, d: Diagnosis, now: Instant): Recommendation | null {
  if (!d.action) return null;
  const shortTitle =
    d.action.kind === "send_document"
      ? `Send the ${d.primary === "missing_paperwork" && d.title.includes("delivery") ? "proof of delivery" : "PO"} to ${d.buyerName}`
      : d.action.kind === "resolve_dispute"
        ? `Resolve ${possessive(d.buyerName)} dispute`
        : d.action.kind === "review_terms"
          ? `Review ${possessive(shortName(book, d.buyerId))} terms before the next order`
          : `Ask ${d.buyerName} why ${d.sourceId} is late`;
  return {
    id: `advice:${d.sourceId}`,
    agent: "Receivables",
    role: "advisory",
    title: `${d.action.label}: ${d.buyerName} ${d.sourceId}`,
    shortTitle,
    counterparty: d.buyerName,
    sourceId: d.sourceId,
    ask: d.action.detail,
    amountMinor: 0,
    actBy: d.action.actBy,
    actByLabel: d.action.actByLabel,
    countdown: formatCountdown(d.action.actBy, now),
    reason: `${d.title}. ${d.explanation}`,
    impact: { beforeMinor: 0, afterMinor: 0, date: d.expectedDate ?? d.dueDate, note: d.action.impactNote },
    consequences: [],
    evidence: d.evidence,
    draft: adviceDraft(book, d),
    lastResort: false,
  };
}

function buildRecommendations(book: CashBook, report: CashflowReport, cases: Map<string, CaseState>, now: Instant): Recommendation[] {
  const steps = report.steps.map((s, i) => stepRecommendation(book, s, now, report.steps.slice(0, i)));
  const backups = report.backups.map((s) => stepRecommendation(book, s, now));
  const live = report.liveCases
    .map((a) => liveRecommendation(book, a, now, steps[0] ?? backups[0]))
    .filter((r): r is Recommendation => r !== null);
  const advice = report.receivables.diagnoses.map((d) => diagnosisRecommendation(book, d, now)).filter((r): r is Recommendation => r !== null);
  const all = [...live, ...steps, ...backups, ...advice];
  const delta = (r: Recommendation) => r.impact.afterMinor - r.impact.beforeMinor;
  const active = (r: Recommendation) => !isAfter(now, r.actBy);
  return all
    .filter(active)
    .sort((a, b) => Date.parse(a.actBy) - Date.parse(b.actBy) || delta(b) - delta(a))
    .concat(all.filter((r) => !active(r)));
}

function buildCaseView(book: CashBook, state: CaseState, bankLines: readonly BankLine[], report: CashflowReport): CaseView {
  const def = state.def;
  const source = findSource(book, def.sourceId)!;
  const name = party(book, def.counterpartyId).name;
  const today = asOfDate(book);
  const originalDate = source.side === "receivable" ? source.item.expectedDate : source.item.scheduledDate;
  const step = [...report.steps, ...report.backups].find((s) => s.candidate.caseId === def.caseId);
  const limits =
    source.side === "receivable"
      ? { earliestDate: today, latestDate: originalDate ?? today, maxAmountMinor: outstandingMinor(book, def.sourceId, bankLines) }
      : {
          earliestDate: source.item.scheduledDate,
          latestDate: source.item.negotiable?.latestDate ?? source.item.scheduledDate,
          maxAmountMinor: outstandingMinor(book, def.sourceId, bankLines),
        };
  return {
    caseId: def.caseId,
    sourceId: def.sourceId,
    kind: def.kind,
    counterparty: name,
    description: source.item.description,
    status: state.status,
    proposed: state.lastProposal,
    countered: state.lastCounter,
    agreed: state.agreement,
    settledMinor: state.settledSinceAsOfMinor,
    outstandingMinor: outstandingMinor(book, def.sourceId, bankLines),
    history: state.events,
    networkHref: networkHref(def.caseId),
    limits,
    originalDate,
    suggested: step ? { amountMinor: step.amountMinor, effectiveDate: step.candidate.toDate } : undefined,
  };
}

function linesOnDay(f: Forecast, date: ISODate): ExplainRow[] {
  const day = f.days.find((d) => d.date === date);
  if (!day) return [];
  return [
    { date, note: `Opening balance ${money(day.openingMinor)}` },
    ...day.lines.map((l) => ({
      date: l.date,
      party: l.counterpartyName,
      ref: l.sourceId,
      amountMinor: l.direction === "in" ? l.amountMinor : -l.amountMinor,
      note: `${l.description}${l.basis === "moved" ? ` (moved from ${l.originalDate ? formatDay(l.originalDate) : "later"})` : ""}${l.basis === "settled" ? " (bank)" : ""}`,
    })),
    { date, note: `Closing balance ${money(day.closingMinor)}` },
  ];
}

function buildKpis(book: CashBook, report: CashflowReport, recs: Recommendation[], now: Instant): Kpi[] {
  const agreed = report.agreed;
  const breach = agreed.firstBreach;
  const cashActions = recs.filter((r) => r.role !== "advisory" && !isAfter(now, r.actBy) && r.impact.afterMinor > r.impact.beforeMinor);
  const nextAction = cashActions[0] ?? recs.find((r) => !isAfter(now, r.actBy));
  const asked = report.steps.reduce((t, s) => t + s.amountMinor, 0);
  return [
    {
      id: "bank",
      label: "Bank balance",
      value: money(book.openingBalanceMinor),
      sub: `At ${formatInstant(book.asOf)} from the bank feed`,
      tone: "neutral",
      explain: {
        title: "Today's bank balance",
        summary: `One business current account. Agreements and promises never change this figure; only bank data does.`,
        rows: [
          { date: asOfDate(book), note: `Balance at ${formatInstant(book.asOf)}: ${money(book.openingBalanceMinor)}` },
          ...report.baseline.days
            .slice(0, 1)
            .flatMap((d) => d.lines)
            .map((l) => ({ date: l.date, party: l.counterpartyName, ref: l.sourceId, amountMinor: l.direction === "in" ? l.amountMinor : -l.amountMinor, note: `Still to clear today: ${l.description}` })),
        ],
        footnote: "Industry and project filters narrow the lists; the bank balance and forecast always cover the whole company.",
      },
    },
    {
      id: "buffer",
      label: "Minimum buffer",
      value: money(book.minimumBalanceMinor),
      sub: "Your lowest acceptable closing balance",
      tone: "neutral",
      explain: {
        title: "Minimum cash buffer",
        summary: `You asked to keep at least ${money(book.minimumBalanceMinor)} in the bank at the end of every day.`,
        rows: agreed.days.map((d) => ({ date: d.date, amountMinor: d.closingMinor, note: d.gapToBufferMinor ? `${money(d.gapToBufferMinor)} below the buffer` : "At or above the buffer" })),
      },
    },
    breach
      ? {
          id: "shortfall",
          label: "First shortfall",
          value: formatDay(breach.date),
          sub: `Closes at ${money(breach.closingMinor)} with agreed terms`,
          tone: breach.closingMinor < 0 ? "bad" : "warn",
          explain: { title: `What drives ${formatDay(breach.date)}`, summary: `Closing balance ${money(breach.closingMinor)}: ${money(breach.gapMinor)} below your buffer.`, rows: linesOnDay(agreed, breach.date) },
        }
      : {
          id: "shortfall",
          label: "First shortfall",
          value: "None",
          sub: `Lowest ${money(agreed.lowest.closingMinor)} on ${formatDay(agreed.lowest.date)}`,
          tone: "good",
          explain: { title: "No shortfall with agreed terms", summary: `Every day closes at or above ${money(book.minimumBalanceMinor)}.`, rows: linesOnDay(agreed, agreed.lowest.date) },
        },
    {
      id: "needed",
      label: "Amount needed",
      value: money(breach ? breach.gapMinor : 0),
      sub: breach ? `To bring ${formatDay(breach.date)} back to ${money(book.minimumBalanceMinor)}` : "Nothing to find",
      tone: breach ? "bad" : "good",
      explain: {
        title: "How much is needed",
        summary: breach
          ? `Gap to the buffer = ${money(book.minimumBalanceMinor)} − ${money(agreed.lowest.closingMinor)} = ${money(book.minimumBalanceMinor - agreed.lowest.closingMinor)}.` +
            (report.need && asked ? ` The plan asks for ${money(asked)} including a ${money(report.need.cushionMinor)} cushion.` : "")
          : "No gap with the agreed terms.",
        rows: [
          ...(report.need ? report.need.cushionEvidence.map((e) => ({ ref: e.sourceIds?.[0], note: e.detail })) : []),
          ...report.steps.map((s) => ({ date: s.candidate.toDate, party: s.candidate.counterpartyName, ref: s.candidate.sourceId, amountMinor: s.amountMinor, note: `Recommended ${s.candidate.kind === "collection" ? "collection" : "date change"}` })),
        ],
        footnote: "The cushion is an illustrative assumption about how much uncertain receipts could fall short.",
      },
    },
    {
      id: "actby",
      label: "Act by",
      value: nextAction ? formatInstant(nextAction.actBy) : "No deadlines",
      sub: nextAction ? `${formatCountdown(nextAction.actBy, now)}: ${nextAction.counterparty}` : "Nothing due",
      tone: nextAction && cashActions.length ? "warn" : "neutral",
      explain: {
        title: "Deadlines",
        summary: "Each deadline comes from a buyer's payment run, a supplier's response deadline or the latest collection time.",
        rows: recs.map((r) => ({ party: r.counterparty, ref: r.sourceId, note: `${formatInstant(r.actBy)} (${r.countdown}): ${r.actByLabel}` })),
      },
    },
  ];
}

/** Recommended steps come before backups; within each, the earliest deadline first. */
function nextFeasible(recs: Recommendation[], now: Instant, excludeCaseId?: string): Recommendation | undefined {
  const open = recs.filter((r) => r.caseId !== excludeCaseId && !isAfter(now, r.actBy));
  return open.find((r) => r.role === "primary") ?? open.find((r) => r.role === "backup");
}

function buildAlerts(book: CashBook, report: CashflowReport, cases: Map<string, CaseState>, recs: Recommendation[], now: Instant): Alert[] {
  const alerts: Alert[] = [];
  const agreed = report.agreed;
  const nextCash = recs.find((r) => r.role !== "advisory" && !isAfter(now, r.actBy) && r.impact.afterMinor > r.impact.beforeMinor);
  if (agreed.firstBreach) {
    const b = agreed.firstBreach;
    alerts.push({
      id: "shortfall",
      tone: b.closingMinor < 0 ? "bad" : "warn",
      issuedAt: now,
      title: `Shortfall on ${formatDay(b.date)}: closes at ${money(b.closingMinor)}, ${money(b.gapMinor)} below your ${money(book.minimumBalanceMinor)} buffer`,
      body:
        `Lowest projected balance ${money(agreed.lowest.closingMinor)} on ${formatDay(agreed.lowest.date)} with the terms agreed so far.` +
        (nextCash ? ` Latest useful action: ${formatInstant(nextCash.actBy)} (${nextCash.actByLabel}).` : " No action left that lands in time."),
      sources: [{ note: `Bank balance ${money(book.openingBalanceMinor)} at ${formatInstant(book.asOf)}` }, ...linesOnDay(agreed, b.date)],
    });
  }
  if (report.need && report.steps.length + report.liveCases.length > 0) {
    const covered = report.plan.lowest.closingMinor >= book.minimumBalanceMinor;
    alerts.push({
      id: "plan",
      tone: covered ? "info" : "warn",
      issuedAt: now,
      title: covered
        ? `If the open asks are agreed, the lowest balance is ${money(report.plan.lowest.closingMinor)} on ${formatDay(report.plan.lowest.date)}`
        : `Even with the open asks, ${formatDay(report.plan.lowest.date)} is ${money(report.remainingGapMinor)} short`,
      body: `Next Friday closes at ${money(report.plan.finalClosingMinor)}. Forecast runs to ${formatDay(report.plan.endDate)}${report.plan.extended ? ` (extended: ${report.plan.extended.reason})` : ""}.`,
      sources: [...report.steps, ...report.backups].map((s) => ({ date: s.candidate.toDate, party: s.candidate.counterpartyName, ref: s.candidate.sourceId, amountMinor: s.amountMinor, note: s.role === "backup" ? "Backup" : "Recommended" })),
    });
  }
  for (const state of cases.values()) {
    const asked = state.lastProposal?.amountMinor;
    const reply = state.status === "countered" ? state.lastCounter : state.agreement;
    if (!asked || !reply || reply.amountMinor >= asked || reply.recordedAt < state.lastProposal!.recordedAt) continue;
    const a = report.liveCases.find((x) => x.state === state);
    const gap = a ? a.remainingGapIfAcceptedMinor : report.remainingGapMinor > 0 ? report.remainingGapMinor : Math.max(0, book.minimumBalanceMinor - (report.base.lowest.closingMinor));
    const name = party(book, state.def.counterpartyId).name;
    const next = nextFeasible(recs, now, state.def.caseId);
    alerts.push({
      id: `partial:${state.def.caseId}`,
      tone: gap > 0 ? "warn" : "info",
      issuedAt: now,
      title: `${name} ${state.status === "countered" ? "offered" : "agreed"} ${money(reply.amountMinor)} of the ${money(asked)} asked${gap > 0 ? `: ${money(gap)} still to find` : ""}`,
      body:
        `${state.status === "countered" ? "If you accept, the" : "The"} lowest balance is ${money(book.minimumBalanceMinor - gap)}${gap > 0 ? `, ${money(gap)} below your buffer` : ""}.` +
        (next ? ` Next feasible action: ${next.shortTitle}${next.minimumToKeepBufferMinor ? ` (at least ${money(next.minimumToKeepBufferMinor)})` : ""}, act by ${formatDeadline(next.actBy, now)}.` : ""),
      sources: [{ ref: reply.sourceId, note: `${reply.eventId} at ${formatInstant(reply.recordedAt)}: "${reply.evidence}"` }],
    });
  }
  for (const missed of report.receivables.missedRoutes) {
    const state = cases.get(missed.caseId);
    if (state?.agreement && !isAfter(state.agreement.recordedAt, missed.closedAt)) continue;
    const replacement = recs.find((r) => r.caseId === missed.caseId && !isAfter(now, r.actBy));
    alerts.push({
      id: `missed:${missed.caseId}`,
      tone: "warn",
      issuedAt: now,
      title: `${missed.label} without an agreement`,
      body:
        (missed.nextRun
          ? `Their next run is ${formatDay(missed.nextRun.date)} (closes ${formatInstant(missed.nextRun.cutoff)}), too late for ${report.need ? formatDay(report.need.date) : "the shortfall"}. `
          : "") + (replacement ? `Next viable action: ${replacement.shortTitle}${replacement.ask.includes("payment link") ? " by payment link" : ""}, act by ${formatDeadline(replacement.actBy, now)}.` : "No other route lands in time."),
      sources: [{ ref: missed.sourceId, note: missed.label }],
    });
  }
  for (const state of cases.values()) {
    if (state.status !== "declined") continue;
    const next = nextFeasible(recs, now, state.def.caseId);
    alerts.push({
      id: `declined:${state.def.caseId}`,
      tone: "warn",
      issuedAt: now,
      title: `${party(book, state.def.counterpartyId).name} declined`,
      body: next ? `Next feasible action: ${next.shortTitle}, act by ${formatDeadline(next.actBy, now)}.` : "No other action lands in time.",
      sources: [{ ref: state.def.sourceId, note: `${state.latest!.eventId}: "${state.latest!.evidence}"` }],
    });
  }
  if (!agreed.firstBreach) {
    alerts.push({
      id: "clear",
      tone: "good",
      issuedAt: now,
      title: `No shortfall: lowest balance ${money(agreed.lowest.closingMinor)} on ${formatDay(agreed.lowest.date)} with agreed terms`,
      body: `Next Friday closes at ${money(agreed.finalClosingMinor)}.`,
      sources: [],
    });
  }
  return alerts;
}

function buildReceivableRows(book: CashBook, report: CashflowReport, bankLines: readonly BankLine[]): ReceivableRow[] {
  const agreed = report.agreed;
  return book.receivables.map((r) => {
    const who = party(book, r.counterpartyId);
    const expectedLine = agreed.days.flatMap((d) => d.lines).find((l) => l.sourceId === r.id && l.basis === "expected");
    const moved = agreed.days.flatMap((d) => d.lines).filter((l) => l.sourceId === r.id && l.basis === "moved");
    return {
      id: r.id,
      kind: r.kind,
      counterparty: who.name,
      industry: who.industry,
      project: r.project,
      description: r.description,
      amountMinor: r.amountMinor,
      paidMinor: settledMinor(book, r.id, bankLines),
      outstandingMinor: outstandingMinor(book, r.id, bankLines),
      dueDate: r.dueDate,
      expectedDate: r.expectedDate,
      expectedBasis: r.expectedBasis,
      diagnosis: report.receivables.diagnoses.find((d) => d.sourceId === r.id),
      slip: expectedLine ? slipHeadroom(agreed, expectedLine) : undefined,
      movedNote: moved.length ? moved.map((l) => `${money(l.amountMinor)} agreed for ${formatDay(l.date)}`).join("; ") : undefined,
      bankLines: settlingLines(book, r.id, bankLines),
    };
  });
}

function buildPayableRows(book: CashBook, report: CashflowReport, bankLines: readonly BankLine[]): PayableRow[] {
  const agreed = report.agreed;
  return book.payables.map((p) => {
    const who = party(book, p.counterpartyId);
    const supplier = findSupplier(book, p.counterpartyId);
    const option = report.payables.options.find((o) => o.sourceId === p.id);
    const fixed = report.payables.fixed.find((f) => f.sourceId === p.id);
    const moved = agreed.days.flatMap((d) => d.lines).filter((l) => l.sourceId === p.id && l.basis === "moved");
    const notes = [
      p.firm ? (p.firmReason ?? "Firm commitment") : null,
      supplier?.critical ? `Critical supplier: ${supplier.criticalReason}` : null,
      p.shipmentDependency ? `Shipment dependency: ${p.shipmentDependency.description}` : null,
      p.negotiable ? `Can move to ${formatDay(p.negotiable.latestDate)} at the latest${p.negotiable.lateFeeBps ? `, ${p.negotiable.lateFeeBps / 100}% late fee` : ", no fee"}` : null,
      p.promptPaymentDiscount ? p.promptPaymentDiscount.note : null,
      supplier?.note ?? null,
    ].filter((n): n is string => Boolean(n));
    return {
      id: p.id,
      kind: p.kind,
      counterparty: who.name,
      industry: who.industry,
      project: p.project,
      description: p.description,
      amountMinor: p.amountMinor,
      outstandingMinor: outstandingMinor(book, p.id, bankLines),
      dueDate: p.dueDate,
      scheduledDate: p.scheduledDate,
      status: moved.length ? "Moved by agreement" : option ? (option.severity === "none" ? "Can move at no cost" : "Could move, with consequences") : fixed ? "Must be paid on time" : "Scheduled",
      notes,
      movedNote: moved.length ? moved.map((l) => `${money(l.amountMinor)} agreed for ${formatDay(l.date)}`).join("; ") : undefined,
    };
  });
}

function buildAgentSummaries(book: CashBook, report: CashflowReport): AgentSummary[] {
  const r = report.receivables;
  const p = report.payables;
  const need = report.need;
  const collections = [...report.steps, ...report.backups].filter((s) => s.candidate.kind === "collection");
  const extensions = [...report.steps, ...report.backups].filter((s) => s.candidate.kind === "supplier_extension");
  return [
    {
      name: "Receivables",
      headline: collections.length
        ? `Chase ${collections.map((s) => `${s.candidate.counterpartyName} for ${money(s.amountMinor)}${s.role === "backup" ? " (backup)" : ""}`).join(", ")}`
        : need
          ? "No customer can pay in time without a new ask"
          : "No early collections needed",
      points: [
        ...collections.map((s) => ({ label: `${s.candidate.counterpartyName} ${s.candidate.sourceId}`, detail: `${money(s.amountMinor)} by ${formatDay(s.candidate.toDate)} via ${s.candidate.kind === "collection" && s.candidate.route === "payment_run" ? "payment run" : "payment link"}; act by ${formatInstant(s.candidate.actBy)}. ${s.candidate.reason}`, tone: "good" as const })),
        ...r.notChased.map((n) => ({ label: `Not chased: ${n.counterpartyName} ${n.sourceId}`, detail: n.reason })),
        ...r.diagnoses.filter((d) => d.primary !== "on_time").map((d) => ({ label: `Why is ${d.sourceId} late? ${d.title}`, detail: d.action ? `${d.action.label} by ${formatInstant(d.action.actBy)}. ${d.action.impactNote}` : d.explanation, tone: "warn" as const })),
      ],
    },
    {
      name: "Payables",
      headline: extensions.length
        ? `Move ${extensions.map((s) => `${s.candidate.sourceId} to ${formatDay(s.candidate.toDate)}${s.role === "backup" ? " (backup)" : ""}`).join(", ")}`
        : need
          ? "No payment can move without harm"
          : "Nothing needs to move",
      points: [
        ...p.options.map((o) => ({ label: `${o.counterpartyName} ${o.sourceId} ${money(o.maxMinor)}`, detail: `${formatDay(o.fromDate)} → ${formatDay(o.toDate)}; ${o.consequences.join("; ")}; agree by ${formatInstant(o.actBy)}.`, tone: o.severity === "none" ? ("good" as const) : ("bad" as const) })),
        ...p.fixed.map((f) => ({ label: `Keep: ${f.counterpartyName} ${f.sourceId} ${money(f.amountMinor)}`, detail: `${formatDay(f.date)}: ${f.reason}.` })),
        ...p.discounts.map((d) => ({ label: `Discount: ${d.counterpartyName} ${d.sourceId}`, detail: `${money(d.savingMinor)} saved. ${d.note}` })),
      ],
    },
    {
      name: "Cash flow",
      headline: need
        ? `${formatDay(need.date)} is ${money(need.gapMinor)} short; the plan reaches ${money(report.plan.lowest.closingMinor)}`
        : `No shortfall: lowest ${money(report.base.lowest.closingMinor)} on ${formatDay(report.base.lowest.date)}`,
      points: [
        { label: "Baseline", detail: `Lowest ${money(report.baseline.lowest.closingMinor)} on ${formatDay(report.baseline.lowest.date)}; next Friday ${money(report.baseline.finalClosingMinor)}.` },
        { label: "Agreed terms", detail: `Lowest ${money(report.agreed.lowest.closingMinor)} on ${formatDay(report.agreed.lowest.date)}; next Friday ${money(report.agreed.finalClosingMinor)}.` },
        ...(need
          ? [
              { label: "Target", detail: `Buffer ${money(book.minimumBalanceMinor)} + cushion ${money(need.cushionMinor)}; money must land by ${formatDay(need.landBy)} so it's in before ${dayName(need.date)}'s payments.` },
              ...report.steps.map((s, i) => ({ label: `Step ${i + 1}: ${s.candidate.counterpartyName}`, detail: `${money(s.amountMinor)} → lowest ${money(s.lowestBeforeMinor)} to ${money(s.lowestAfterMinor)}${s.costMinor ? `; costs ${money(s.costMinor)}` : ""}.`, tone: "good" as const })),
              { label: "Plan result", detail: `Lowest ${money(report.plan.lowest.closingMinor)} on ${formatDay(report.plan.lowest.date)}; next Friday ${money(report.plan.finalClosingMinor)}${report.remainingGapMinor ? `; ${money(report.remainingGapMinor)} still short` : ""}.`, tone: report.remainingGapMinor ? ("bad" as const) : ("good" as const) },
            ]
          : []),
        ...report.liveCases.map((a) => ({ label: `Live: ${party(book, a.state.def.counterpartyId).name}`, detail: `${a.event.status} ${money(a.event.amountMinor)} for ${formatDay(a.event.effectiveDate)}: ${a.feasible ? `${a.likelihoodPct}% (${a.likelihoodBasis})` : "can no longer land in time"}.` })),
      ],
    },
  ];
}



function buildHeadline(book: CashBook, report: CashflowReport, kpis: Kpi[], alerts: Alert[]): Headline {
  const f = report.agreed;
  const breach = f.firstBreach;
  const today = asOfDate(book);
  const date = breach ? f.lowest.date : f.lowest.date;
  const close = f.lowest.closingMinor;
  const gap = Math.max(0, book.minimumBalanceMinor - close);
  const day = relativeDay(date, today);
  const shortfall = alerts.find((a) => a.id === "shortfall");
  return {
    tone: !breach ? "good" : close < 0 ? "bad" : "warn",
    text: breach ? `${possessive(day)} cash is ${money(gap)} below your buffer.` : `Cash stays above your buffer all week.`,
    parts: breach ? [`${possessive(day)} cash is `, money(gap), " below your buffer."] : ["Cash stays above your buffer all week.", "", ""],
    detail: breach
      ? `Projected close ${money(close)} \u00b7 Minimum buffer ${money(book.minimumBalanceMinor)}`
      : `Lowest close ${money(close)} on ${day} \u00b7 Minimum buffer ${money(book.minimumBalanceMinor)}`,
    closeMinor: close,
    gapMinor: gap,
    minimumMinor: book.minimumBalanceMinor,
    date,
    bankMinor: book.openingBalanceMinor,
    closeExplain: { title: `What drives ${formatDay(date)}`, summary: `Projected close ${money(close)} with the terms agreed so far${gap ? `: ${money(gap)} below your buffer` : ""}.`, rows: linesOnDay(f, date) },
    bankExplain: kpis.find((k) => k.id === "bank")!.explain,
    sources: shortfall
      ? { title: shortfall.title, summary: shortfall.body, rows: shortfall.sources }
      : { title: "Lowest day", summary: `Lowest close ${money(close)} on ${formatDay(date)}.`, rows: linesOnDay(f, date) },
  };
}

const FOLLOW_UP_TAG: Record<string, string> = {
  missing_paperwork: "Missing PO",
  dispute: "Disputed",
  repeat_late_payment: "Repeat extensions",
  payment_run_timing: "Payment-run timing",
  unknown: "Reason unknown",
};

function urgency(actBy: Instant, now: Instant): Move["urgency"] {
  const ms = Date.parse(actBy) - Date.parse(now);
  return ms < 0 ? "passed" : ms <= 24 * 3_600_000 ? "soon" : "later";
}

function buildMoves(book: CashBook, report: CashflowReport, recs: Recommendation[], now: Instant): { moves: Move[]; followUps: Move[] } {
  const today = asOfDate(book);
  const steps = new Map([...report.steps, ...report.backups].map((s) => [`${s.role}:${s.candidate.caseId}`, s]));
  const diagnoses = new Map(report.receivables.diagnoses.map((d) => [d.sourceId, d]));
  const moves: Move[] = [];
  const followUps: Move[] = [];
  for (const rec of recs) {
    const base = { id: rec.id, deadline: `Act by ${formatDeadline(rec.actBy, now)}`, urgency: urgency(rec.actBy, now), rec };
    const step = steps.get(rec.id);
    if (step && rec.role === "primary") {
      const c = step.candidate;
      const remaining = c.maxMinor - step.amountMinor;
      moves.push({
        ...base,
        title: rec.shortTitle,
        support:
          c.kind === "collection"
            ? (c.route === "payment_run"
                ? `Ask them to add it to ${possessive(dayName(c.toDate))} payment run.`
                : `Send a payment link so it lands ${relativeDay(c.toDate, today)}.`) +
              (remaining > 0 ? ` The other ${money(remaining)} still arrives ${relativeDay(c.fromDate, today)}.` : "")
            : `Pay on ${formatDay(c.toDate)} instead of ${dayName(c.fromDate)}. ${c.severity === "none" ? "No fee and no supply risk." : c.consequences.slice(0, 2).join("; ") + "."}`,
      });
    } else if (rec.role === "live") {
      const countered = rec.primaryEvent?.status === "agreed";
      moves.push({
        ...base,
        title: rec.shortTitle,
        support: countered
          ? rec.reason
          : `${money(rec.amountMinor)} for ${rec.sourceId} asked; record their reply when it comes in.`,
      });
    } else if (step && rec.role === "backup") {
      const c = step.candidate;
      followUps.push({
        ...base,
        tag: "Backup",
        title: rec.shortTitle,
        support: `Only if ${step.backupFor ? caseName(book, step.backupFor) : "the main ask"} says no.${step.lastResort ? ` Last resort: ${c.consequences[0]}.` : ""}`,
      });
    } else if (rec.role === "advisory") {
      const d = diagnoses.get(rec.sourceId);
      followUps.push({ ...base, tag: d ? FOLLOW_UP_TAG[d.primary] : undefined, title: rec.shortTitle, support: d?.action?.impactNote ?? rec.impact.note });
    }
  }
  return { moves, followUps };
}

function summariseMoves(book: CashBook, report: CashflowReport, moves: Move[]): string {
  if (!report.need) return moves.length ? "Open negotiations" : "Nothing needs to move this week.";
  const day = relativeDay(report.plan.lowest.date, asOfDate(book));
  const covered = report.plan.lowest.closingMinor >= book.minimumBalanceMinor;
  const [lead, lift, leave] = moves.length === 1 ? ["This", "lifts", "leaves"] : [moves.length === 2 ? "Together these two" : "Together these", "lift", "leave"];
  return covered
    ? `${lead} ${lift} ${day} to ${money(report.plan.lowest.closingMinor)}, above your buffer.`
    : `${lead} still ${leave} ${day} ${money(report.remainingGapMinor)} short.`;
}
