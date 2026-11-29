# Network (feature folder)

One home, no separate Network tab: the crew home at `/` shows the forecast, the agents' proposed actions and
the crew (Steven's `src/crew/`, `src/cash/`), all running on this network engine. This folder provides the
engine (`domain/`, `server/`, `/network/api/*`) and the **Network opportunities** section rendered at the
bottom of the home (`ui/NetworkWorkflows.tsx`). `/network?case=…` redirects to `/?case=…`.

## Run

```bash
npm install
npm run dev                 # http://localhost:3000
npm test                    # Vitest, includes src/network/**/*.test.ts
npm run build
```

No model or Devin credentials are needed: replies are interpreted deterministically. All data used at
runtime is cached in the repo, so the pitch works offline.

## Demo

1. Open `/` (demo clock Fri 4 Dec 2026, 08:00). Approve the agents' proposals: the network engine sends
   Riverside the £1,800 ask and Cherwell the PKG-209 move, posting `proposed` events to `/api/deal-events`.
2. Riverside's counter ("We can send £1,000 Monday and pay the rest Wednesday.") is a `countered` preview;
   only owner acceptance posts the separate `agreed` 100000 / 2026-12-07 event. Cherwell agrees to Friday:
   `agreed` 150000 / 2026-12-11. The forecast then shows Tuesday £1,500, £500 below the buffer, Friday £5,000.
3. Scroll to **Network opportunities**: **Review match** on "40 kg of surplus vine tomatoes" opens the
   Sheet with buyer fit, quantity, pickup window, £1.20/kg offer, £48 proceeds and the Defra £1.30/kg
   benchmark (23 Nov 2026). Offer → buyer confirms (simulated) → confirm → move the clock to 16:30 →
   record collection (transfer record against lot LOT-TOM-1203).
4. Tabs: **Nearby businesses** (map + ranked list from the FSA register; selecting highlights both),
   **Group buying** (£360 alone vs £330 delivered, £30 saving; "Drops out" reprices to £12/case),
   **Stock IOU** (accept, hand over, return 3 then 2; at Mon 18:00 the remainder shows overdue).

Edge cases covered by the engine and its tests: missing PO (blocker + document follow-up due before the next
run cutoff), ambiguous replies (asks for amount and date), declines, extension requests kept for the terms
review, the noon-Friday cutoff (Monday needs fresh confirmation), outage or lost acknowledgement then retry
(same event ID, one ledger entry).

## Contract with the cash ledger

- `POST /api/deal-events`, one object per event, exactly these fields: `eventId, caseId, sourceId, kind,
  status, amountMinor, effectiveDate, recordedAt, evidence`. Statuses: proposed, countered, agreed, declined.
- Event IDs are stable per decision: `net-<riv|pkg>-<status>-<nn>-<content hash>`. Retries resend the stored
  payload, so a timeout plus a retry is acknowledged as `duplicate: true` and recorded once.
- Events for one case are delivered in order; a failed event holds later ones back (no stale replies).
- Terms are checked on the server against the source document before posting (outstanding balance, working
  days, collection before the expected date, extension after the scheduled date and by the latest date).
- If `/api/deal-events` doesn't answer `{"events":[...]}`, events go to an in-memory **demo ledger** with the
  same semantics, labelled "briefing display check pending". Override with `NETWORK_LEDGER=live|demo` and
  `DEAL_EVENTS_URL`. Server calls send `x-vercel-protection-bypass` when `VERCEL_AUTOMATION_BYPASS_SECRET` is set.
- Events written by Today for the same case are imported into the thread before each action.

## Read-only terms-review history

`GET /network/api/history[?relationship=riverside-cafe][&format=csv]` returns extension requests and payment
blockers per relationship with the same `caseId` and `sourceId` as the deal events, plus a per-relationship
summary (`repeat: true` when there are two or more requests in 180 days).

## Data

- **Fictional:** Fennel & Fig Grocers, all customers, suppliers and network members (including Ember & Basil
  Pizza), invoices, messages and amounts. The counterparty inbox is simulated; no emails or payments are sent.
- **Real, cached:** Food Standards Agency food hygiene rating data for Oxford City
  (`data/fsa-oxford-city.json`, extracted 29 Nov 2026) and Defra wholesale fruit and vegetable prices
  (`data/defra-vine-tomatoes.json`, vine tomatoes £1.30/kg on 23 Nov 2026). Both are Open Government Licence
  v3.0. Directory businesses are only ever shown as "Potential match". Refresh with
  `node src/network/data/refresh-snapshots.mjs`.

State is in memory (one Node process). On serverless hosting a cold start resets the network threads; run
locally for the pitch.
