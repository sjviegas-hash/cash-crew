# Cash Crew

Working-capital assistant for small businesses: a Friday cash briefing, agents that plan collections and supplier payments, and a network for agreeing payment terms with counterparties.

## Getting started

Requires Node.js 22.12 or later (see `.nvmrc`) and npm.

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # Vitest
npm run lint
npm run build
```

Built with Next.js (App Router, TypeScript, `src/` layout), Tailwind CSS v4, shadcn/ui (Sheet, Switch, Chart) and Recharts.

## The desk (`/`)

One page with three sections; the top bar jumps between them.

- **Home**: the cash forecast for 7, 14 or 28 days, daily or weekly (weekly plots each week's lowest balance), with the money behind the selected day or week. Beside it, **Urgent**: up to five decisions ranked by the decision deadline, the effect on the cash buffer and what breaks if it slips. Click a row to jump to the item and open it.
- **Assets** (Accounts receivable, Inventory, Prepaid expenses) and **Liabilities** (Accounts payable, Short-term debts): only items with an AI proposal. Columns: label (New / Ongoing / Done), type (Invoice, Group buy, Inventory offload, Renegotiation, Contract, Debt extension), amount, description, AI proposal, Approve / Amend.
- **Renegotiation** compares a supplier's price with the latest Defra wholesale price (cached, dated) and suggests asking for less; **Debt extension** finds the earliest date a repayment can move to that keeps every day above the buffer. Both feed the 28-day forecast (`src/desk/local.ts`, data in `src/cash/fixtures/projections.ts`).
- **Execute** waits 10 seconds with an Undo before anything is sent.
- Click a row to open its **conversation**: Cash Crew, you and the counterparty, in order, built from recorded events. **Amend** opens a chatbox; your note stays internal, then choose **Revise** (review a new draft, then approve) or **Execute** (Cash Crew acts now). Approve and Amend lock once a decision is made and come back when there's a new one, e.g. a counteroffer.

Demo (`/?demo=1`, then **Demo → Reset**): click Riverside in Urgent → Amend → "Ask for £1,500 instead. They helped us out last month." → Revise → Approve → in the conversation, *Riverside counters £1,000* (the clock jumps to 09:05) → the urgent row becomes "Review Riverside's £1,000 counteroffer" → Accept, or Ask AI to revise. Set `OPENAI_API_KEY` to have OpenAI interpret free-form instructions; without it a built-in parser handles amounts, dates, buyers and quantities.

## Previous Today screen: the Friday briefing (`/`)

Fictional demo: **Fennel & Fig Grocers**, an independent Oxford grocer that sells to local businesses. The demo clock starts at Friday 4 December 2026, 08:00 (Europe/London). The opening bank balance is £10,000 and the owner's minimum buffer is £2,000. All money is integer pence.

| Day | In | Out | Close (books only) |
| --- | ---: | ---: | ---: |
| Fri 4 Dec | £3,000 | £4,500 | £8,500 |
| Sat/Sun | £0 | £0 | £8,500 |
| Mon 7 Dec | £2,000 | £6,000 | £4,500 |
| Tue 8 Dec | £0 | £5,500 | **−£1,000** |
| Wed 9 Dec | £4,500 | £1,000 | £2,500 |
| Thu 10 Dec | £2,500 | £1,500 | £3,500 |
| Fri 11 Dec | £4,000 | £2,500 | £5,000 |

- **Forecast** (`src/cash/forecast.ts`): baseline, what-if, and the current forecast built from agreed terms. A move takes an amount off its original date and puts the same amount on the new date. Bank data is the only thing that settles an invoice. The forecast runs through the last changed payment date.
- **Agents** (`src/cash/agents/`): *Receivables* (who can pay before the shortfall, by which payment run or payment link, and why invoices are late), *Payables* (which bills can move, fees, discounts, critical suppliers, shipment dependencies), and *Cash flow* (first breach, gap plus a cushion, and the combination that covers it).
- **Act by**: deadlines come from buyer payment runs (Riverside's Monday run closes Fri 12:00), supplier response deadlines and latest collection times. After 12:00 without an agreement, Riverside switches to a same-day payment link and a backup appears.
- **Why is this late?** Disputes, missing PO, payment-run timing, repeat late payment with extension requests (terms review, no immediate cash impact), and unknown reasons, which are flagged for the owner to confirm.

### Demo steps

1. `npm run dev`, open http://localhost:3000. The headline reads *"Tuesday's cash is £3,000 below your buffer."*
2. Beside the forecast, switch **Collect Riverside early** and **Extend Cherwell payment** on or off. Tuesday's breakdown shows −£1,000 + £1,800 + £1,500 = £2,300, which is £300 above the £2,000 buffer. The bank balance stays £10,000.
3. Click **Riverside Café** to open its invoice sheet (RIV-1042): reason, noon deadline, evidence and **Mark ask as sent**.
4. Open **Demo controls** and set the clock to **Fri 12:01**. The Monday run has closed, so Riverside moves to a payment link (act by 15:00 Monday) with Jericho Deli as a backup.
5. Reset, then rehearse: *08:10 Owner sends both asks* → *08:45 Cherwell agrees* → *09:05 Riverside counters £1,000*. The counteroffer shows only in the what-if until you accept it from Riverside's sheet. After that the headline reads *"Tuesday's cash is £500 below your buffer"* (projected close £1,500) and Jericho Deli £800 becomes the next move.
6. **Replay last event** is ignored as a duplicate. Refresh, or restart the server, and the agreements persist.

## Agent network: store agents negotiate with each other

Riverside Café and Cherwell Packaging also run Cash Crew (fictional books in `src/cash/fixtures/network-stores.ts`). Every store has its own books, buffer and planning agents; stores share deal terms, never balances.

- **Let agents negotiate** (Today, *Agent network*): the owner's agent sends the plan's asks to counterparties that run Cash Crew (never last-resort moves). Each counterparty's agent answers from its own forecast: it takes on as much as it can without any day closing below its own buffer. Riverside can bring forward £1,500 of the £1,800 asked (its Tuesday would otherwise fall below £1,500); Cherwell agrees to Friday.
- **Autopilot** (on by default): the owner's agent accepts a counteroffer only if it keeps the owner's buffer; anything else, or everything when autopilot is off, is handed to the owner under *Negotiations*. With the demo data the headline becomes *"Cash stays above your buffer all week."*
- **Privacy**: messages carry the terms and the shared document only. Each agent's reasoning is shown only to its own store (*View as*), and only the owner sees ledger results.
- Every decision is a deal event, validated like any other, so Today and `/network` show it.
- `GET /api/agents?store=riverside-cafe&at=…` returns that store's private plan and its threads. `POST /api/agents` with `{"action":"negotiate","at":"2026-12-04T08:00","autopilot":true}` runs a round; a repeat round has nothing left to do.

Also on Today: **Message to send** (copyable draft for each ask, counteroffer reply and late-invoice follow-up, in the invoice sheet) and **Bad case** (forecast card takings at the low end of their range; the chart and Tuesday breakdown update, the headline still uses the expected case).

## Deal events API (shared with the Network branch)

`POST /api/deal-events` accepts one JSON object per event:

```json
{"eventId":"demo-riv-counter-01","caseId":"collect-riverside","sourceId":"RIV-1042","kind":"collection","status":"countered","amountMinor":100000,"effectiveDate":"2026-12-07","recordedAt":"2026-12-04T09:05:00Z","evidence":"We can send £1,000 on Monday and pay the rest Wednesday."}
```

- `201 {"eventId","duplicate":false}` for a new event. `200 … "duplicate":true` for an identical replay.
- `409` when an `eventId` is reused with different content, or for a stale reply that is older than the case's latest event.
- `400` or `422` with `{"error"}` for an invalid shape, non-integer pence, a `settled` status (only bank data settles), a case/source mismatch, dates that don't apply, or an amount above the outstanding balance.
- `GET /api/deal-events` returns `{"events":[…]}` in recorded order.
- `DELETE /api/deal-events?confirm=reset-demo` resets the demo data: deal events, simulated bank lines, agent messages and the Network screen's in-memory threads.
- Cases: `collect-riverside` (RIV-1042, `collection`) and `extend-packaging` (PKG-209, `supplier_extension`). Network links use `/network?case=…`.

Demo data persists in `.data/` (git-ignored). Set `CASH_CREW_DATA_DIR` to move it.
