import { routeForDate } from "../actBy";
import { asOfDate, findBuyer, findSupplier, likelihoodPct } from "../book";
import { agreedTerms, previewTerms, termsFromEvent, type CaseState } from "../deals";
import { buildForecast, type Forecast } from "../forecast";
import { applyBps, formatGBP, roundUpTo, type Pence } from "../money";
import { formatDay, formatInstant, isBefore, maxDate, previousWorkingDay, type ISODate, type Instant } from "../time";
import type { DealEvent, Evidence, Terms } from "../types";
import { cutoffInstant } from "../actBy";
import { runPayablesAgent, type PayablesReport } from "./payables";
import { runReceivablesAgent, type ReceivablesReport } from "./receivables";
import type { Candidate, PlanningContext, Severity } from "./types";

export interface PlanStep {
  role: "primary" | "backup";
  candidate: Candidate;
  amountMinor: Pence;
  costMinor: Pence;
  lowestBeforeMinor: Pence;
  lowestAfterMinor: Pence;
  lowestDateAfter: ISODate;
  /** Collections: smallest amount that still keeps the buffer, and how much can be conceded. */
  minimumToKeepBufferMinor?: Pence;
  roomToConcedeMinor?: Pence;
  lastResort: boolean;
  backupFor?: string;
}

export interface LiveAssessment {
  state: CaseState;
  event: DealEvent;
  feasible: boolean;
  actBy?: Instant;
  actByLabel: string;
  likelihoodPct: number;
  likelihoodBasis: string;
  lowestWithMinor: Pence;
  lowestWithoutMinor: Pence;
  /** For counteroffers: what is still missing to the buffer if it is accepted as is. */
  remainingGapIfAcceptedMinor: Pence;
  note: string;
}

export interface Need {
  date: ISODate;
  landBy: ISODate;
  lowestMinor: Pence;
  gapMinor: Pence;
  cushionMinor: Pence;
  targetMinor: Pence;
  cushionEvidence: Evidence[];
}

export interface CashflowReport {
  baseline: Forecast;
  agreed: Forecast;
  /** Agreed terms plus live proposals and counteroffers. */
  live: Forecast;
  /** Planning base (agreed + feasible live positions) plus the recommended steps. */
  plan: Forecast;
  base: Forecast;
  need: Need | null;
  steps: PlanStep[];
  backups: PlanStep[];
  liveCases: LiveAssessment[];
  remainingGapMinor: Pence;
  receivables: ReceivablesReport;
  payables: PayablesReport;
}

const SEVERITY_RANK: Record<Severity, number> = { none: 0, low: 1, high: 2 };
/** Moving our own payment with a willing supplier is preferred to asking customers for early money. */
const KIND_RANK = { supplier_extension: 0, collection: 1 } as const;

export function rankCandidates(candidates: readonly Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      b.likelihoodPct - a.likelihoodPct ||
      Date.parse(a.actBy) - Date.parse(b.actBy),
  );
}

export function candidateTerms(c: Candidate, amountMinor: Pence, basis: Terms["basis"] = "plan"): Terms {
  return { caseId: c.caseId, sourceId: c.sourceId, kind: c.kind, amountMinor, effectiveDate: c.toDate, basis, label: `Recommended: ${c.counterpartyName}` };
}

function feeFor(c: Candidate, amount: Pence) {
  return c.kind === "supplier_extension" ? applyBps(amount, c.lateFeeBps) : 0;
}

/**
 * Cash-flow agent: simulates the books with agreed terms and live negotiations, finds the first
 * day below the owner's minimum, and picks the action or combination that covers the gap by then.
 */
