# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Dalaly (`دلالي`) is a **local, offline-first Windows desktop app** for an Iraqi real-estate brokerage office: Electron shell + Vue 3/Vuetify renderer + local Fastify API + local PostgreSQL. The UI is Arabic/RTL and user-facing strings (including API error messages) are written in Arabic.

`docs/ARCHITECTURE.md` is the authoritative description of layer boundaries and conventions — read it before any non-trivial change, and update it when a boundary moves.

## Commands

pnpm 10+ workspace (`apps/desktop`, `apps/renderer`, `server`). Node 20+.

```bash
pnpm dev              # Vite renderer + Electron (waits for 127.0.0.1:5173)
pnpm build            # server + renderer builds, then asserts dist assets exist
pnpm start            # run Electron against the production build
pnpm typecheck        # server tsc, renderer vue-tsc, Electron syntax check
pnpm lint             # ESLint (eslint.config.mjs, defects only), then pnpm typecheck
pnpm format           # prettier across all three workspaces
pnpm test             # fast unit tests only; no database required
pnpm perf -- --app <win-unpacked>  # startup/memory/API timings of a packaged build (docs/PERFORMANCE.md)
pnpm perf:business    # business lists, reports and postings against the plan's targets (built server/dist)
pnpm db:migrate       # apply Drizzle migrations
pnpm db:seed          # (also db:seed:reset)
pnpm package          # fetches pinned cloudflared, then portable + NSIS installer into apps/desktop/release
```

### Tests

`pnpm test` runs the fast `node:test` files via `tsx` (including the contract document model, `scripts/contract-document.test.ts`) and needs no database (CI runs it with typecheck and build on `windows-latest`, `.github/workflows/ci.yml`). Everything heavier is a separate `@dalaly/server` script and **does** touch PostgreSQL — those suites create and drop their own `dalaly_*` databases using `DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD` (set `DB_NAME` to an existing database such as `postgres` for the `tsx` suites). CI's `database` job runs them on Linux against a PostgreSQL service; a new database suite needs a step there, and anything it cannot run is listed with its reason in the workflow and `README.md`.

```bash
# one file
pnpm --filter @dalaly/server exec tsx --test scripts/location.test.ts
# one test by name
pnpm --filter @dalaly/server exec tsx --test --test-name-pattern "<name>" scripts/startup.test.ts

pnpm --filter @dalaly/server build                 # runtime suites run server/dist
pnpm --filter @dalaly/server test:runtime          # also :phase1 … :phase5, :spaces
pnpm --filter @dalaly/server test:removal:backup   # backup round trip; retired contract metadata refused
pnpm --filter @dalaly/server test:maps:runtime
pnpm --filter @dalaly/server test:startup:electron # real Electron launch, needs a display
```

### Web demo mode (capture only)

`pnpm demo:reset` then `pnpm dev:web` serves the same Vue app in a plain browser for screenshots. Fully isolated: `.env.web-demo`, `dalaly_demo` database, API on 45699, web on 5199, data in `server/data/web-demo`. It must never be wired into the Electron app, the production build, or the dev database.

## Architecture essentials

Three processes: **Electron main** spawns the **Fastify API** as an `ELECTRON_RUN_AS_NODE` child on `127.0.0.1:34567`, which owns the only PostgreSQL connection. The **renderer** talks HTTP to the API for all business data and uses IPC only for native capabilities.

