"use client";

import { ArrowDownLeft, Check, Package, PiggyBank } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatInstant } from "@/cash/time";
import type { CrewHome } from "../home";

type Act = (body: Record<string, unknown>) => void;

function Badge({ icon: Icon, children, tone }: { icon: typeof Check; children: React.ReactNode; tone: "in" | "save" | "stock" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        tone === "in" ? "bg-[#e6f3eb] text-[#1d7a4c]" : tone === "save" ? "bg-[#e3e7f0] text-[#36476b]" : "bg-muted text-foreground",
      )}
    >
      <Icon aria-hidden className="size-3" /> {children}
    </span>
  );
}

function Steps({ steps, at }: { steps: string[]; at: number }) {
  return (
    <ol className="mt-3 flex items-center gap-1.5" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s} className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={cn("h-1 rounded-full", i < at ? "bg-foreground" : "bg-border")} />
          <span className={cn("truncate text-[11px]", i < at ? "text-foreground" : "text-muted-foreground")} aria-current={i === at ? "step" : undefined}>
            {s}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <li className="flex flex-col rounded-lg border border-border p-4">{children}</li>;
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">{children}</div>;
}

/** Shared work across the network. Each card is a proposal the owner moves forward with one tap. */
export function NetworkOpportunities({ home, busy, showDemo, onWorkflow, onOpenParty }: { home: CrewHome; busy: boolean; showDemo: boolean; onWorkflow: Act; onOpenParty: (id: string) => void }) {
  const { surplus, groupBuy: gb, iou } = home.workflows;
  const fx = surplus.featured;
  const match = surplus.state.match;
  const best = surplus.ranked[0]?.candidate;
  const sStep = !match || match.status === "cancelled" ? 0 : { offered: 1, buyer_confirmed: 2, confirmed: 3, collected: 4, cancelled: 0 }[match.status];
  const owner = gb.parties.find((p) => p.owner);
  const saving = owner ? (gb.state.soloUnitPence - gb.state.tier.unitPence) * owner.cases : 0;
  const loan = iou.state.ious[0];
  const loanRow = iou.rows.find((r) => r.id === loan?.id);
  const party = (name: string) => home.crew.find((c) => c.name === name)?.id;
  const link = (name: string) =>
    party(name) ? (
      <button type="button" onClick={() => onOpenParty(party(name)!)} className="underline decoration-border underline-offset-4 hover:decoration-foreground">
        {name}
      </button>
    ) : (
      name
    );

  return (
    <ul className="grid gap-3 md:grid-cols-3">
      <Card>
        <Badge icon={ArrowDownLeft} tone="in">
          Money in · {formatGBP(fx.proceedsPence)}
        </Badge>
        <div className="mt-2 font-medium">Sell {fx.title}</div>
        <p className="mt-1 text-sm text-muted-foreground">
          To {link(fx.buyer)} at {fx.pricePerKg} ({fx.benchmark.diffPct > 0 ? "+" : ""}
          {fx.benchmark.diffPct}% vs the Defra wholesale price). Pickup {fx.pickup}.
        </p>
        <Steps steps={["Offer", "Buyer confirms", "You confirm", "Collected"]} at={sStep} />
        <Actions>
          {sStep === 0 && best && (
            <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "surplus", action: "offer", candidateId: best.id })}>
              <Check aria-hidden className="size-3.5" /> Approve offer to {best.name}
            </Button>
          )}
          {sStep === 1 && <span className="text-xs text-muted-foreground">Waiting for {fx.buyer} to confirm.</span>}
          {sStep === 1 && showDemo && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onWorkflow({ workflow: "surplus", action: "buyer-confirm" })}>
              Simulate buyer confirming
            </Button>
          )}
          {sStep === 2 && (
            <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "surplus", action: "owner-confirm" })}>
              <Check aria-hidden className="size-3.5" /> Confirm sale
            </Button>
          )}
          {sStep === 3 && (
            <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "surplus", action: "collect" })}>
              Mark collected
            </Button>
          )}
          {sStep === 4 && <span className="text-sm">Collected · payment {best?.payment.label ?? "on terms"}</span>}
          {sStep > 0 && sStep < 4 && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => onWorkflow({ workflow: "surplus", action: "cancel" })}>
              Cancel
            </Button>
          )}
        </Actions>
      </Card>

      <Card>
        <Badge icon={PiggyBank} tone="save">
          Saves {formatGBP(saving)} on this order
        </Badge>
        <div className="mt-2 font-medium">
          Group buy: {gb.state.product} from {gb.state.supplier}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatGBP(gb.state.tier.unitPence)} a case together instead of {formatGBP(gb.state.soloUnitPence)} alone. Quote expires {formatInstant(gb.state.quoteExpires)}.
        </p>
        <div className="mt-3">
          <div className="flex justify-between text-[11px] text-muted-foreground">
            <span>
              {gb.totalCases} of {gb.state.tier.minCases} cases
            </span>
            <span>{gb.stillNeeded > 0 ? `${gb.stillNeeded} to go` : "Tier reached"}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border">
            <div className="h-full rounded-full bg-foreground" style={{ width: `${Math.min(100, (gb.totalCases / gb.state.tier.minCases) * 100)}%` }} />
          </div>
          <ul className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
            {gb.parties.map((p) => (
              <li key={p.id} className={cn("rounded-full border px-2 py-0.5", p.accepted ? "border-foreground" : "border-border text-muted-foreground")}>
                {p.owner ? "You" : p.name} · {p.cases} {p.accepted ? "✓" : p.status === "joined" ? "· terms pending" : `· ${p.status}`}
              </li>
            ))}
          </ul>
        </div>
        <Actions>
          {gb.state.order ? (
            <span className="text-sm">Ordered {gb.state.order.cases} cases at {formatGBP(gb.state.order.unitPence)}</span>
          ) : owner && owner.status !== "joined" ? (
            <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "group-buy", action: "join", participantId: owner.id })}>
              <Check aria-hidden className="size-3.5" /> Join with {owner.cases} cases
            </Button>
          ) : owner && !owner.accepted ? (
            <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "group-buy", action: "accept", participantId: owner.id })}>
              <Check aria-hidden className="size-3.5" /> Accept terms
            </Button>
          ) : gb.actionable.ok ? (
            <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "group-buy", action: "place-order" })}>
              <Check aria-hidden className="size-3.5" /> Place the order
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{gb.actionable.reason}</span>
          )}
          {showDemo &&
            !gb.state.order &&
            gb.parties
              .filter((p) => !p.owner && p.status === "joined" && !p.accepted)
              .slice(0, 1)
              .map((p) => (
                <Button key={p.id} size="sm" variant="outline" disabled={busy} onClick={() => onWorkflow({ workflow: "group-buy", action: "accept", participantId: p.id })}>
                  Simulate {p.name} accepting
                </Button>
              ))}
        </Actions>
      </Card>

      {loan && loanRow && (
        <Card>
          <Badge icon={Package} tone="stock">
            Stock, not cash
          </Badge>
          <div className="mt-2 font-medium">
            Lend {loan.quantity} {iou.state.spec.description} to {link(loan.borrower.name)}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {loan.reason.replace(/\.+$/, "")}. Back by {formatInstant(loan.dueAt)}. You can spare {iou.available} after your own demand.
          </p>
          <Steps steps={["Requested", "Approved", "Handed over", "Returned"]} at={{ requested: 1, accepted: 2, handed_over: 3, returned: 4, declined: 1 }[loan.status]} />
          <Actions>
            {loan.status === "requested" && (
              <>
                <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "iou", action: "accept", iouId: loan.id })}>
                  <Check aria-hidden className="size-3.5" /> Approve loan
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onWorkflow({ workflow: "iou", action: "decline", iouId: loan.id })}>
                  Decline
                </Button>
              </>
            )}
            {loan.status === "accepted" && (
              <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "iou", action: "handover", iouId: loan.id })}>
                Mark handed over
              </Button>
            )}
            {loan.status === "handed_over" && (
              <Button size="sm" disabled={busy} onClick={() => onWorkflow({ workflow: "iou", action: "return", iouId: loan.id, quantity: loanRow.outstanding })}>
                Mark {loanRow.outstanding} returned
              </Button>
            )}
            {(loan.status === "returned" || loan.status === "declined") && <span className="text-sm">{loanRow.status.label}</span>}
          </Actions>
        </Card>
      )}
    </ul>
  );
}
