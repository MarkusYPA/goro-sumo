# AGENTS.md — Sumo Superdash

Concise guide for AI agents and human contributors working on **Sumo Superdash**. Keep this file short and up to date so new sessions orient cheaply without wasting tokens.

## Restricted Folders
* **Never read, list, search, or modify anything inside `settings/`.** Treat the `settings/` directory as strictly off-limits in all sessions and tool calls.

## Workflow Rules (GitHub-Driven, Human-Gated)
1. **Never work directly on `main`.** Every issue gets a dedicated branch: `feat/issue-<N>-<short-slug>` or `fix/issue-<N>-<short-slug>`.
2. **Only implement approved issues.** Issues start as `backlog`; only pick up an issue when explicitly asked by the user (typically labeled `ready`).
3. **Small vertical slices.** Keep PRs focused on one issue. If an issue grows too large, suggest splitting it before coding.
4. **Always verify locally before opening a PR:**
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
5. **PRs must link their issue** (`Closes #<N>`) and include concise testing notes for the live Cloudflare PR preview URL.
6. **Keep `PLAN.md` and `AGENTS.md` current** when architecture, scripts, or bindings change.

## Architecture & Conventions
* **Shared Physics (`src/shared/`):** Must stay pure, deterministic TypeScript with **zero DOM or Cloudflare-specific imports** so it runs identically in the browser, Vitest, and Cloudflare Durable Objects.
* **Client (`src/client/`):** Vite + TypeScript + HTML5 Canvas. Use **Pointer Events** so mouse and touch share one input path. Always provide a touch equivalent for right-click actions (e.g., Grab button).
* **Worker (`src/worker/`):** Hono router on Cloudflare Workers serving static assets, `/api/*` (D1 SQLite), and `/ws/*` (Durable Objects).
* **Cloudflare Config (`wrangler.jsonc`):**
  * Keep `compatibility_date` current.
  * Keep `observability.enabled = true` and `observability.traces.enabled = true`.
  * Run `npx wrangler types` whenever bindings change in `wrangler.jsonc`.
  * Keep production and preview D1 databases strictly separated.

## Token-Efficiency Guidelines
* Read `AGENTS.md` and `PLAN.md` first instead of broadly scanning the repo.
* Prefer targeted file reads and unit tests over speculative edits.
* Let deterministic checks (`tsc`, Vitest, CI) validate code rather than extra reasoning turns.

## Useful Commands
- `npm run dev` — Local Vite + Cloudflare Worker dev server
- `npm test` — Run Vitest unit tests (`npm run test:watch` for watch mode)
- `npm run typecheck` — TypeScript check (`tsc --noEmit`)
- `npm run build` — Production Vite + Worker build
- `npm run cf-typegen` — Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`
- `npm run db:migrate:local` — Apply D1 SQL migrations to local SQLite dev DB