export function runCashflowAgent(ctx: PlanningContext): CashflowReport {
  const { book, bankLines, cases } = ctx;
  const forecast = (view: Forecast["view"], terms: readonly Terms[]) => buildForecast(book, { view, terms, bankLines });
  const lowestOf = (terms: readonly Terms[]) => forecast("plan", terms).lowest.closingMinor;

  const agreedT = agreedTerms(cases);
  const baseline = forecast("baseline", []);
  const agreed = forecast("agreed", agreedT);
  const live = forecast("preview", previewTerms(cases));

  // Live positions only count towards the plan while they can still land on time.
  const assessments = [...cases.values()].filter((s) => s.inFlight).map((s) => assessLive(ctx, s));
  const termsFor = (state: CaseState, includeLive: boolean): Terms[] => {
    const a = assessments.find((x) => x.state === state);
    if (includeLive && state.inFlight && a?.feasible) return [termsFromEvent(state.inFlight, "preview", `${state.inFlight.status} (${state.inFlight.eventId})`)];
    return state.agreement ? [termsFromEvent(state.agreement, "agreed", `Agreed (${state.agreement.eventId})`)] : [];
  };
  const baseTerms = [...cases.values()].flatMap((s) => termsFor(s, true));
  const base = forecast("plan", baseTerms);
  for (const a of assessments) {
    const others = [...cases.values()].filter((s) => s !== a.state).flatMap((s) => termsFor(s, true));
    a.lowestWithMinor = lowestOf([...others, ...termsFor(a.state, true)]);
    a.lowestWithoutMinor = lowestOf([...others, ...termsFor(a.state, false)]);
    const withTerms = [...others, termsFromEvent(a.event, "preview", a.event.eventId)];
    a.remainingGapIfAcceptedMinor = Math.max(0, book.minimumBalanceMinor - lowestOf(withTerms));
  }

  let need: Need | null = null;
  if (base.firstBreach) {
    const date = base.firstBreach.date;
    const uncertain = base.days
      .filter((d) => d.date <= date)
      .flatMap((d) => d.lines)
      .flatMap((l) => {
        const r = book.receivables.find((x) => x.id === l.sourceId);
        return l.basis === "expected" && r?.card?.varianceBps ? [{ line: l, bps: r.card.varianceBps }] : [];
      });
    const cushion = uncertain.reduce((t, u) => t + applyBps(u.line.amountMinor, u.bps), 0);
    need = {
      date,
      landBy: maxDate(asOfDate(book), previousWorkingDay(date)),
      lowestMinor: base.lowest.closingMinor,
      gapMinor: book.minimumBalanceMinor - base.lowest.closingMinor,
      cushionMinor: cushion,
      targetMinor: book.minimumBalanceMinor + cushion,
      cushionEvidence: uncertain.map((u) => ({
        label: "Uncertain receipt before the shortfall",
        detail: `${u.line.description} ${formatGBP(u.line.amountMinor)} on ${formatDay(u.line.date)} can vary by ±${u.bps / 100}% (illustrative): cushion ${formatGBP(applyBps(u.line.amountMinor, u.bps))}`,
        sourceIds: [u.line.sourceId],
      })),
    };
  }

  const receivables = runReceivablesAgent(ctx, need?.date ?? null);
  const payables = runPayablesAgent(ctx, need?.date ?? null);
  const busy = (caseId: string) => (cases.get(caseId)?.events.length ?? 0) > 0;
  const candidates = rankCandidates(
    [...payables.options, ...receivables.options].filter((c) => c.open && cases.has(c.caseId) && !busy(c.caseId)),
  );
  const size = (c: Candidate, shortBy: Pence) =>
    c.kind === "supplier_extension" && c.severity === "none" ? c.maxMinor : Math.min(c.maxMinor, roundUpTo(shortBy, book.policy.askStepMinor));

  const steps: PlanStep[] = [];
  let terms = baseTerms;
  let current = base;
  if (need) {
    for (const lastResort of [false, true]) {
      const target = lastResort ? book.minimumBalanceMinor : need.targetMinor;
      for (const c of candidates) {
        if ((c.severity === "high") !== lastResort || steps.some((s) => s.candidate.caseId === c.caseId)) continue;
        if (current.lowest.closingMinor >= target) break;
        const amount = size(c, target - current.lowest.closingMinor);
        const next = forecast("plan", [...terms, candidateTerms(c, amount)]);
        if (next.lowest.closingMinor <= current.lowest.closingMinor) continue;
        steps.push(makeStep("primary", c, amount, current, next, lastResort));
        terms = [...terms, candidateTerms(c, amount)];
        current = next;
      }
    }
  }
  // Smallest collection that still keeps the buffer, given everything else in the plan.
  for (const s of steps) {
    if (s.candidate.kind !== "collection") continue;
    const others = terms.filter((t) => t.caseId !== s.candidate.caseId);
    const without = lowestOf(others);
    const minimum = Math.min(s.amountMinor, Math.max(0, book.minimumBalanceMinor - without));
    if (lowestOf([...others, candidateTerms(s.candidate, minimum)]) >= book.minimumBalanceMinor) {
      s.minimumToKeepBufferMinor = minimum;
      s.roomToConcedeMinor = s.amountMinor - minimum;
    }
  }

  // Backups for anything that is not likely to be agreed.
  const backups: PlanStep[] = [];
  if (need) {
    const used = new Set(steps.map((s) => s.candidate.caseId));
    const shaky = [
      ...steps.filter((s) => s.candidate.likelihoodPct < book.policy.likelyThresholdPct).map((s) => s.candidate.caseId),
      ...assessments.filter((a) => a.event.kind === "collection" && (!a.feasible || a.likelihoodPct < book.policy.likelyThresholdPct)).map((a) => a.state.def.caseId),
    ];
    for (const caseId of shaky) {
      const without = terms.filter((t) => t.caseId !== caseId);
      const fallbackBase = forecast("plan", without);
      if (fallbackBase.lowest.closingMinor >= book.minimumBalanceMinor) continue;
      const alt = candidates.find((c) => !used.has(c.caseId));
      if (!alt) continue;
      const amount = size(alt, need.targetMinor - fallbackBase.lowest.closingMinor);
      const next = forecast("plan", [...without, candidateTerms(alt, amount)]);
      backups.push({ ...makeStep("backup", alt, amount, fallbackBase, next, alt.severity === "high"), backupFor: caseId });
      used.add(alt.caseId);
    }
  }

  return {
    baseline,
    agreed,
    live,
    plan: current,
    base,
    need,
    steps,
    backups,
    liveCases: assessments,
    remainingGapMinor: Math.max(0, book.minimumBalanceMinor - current.lowest.closingMinor),
    receivables,
    payables,
  };
}

