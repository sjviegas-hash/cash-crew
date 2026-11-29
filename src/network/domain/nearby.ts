import { HOME_BUSINESS } from "@/crew/registry";
import snapshot from "../data/fsa-oxford-city.json";

/**
 * "Nearby businesses": real Oxford City food businesses from a cached FSA snapshot (OGL v3.0).
 * They are discovery leads only, labelled "Potential match": none has joined the network or stated a need.
 */
export const GROCER = { name: HOME_BUSINESS.name, lat: 51.7466, lon: -1.2361, note: "Fictional business; location approximate (Cowley Road area)" } as const;
export const FICTIONAL_PARTICIPANT = { id: "ember-basil", name: "Ember & Basil Pizza", lat: 51.75, lon: -1.23, note: "Fictional network member used for the interactive match" } as const;

export type FitGroup = "pizza" | "restaurant" | "takeaway" | "caterer" | "pub" | "hotel";

export const FIT_GROUPS: Record<FitGroup, { label: string; tier: number; why: string }> = {
  pizza: { label: "Pizza & Italian", tier: 0, why: "Pizza and Italian kitchens use ripe vine tomatoes for sauce." },
  restaurant: { label: "Restaurants & cafés", tier: 1, why: "Restaurants and cafés can use ripe tomatoes in sauces, soups and specials." },
  takeaway: { label: "Takeaways", tier: 2, why: "Takeaways may use ripe tomatoes in sauces and fillings." },
  caterer: { label: "Caterers", tier: 2, why: "Caterers can batch-cook ripe tomatoes the same day." },
  pub: { label: "Pub kitchens", tier: 3, why: "Pub kitchens may use ripe tomatoes in soups and specials." },
  hotel: { label: "Hotel kitchens", tier: 3, why: "Hotel kitchens may use ripe tomatoes for breakfast and soups." },
};

const PIZZA_RE = /pizz|italian|trattoria|pasta|napoli|forno|franco manca/i;

export interface NearbyBusiness {
  fhrsId: number;
  name: string;
  category: string;
  postcode: string | null;
  lat: number;
  lon: number;
  distanceKm: number;
  group: FitGroup;
  why: string;
  label: "Potential match";
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function groupFor(name: string, categoryId: number): FitGroup {
  if (PIZZA_RE.test(name)) return "pizza";
  if (categoryId === 1) return "restaurant";
  if (categoryId === 7844) return "takeaway";
  if (categoryId === 7843) return "pub";
  if (categoryId === 7842) return "hotel";
  return "caterer";
}

const ALL: NearbyBusiness[] = snapshot.businesses.map((b) => {
  const group = groupFor(b.name, b.categoryId);
  return {
    fhrsId: b.fhrsId,
    name: b.name,
    category: b.category,
    postcode: b.postcode,
    lat: b.lat,
    lon: b.lon,
    distanceKm: Math.round(distanceKm(GROCER, b) * 100) / 100,
    group,
    why: FIT_GROUPS[group].why,
    label: "Potential match",
  };
});

export const SNAPSHOT_META = {
  source: snapshot.source,
  authority: snapshot.authority.name,
  extractDate: snapshot.extractDate,
  licence: snapshot.licence,
  licenceUrl: snapshot.licenceUrl,
  attribution: snapshot.attribution,
  selection: snapshot.selection,
  counts: snapshot.counts,
};

/** Ranked by product fit (category/name signal), then distance. Discovery only: eligibility needs a stated need. */
export function rankNearby(options: { radiusKm?: number; limit?: number; group?: FitGroup } = {}): { businesses: NearbyBusiness[]; counts: Record<FitGroup, number>; total: number } {
  const radiusKm = options.radiusKm ?? 2;
  const inRadius = ALL.filter((b) => b.distanceKm <= radiusKm);
  const counts = Object.fromEntries(Object.keys(FIT_GROUPS).map((g) => [g, inRadius.filter((b) => b.group === g).length])) as Record<FitGroup, number>;
  const businesses = inRadius
    .filter((b) => !options.group || b.group === options.group)
    .sort((a, b) => FIT_GROUPS[a.group].tier - FIT_GROUPS[b.group].tier || a.distanceKm - b.distanceKm || a.name.localeCompare(b.name))
    .slice(0, options.limit ?? 30);
  return { businesses, counts, total: inRadius.length };
}
