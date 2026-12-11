# Browser E2E (Playwright) — local only

Full-stack smoke tests that drive the **real** app in a browser: login → chat →
real agent → SSE → rendered output. They confirm the UI actually wires up and
renders a run — something the agent evals (which read the DB) don't check.

**These are local-only.** They're slow and nondeterministic (real LLM + live
backend), so they are deliberately **not** in CI. CI runs only the deterministic
Tier-1 tests (`npm test`).

## Setup

```bash
npm install                 # installs @playwright/test
npx playwright install chromium
```

You need a working dev environment: `.env.local` with `DATABASE_*`, an LLM
key (`ANTHROPIC_API_KEY`, or the provider `LLM_PROVIDER` names; a stored `llm`
section wins over both), `AUTH_SECRET`, `ORG_CONFIG_PACK=acme` (or another
sign-in config), and (for data questions) a Snowflake connection. Run `npm run db:push` once if the schema isn't applied.

Sign-in admits only the pack's `org.allowedEmailDomains`. acme's is
`example.com` (`packs/acme/org.yaml`), so the default `test@example.com` signs
in; with another pack, set `E2E_EMAIL` to an address in an allowed domain, or put
your own domain in `allowedEmailDomains` as [packs/acme/README.md](../packs/acme/README.md)
suggests.

## Run

```bash
npm run e2e         # headless; starts/ reuses the dev server on :3000
npm run e2e:ui      # Playwright UI mode (watch/debug)
npm run e2e:headed  # see the browser
```

`webServer.reuseExistingServer` is on, so if you already have `npm run dev`
running it's reused; otherwise Playwright starts one.

Env overrides: `E2E_BASE_URL` (default `http://localhost:3000`), `E2E_EMAIL`
(default `test@example.com`; must be in an allowed domain, see Setup).

## What's covered

- `chat.spec.ts` — login via the dev Credentials provider, send a message, assert
  the user message renders and an assistant `.prose` reply appears.
- `databases.spec.ts` — Settings → Databases: find PostgreSQL by searching "Supabase",
  fill the form, test (the test route is mocked with `page.route`, so no database
  has to be reachable) and save for real; then the database and its typed secret
  are deleted. Skips while no org config is saved, or while the org queries the
  `SNOWFLAKE_*` env (its first database must be that account). Needs
  `ENCRYPTION_SECRET` for the typed secret and an admin dev login.
- `papers.spec.ts` — two browsers open one new paper: text typed in one shows up
  in the other, and a comment started in one reaches the other's Comments panel.
  The paper is deleted at the end. Needs a database, but no LLM or warehouse.
- `__mobile-check.spec.ts` — a review aid, not a gate. See below.

## Mobile sweep (`__mobile-check.spec.ts`)

Walks the app at 390×844 (Chromium mobile emulation, not the `iPhone 13` device
descriptor — that pins WebKit, which isn't installed), writes one screenshot per
surface for eyeballing, and logs a horizontal-overflow report for each.

```bash
npx playwright test e2e/__mobile-check.spec.ts
SHOT_DIR=/tmp/shots npx playwright test e2e/__mobile-check.spec.ts
```

`SHOT_DIR` is where the PNGs land; it defaults to `test-results/mobile-shots`,
which is already gitignored.

It covers the static routes plus the dynamic ones (`/chat/<id>`,
`/dashboard/<id>`, `/share/<id>`, `/workflows/<id>/<sessionId>`), discovering ids
from the running app — the first conversation in the history drawer, the first
dashboard card, and so on. A surface with no data in your environment is
**skipped with a `--- SKIP` line in the log** rather than failing the run, so
read the log before trusting a green result.

The overflow check only flags boxes that escape the viewport to the right with
no clipping or scrolling ancestor — i.e. portalled menus, toasts and dialogs.
Content clipped by `AppFrame` is the fix working, and `documentElement.scrollWidth`
can't exceed `clientWidth` any more, so it isn't asserted on.

Selectors live in `e2e/auth.ts` (login) and `chat.spec.ts`. The composer is
matched by its placeholder ("Ask about your data…") and submits on Enter. Add
flows here (dashboards, artifacts/charts rendering, multiplayer) as needed —
prefer role/text/placeholder selectors over brittle class chains.
