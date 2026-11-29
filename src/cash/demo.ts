import type { DealEvent } from "./types";

/**
 * Rehearsal script for the fictional Friday scenario. Fixed eventIds make every step safe to replay.
 * "riv-full" and "riv-counter" are alternative endings: reset between them.
 */
export interface DemoStep {
  id: string;
  label: string;
  /** Demo clock (London) to show once the step has been recorded. */
  clock: string;
  events: DealEvent[];
  alternativeTo?: string;
}

const riverside = { caseId: "collect-riverside", sourceId: "RIV-1042", kind: "collection" as const, effectiveDate: "2026-12-07" };
const packaging = { caseId: "extend-packaging", sourceId: "PKG-209", kind: "supplier_extension" as const, amountMinor: 150_000, effectiveDate: "2026-12-11" };

export const DEMO_STEPS: DemoStep[] = [
  {
    id: "asks",
    label: "08:10 Owner sends both asks",
    clock: "2026-12-04T08:15",
    events: [
      { eventId: "demo-pkg-propose-01", ...packaging, status: "proposed", recordedAt: "2026-12-04T08:10:00Z", evidence: "Owner asked Cherwell Packaging to take PKG-209 on Fri 11 Dec instead of Tue 8 Dec." },
      { eventId: "demo-riv-propose-01", ...riverside, status: "proposed", amountMinor: 180_000, recordedAt: "2026-12-04T08:12:00Z", evidence: "Owner asked Riverside Café to include £1,800 of RIV-1042 in Monday's payment run." },
    ],
  },
  {
    id: "pkg-agrees",
    label: "08:45 Cherwell Packaging agrees",
    clock: "2026-12-04T08:50",
    events: [{ eventId: "demo-pkg-agree-01", ...packaging, status: "agreed", recordedAt: "2026-12-04T08:45:00Z", evidence: "Cherwell Packaging: Friday 11th is fine for PKG-209." }],
  },
  {
    id: "riv-full",
    label: "09:05 Riverside agrees £1,800",
    clock: "2026-12-04T09:10",
    alternativeTo: "riv-counter",
    events: [{ eventId: "demo-riv-agree-01", ...riverside, status: "agreed", amountMinor: 180_000, recordedAt: "2026-12-04T09:05:00Z", evidence: "Riverside Café: we'll add £1,800 to Monday's payment run." }],
  },
  {
    id: "riv-counter",
    label: "09:05 Riverside counters £1,000",
    clock: "2026-12-04T09:10",
    alternativeTo: "riv-full",
    events: [{ eventId: "demo-riv-counter-01", ...riverside, status: "countered", amountMinor: 100_000, recordedAt: "2026-12-04T09:05:00Z", evidence: "We can send £1,000 on Monday and pay the rest Wednesday." }],
  },
];

export const CLOCK_PRESETS = [
  { label: "Fri 08:00", at: "2026-12-04T08:00" },
  { label: "Fri 11:59", at: "2026-12-04T11:59" },
  { label: "Fri 12:01", at: "2026-12-04T12:01" },
  { label: "Mon 12:01", at: "2026-12-07T12:01" },
];
