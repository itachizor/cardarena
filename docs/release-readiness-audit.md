# Verification Evidence — CardArena 2.2.0

**Snapshot:** 2026-10-27 (UTC)
**Purpose:** Record commands actually run in this workspace. This document is evidence only; it gives **no release-readiness verdict**.

## Executed checks

| Check | Result | Evidence |
| --- | --- | --- |
| Clean dependency install / lockfile | **PASS** | `npm ci`: 297 packages added, 304 audited, 0 vulnerabilities. |
| TypeScript | **PASS** | `npm run typecheck` exited 0. |
| ESLint + TypeScript | **PASS** | `npm run lint` exited 0. |
| Production build | **PASS** | `npm run build` exited 0; Vite transformed 155 modules and built the web bundle, and the server bundle completed. |
| Packaging hygiene | **PASS** | `npm run package:check`: 279 tracked files, 0 forbidden artifacts. The check now requires `data/backups` ignore rules and rejects tracked paths below that directory; `data/backups/` was not opened or changed. |
| Unit / web Vitest suite | **PASS** | `npm run test:unit`: 8 files, 227 tests passed. |
| Focused pre-release unit checks | **PASS** | `apps/server/test/config.test.ts`, `admin-user-service.test.ts`, and `auth-service.test.ts`: 3 files, 32 tests passed. |
| Full Vitest suite | **INCOMPLETE — environment blocked** | `npm test` exited 1: 14 files discovered; 11 passed, 3 server suites failed during setup, 259 tests passed and 78 were skipped. All three setup errors were `ECONNREFUSED 127.0.0.1:5432` before DB-backed assertions could run. |

The three blocked suites are `apps/server/test/http.test.ts` (39 cases), `apps/server/test/realtime.test.ts` (18), and `apps/server/test/multigame.test.ts` (21). The 78 skipped cases are the tests in those suites; they are **not** reported as passing.

## Not run

| Check | Status and reason |
| --- | --- |
| Disposable PostgreSQL / live DB suites / migrations | **NOT RUN.** No `docker`, `podman`, `postgres`, `initdb`, `pg_ctl`, or `psql` executable is available. No existing database was used. |
| Real-browser or phone QA, including bfcache | **NOT RUN.** No Chromium, Chrome, or Firefox executable is available. JSDOM coverage—including ten synthetic `pagehide`/`pageshow` cycles—is not browser verification. |
| Docker image build | **NOT RUN.** Docker/Podman are unavailable. |
| Live HTTP smoke, online multiplayer E2E, and load test | **NOT RUN.** These require a running PostgreSQL-backed server; online browser E2E also requires a real Playwright browser. |

## Current behavior covered by automated tests

- Persisted `pageshow` handling re-renders the current route, while non-persisted `pageshow` is ignored. The JSDOM regression test cycles ten times and checks route registration and realtime-client counts.
- Offline Hokm and multi-game saves are scoped to the current user (including anonymous `null` identity), expire after the documented 24-hour `updatedAt` TTL, clear on logout/account switch, reject legacy/corrupt/wrong-user saves, and tolerate throwing storage reads/writes.
- Production database-password policy, `SUPPORT_CONTACT` bounds/default, escaped `ILIKE` wildcards, and the suspended-account contact response have focused unit coverage. The DB-backed HTTP assertion for the suspended-account response is present but remains unexecuted because PostgreSQL was unavailable.

## Items still requiring external verification

1. Run the three PostgreSQL suites against a disposable `cardarena_test` database on a supported PostgreSQL version; then run `npm test` to completion.
2. Build/run the Docker Compose stack in a disposable environment and exercise health, migrations, and `SUPPORT_CONTACT` behavior.
3. Follow the real-phone bfcache and audio steps in [`pre-release-checklist.fa.md`](pre-release-checklist.fa.md), confirming `pageshow.persisted === true` on actual iOS Safari and Android Chrome.
4. Run live HTTP smoke, four-context online E2E, and load tests against an isolated test environment if those gates are required for the deployment.
