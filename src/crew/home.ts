import { headers } from "next/headers";
import type { Briefing } from "@/cash/briefing";
import type { Pence } from "@/cash/money";
import { dealEventStore, loadBriefing } from "@/cash/server/service";
import { formatGBP } from "@/cash/money";
import { formatDay, isAfter, type ISODate } from "@/cash/time";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { rankNearby } from "@/network/domain/nearby";
import { importLedgerEvents } from "@/network/domain/negotiation";
import { buildSnapshot, type NetworkSnapshot } from "@/network/server/service";
import { getStore } from "@/network/server/store";
import { CREW, membershipOf, type CrewRole, type Membership } from "./registry";
import { agentLog } from "./agent";
import { withNetworkStore } from "./network-state";
import { buildStrategy, type ResultItem, type StrategyItem } from "./strategy";
import { negotiationResults, planNegotiations, type AgentDecision, type AgentLogEntry, type NegotiationResult } from "./negotiator";

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface CrewRow {
  id: string;
  name: string;
  shortName: string;
  industry: string;
  roles: CrewRole[];
  membership: Membership;
  owesYouMinor: Pence;
  youOweMinor: Pence;
  nextDate?: ISODate;
  sourceIds: string[];
  status: string;
  tone: Tone;
  caseId?: string;
  workflows: string[];
}

export interface ActivityItem {
  id: string;
  kind: "negotiation" | "surplus" | "group_buy" | "stock_iou";
  title: string;
  detail: string;
  status: string;
  tone: Tone;
  partyIds: string[];
}

export interface CrewHome {
  briefing: Briefing;
  standalone: boolean;
  crew: CrewRow[];
  cases: NetworkSnapshot["cases"];
  ledger: NetworkSnapshot["ledger"];
  activity: ActivityItem[];
  nearby: { name: string; category: string; distanceKm: number; why: string }[];
  /** What the agents propose next; the owner only approves. */
  proposals: AgentDecision[];
  results: NegotiationResult[];
  log: AgentLogEntry[];
  /** Current assets and current liabilities: proposed strategies and results, by category. */
  strategy: { items: StrategyItem[]; results: ResultItem[] };
  /** Shared work across the network, straight from the network engine. */
  workflows: {
    surplus: NetworkSnapshot["surplus"];
    groupBuy: NetworkSnapshot["groupBuy"];
    iou: NetworkSnapshot["iou"];
  };
}

const CASE_STATUS: Record<string, [string, Tone]> = {
  draft: ["Not asked yet", "neutral"],
  proposed: ["Asked, waiting for reply", "warn"],
  countered: ["Counteroffer received", "warn"],
  agreed: ["Agreed", "good"],
  declined: ["Declined", "bad"],
  needs_info: ["Needs information", "warn"],
  blocked: ["Blocked", "bad"],
};

