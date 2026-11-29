export type ActionResult = { ok: boolean; message?: string; error?: string };

async function post(url: string, body: Record<string, unknown>): Promise<ActionResult> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as ActionResult;
    return res.ok ? { ok: true, message: json.message } : { ok: false, error: json.error ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Network error: nothing was changed. Try again." };
  }
}

/** Owner decisions on a desk item. `at` pins the demo clock when the page was opened with ?at=. */
export const postItem = (body: Record<string, unknown>) => post("/api/items", body);
export const postDemo = (body: Record<string, unknown>) => post("/api/demo", body);
