"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { formatGBP } from "@/cash/money";
import { formatDay, formatInstant } from "@/cash/time";
import type { CrewHome } from "../home";
import { MembershipBadge } from "./crew-list";

const AUTHOR: Record<string, string> = { owner: "You", counterparty: "Them", system: "Cash Crew" };
const CHANNEL: Record<string, string> = { demo_inbox: "Cash Crew", email: "email", phone: "phone", in_person: "in person", today_screen: "Today", system: "system" };

/** One business in the crew: money this week, the live conversation and any shared work. */
export function CrewSheet(props: {
  home: CrewHome;
  partyId: string | null;
  busy: boolean;
  onClose: () => void;
  onNegotiate: (body: Record<string, unknown>) => void;
  onOpenInvoice: (sourceId: string) => void;
}) {
  const { home, partyId } = props;
  const row = home.crew.find((c) => c.id === partyId);
  const conv = home.cases.find((c) => c.counterparty.id === partyId);
  const money = [...home.briefing.receivables, ...home.briefing.payables].filter((r) => row?.sourceIds.includes(r.id));
  const activity = home.activity.filter((a) => partyId && a.partyIds.includes(partyId));
  const member = row?.membership === "member";
  const [reply, setReply] = useState("");
  const [channel, setChannel] = useState("phone");
  const status = conv?.state.status;

  return (
    <Sheet open={partyId !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-[560px]">
        {row && (
          <>
            <SheetHeader className="border-b border-border pb-4">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{row.roles.join(" · ")}</span>
                <span aria-hidden>·</span>
                <span>{row.industry}</span>
              </div>
              <SheetTitle className="text-lg font-medium">{row.name}</SheetTitle>
              <SheetDescription className="flex items-center gap-2">
                <MembershipBadge membership={row.membership} />
                <span>{member ? "Asks and replies go through Cash Crew." : "Not on Cash Crew: you record what they agree."}</span>
              </SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
              {money.length > 0 && (
                <section>
                  <h4 className="text-sm font-medium">This week</h4>
                  <ul className="mt-1.5 divide-y divide-border border-y border-border text-sm">
                    {money.map((m) => (
                      <li key={m.id}>
                        <button type="button" onClick={() => props.onOpenInvoice(m.id)} className="flex w-full items-baseline justify-between gap-4 py-2 text-left hover:bg-accent">
                          <span>
                            <span className="font-medium">{m.id}</span> <span className="text-muted-foreground">{m.description}</span>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatGBP(m.outstandingMinor)}
                            <span className="ml-2 text-xs text-muted-foreground">
                              {"expectedDate" in m ? (m.expectedDate ? formatDay(m.expectedDate) : "not forecast") : formatDay(m.scheduledDate)}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {conv && (
                <section>
                  <div className="flex items-baseline justify-between gap-3">
                    <h4 className="text-sm font-medium">Conversation: {conv.title}</h4>
                    <span className={cn("text-xs", conv.actBy.state === "closed" ? "text-muted-foreground" : "text-warning")}>{conv.actBy.text}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{conv.nextAction}</p>
                  {conv.state.thread.length > 0 && (
                    <ol className="mt-2 space-y-2">
                      {conv.state.thread.map((t) => (
                        <li key={t.id} className={cn("rounded-md border border-border px-3 py-2 text-sm", t.author === "owner" && "bg-muted/60")}>
                          <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                            <span>
                              {AUTHOR[t.author]} · {CHANNEL[t.channel] ?? t.channel}
                            </span>
                            <span>{formatInstant(t.at)}</span>
                          </div>
                          <div className="mt-0.5">{t.text}</div>
                        </li>
                      ))}
                    </ol>
                  )}
                  {conv.state.tasks.filter((t) => t.status === "open").map((t) => (
                    <div key={t.id} className="mt-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm">
                      <div className="font-medium">{t.title}</div>
                      <div className="text-muted-foreground">{t.detail}</div>
                    </div>
                  ))}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {status === "draft" && (
                      <Button disabled={props.busy} onClick={() => props.onNegotiate({ action: "propose", caseId: conv.caseId, amountMinor: conv.ask.amountMinor, effectiveDate: conv.ask.effectiveDate, message: conv.proposalText })}>
                        {member ? "Send ask via Cash Crew" : "Record ask sent"}: {formatGBP(conv.ask.amountMinor)}
                      </Button>
                    )}
                    {status === "countered" && (
                      <>
                        <Button disabled={props.busy} onClick={() => props.onNegotiate({ action: "accept", caseId: conv.caseId })}>
                          Accept {conv.state.counter ? formatGBP(conv.state.counter.amountMinor) : "counteroffer"}
                        </Button>
                        <Button variant="outline" disabled={props.busy} onClick={() => props.onNegotiate({ action: "decline", caseId: conv.caseId })}>
                          Decline
                        </Button>
                      </>
                    )}
                  </div>

                  {(status === "proposed" || status === "needs_info") && member && (
                    <div className="mt-3">
                      <div className="text-xs text-muted-foreground">Simulate a reply from {row.shortName}</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {conv.presets.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            disabled={props.busy}
                            className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent disabled:opacity-50"
                            onClick={() => props.onNegotiate({ action: "reply", caseId: conv.caseId, text: p.text, channel: "demo_inbox", confirmed: true })}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {(status === "proposed" || status === "needs_info" || status === "draft") && !member && (
                    <form
                      className="mt-3 grid gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!reply.trim()) return;
                        props.onNegotiate({ action: "reply", caseId: conv.caseId, text: reply.trim(), channel, confirmed: true });
                        setReply("");
                      }}
                    >
                      <label className="text-xs text-muted-foreground" htmlFor="crew-reply">
                        Record what {row.shortName} said (off-platform)
                      </label>
                      <div className="flex gap-2">
                        <select value={channel} onChange={(e) => setChannel(e.target.value)} className="rounded-md border border-input px-2 text-sm" aria-label="Channel">
                          <option value="phone">Phone</option>
                          <option value="email">Email</option>
                          <option value="in_person">In person</option>
                        </select>
                        <input
                          id="crew-reply"
                          value={reply}
                          onChange={(e) => setReply(e.target.value)}
                          placeholder={conv.presets[0]?.text}
                          className="min-w-0 flex-1 rounded-md border border-input px-2.5 py-1.5 text-sm"
                        />
                        <Button type="submit" variant="outline" disabled={props.busy}>
                          Record
                        </Button>
                      </div>
                    </form>
                  )}
                </section>
              )}

              {activity.filter((a) => a.kind !== "negotiation").length > 0 && (
                <section>
                  <h4 className="text-sm font-medium">Shared work</h4>
                  <ul className="mt-1.5 divide-y divide-border border-y border-border text-sm">
                    {activity
                      .filter((a) => a.kind !== "negotiation")
                      .map((a) => (
                        <li key={a.id} className="py-2">
                          <div className="flex justify-between gap-3">
                            <span className="font-medium">{a.title}</span>
                            <span className="text-xs text-muted-foreground">{a.status}</span>
                          </div>
                          <p className="text-muted-foreground">{a.detail}</p>
                        </li>
                      ))}
                  </ul>
                </section>
              )}

              {conv?.relationship && (
                <section>
                  <h4 className="text-sm font-medium">Relationship history</h4>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {conv.relationship.extensionRequests} extension request{conv.relationship.extensionRequests === 1 ? "" : "s"} ({conv.relationship.recentExtensionRequests} in the last 180 days) ·{" "}
                    {conv.relationship.paymentBlockers} payment blocker{conv.relationship.paymentBlockers === 1 ? "" : "s"}
                    {conv.relationship.repeat ? " · repeat pattern" : ""}
                  </p>
                </section>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

