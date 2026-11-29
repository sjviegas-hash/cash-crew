#!/usr/bin/env node
// Regenerates the cached open-data snapshots used by the Network screen (run manually, never at build time):
//   node src/network/data/refresh-snapshots.mjs
// The app only reads the committed JSON files, so the demo works offline.
import { writeFileSync } from "node:fs";

const OUT = new URL("./", import.meta.url);
const FSA_AUTHORITY = { name: "Oxford City", fsaId: 262, code: "269" };
const FSA_URL = `https://api.ratings.food.gov.uk/Establishments?localAuthorityId=${FSA_AUTHORITY.fsaId}&pageSize=5000&pageNumber=1`;
const CATERING_TYPE_IDS = new Set([1, 7841, 7842, 7843, 7844, 7846]);
const DEFRA_DATASET = "https://www.gov.uk/government/statistical-data-sets/wholesale-fruit-and-vegetable-prices-weekly-average";
const DEFRA_CSV = process.env.DEFRA_CSV_URL ?? "https://assets.publishing.service.gov.uk/media/6b001ada2c7ef31e8b207901/fruitvegprices-261123.csv";
const OGL = { licence: "Open Government Licence v3.0", licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" };

const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
const cleanName = (s) => String(s).replace(/\\&/g, "&").replace(/\s+/g, " ").trim();

async function fsa() {
  const res = await fetch(FSA_URL, { headers: { "x-api-version": "2", accept: "application/json" } });
  if (!res.ok) throw new Error(`FSA API ${res.status}`);
  const body = await res.json();
  const all = body.establishments;
  const withCoords = all.filter((e) => e.geocode?.latitude && e.geocode?.longitude);
  const businesses = withCoords
    .filter((e) => CATERING_TYPE_IDS.has(e.BusinessTypeID))
    .map((e) => ({
      fhrsId: e.FHRSID,
      name: cleanName(e.BusinessName),
      category: e.BusinessType,
      categoryId: e.BusinessTypeID,
      postcode: e.PostCode || null,
      lat: round6(e.geocode.latitude),
      lon: round6(e.geocode.longitude),
    }))
    .sort((a, b) => a.fhrsId - b.fhrsId);
  const extractDate = String(body.meta?.extractDate ?? new Date().toISOString()).replace(/\.\d+/, "").replace("+00:00", "Z");
  return {
    source: "Food Standards Agency, Food Hygiene Rating Scheme open data",
    authority: FSA_AUTHORITY,
    endpoint: FSA_URL,
    extractDate,
    ...OGL,
    attribution: `Contains public sector information licensed under the Open Government Licence v3.0. Source: Food Standards Agency food hygiene rating data for ${FSA_AUTHORITY.name}, extracted ${extractDate.slice(0, 10)}.`,
    selection: "Catering premises with coordinates: restaurants/cafés, takeaways, pubs, mobile and other caterers, hotels",
    counts: { directory: all.length, withCoordinates: withCoords.length, included: businesses.length },
    businesses,
  };
}

async function defra() {
  const res = await fetch(DEFRA_CSV);
  if (!res.ok) throw new Error(`Defra CSV ${res.status}`);
  const rows = (await res.text()).trim().split("\n").slice(1).map((l) => l.split(","));
  const series = rows
    .filter(([category, item, variety, , price, unit]) => category === "vegetable" && item === "tomatoes" && variety === "vine" && unit === "kg" && price)
    .map(([, , , date, price]) => ({ date, pencePerKg: Math.round(Number(price) * 100) }))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 8);
  return {
    source: "Defra, Wholesale fruit and vegetable prices (national average wholesale prices of home-grown produce)",
    dataset: DEFRA_DATASET,
    file: DEFRA_CSV,
    published: series[0]?.date,
    ...OGL,
    attribution: "Contains public sector information licensed under the Open Government Licence v3.0. Source: Defra wholesale fruit and vegetable prices.",
    markets: "Birmingham, Manchester and London (Western International); Bristol excluded from week 45 of 2026",
    item: "Tomatoes, vine",
    unit: "kg",
    series,
  };
}

const [fsaSnapshot, defraSnapshot] = await Promise.all([fsa(), defra()]);
writeFileSync(new URL("fsa-oxford-city.json", OUT), `${JSON.stringify(fsaSnapshot, null, 1)}\n`);
writeFileSync(new URL("defra-vine-tomatoes.json", OUT), `${JSON.stringify(defraSnapshot, null, 2)}\n`);
console.log(`FSA: ${fsaSnapshot.counts.included} of ${fsaSnapshot.counts.directory} businesses (extract ${fsaSnapshot.extractDate})`);
console.log(`Defra: vine tomatoes ${defraSnapshot.series[0]?.pencePerKg}p/kg on ${defraSnapshot.series[0]?.date}`);
