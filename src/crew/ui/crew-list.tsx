"use client";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatDay } from "@/cash/time";
import type { ActivityItem, CrewHome, CrewRow, Tone } from "../home";

const TONE: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  good: "text-foreground",
  warn: "text-warning",
  bad: "text-destructive",
};

export function MembershipBadge({ membership }: { membership: CrewRow["membership"] }) {
  return membership === "member" ? (
    <Badge className="h-5 px-1.5 text-[11px] font-medium">On Cash Crew</Badge>
  ) : (
    <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground">
      Off-platform
    </Badge>
  );
}

const ROLE: Record<string, string> = { customer: "Customer", supplier: "Supplier", partner: "Network partner" };

/** Every business around Fennel & Fig: money this week, conversation status and shared work. */
export function CrewList({ crew, onOpen }: { crew: CrewRow[]; onOpen: (id: string) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground max-md:hidden">
          <tr className="border-b border-border text-left">
            <th className="py-2 pr-4 font-normal">Business</th>
            <th className="py-2 pr-4 font-normal">Cash Crew</th>
            <th className="py-2 pr-4 text-right font-normal">This week</th>
            <th className="py-2 pr-4 font-normal">Status</th>
            <th className="py-2 font-normal">Shared work</th>
          </tr>
        </thead>
        <tbody>
          {crew.map((p) => (
            <tr key={p.id} className="border-b border-border align-top max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:py-2">
              <td className="py-2.5 pr-4 max-md:col-span-2 max-md:py-0.5">
                <button type="button" onClick={() => onOpen(p.id)} className="text-left font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">
                  {p.name}
                </button>
                <div className="text-xs text-muted-foreground">
                  {p.roles.map((r) => ROLE[r]).join(" · ")} · {p.industry}
                </div>
              </td>
              <td className="py-2.5 pr-4 max-md:py-0.5">
                <MembershipBadge membership={p.membership} />
              </td>
              <td className="py-2.5 pr-4 text-right tabular-nums max-md:py-0.5">
                {p.owesYouMinor > 0 && <div>Owes you {formatGBP(p.owesYouMinor)}</div>}
                {p.youOweMinor > 0 && <div>You owe {formatGBP(p.youOweMinor)}</div>}
                {!p.owesYouMinor && !p.youOweMinor && <span className="text-muted-foreground">–</span>}
                {p.nextDate && <div className="text-xs text-muted-foreground">next {formatDay(p.nextDate)}</div>}
              </td>
              <td className={cn("py-2.5 pr-4 max-md:col-span-2 max-md:py-0.5", TONE[p.tone])}>{p.status}</td>
              <td className="py-2.5 text-xs text-muted-foreground max-md:col-span-2 max-md:py-0.5">{p.workflows.join(" · ") || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const KIND: Record<ActivityItem["kind"], string> = { negotiation: "Payment terms", surplus: "Surplus", group_buy: "Group buy", stock_iou: "Stock IOU" };

export function NetworkActivity({ home, onOpen }: { home: CrewHome; onOpen: (id: string) => void }) {
  const name = (id: string) => home.crew.find((c) => c.id === id)?.name;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {home.activity.map((a) => (
        <li key={a.id} className="py-3 text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-xs text-muted-foreground">{KIND[a.kind]}</span>
            <span className={cn("text-xs font-medium", TONE[a.tone])}>{a.status}</span>
          </div>
          <div className="mt-0.5 font-medium">{a.title}</div>
          <p className="mt-0.5 text-muted-foreground">{a.detail}</p>
          {a.partyIds.some((id) => name(id)) && (
            <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
              {a.partyIds
                .filter((id) => name(id))
                .map((id) => (
                  <button key={id} type="button" onClick={() => onOpen(id)} className="underline decoration-border underline-offset-4 hover:decoration-foreground">
                    {name(id)}
                  </button>
                ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function NearbyLeads({ nearby }: { nearby: CrewHome["nearby"] }) {
  return (
    <ul className="divide-y divide-border text-sm">
      {nearby.map((b) => (
        <li key={b.name} className="flex items-baseline justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className="font-medium">{b.name}</span>
            <span className="block text-xs text-muted-foreground">{b.why}</span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{b.distanceKm.toFixed(1)} km</span>
        </li>
      ))}
    </ul>
  );
}
