import { itemAction, parseItemRequest } from "@/desk/server";

const NO_STORE = { "Cache-Control": "no-store" };

/** One owner decision on a desk item: {action: "approve" | "amend" | "accept" | "simulate", itemId, ...}. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = parseItemRequest(body);
  if (typeof parsed === "string") return Response.json({ ok: false, error: parsed }, { status: 400, headers: NO_STORE });
  const at = typeof body?.at === "string" ? body.at : null;
  const result = await itemAction({ origin: new URL(request.url).origin, at, request: parsed });
  return Response.json(result.body, { status: result.status, headers: NO_STORE });
}
