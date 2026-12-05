# How Sumo Superdash Was Set Up & How It Works

This guide explains the architecture, tooling choices, and end-to-end setup behind **Sumo Superdash** so another developer (or your future self) can understand how this AI-assisted, GitHub-driven project operates—or replicate the same pattern for a new project.

---

## 1. Goals & Design Philosophy

This repository was designed to test a practical, low-friction, heavily AI-assisted workflow with five concrete constraints:

1. **Human-gated control:** Never auto-trigger an AI agent simply because an issue is opened. Issues sit in `backlog` until a human explicitly approves them, preventing scope drift and wasted quota.
2. **Zero-friction cloud testing:** Every Pull Request deploys automatically to an isolated staging URL so the reviewer can test changes in a browser or phone without running anything locally.
3. **\$0 free-tier full-stack hosting:** Static frontend, REST API, SQLite database, and future WebSocket multiplayer all hosted on one free platform without idle sleep/pauses.
4. **Strict environment isolation:** PR previews must never read or mutate production database records.
5. **AI token efficiency:** Small, clean TypeScript files, concise repo instructions (`AGENTS.md` + `PLAN.md`), and free deterministic checks in CI (TypeScript + Vitest + Vite build) minimize wasted AI context and retries.

---

## 2. Tooling & Architecture Choices

