import { connection } from "next/server";
import { summarise, toCsv } from "@/network/domain/history";
import { londonDate } from "@/network/domain/time";
import { getStore } from "@/network/server/store";
import { historyEntries } from "@/network/server/service";

/**
 * Read-only terms-review evidence: extension requests and payment blockers per relationship.
 * GET /network/api/history[?relationship=riverside-cafe][&format=csv]
 */
export async function GET(request: Request) {
  await connection();
  const params = new URL(request.url).searchParams;
  const entries = historyEntries(params.get("relationship"));
  if (params.get("format") === "csv") {
    return new Response(toCsv(entries), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="network-terms-review-history.csv"', "Cache-Control": "no-store" },
    });
  }
  return Response.json(
    { generatedAt: getStore().clock, fictional: true, relationships: summarise(entries, londonDate(getStore().clock)), entries },
    { headers: { "Cache-Control": "no-store" } },
  );
}
