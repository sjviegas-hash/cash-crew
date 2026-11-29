import { connection } from "next/server";
import { Suspense } from "react";
import { loadAgentView } from "@/cash/server/agents";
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
  const clock = Array.isArray(at) ? at[0] : at;
  const [briefing, agents] = await Promise.all([loadBriefing(clock), loadAgentView(undefined, clock)]);
  return <TodayApp briefing={briefing} agents={agents!} clock={toLocalClock(briefing.now)} />;
}
