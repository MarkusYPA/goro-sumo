# Sumo Superdash

A top-down 2D physics sumo game built for **mouse and touch**, running on **Cloudflare Workers**, **Cloudflare D1 (SQLite)**, and **Durable Objects**.

## Live Environments

| Environment | URL | Notes |
| :--- | :--- | :--- |
| **Production** | [sumo-superdash.markus-amberla.workers.dev](https://sumo-superdash.markus-amberla.workers.dev) | Auto-deployed on merge to `main` ([Health API](https://sumo-superdash.markus-amberla.workers.dev/api/health)) |
| **PR Previews** | `https://pr-<N>-sumo-superdash.markus-amberla.workers.dev` | Created per Pull Request (posted as a PR comment) and deleted automatically on merge/close |

---

## What Is Sumo Superdash?

Each wrestler is a 2D rigid-body circle inside a circular sumo ring (*dohyo*). You win a round by forcing your opponent out of the ring first.

### Core Controls
* **Pull-to-Dash (Left mouse drag / 1-finger drag):** Press on your wrestler and pull directly in the direction you want to apply force.
  * **Center pull:** Pure linear force for a fast straight charge.
  * **Off-center pull:** Adds rotational torque ($\tau = r \times F$) so your wrestler spins.
* **Grab & Release (Right-click on desktop / dedicated Grab button on touch):** Latch onto your opponent's *mawashi* (belt) when in reach. Combine a grab with an off-center spin pull to swing and fling your opponent out of the ring.

### Planned Game Modes
1. **Practice Dojo:** Solo ring with static and pushable training dummies to practice charges, off-center spins, and grab-throws.
2. **1P vs. CPU:** Single-player matches against a physics-aware bot using the exact same pull and grab mechanics.
3. **Online 2P (WebSockets):** Drop straight into a live ring with zero lobby clutter—either via **Quick Match** or a **4-letter Private Room Code / Invite Link** to play a friend.

### Profiles & Stats
* Lightweight, no-email username profiles stored in Cloudflare D1 (SQLite).
* Customizable wrestler appearance (*mawashi* color, style, emblem) and win/loss tracking.

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Client** | Vite + TypeScript + HTML5 Canvas (unified Pointer Events for mouse & touch) |
| **Shared Physics** | Pure TypeScript (`src/shared/`) — zero DOM or Cloudflare imports so it runs identically in browser, Vitest, and Durable Objects |
| **Backend** | Hono on Cloudflare Workers (`src/worker/`) serving static assets, `/api/*`, and `/ws/*` |
| **Database** | Cloudflare D1 (SQLite) with SQL migrations in `migrations/` (strictly separated Production & Preview DBs) |
| **Testing** | Vitest (`tests/`) |

### Repository Layout

```text
sumo-superdash/
├── README.md                  # Game overview & local dev instructions (this file)
├── PLAN.md                    # Living roadmap & feature design
├── AGENTS.md                  # Concise AI workflow rules & coding conventions
├── docs/
│   ├── WORKFLOW_MANUAL.md     # Day-to-day user manual for operating this AI + GitHub flow
│   └── HOW_IT_WAS_BUILT.md    # Setup & architecture guide for others
├── wrangler.jsonc             # Cloudflare Worker, Assets, D1 (prod & previews) config
├── migrations/                # Cloudflare D1 SQLite migrations
├── src/
│   ├── shared/                # Pure TS game constants, physics, and protocol types
│   ├── client/                # Vite + HTML5 Canvas frontend
│   └── worker/                # Hono Worker API & WebSocket endpoints
├── tests/                     # Vitest unit tests
└── .github/workflows/
    ├── ci.yml                 # Typecheck, unit tests, and production build on every PR
    ├── preview.yml            # Per-PR Cloudflare Preview URL + preview D1 migrations + cleanup
    └── deploy.yml             # Production D1 migrations + Cloudflare Worker deploy on main
```

---

## How It Runs

### In the Cloud (Cloudflare Workers)
The production app and every Pull Request preview run as a single **Cloudflare Worker** bundle built by Vite (`@cloudflare/vite-plugin`):
* Static frontend files (`dist/client/`) are served via Cloudflare **Workers Static Assets** with SPA fallback (`not_found_handling: "single-page-application"`).
* Requests to `/api/*` and `/ws/*` are routed directly to the Hono Worker (`run_worker_first`), which queries Cloudflare **D1** (and, in Phase 4, **Durable Objects** for real-time matches).
* `GET /api/health` verifies live Worker and D1 SQLite connectivity and reports the active environment (`production`, `preview`, or `local`).

### Running Locally

Prerequisites: **Node.js 22+** and **npm**.

```bash
# 1. Install dependencies
npm install

# 2. Apply SQLite migrations to the local Miniflare D1 database
npm run db:migrate:local

# 3. Start the local dev server (Vite frontend + Cloudflare Worker runtime)
npm run dev
```

### Verification Commands

```bash
npm run typecheck    # TypeScript check (tsc --noEmit)
npm test             # Run Vitest unit tests (or `npm run test:watch`)
npm run build        # Build production Worker + client bundles into dist/
npm run cf-typegen   # Regenerate worker-configuration.d.ts after editing wrangler.jsonc
```

---

## Documentation Index

* **[PLAN.md](PLAN.md):** Living feature roadmap and phased milestones.
* **[AGENTS.md](AGENTS.md):** Rules and repo map used by AI coding agents.
* **[docs/WORKFLOW_MANUAL.md](docs/WORKFLOW_MANUAL.md):** User manual for managing issues, prompting the AI, testing PR previews, and merging releases.
* **[docs/HOW_IT_WAS_BUILT.md](docs/HOW_IT_WAS_BUILT.md):** Deep-dive explanation of how this AI-driven GitHub + Cloudflare setup was designed and built.
