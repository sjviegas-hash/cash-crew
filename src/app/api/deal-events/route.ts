import { connection } from "next/server";
import { listDealEvents, recordDealEvent, resetDemo } from "@/cash/server/service";
import { resetStore } from "@/network/server/store";

const MAX_BODY_BYTES = 16_384;

/** Events in recorded order: {"events":[...]} */
export async function GET() {
  await connection();
  return Response.json({ events: await listDealEvents() }, { headers: { "Cache-Control": "no-store" } });
}

/** One JSON object per event. 201 new, 200 identical replay, 409 conflict or stale, 4xx invalid. */
export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return Response.json({ error: "Event is too large." }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Body must be valid JSON: one object per event." }, { status: 400 });
  }
  const result = await recordDealEvent(body);
  return Response.json(result.body, { status: result.status });
}

/** Demo reset: clears recorded deal events and simulated bank lines. */
export async function DELETE(request: Request) {
  if (new URL(request.url).searchParams.get("confirm") !== "reset-demo") {
    return Response.json({ error: "Add ?confirm=reset-demo to clear the demo data." }, { status: 400 });
  }
  const cleared = await resetDemo();
  // The Network screen keeps its own in-memory threads; reset them too so both screens start from the same story.
  resetStore();
  return Response.json({ cleared });
}
