import { connection } from "next/server";
import { clearDemoLedger, listDemoEvents, recordDemoEvent } from "@/network/server/demoLedger";

/**
 * DEMO LEDGER (test adapter): implements the /api/deal-events contract in memory so the Network
 * branch can be exercised before the cash ledger is merged. Not the briefing's ledger.
 */
export async function GET() {
  await connection();
  return Response.json({ events: listDemoEvents() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > 16_384) return Response.json({ error: "Event is too large." }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Body must be valid JSON: one object per event." }, { status: 400 });
  }
  const result = recordDemoEvent(body);
  return Response.json(result.body, { status: result.status });
}

export async function DELETE(request: Request) {
  if (new URL(request.url).searchParams.get("confirm") !== "reset-demo") {
    return Response.json({ error: "Add ?confirm=reset-demo to clear the demo ledger." }, { status: 400 });
  }
  return Response.json({ cleared: clearDemoLedger() });
}
