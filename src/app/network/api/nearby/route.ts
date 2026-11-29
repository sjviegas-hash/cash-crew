import { FIT_GROUPS, FICTIONAL_PARTICIPANT, GROCER, rankNearby, SNAPSHOT_META, type FitGroup } from "@/network/domain/nearby";

/** Ranked potential matches from the cached FSA Oxford City snapshot (works offline). */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const group = params.get("group");
  const radius = Number(params.get("radius") ?? 2);
  const ranked = rankNearby({ group: group && group in FIT_GROUPS ? (group as FitGroup) : undefined, radiusKm: Number.isFinite(radius) ? Math.min(Math.max(radius, 0.5), 5) : 2, limit: 30 });
  return Response.json({ ...ranked, groups: FIT_GROUPS, grocer: GROCER, participant: FICTIONAL_PARTICIPANT, meta: SNAPSHOT_META });
}
