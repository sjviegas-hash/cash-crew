import { jumpClock, resetDesk } from "@/desk/server";

const NO_STORE = { "Cache-Control": "no-store" };

/** Demo controls: {action: "reset"} starts the Friday story again; {action: "clock", at} moves the demo clock. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { action?: unknown; at?: unknown };
  if (body.action === "reset") {
    const result = await resetDesk(new URL(request.url).origin);
    return Response.json(result.body, { status: result.status, headers: NO_STORE });
  }
  if (body.action === "clock" && typeof body.at === "string") {
    const result = await jumpClock(body.at);
    return Response.json(result.body, { status: result.status, headers: NO_STORE });
  }
  return Response.json({ ok: false, error: "action must be reset, or clock with at." }, { status: 400, headers: NO_STORE });
}
