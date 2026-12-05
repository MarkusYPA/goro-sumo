# AI-Driven Development Workflow — User Manual

This manual is your day-to-day playbook for steering **Sumo Superdash** through GitHub Issues, Antigravity, and GitHub Actions—with minimal work on your local computer and tight control over both project direction and AI token usage.

---

## 1. The Workflow at a Glance

```text
  [You / AI jot down ideas]
              │
              ▼
   GitHub Issue (label: backlog)   ◀── Nothing runs automatically here!
              │
              │  You decide it's next ("Start #N")
              ▼
   Antigravity creates branch      ◀── feat/issue-N-short-slug
   implements, runs tests & build
              │
              ▼
   Pull Request opened (Closes #N)
              │
              ├──▶ GitHub Actions: CI (typecheck, Vitest, build)
              └──▶ GitHub Actions: PR Preview
                     • Migrates isolated preview D1 DB
                     • Deploys live URL: https://pr-N-sumo-superdash.<subdomain>.workers.dev
                     • Posts clickable link in PR comments
              │
              ▼
   You play-test the Preview URL   ◀── Browser or phone, nothing to run locally!
              │
       ┌──────┴──────┐
       ▼             ▼
  Request tweak   Click "Merge pull request" on GitHub
  in Antigravity        │
                        ├──▶ Issue #N closes automatically
                        ├──▶ PR Preview environment is deleted
                        └──▶ GitHub Actions deploys main to Production
```

**Core principle:** You stay in the driver's seat. Creating an issue never triggers coding automatically—work only starts when you explicitly approve an issue.

---

## 2. Managing GitHub Issues & Labels

You can create, edit, or reorder issues anytime from GitHub's web UI or mobile app, or ask Antigravity to draft them for you.

### Label Meanings
| Label | Meaning |
| :--- | :--- |
| `backlog` | Idea or planned task. Safe to brainstorm here; nothing starts automatically. |
| `ready` | Approved by you to be implemented next. |
| `in-progress` | Currently being worked on in a feature branch / open PR. |
| `phase-0`, `phase-1`, ... | Groups issues by milestone phase from `PLAN.md`. |

### Writing Good Issues for AI
Smaller, focused issues produce cleaner PRs and burn far fewer tokens:
* **One vertical slice per issue:** Aim for a single testable outcome (e.g., *"Add off-center torque & spin indicator"* rather than *"Build the whole physics engine and UI"*).
* **Include acceptance criteria:** 2–4 bullet points describing what you want to see when you open the PR Preview URL.
* **Create issues just-in-time:** Only create the next 3–5 issues for the current phase. If you have a future idea, either add it to `PLAN.md` or file a quick `backlog` issue.

---

## 3. Working With Antigravity (Prompt Cheat Sheet)

Because `AGENTS.md` and `PLAN.md` live in the repository root, Antigravity automatically knows the project's rules, folder structure, and commands.

### Common Prompts
* **Start an approved issue:**
  > `Start #12`
  *(Antigravity syncs `main`, creates `feat/issue-12-...`, marks `#12` `in-progress`, implements it, runs `typecheck`/`test`/`build`, pushes, opens the PR with `Closes #12`, and checks CI.)*
* **Plan the next phase's issues:**
  > `Let's create the Phase 1 issues in backlog based on PLAN.md`
* **Adjust the plan when new ideas pop up:**
  > `Update PLAN.md to add a Sudden Death shrinking ring after 45 seconds`
* **Request changes on an open PR after testing the Preview URL:**
  > `On PR #12, the spin feels too strong when dragging near the edge — tone down torque by ~30% and push an update`
  *(Pushing a new commit to the PR branch automatically redeploys the exact same Preview URL!)*

---

## 4. Testing & Merging Pull Requests

Once Antigravity opens a PR:

1. **Check the PR status checks** on GitHub:
   * **CI / Typecheck, Test & Build** should be green.
   * **PR Preview / Deploy Cloudflare Preview** should be green.
2. **Open the Preview URL** posted in the PR comment (works on desktop and mobile):
   * Verify the new feature or bugfix directly in your browser.
   * Check the bottom status badge (or `/api/health`) to confirm `[preview] — API ok · D1 ok`.
   * *Remember:* Previews use the separate `sumo-superdash-preview` database, so testing never touches production data.
3. **Decide:**
   * **Looks good:** Click **Merge pull request** (or **Squash and merge**) on GitHub. Wait ~30 seconds and production updates automatically, the issue closes, and the PR preview is cleaned up.
   * **Needs tweaks:** Tell Antigravity what to adjust, or leave comments on the PR and ask Antigravity to address them.

---

## 5. Keeping Your Google AI Pro Token Usage Lean

* **Start a fresh conversation per issue (or per phase):** Long chat threads resend the entire history on every turn. Once a PR is merged, starting a fresh chat lets Antigravity orient cheaply from `AGENTS.md` + `PLAN.md`.
* **Use `/compact`** if a single debugging session gets long.
* **Keep issues small:** One clear slice = fewer back-and-forth retries.
* **Let CI catch mechanical mistakes:** GitHub Actions runs `tsc --noEmit`, Vitest, and `vite build` for free on every push.
* **Match model weight to the task:** Use lighter/faster models for docs, styling, or simple UI tweaks; reserve heavier reasoning models for physics math and WebSocket multiplayer sync.

---

## 6. Routine Maintenance & Troubleshooting

* **GitHub CLI (`gh`) not found in a new terminal:** If an already-open IDE terminal doesn't see `gh` on `PATH`, run `& "C:\Program Files\GitHub CLI\gh.exe" ...` in PowerShell (or restart the IDE).
* **Re-deploy production manually:** Go to GitHub **Actions → Deploy Production → Run workflow** (`workflow_dispatch`).
* **Rotating your Cloudflare API Token:** Create a new token in Cloudflare (`Workers Scripts: Edit`, `D1: Edit`, `Account Settings: Read`) and update `CLOUDFLARE_API_TOKEN` under GitHub **Settings → Secrets and variables → Actions**.
* **Checking failed CI or Preview logs:** Click the red check on the PR in GitHub, or ask Antigravity *"Check why PR #N failed CI"*.
* **Preview URL visibility:** Cloudflare `*.workers.dev` preview URLs are publicly reachable by default (without requiring login). If you ever need private previews, enable Cloudflare Access on your preview domain.