async function originFromHeaders(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * The crew home: the network of businesses around Fennel & Fig, with this week's cash briefing inside.
 * The cash engine owns every amount; the network engine owns conversations and shared workflows.
 */
export async function loadCrewHome(params: { at?: string; mode?: string }): Promise<CrewHome> {
  return withNetworkStore(() => buildCrewHome(params));
}

async function buildCrewHome(params: { at?: string; mode?: string }): Promise<CrewHome> {
  const briefing = await loadBriefing(params.at);
  const standalone = params.mode === "standalone";

  // One clock and one history: the network engine reads the same demo time and ledger events as Today.
  const store = getStore();
  store.clock = briefing.now;
  const events = (await dealEventStore.list()).filter((e) => !isAfter(e.recordedAt, briefing.now));
  for (const id of CASE_IDS) store.cases[id] = importLedgerEvents(store.cases[id], CASES[id], events);
  const snapshot = await buildSnapshot({ origin: await originFromHeaders() });

  const book = briefing.book;
  const featuredBuyer = snapshot.surplus.featured.buyer;
  const crew: CrewRow[] = CREW.map((p) => {
    const receivables = book.receivables.filter((r) => r.counterpartyId === p.id);
    const payables = book.payables.filter((x) => x.counterpartyId === p.id);
    const rowsIn = briefing.receivables.filter((r) => receivables.some((x) => x.id === r.id));
    const rowsOut = briefing.payables.filter((r) => payables.some((x) => x.id === r.id));
    const dates = [...rowsIn.map((r) => r.expectedDate).filter((d): d is string => Boolean(d)), ...rowsOut.map((r) => r.scheduledDate)].sort();
    const networkCase = snapshot.cases.find((c) => c.counterparty.id === p.id);
    const cashCase = briefing.cases.find((c) => [...receivables, ...payables].some((x) => x.id === c.sourceId));
    const diagnosis = rowsIn.map((r) => r.diagnosis).find((d) => d && d.primary !== "on_time");
    const recommended = briefing.recommendations.find((r) => (r.role === "primary" || r.role === "live") && r.counterparty === p.name);
    let [status, tone]: [string, Tone] = ["Nothing open", "neutral"];
    if (networkCase && networkCase.state.status !== "draft") {
      [status, tone] = CASE_STATUS[networkCase.state.status] ?? [networkCase.state.status, "neutral"];
      const latest = networkCase.state.agreement ?? networkCase.state.counter ?? networkCase.state.proposal;
      if (latest) status += `: ${formatGBP(latest.amountMinor)} for ${formatDay(latest.effectiveDate)}`;
    } else if (cashCase?.agreed) {
      [status, tone] = [`Agreed: ${formatGBP(cashCase.agreed.amountMinor)} for ${formatDay(cashCase.agreed.effectiveDate)}`, "good"];
    } else if (cashCase && cashCase.status !== "not_started") {
      [status, tone] = CASE_STATUS[cashCase.status] ?? [cashCase.status, "neutral"];
    } else if (recommended) {
      [status, tone] = [`Recommended: ${recommended.shortTitle}`, "warn"];
    } else if (diagnosis) {
      [status, tone] = [diagnosis.title, diagnosis.primary === "dispute" || diagnosis.primary === "unknown" ? "bad" : "warn"];
    } else if (rowsIn.length || rowsOut.length) {
      [status, tone] = [rowsIn.length ? "On time" : "Scheduled", "neutral"];
    }
    const workflows = [
      featuredBuyer === p.name ? `Surplus buyer: ${snapshot.surplus.featured.title}` : null,
      snapshot.groupBuy.parties.some((x) => x.id === p.id && !x.owner) ? `Group buy: ${snapshot.groupBuy.state.product}` : null,
      snapshot.iou.state.ious.some((i) => i.borrower.id === p.id) ? `Stock IOU: ${snapshot.iou.state.spec.description}` : null,
    ].filter((w): w is string => Boolean(w));
    return {
      id: p.id,
      name: p.name,
      shortName: p.shortName,
      industry: p.industry,
      roles: p.roles,
      membership: membershipOf(p.id, standalone),
      owesYouMinor: rowsIn.reduce((t, r) => t + r.outstandingMinor, 0),
      youOweMinor: rowsOut.reduce((t, r) => t + r.outstandingMinor, 0),
      nextDate: dates[0],
      sourceIds: [...receivables, ...payables].map((x) => x.id),
      status,
      tone,
      caseId: networkCase?.caseId ?? cashCase?.caseId,
      workflows,
    };
  });

  const gb = snapshot.groupBuy;
  const iou = snapshot.iou.state.ious[0];
  const iouRow = snapshot.iou.rows.find((r) => r.id === iou?.id);
  const fx = snapshot.surplus.featured;
  const activity: ActivityItem[] = [
    ...snapshot.cases.map((c) => {
      const [status, tone] = CASE_STATUS[c.state.status] ?? [c.state.status, "neutral" as Tone];
      return { id: `case:${c.caseId}`, kind: "negotiation" as const, title: c.title, detail: c.nextAction, status, tone, partyIds: [c.counterparty.id] };
    }),
    {
      id: "surplus",
      kind: "surplus",
      title: `Sell surplus: ${fx.title}`,
      detail: `${fx.availableKg} kg to ${fx.buyer} at ${fx.pricePerKg} (${fx.benchmark.diffPct > 0 ? "+" : ""}${fx.benchmark.diffPct}% vs ${fx.benchmark.label}). Pickup ${fx.pickup}.`,
      status: snapshot.surplus.state.match?.status ?? "Open",
      tone: snapshot.surplus.state.match?.status === "collected" ? "good" : "neutral",
      partyIds: snapshot.surplus.ranked.slice(0, 1).map((r) => r.candidate.id),
    },
    {
      id: "group-buy",
      kind: "group_buy",
      title: `Group buy: ${gb.state.product} from ${gb.state.supplier}`,
      detail: `${gb.totalCases} of ${gb.state.tier.minCases} cases for the ${formatGBP(gb.state.tier.unitPence)} price (solo ${formatGBP(gb.state.soloUnitPence)}). ${gb.actionable.reason}`,
      status: gb.state.order ? "Ordered" : gb.actionable.ok ? "Ready to order" : gb.stillNeeded > 0 ? `${gb.stillNeeded} cases to go` : "Waiting on terms",
      tone: gb.state.order ? "good" : "neutral",
      partyIds: gb.parties.filter((x) => !x.owner).map((x) => x.id),
    },
    ...(iou && iouRow
      ? [
          {
            id: "stock-iou",
            kind: "stock_iou" as const,
            title: `Stock IOU: ${snapshot.iou.state.spec.description}`,
            detail: `${iou.borrower.name} asked to borrow ${iou.quantity}: ${iou.reason}. ${snapshot.iou.available} available to lend.`,
            status: iouRow.status.label,
            tone: (iouRow.status.tone === "info" ? "neutral" : iouRow.status.tone) as Tone,
            partyIds: [iou.borrower.id],
          },
        ]
      : []),
  ];

  const decisions = planNegotiations({ briefing, cases: snapshot.cases, standalone });
  const results = negotiationResults({ briefing, cases: snapshot.cases });
  const fullLog = (await agentLog.list()).filter((e) => !isAfter(e.at, briefing.now));
  return {
    strategy: buildStrategy({ briefing, decisions, results, workflows: snapshot, log: fullLog }),
    proposals: decisions.filter((d) => d.kind === "send" || d.kind === "draft"),
    results,
    workflows: { surplus: snapshot.surplus, groupBuy: snapshot.groupBuy, iou: snapshot.iou },
    log: (await agentLog.list()).filter((e) => !isAfter(e.at, briefing.now)).reverse(),
    briefing,
    standalone,
    crew,
    cases: snapshot.cases,
    ledger: snapshot.ledger,
    activity,
    nearby: rankNearby({ limit: 5 }).businesses.map((b) => ({ name: b.name, category: b.category, distanceKm: b.distanceKm, why: b.why })),
  };
}

