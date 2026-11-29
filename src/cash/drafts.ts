import type { Candidate } from "./agents/types";
import type { Diagnosis } from "./diagnosis";
import { formatGBP, type Pence } from "./money";
import { dayName, formatDay } from "./time";
import type { CashBook } from "./types";

/** The ask in the words sent to the counterparty, by the owner or the owner's agent. Terms only, never balances. */
export function askText(c: Candidate, amountMinor: Pence): string {
  const remaining = c.maxMinor - amountMinor;
  if (c.kind === "collection") {
    const how = c.route === "payment_run" ? `in your ${dayName(c.toDate)} payment run (${formatDay(c.toDate)})` : `by payment link on ${formatDay(c.toDate)}`;
    return `Could you include ${formatGBP(amountMinor)} of invoice ${c.sourceId} ${how}?` + (remaining > 0 ? ` The remaining ${formatGBP(remaining)} would stay due on ${formatDay(c.fromDate)} as invoiced.` : "");
  }
  return (
    `Could we move payment of bill ${c.sourceId} (${formatGBP(amountMinor)}) from ${formatDay(c.fromDate)} to ${formatDay(c.toDate)}?` +
    (remaining > 0 ? ` The remaining ${formatGBP(remaining)} would still be paid on ${formatDay(c.fromDate)}.` : "")
  );
}

/** Ready-to-send message for the owner to copy. */
export function letter(book: CashBook, to: string, body: string): string {
  return `Hi ${to} team,\n\n${body}\n\nThank you,\n${book.business.name}`;
}

/** Message for a late-invoice follow-up, when there is something to send. */
export function adviceDraft(book: CashBook, d: Diagnosis): string | undefined {
  const owed = `invoice ${d.sourceId} (${formatGBP(d.outstandingMinor)})`;
  const issue = book.receivables.find((r) => r.id === d.sourceId)?.issue;
  switch (d.action?.kind) {
    case "send_document":
      return letter(book, d.buyerName, `Please find ${issue && "document" in issue ? issue.document : "the missing document"} attached for ${owed}. Could you confirm when it will be paid?`);
    case "resolve_dispute":
      return letter(book, d.buyerName, `Sorry about the problem with ${owed}. We can send the signed delivery note or credit the affected items, whichever you prefer. Could you let us know so the rest can be paid?`);
    case "confirm_reason":
      return letter(book, d.buyerName, `${owed} was due on ${formatDay(d.dueDate)}. Is anything holding it up, and when can we expect payment?`);
    default:
      return undefined;
  }
}
