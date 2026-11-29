import { withNetworkStore } from "@/crew/network-state";
import { originOf, readJson, respond } from "@/network/server/http";
import { workflowAction } from "@/network/server/service";

/** {workflow: surplus | group-buy | iou, action, ...} */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if (!parsed.ok) return respond({ status: parsed.status, body: { error: parsed.error } });
  return respond(await withNetworkStore(() => workflowAction({ origin: originOf(request) }, parsed.body)));
}
