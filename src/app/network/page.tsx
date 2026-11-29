import { headers } from "next/headers";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { listDealEvents } from "@/cash/server/service";
import { CASES, CASE_IDS } from "@/network/domain/cases";
import { formatGBP } from "@/network/domain/money";
import { importLedgerEvents } from "@/network/domain/negotiation";
import { formatInstant } from "@/network/domain/time";
import { buildSnapshot } from "@/network/server/service";
import { getStore } from "@/network/server/store";

const AUTHOR = { owner: "You", counterparty: "Counterparty", system: "Cash Crew" } as const;

export default function NetworkPage({ searchParams }: PageProps<"/network">) {
  return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading the network…</p>}>
      <Network searchParams={searchParams} />
    </Suspense>
  );
}

/** Read-only view of the negotiation threads, including decisions made on Today or by store agents. */
async function Network({ searchParams }: Pick<PageProps<"/network">, "searchParams">) {
  await connection();
  const { case: focus } = await searchParams;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
  const events = await listDealEvents();
  const store = getStore();
  for (const id of CASE_IDS) store.cases[id] = importLedgerEvents(store.cases[id], CASES[id], events);
  const snap = await buildSnapshot({ origin });

  return (
    <div className="flex-1 bg-background">
      <div className="mx-auto w-full max-w-[1100px] px-4 pb-20 md:px-8">
        <header className="flex flex-wrap items-baseline justify-between gap-3 pt-5">
          <div>
            <h1 className="text-[15px] font-medium">Network</h1>
            <div className="text-sm text-muted-foreground">
              {snap.business.name} · {snap.clock.label} ({snap.clock.zone})
            </div>
          </div>
          <Link className="text-sm underline underline-offset-4" href={snap.todayHref}>
            Back to Today
          </Link>
        </header>
        <p className="mt-3 text-sm text-muted-foreground">
          Negotiation threads with counterparties, including decisions recorded on Today and by store agents. Read-only here.
          {snap.ledger.target === "demo" ? ` Ledger: demo (${snap.ledger.reason}).` : ""}
        </p>
        <div className="mt-6 grid gap-6">
          {snap.cases.map((c) => (
            <section key={c.caseId} id={c.caseId} className={cn("rounded-lg border border-border bg-background p-5", focus === c.caseId && "ring-2 ring-foreground")}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-medium">{c.title}</h2>
                <Badge variant="outline" className="capitalize">
                  {c.state.status.replace("_", " ")}
                </Badge>
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                {c.counterparty.name} · {c.source.id} · {c.source.description} · {formatGBP(c.outstandingMinor)} outstanding
              </div>
              <div className="mt-3 text-sm">{c.nextAction}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {c.actBy.text} ({c.actBy.countdown})
              </div>
              {c.state.thread.length > 0 ? (
                <ol className="mt-4 divide-y divide-border border-y border-border text-sm">
                  {c.state.thread.map((t) => (
                    <li key={t.id} className="py-2">
                      <div className="text-xs text-muted-foreground">
                        {formatInstant(t.at)} · {AUTHOR[t.author]}
                      </div>
                      <div className="mt-0.5">{t.text}</div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-4 text-sm text-muted-foreground">No messages yet.</p>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
