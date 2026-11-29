import type { DealEvent } from "../types";

export type ApiResult = { ok: boolean; status: number; body: { eventId?: string; id?: string; duplicate?: boolean; error?: string } };

async function send(url: string, init: RequestInit): Promise<ApiResult> {
  try {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" }, cache: "no-store" });
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, body: { error: "Network error: nothing was recorded. Try again; the same event ID will be reused." } };
  }
}

export const postDealEvent = (event: DealEvent) => send("/api/deal-events", { method: "POST", body: JSON.stringify(event) });
export const resetDemoData = () => send("/api/deal-events?confirm=reset-demo", { method: "DELETE" });
export const postBankLine = (line: { id: string; bookedOn: string; amountMinor: number; sourceId: string; description: string }) =>
  send("/api/bank-feed", { method: "POST", body: JSON.stringify(line) });

/** London wall-clock "YYYY-MM-DDTHH:MM" for an instant (December is GMT; handles BST too). */
export function toLocalClock(instant: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
