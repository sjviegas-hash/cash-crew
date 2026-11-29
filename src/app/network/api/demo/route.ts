import { withNetworkStore } from "@/crew/network-state";
import { originOf, readJson, respond } from "@/network/server/http";
import { demoAction } from "@/network/server/service";

/** Demo controls: {action: clock, at} | {action: fault, mode} | {action: reset} */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if (!parsed.ok) return respond({ status: parsed.status, body: { error: parsed.error } });
  return respond(await withNetworkStore(() => demoAction({ origin: originOf(request) }, parsed.body)));
}
