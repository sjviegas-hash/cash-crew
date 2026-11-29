import { connection } from "next/server";
import { respond } from "@/network/server/http";
import { counterpartyCase } from "@/network/server/service";

/** What the counterparty sees for ?case=…: their document, our request and the messages. Nothing internal. */
export async function GET(request: Request) {
  await connection();
  return respond(counterpartyCase(new URL(request.url).searchParams.get("case")));
}
