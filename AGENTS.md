<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Cash Crew project notes

- Commands: `npm run dev`, `npm test` (Vitest), `npm run lint`, `npm run build`. Node ≥ 22.12 (`.nvmrc` = 24).
- Cash logic lives in `src/cash/` (pure, deterministic, integer pence). UI is in `src/cash/ui/`; shadcn components are in `src/components/ui/`.
- Home page (`src/app/page.tsx`) is the **desk**: one scrolling page with Home (28-day forecast, daily/weekly, plus the ranked Urgent list), Assets (Accounts receivable, Inventory, Prepaid expenses) and Liabilities (Accounts payable, Short-term debts). Code in `src/desk/`: `items.ts` builds rows from the cash engine, network engine and recorded item events (pure); `rank.ts` scores urgency; `revise.ts` turns an owner instruction into a validated, priced proposal; `assistant.ts` is the OpenAI call, the built-in parser and the privacy guard; `server.ts` holds the live demo clock, item-event store and actions; UI in `src/desk/ui/`. APIs: `POST /api/items` (approve, amend revise/execute, accept, simulate) and `POST /api/demo` (reset, clock).
- Owner limits (`src/desk/limits.ts`, pure): a lowest acceptable amount for money owed (default: what keeps the buffer, from the morning cash plan), a maximum fee to delay a bill (default £0) and a lowest price per kg for surplus stock (default: half the Defra price). The owner edits them per item (`POST /api/items` `{action:"limit", itemId, valueMinor}`, stored in `owner-limits`); the AI never sets them. Approve or accept outside a limit returns 409 unless the request includes a `reason`, which is recorded as an internal note. "Do it now" amendments outside a limit are saved as drafts, not executed.
- Rows are only items with an AI proposal or a live conversation. Conversation history is built from recorded item events (`item-events` store); owner instructions are internal and never reach the counterparty (`privateLeak` checks drafted messages).
- AI: set `OPENAI_API_KEY` (optional `OPENAI_MODEL`, default `gpt-6-luna`, Responses API with a strict JSON schema). Without a key a built-in parser handles amounts, dates, buyers, quantities, accept and decline.
- Demo clock starts at Fri 08:00 on reset and runs in real time; `?at=` pins it; `?demo=1` shows the demo bar and simulated replies. 28-day projections are in `src/cash/fixtures/projections.ts` (forecast only; the agents still plan the books' week).
- The previous Today screen (`src/cash/ui/TodayApp.tsx`, `src/crew/ui/*`) is no longer rendered. The deal-events API (`src/app/api/deal-events/`) is unchanged. The Network branch owns `src/network/` and `src/app/network/`.
- Local demo data is stored in `.data/` (git-ignored). Reset it with `DELETE /api/deal-events?confirm=reset-demo` (also clears agent messages and the Network in-memory store).
- Store agents: registry `src/cash/stores.ts`, counterparty books `src/cash/fixtures/network-stores.ts`, rules `src/cash/agents/negotiator.ts` (pure), round orchestration `src/cash/server/agents.ts`, API `src/app/api/agents/`. Agents write only through `recordDealEvent`; inter-store message text must never include balances (see `src/cash/negotiator.test.ts`).
- `src/app/network/page.tsx` is a read-only view over the Network snapshot that keeps `/network` from 404ing; replace it when the full Network screen lands.

## Handoff (current state)

- **Main branch to continue from:** `feature/network-first` (PR #3), deployed at https://cash-crew-theta.vercel.app (Vercel project `cash-crew`, team `steven-b98f`). PR #1 is superseded by #3. PR #2 (`feature/network-actions`, d6853b5: inventory workflow tests and docs) is not merged into #3 yet.
- **App structure (`/`):** three sections: Working capital (agent headline and forecast), Current assets (accounts receivable, inventory) and Current liabilities (cash warnings, urgent payments, extensions). The two asset/liability sections each have **Proposed strategy** (owner approves, agents act) and **Results** (approve, or deny with a note). `?view=assets|liabilities` opens a section; `?demo=1` shows the scenario controls (clock, scripted replies, reset).
- **Agents:**
  - Proposals: `src/crew/negotiator.ts` (owner side, deterministic, floors from the cash engine) and `src/crew/strategy.ts` (sector/category items and results).
  - Execution: `src/crew/agent.ts` (approve and deny), exposed at `POST /api/crew/approve` (`{ids}` or `{deny: {target, comment}}`).
  - Counterparty store agents (Riverside, Cherwell answer from their own books): `src/cash/agents/negotiator.ts` and `src/cash/server/agents.ts`.
  - Network engine (teammate): `src/network/` (cases, workflows) and `/network/api/*`.
- **Shared registry:** `src/crew/registry.ts` (businesses and Cash Crew membership). `src/crew/consistency.test.ts` keeps network cases equal to the cash ledger.
- **Storage:** Upstash Redis (`KV_REST_API_URL`, `KV_REST_API_TOKEN`) when set, which covers the ledger, agent log, mailbox and network-engine state (`src/crew/network-state.ts`). Without it, data stays in local files and memory. `.env.local` from `vercel env pull` points local dev at the **same** Redis as production, so a local reset clears the live demo.
- **Reset the demo:** `POST /api/demo {"action":"reset"}` (clears deal events, bank lines, agent messages, network state, item events, and puts the clock back to Fri 08:00).
- **Deploy:** `npx vercel@66.6.0 deploy --prod` (the Git integration isn't connected, so pushing doesn't deploy).
- **Known gaps:**
  - The deny-note parser only understands an amount, "decline" and "another buyer".
  - Replies from the counterparty store agents show no message text in Results.
  - The surplus, group-buy and IOU "simulate" buttons only appear with `?demo=1`.