### AI + GitHub Flow: Antigravity + GitHub CLI (`gh`)
* **Why not auto-triggered cloud bots on issue creation?** Unsupervised triggers burn quota on rough ideas and often go down the wrong architectural path.
* **Why Antigravity + `gh` CLI?** Antigravity runs interactively using an existing **Google AI Pro** subscription and interacts with GitHub via `gh` (creating issues, updating labels, opening PRs, inspecting GitHub Actions logs).
* *(Historical note: Google's asynchronous GitHub coding agent **Jules** entered read-only wind-down in November 2026 and shut down in December 2026 as Google consolidated agentic coding into Antigravity. If hands-free cloud triggers inside GitHub Actions are ever wanted later, `google-github-actions/run-gemini-cli` with a separate free Google AI Studio API key can be added alongside this workflow.)*

### Hosting, Database & Real-Time Multiplayer: Cloudflare Workers + D1 + Durable Objects
* **Single free platform:** One Cloudflare free account covers:
  * **Workers Static Assets** for serving the Vite SPA (`dist/client/`).
  * **Cloudflare Workers + Hono** for `/api/*` and `/ws/*` routes.
  * **Cloudflare D1 (SQLite)** for user profiles, customization, and win/loss stats (5 GB free, 5M reads/day, 100k writes/day, never pauses when idle).
  * **Cloudflare Durable Objects (SQLite-backed + WebSocket Hibernation)** for real-time 2P matches on the Workers Free plan (100k DO requests/day with incoming WebSocket messages counted 20:1, free outgoing broadcasts, 13,000 GB-s/day compute).
* **Shared Pure Physics (`src/shared/`):** Because the physics module has zero DOM or Cloudflare imports, the exact same TypeScript code runs in the browser (Practice & CPU modes), in Vitest unit tests, and inside Durable Objects (authoritative online multiplayer).

---

## 3. How the Project Was Set Up (Step-by-Step Blueprint)

If you want to replicate this exact workflow on another project, here is the sequence we followed in **Phase 0**:

### Step 1 — Living Plan & Agent Rules First
Before writing any application code, we committed two concise root documents to `main`:
* **`PLAN.md`:** High-level game design, architecture, free-tier guardrails, and phased roadmap.
* **`AGENTS.md`:** Strict workflow rules (never commit to `main`, branch naming, required local checks, PR linking, Cloudflare best practices) and a compact repo map so every new AI session starts oriented in 1–2 file reads.

### Step 2 — GitHub Repository, CLI & Workflow Labels
1. Installed GitHub CLI (`gh`) and authenticated once (`gh auth login`).
2. Created the private repository (`gh repo create sumo-superdash --private --source=. --remote=origin --push`).
3. Created workflow labels (`backlog`, `ready`, `in-progress`, `phase-0`, `phase-1`) and opened only the first 3 **Phase 0** issues (all starting in `backlog`).

### Step 3 — Cloudflare Account, Scoped Token & Two D1 Databases
1. Created a free Cloudflare account and copied the **Account ID**.
2. Created a scoped **API Token** with:
   * `Account → Workers Scripts → Edit`
   * `Account → D1 → Edit`
   * `Account → Account Settings → Read`
3. Added `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as **GitHub Actions Repository Secrets** (never committed to git or shared in chat).
4. Created two separate D1 SQLite databases in the Cloudflare Dashboard:
   * `sumo-superdash-prod`
   * `sumo-superdash-preview`

### Step 4 — Unified Vite + Cloudflare Worker App (Issues #1 & #2)
* Used **`@cloudflare/vite-plugin`** with **Vite 6**, **Hono**, **Vitest**, and **Wrangler 4**.
* Running `npm run dev` starts both Vite HMR and the local Cloudflare Worker / Miniflare runtime together.
* Running `npm run build` outputs both the client SPA (`dist/client/`) and the Worker bundle (`dist/sumo_superdash/`) plus `.wrangler/deploy/config.json`, which Wrangler automatically uses during deploys and previews.
* Configured `wrangler.jsonc` with:
  * Current `compatibility_date` and `observability.enabled = true` + `observability.traces.enabled = true`.
  * `assets.not_found_handling = "single-page-application"` and `assets.run_worker_first = ["/api/*", "/ws/*"]`.
  * Top-level production D1 binding (`sumo-superdash-prod`, `APP_ENV = "production"`) + `preview_database_id` pointing to `sumo-superdash-preview`.
  * A dedicated **`previews` block** overriding `DB` to `sumo-superdash-preview` and `APP_ENV = "preview"` so Cloudflare Worker Previews never touch production data.
* Generated and committed `worker-configuration.d.ts` via `npm run cf-typegen` (`wrangler types`) so TypeScript checks work cleanly in CI without extra codegen steps.
* Added `migrations/0001_init.sql` and a live `GET /api/health` endpoint that pings D1 (`SELECT 1`), checks `schema_version`, and surfaces status right on the app's landing screen.

### Step 5 — GitHub Actions CI/CD & PR Previews (Issue #3)
We split automation into three focused workflows under `.github/workflows/`:

1. **`ci.yml`** *(every PR & push to `main`)*
   * Runs `npm ci`, `npm run typecheck`, `npm test`, and `npm run build`.
   * Uses concurrency cancellation so pushing a quick follow-up commit cancels the stale run.
2. **`preview.yml`** *(PR `opened`, `synchronize`, `reopened`, `closed`)*
   * **On open/push:** Re-verifies typecheck & tests → applies pending SQL migrations to the isolated preview D1 DB (`npx wrangler d1 migrations apply DB --remote --preview -y -c wrangler.jsonc`) → builds → runs `npx wrangler preview --name "pr-<N>" --json` → extracts the live `.preview.urls[0]` URL → posts or updates a single sticky PR comment (identified by an HTML comment marker via `actions/github-script@v7`, avoiding extra third-party actions).
   * **On close/merge:** Deletes the preview environment (`npx wrangler preview delete --name "pr-<N>" --worker-name sumo-superdash -y -c wrangler.jsonc`) and updates the PR comment.
3. **`deploy.yml`** *(push to `main` or manual `workflow_dispatch`)*
   * Verifies typecheck & tests → applies D1 migrations to `sumo-superdash-prod` (`npx wrangler d1 migrations apply DB --remote -y -c wrangler.jsonc`) → builds → deploys production with `npx wrangler deploy`.

---

## 4. Practical Gotchas Solved Along the Way

A few subtle Cloudflare + Vite + GitHub Actions details that were caught and resolved during setup:

* **Wrangler `--json` stdout prefix:** `npx wrangler preview --json` prints human-readable asset upload progress lines before the JSON payload. In `preview.yml`, we strip everything before the opening `{` (`sed -n '/^{/,$p'`) before passing stdout to `jq`.
* **Explicit `-c wrangler.jsonc` for D1 migrations:** After `vite build`, `.wrangler/deploy/config.json` redirects Wrangler to `dist/sumo_superdash/wrangler.json`. Running D1 migrations *before* the build with `-c wrangler.jsonc` keeps migration paths deterministic.
* **Both `preview_database_id` and `previews.d1_databases`:** Wrangler's `d1 migrations apply --remote --preview` reads `preview_database_id` on the top-level D1 binding, while `wrangler preview` uses the `previews` block to bind the preview Worker. Setting both keeps migrations and runtime previews pointed at `sumo-superdash-preview`.
* **Separate `vitest.config.ts`:** Keeping Vitest's config separate from `vite.config.ts` prevents `@cloudflare/vite-plugin` from interfering with fast pure-Node unit tests.
* **Non-interactive CI flags:** Passing `-y` to both `wrangler d1 migrations apply` and `wrangler preview delete` prevents CI jobs from hanging on confirmation prompts.

---

## 5. How Feature Development Proceeds From Here

With Phase 0 complete, every new feature follows the same repeatable loop:
1. Create a small, scoped GitHub issue (`backlog`).
2. Approve it when ready (`Start #N`).
3. Review the PR and test the live Cloudflare Preview URL.
4. Merge to `main` to ship automatically to production.
