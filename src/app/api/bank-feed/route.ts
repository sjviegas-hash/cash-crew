import { connection } from "next/server";
import { demoBankStore, recordDemoBankLine } from "@/cash/server/service";

/** Demo bank feed: simulated lines that settle invoices and bills. Fictional data only. */
export async function GET() {
  await connection();
  return Response.json({ lines: await demoBankStore.list() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body must be valid JSON." }, { status: 400 });
  }
  const result = await recordDemoBankLine(body);
  return Response.json(result.body, { status: result.status });
}