- **Startup is asynchronous**: the API listens immediately and prepares the database in the background (`infrastructure/database/startup.ts`), while `main.js` polls `/api/health` for `CHECKING` / `SETUP_REQUIRED` / `READY` / `ERROR` (after the first `CHECKING` it uses `?wait=1`, which the API answers when preparation settles). See `docs/STARTUP_FLOW.md`. No default admin exists — the first administrator is created from the setup screen.
- **Auth**: every route except health/setup/login (`publicPaths` in `modules/auth/auth.hooks.ts`) needs a bearer token; routes declare RBAC with `requirePermission("<domain>.<action>")`. Anonymous setup mutations are additionally restricted by `requireLocalSetup`. Starting or stopping the Cloudflare tunnel needs `remote_access.manage` (Super Admin only by default), not `settings.update`. A per-launch `INTERNAL_TOKEN` authenticates main-process calls (setup proxy, scheduled backup).
- **Database limits**: one pool config (`buildPoolConfig` in `infrastructure/config.ts`); PostgreSQL cancels any statement after 15 s and the central handler turns that into an Arabic 503. Anything that may legitimately run longer (backup, restore, migrations) starts its transaction with `SET LOCAL statement_timeout = 0`.
- **Server module shape** (`server/src/modules/<domain>/`): `routes` parse input with the module's zod `schema`, then call `repository` (queries, mapping, audit). Add a `service` only when logic spans tables, files, or processes (auth, backup, matching, setup, images). Use `shared/utils/parse-id.ts` for route ids and `shared/validation/fields.ts` for optional field schemas. Responses are snake_case via `toApiObject`. Throw `DomainError(status, message)` (`shared/errors.ts`) for a failure the user should read and let the central handler in `server.ts` answer it; don't catch errors in routes to reword them. Every error body is `{ code, message }` (plus `issues` for zod failures), with an Arabic message.
- **Renderer** is organized by type (`pages/`, `components/`, `composables/`, `services/`, `platform/`, `constants/`, `utils/`, `types/`). One service module per API area; `services/api.service.ts` holds the token, 401 handling, and `ApiError` — and deliberately uses a single API base URL (port fallback breaks CORS). Renderer types in `types/` mirror API shapes **by hand**, so changing a response shape means editing both sides; `test:contract` (`server/scripts/api-contract.test.ts`) compares real responses with the `T` of each service's `request<T>(path)` call and fails on drift.
- **Option lists and Arabic labels live in `constants/`** (e.g. `RENT_PERIODS` / `RENT_PERIOD_LABELS`); don't re-declare them per component. Numbers and dates render with Latin digits through `utils/format.ts`.
- **Contracts** (`modules/agreements`, renderer `pages/Contract*` and `components/contracts/`): exactly four built-in templates (factory definitions in code, an office's customised copy and version history in the database), drafts saved against `draft_rev`, and issued revisions that are never updated. The document model, field resolution, issue checks and HTML renderer are one shared module, `server/src/shared/contract-document/`, which the renderer imports through the `@contract-document` alias — keep it free of Node and DOM APIs. See `docs/ARCHITECTURE.md`, "Contracts".
- **Field privacy** (`modules/privacy`, `docs/ARCHITECTURE.md` "Field privacy"): hidden business fields reach the renderer as `******`, masked centrally by a `preSerialization` hook from the key rules in `privacy.registry.ts`; only a Super Admin unlocks (PIN again, in-memory, per session). A new business column needs its keys in the registry, a new text search must skip hidden columns (`visibleMatches`), and a new full-replace update route goes in `EDIT_TARGETS`. DB suites start with privacy off unless they pass `{ privacy: "default" }` to `removalTestContext`.
- **Native capabilities** need five pieces: a validated IPC handler in `apps/desktop/src` (check the sender with `ipc-guard.js`), a `preload.cjs` method, a typed entry in `apps/renderer/src/env.d.ts`, and implementations in both `platform/electron.ts` and `platform/web.ts`. Windows run with `contextIsolation` + `sandbox` and no `nodeIntegration`.

## Hard constraints

- **Migrations in `server/drizzle` are append-only** — never edit or delete a shipped one (`run-migrations.ts` fails if an applied migration's hash changed — the hash covers raw bytes, so `.gitattributes` pins their line endings; keep new migrations LF as drizzle-kit writes them). Generate with `pnpm --filter @dalaly/server db:generate`.
- The retired contract/studio system has no removal path (owner decision, 2026-10-24): old contract tables, rows and files on an existing install are left untouched, and no migration may drop or rewrite them. **Any future cleanup of legacy contract data, or destroying its historical documents, requires separate user approval after a backup and a real restore test** — see `docs/CONTRACT_SYSTEM_REMOVAL_MAP.md`. Retired permission and setting namespaces stay inactive through `modules/rbac/key-policy.ts`. The current contracts feature (Contract Studio, 2026-10-26) is a new module named `agreements` (tables `agreement_*`, permissions `agreements.*`, API `/api/agreements`) so it never reads or reactivates those legacy names. Note `legal_type` and the "عقد زراعي 117/35" property attribute are ownership data that stay.
- Operational scope is people, properties, rentals, requests, matching, contracts, general documents, settings, and backup. Property and contract PDFs use Electron's bundled engine and contract Word files are written by the API (yazl) — no standalone browser or Office dependency.
- Remote access via `tools/cloudflared/cloudflared.exe` is optional; the app must keep working with that file absent. The binary is not tracked: the packaging scripts run `pnpm fetch:cloudflared`, which downloads the version pinned in `scripts/fetch-cloudflared.mjs` and checks its SHA-256. `pnpm build`, `pnpm dev` and the tests must not need the file or the network.
- Commits follow Conventional Commits (`feat(scope):`, `fix:`, `refactor:`, `docs:`, `chore(tests):`).
