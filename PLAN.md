# Sumo Superdash — Master Project Plan

> Living roadmap for **Sumo Superdash**. We refine this document as new ideas emerge, and create GitHub Issues **one phase at a time** (3–5 issues per phase) rather than all up front.

---

## 1. Game Concept & Controls

**Sumo Superdash** is a humorous, physics-driven top-down 2D sumo wrestling game built for both **desktop mouse** and **mobile/tablet touch**.

### Core Mechanics
* **Circular Wrestlers:** Each wrestler is a 2D rigid-body circle inside a circular sumo ring (*dohyo*) bordered by a straw bale rope (*tawara*).
* **Pull-to-Dash (Direct Pull):**
  * Press anywhere on your wrestler and drag **in the direction you want the force to go** (unified mouse + single-finger touch via Pointer Events).
  * **Center Pull:** Pulling from near the center applies pure linear impulse (fast straight charge).
  * **Off-Center Pull:** Pulling off-center applies both linear impulse and **rotational torque ($\tau = r \times F$)**, spinning your wrestler.
  * **Pacing:** A short dash cooldown / stamina ring prevents click-spam and rewards well-aimed charges and spins.
* **Direct Throw (Close-Range Throw Mechanic):**
  * **Unified Controls (Mouse + Touch):** Whenever an opponent or training dummy is within close reach (`throwReach`), press directly on the **opponent** and drag a violet/magenta force arrow in the direction you want to throw them — no right-click or extra buttons required.
  * **Physics & Feel:** Applies throw impulse and off-center spin to the opponent (with a brief airborne heave lift/shadow arc) while applying a smaller opposite recoil force and follow-through twist to the thrower.
  * **Reach-Break Slip:** If the opponent moves out of allowed throw reach before release, the throw immediately snaps into a weak glancing tug in the aimed direction.
  * **Combo Pacing:** Shares the wrestler's stamina pool with dashing while keeping an independent throw cooldown so players can fluidly chain short closing dashes into close-range throws.
* **Win Condition:** First wrestler whose center crosses outside the ring boundary loses the round (Best of 3 rounds, configurable).

### Three Game Modes
1. **Practice Dojo:** Solo ring with 1+ static or pushable training dummies (wooden *teppo* posts, weighted barrels, bouncy straw dummies) to practice straight dashes, off-center spins, and close-range throws.
2. **1P vs. CPU:** Match against a bot wrestler obeying the **exact same physics and dash/throw inputs** as a human player (Easy / Medium / Hard).
3. **Online 2P (WebSockets):** Real-time head-to-head matches with zero lobby clutter.

---

## 2. Online Multiplayer Design (Zero-Lobby + Free Tier Safe)

### "Straight Into the Ring" UX
Players land directly in a live ring where they can dash around and warm up while waiting:
* **Play with a Friend (Private Ring):** Click **Invite Friend** → creates a private ring with a short **4-letter code** (e.g., `MOCHI`, `YOKO`) + one-click **Copy Invite Link** (`https://.../?room=MOCHI`). Your friend opens the link (or enters the code) and drops straight into your ring → `3–2–1–HAKKEYOI!`
* **Quick Match (Random Opponent):** Click **Quick Match** → a lightweight `Matchmaker` Durable Object pairs you into an open public ring (or creates a new one while you warm up). The moment a second player joins, the match starts.
* **Rematch:** One-click rematch inside the same ring.

### Free-Tier Architecture & Guardrails (Cloudflare Durable Objects)
* **Shared Authoritative Physics:** One pure TypeScript physics module (`src/shared/physics.ts`) runs locally for Practice/CPU and inside a Cloudflare Durable Object per match room for Online 2P.
* **Free-Tier Budget:** Cloudflare Workers Free includes SQLite-backed Durable Objects (100k DO requests/day with incoming WS messages counted 20:1, free outgoing broadcasts, 13,000 GB-s/day compute).
* **Safety Limits:** Soft cap of **20 concurrent online rooms** (40 simultaneous players, configurable via env var) + WebSocket Hibernation + ~2-minute idle timeout.

---

## 3. User Profiles, Customization & Stats (Cloudflare D1 SQLite)

* **Zero-Friction Signup (No Email):** Pick a username and simple password (4–32 characters, no special requirements) → stored in D1 with a random session token in `localStorage`. Guests can jump straight into Practice/CPU and create a profile anytime.
* **Character Customization:** *Mawashi* (belt) color, body tone, topknot style, natural hair color, and eye color — saved in D1 and visible to opponents online.
* **Win / Loss Tracking:** Wins, losses, win streak, and ring-outs (split by vs. CPU and Online 2P) + Top Wrestlers leaderboard.

---

## 4. Tech Stack & Repository Layout

| Layer | Choice |
| :--- | :--- |
| **Language** | TypeScript (end-to-end) |
| **Frontend** | Vite + HTML5 Canvas + clean CSS |
| **Backend** | Cloudflare Worker + Hono (serving static assets, `/api/*`, and `/ws/*`) |
| **Database** | Cloudflare D1 (SQLite) — separate Prod & Preview DBs |
| **Multiplayer** | Cloudflare Durable Objects (SQLite-backed + WebSocket Hibernation) |
| **Testing** | Vitest |

```text
sumo-superdash/
├── AGENTS.md                 # Concise AI workflow & engineering rules
├── PLAN.md                   # Living master plan (this file)
├── wrangler.jsonc            # Cloudflare Worker, Assets, D1, and Durable Objects config
├── migrations/               # D1 SQLite schema migrations
├── src/
│   ├── shared/               # Pure TS physics engine + protocol types (client & server)
│   ├── client/               # Vite app: Canvas renderer, pointer/touch input, UI
│   └── worker/               # Hono API, D1 queries, Matchmaker & Room Durable Objects
├── tests/                    # Vitest unit tests
└── .github/workflows/
    ├── ci.yml                # Typecheck + lint + Vitest on every PR
    ├── preview.yml           # PR preview deploy + D1 preview migrations + PR comment
    └── deploy.yml            # Production deploy + D1 prod migrations on merge to main
```

---

## 5. Phased Roadmap (Just-in-Time Issues)

### Phase 0 — Foundation & Automated Deployment Pipeline
* **Goal:** Prove the full GitHub Issue → Branch → PR → Preview URL → Merge → Production pipeline with a minimal Sumo Superdash app + D1 health endpoint.

### Phase 1 — Core Sumo Physics & Practice Dojo
* **Goal:** Pure 2D circle physics (direct pull, off-center torque/spin, close-range direct throw with recoil & slip-break, ring-out detection) + Practice Dojo with training dummies.

### Phase 2 — 1P vs. CPU Mode & Game Feel
* **Goal:** Best-of-3 match loop, physics-driven CPU wrestler (Easy/Medium/Hard), and visual/tactile polish (dust puffs, impact sparks, spin trails).

### Phase 3 — Profiles, Customization & Win/Loss Stats (D1 SQLite)
* **Goal:** No-email username signup, wrestler customization editor, match result recording, and leaderboard.

### Phase 4 — Online 2P Multiplayer (WebSockets + Durable Objects)
* **Goal:** Authoritative Room Durable Object, client sync/interpolation, Private Ring 4-letter code + invite link, Quick Match auto-pairer, room cap & idle cleanup, online win/loss stats.
