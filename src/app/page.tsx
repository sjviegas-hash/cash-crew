import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { loadDesk } from "@/desk/server";
import DeskApp from "@/desk/ui/DeskApp";

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function originFromHeaders(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export default function HomePage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Preparing your desk…</p>}>
      <Desk searchParams={searchParams} />
    </Suspense>
  );
}

async function Desk({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  await connection();
  const sp = await searchParams;
  const view = await loadDesk({ at: first(sp.at) ?? null, demo: first(sp.demo) === "1", origin: await originFromHeaders() });
  return <DeskApp view={view} initialItem={first(sp.item) ?? null} />;
}
