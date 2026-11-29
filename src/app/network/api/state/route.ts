import { withNetworkStore } from "@/crew/network-state";
import { connection } from "next/server";
import { originOf, respond } from "@/network/server/http";
import { buildSnapshot } from "@/network/server/service";

/** Owner snapshot for the Network screen. */
export async function GET(request: Request) {
  await connection();
  return respond({ status: 200, body: await withNetworkStore(() => buildSnapshot({ origin: originOf(request) })) });
}