function makeStep(role: PlanStep["role"], c: Candidate, amount: Pence, before: Forecast, after: Forecast, lastResort: boolean): PlanStep {
  return {
    role,
    candidate: c,
    amountMinor: amount,
    costMinor: feeFor(c, amount),
    lowestBeforeMinor: before.lowest.closingMinor,
    lowestAfterMinor: after.lowest.closingMinor,
    lowestDateAfter: after.lowest.date,
    lastResort,
  };
}

/** Can a live proposal or counteroffer still land on its date, judged at the demo clock? */
function assessLive(ctx: PlanningContext, state: CaseState): LiveAssessment {
  const { book, now } = ctx;
  const e = state.inFlight!;
  const blank = { state, event: e, lowestWithMinor: 0, lowestWithoutMinor: 0, remainingGapIfAcceptedMinor: 0 };
  if (e.kind === "collection") {
    const buyer = findBuyer(book, state.def.counterpartyId)!;
    const route = routeForDate(buyer, e.effectiveDate, now);
    const missedRun = buyer.paymentRuns.length > 0 && route?.route !== "payment_run";
    if (!route) {
      return { ...blank, feasible: false, actByLabel: `No way left for ${buyer.name} to pay by ${formatDay(e.effectiveDate)}`, likelihoodPct: 0, likelihoodBasis: "deadline passed", note: `Every route that lands by ${formatDay(e.effectiveDate)} has closed.` };
    }
    const offered = e.status === "countered" && route.route === "payment_run";
    return {
      ...blank,
      feasible: true,
      actBy: route.actBy,
      actByLabel: e.status === "countered" ? `Accept by ${formatInstant(route.actBy)}: ${route.actByLabel}` : route.actByLabel,
      likelihoodPct: offered ? 90 : route.likelihoodPct,
      likelihoodBasis: offered ? `${buyer.name} offered this itself` : route.likelihoodBasis,
      note: missedRun
        ? `${buyer.name}'s payment run for ${formatDay(e.effectiveDate)} closed without an agreement; it now depends on a same-day payment link.`
        : route.actByLabel,
    };
  }
  const supplier = findSupplier(book, state.def.counterpartyId);
  const payable = book.payables.find((p) => p.id === state.def.sourceId)!;
  const actBy = supplier?.changeRequestCutoff ? cutoffInstant(payable.scheduledDate, supplier.changeRequestCutoff) : undefined;
  const open = actBy ? isBefore(now, actBy) : true;
  return {
    ...blank,
    feasible: open,
    actBy,
    actByLabel: actBy ? `${supplier?.name ?? "Supplier"} needs date changes agreed by ${formatInstant(actBy)}` : "No deadline on file",
    likelihoodPct: e.status === "countered" ? 90 : likelihoodPct(supplier?.extensionHistory ?? { asked: 0, agreed: 0 }),
    likelihoodBasis: e.status === "countered" ? "the supplier offered this itself" : "past date-change requests",
    note: open ? "Waiting for the supplier" : `The deadline passed without agreement, so ${payable.id} will go out on ${formatDay(payable.scheduledDate)}.`,
  };
}
