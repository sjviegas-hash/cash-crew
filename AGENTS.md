<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Cash Crew project notes

- Commands: `npm run dev`, `npm test` (Vitest), `npm run lint`, `npm run build`. Node ≥ 22.12 (`.nvmrc` = 24).
- Cash logic lives in `src/cash/` (pure, deterministic, integer pence). UI is in `src/cash/ui/`; shadcn components are in `src/components/ui/`.
- Today screen: `src/app/page.tsx`. API: `src/app/api/deal-events/`. The Network branch owns `src/network/` and `src/app/network/`.
- Local demo data is stored in `.data/` (git-ignored). Reset it with `DELETE /api/deal-events?confirm=reset-demo`.
