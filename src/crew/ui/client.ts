export type NetworkResult = { ok: boolean; status: number; message?: string; error?: string };

/** Asks, replies and decisions on network cases go through the network engine, which writes to the cash ledger. */
export async function postNegotiation(body: Record<string, unknown>): Promise<NetworkResult> {
  try {
    const res = await fetch("/network/api/negotiations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    return { ok: res.ok, status: res.status, message: json.message, error: json.error };
  } catch {
    return { ok: false, status: 0, error: "Network error: nothing was sent. Try again." };
  }
}

export async function resetNetwork(): Promise<void> {
  await fetch("/network/api/demo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reset" }), cache: "no-store" }).catch(() => undefined);
}

/** Surplus sales, group buys and stock IOUs: {workflow: "surplus" | "group-buy" | "iou", action, ...}. */
export async function postWorkflow(body: Record<string, unknown>): Promise<NetworkResult> {
  try {
    const res = await fetch("/network/api/workflows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    return { ok: res.ok, status: res.status, message: json.message, error: json.error };
  } catch {
    return { ok: false, status: 0, error: "Network error: nothing was sent. Try again." };
  }
}
