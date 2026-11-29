import { withNetworkStore } from "@/crew/network-state";
import { originOf, readJson, respond } from "@/network/server/http";
import { negotiationAction } from "@/network/server/service";

/** {caseId, action: propose | interpret | reply | accept | decline | complete-task | retry, ...} */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if (!parsed.ok) return respond({ status: parsed.status, body: { error: parsed.error } });
  return respond(await withNetworkStore(() => negotiationAction({ origin: originOf(request) }, parsed.body)));
}
