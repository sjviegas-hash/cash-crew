# Network (feature folder)

Owner: Network branch. Code lives in `src/network/` and `src/app/network/`. Steven's branch owns `/`, the
cash forecast and `/api/deal-events`; this feature talks to it only through that HTTP contract.

## Run

```bash
npm install
npm run dev                 # http://localhost:3000/network
npm test                    # Vitest, includes src/network/**/*.test.ts
npm run build
```

No model or Devin credentials are needed: replies are interpreted deterministically. All data used at
runtime is cached in the repo, so the pitch works offline.

## Demo (about 3 minutes)

1. Open `/network?case=collect-riverside` (the Today screen links here). Demo clock: Fri 4 Dec 2026, 08:00.
2. **Send proposal** (£1,800 of RIV-1042 on Mon 7 Dec). Act by Fri 4 Dec, 12:00: Riverside's Monday run cutoff.
3. In the demo inbox click **Counter: £1,000 Monday** → **Record reply**. The verbatim reply sits next to the
   extracted terms (£1,000 GBP, Mon 7 Dec, £3,500 stays Wed 9 Dec). A `countered` event is posted as a preview.
4. **Accept counteroffer** → a separate `agreed` event (100000 pence, 2026-12-07) is posted to the ledger.
5. Open **Cherwell Packaging** → **Send proposal** → preset **Agree Friday** → `agreed` 150000 on 2026-12-11.
6. **Back to Today** (carries `?at=` so the briefing sees events recorded at the demo time).
7. Featured card: **Review match** on "40 kg of surplus vine tomatoes" → Sheet with buyer fit, quantity,
   pickup window, £1.20/kg offer, £48 proceeds and the Defra £1.30/kg benchmark (23 Nov 2026). Offer → buyer
   confirms (simulated) → confirm → move clock to 16:30 → record collection (transfer record).
8. Tabs: **Nearby businesses** (FSA map + ranked list), **Group buying** (Drops out → reprice), **Stock IOU**.

Edge cases from **Demo controls** and the presets: Missing PO (blocker + document follow-up due before the
next run cutoff), Ambiguous ("something next week" → asks for amount and date), Decline, Asks for more time
(kept for the terms review), Fri 12:05 then accept (cutoff passed → needs fresh confirmation), Outage or
Lost ack then **Retry** (same event ID, one ledger entry).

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
