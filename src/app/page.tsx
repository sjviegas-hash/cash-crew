import { connection } from "next/server";
import { Suspense } from "react";
import { loadCrewHome } from "@/crew/home";
import TodayApp from "@/cash/ui/TodayApp";
import { toLocalClock } from "@/cash/ui/client";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default function CrewHomePage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<p style={{ padding: 24 }}>Preparing your crew briefing…</p>}>
      <CrewHomeContent searchParams={searchParams} />
    </Suspense>
  );
}

async function CrewHomeContent({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  await connection();
  const sp = await searchParams;
  const home = await loadCrewHome({ at: first(sp.at), mode: first(sp.mode) });
  return <TodayApp home={home} clock={toLocalClock(home.briefing.now)} initialCase={first(sp.case) ?? null} showDemo={first(sp.demo) === "1"} initialView={first(sp.view) === "assets" || first(sp.view) === "liabilities" ? (first(sp.view) as "assets" | "liabilities") : "working-capital"} />;
}
