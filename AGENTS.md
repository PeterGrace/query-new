# AGENTS.md

Notes for coding agents working in this repository. `CLAUDE.md` has the
codebase's patterns and pitfalls; `README.md` and `docs/DEVELOPMENT.md` the
full setup.

## Overview
Next.js 16 full-stack app (App Router) for AI-powered data analytics over Snowflake. See `CLAUDE.md` and `README.md` for full details.

## Services

| Service | How to run | Notes |
|---|---|---|
| PostgreSQL 16 | `docker run -d --name query-postgres -p 5432:5432 -e POSTGRES_USER=querynew -e POSTGRES_PASSWORD=querynew -e POSTGRES_DB=querynew -v query-postgres:/var/lib/postgresql/data postgres:16` | As in the README's [Local development](README.md#local-development); `docker start query-postgres` after a reboot. With a Postgres of your own, create a database and set `DATABASE_*` in `.env.local` to match. Must be running before the dev server. |
| Next.js dev server | `npm run dev` | Runs on port 3000 |

## Key commands
Standard npm scripts in `package.json`: `npm run dev`, `npm run build`, `npm run lint`, `npm run db:push`, `npm test`.

## Environment
- `.env.local` must exist with database and auth secrets. Copy from `.env.local.example`.
- PostgreSQL connection (the example's defaults, matching the container above): `localhost:5432`, user `querynew`, password `querynew`, database `querynew`, SSL disabled.
- Local sign-in is the email-only dev login, restricted to the allowed domains of the pack `ORG_CONFIG_PACK` names (`.env.local.example` sets `acme`, whose domain is `example.com`; see `src/lib/auth/config.ts`). Use `test@example.com` for local testing.
- `ANTHROPIC_API_KEY` is required for AI chat functionality but the app starts and serves pages without a valid key.
- Snowflake credentials are optional; the app runs without them but analytics features won't work.

## Gotchas
- The Drizzle ORM schema uses a custom `app` PostgreSQL schema (not `public`). `npm run db:push` creates it automatically.
- `DATABASE_SSL=false` is required for local PostgreSQL (the example's default).
- The `next.config.ts` uses `output: "standalone"` which is for Docker production builds; dev mode (`npm run dev`) works normally and ignores this.
- `npm run lint` exits 0: older `react-hooks` findings are warnings (`eslint.config.mjs`), but CI's lint check (`scripts/lint-changed.mjs`) still fails on new ones. Lint the files you changed with `npx eslint <files>` (see `CLAUDE.md`).
- The git hooks' AI security review is off unless `SECURITY_AUDIT_ENABLED=1` is set; otherwise they skip in one line (see `CLAUDE.md`).
- `npm test` runs the Vitest unit suite (`*.test.ts` / `*.test.tsx` next to the code, plus `evals/**/*.test.ts` and `packs/**/*.test.ts`); it needs no database or network. Agent evals (`*.eval.ts`) run separately with `npm run eval` and call the LLM.
