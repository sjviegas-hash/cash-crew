import { connection } from "next/server";
import { loadAgentView, runAgentNegotiation } from "@/cash/server/agents";

/** A store's view of the agent network: GET /api/agents?store=riverside-cafe&at=2026-12-04T08:00 */
export async function GET(request: Request) {
  await connection();
  const params = new URL(request.url).searchParams;
  const view = await loadAgentView(params.get("store"), params.get("at") ?? undefined);
  if (!view) return Response.json({ error: "Unknown store." }, { status: 404 });
  return Response.json(view, { headers: { "Cache-Control": "no-store" } });
}

/** Run a negotiation round: {"action":"negotiate","at":"2026-12-04T08:00","autopilot":true} */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body must be valid JSON." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null || (body as { action?: unknown }).action !== "negotiate") {
    return Response.json({ error: 'Send {"action":"negotiate"} with optional "at" and "autopilot".' }, { status: 400 });
  }
  const { at, autopilot } = body as { at?: unknown; autopilot?: unknown };
  return Response.json(await runAgentNegotiation({ at, autopilot }), { headers: { "Cache-Control": "no-store" } });
}
