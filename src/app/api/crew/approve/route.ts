import { agentLog, approveProposals } from "@/crew/agent";

/** {ids: string[], at?, mode?}: the owner approves agent proposals; the agents carry them out. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { ids?: unknown; at?: string; mode?: string };
  const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string").slice(0, 10) : [];
  if (!ids.length) return Response.json({ error: "Send ids: the proposals to approve." }, { status: 400 });
  return Response.json(await approveProposals({ origin: new URL(request.url).origin, ids, at: body.at, mode: body.mode }), { headers: { "Cache-Control": "no-store" } });
}

/** Demo reset of the agent activity log. */
export async function DELETE() {
  return Response.json({ cleared: await agentLog.clear() });
}
