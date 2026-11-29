import { connection } from "next/server";
import { Suspense } from "react";
import { loadBriefing } from "@/cash/server/service";
import TodayApp from "@/cash/ui/TodayApp";
import { toLocalClock } from "@/cash/ui/client";

export default function TodayPage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<p style={{ padding: 24 }}>Preparing your Friday briefing…</p>}>
      <Today searchParams={searchParams} />
    </Suspense>
  );
}

async function Today({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  await connection();
  const { at } = await searchParams;
  const briefing = await loadBriefing(Array.isArray(at) ? at[0] : at);
  return <TodayApp briefing={briefing} clock={toLocalClock(briefing.now)} />;
}
