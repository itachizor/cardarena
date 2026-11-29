# Testing & Verification — CardArena 2.2.0

**Updated:** 2026-10-27
This is a workspace verification record, not a release-readiness verdict. The latest evidence snapshot is [`release-readiness-audit.md`](release-readiness-audit.md); test-file coverage is mapped in [`test-inventory.md`](test-inventory.md).

## Commands

```bash
npm ci
npm run typecheck
npm run lint
npm run test:unit
npm test
npm run build
npm run package:check
```

PostgreSQL-backed integration suites must use an isolated disposable test database (`TEST_DATABASE_URL` pointing to `cardarena_test`); do not use production data. See [`pre-release-checklist.fa.md`](pre-release-checklist.fa.md) for the current Persian checklist and real-phone browser steps.

## Latest executed results

| Command | Result |
| --- | --- |
| `npm ci` | **PASS** — 297 packages added; 304 audited; 0 vulnerabilities. |
| `npm run typecheck` | **PASS** — exit code 0. |
| `npm run lint` | **PASS** — exit code 0. |
| `npm run test:unit` | **PASS** — 8 files, 227 tests passed. |
| `npm test` | **INCOMPLETE** — exit code 1; 14 files discovered, 259 tests passed, 78 skipped, and 3 PostgreSQL suite setup failures caused by `ECONNREFUSED 127.0.0.1:5432`. The skipped cases were not executed. |
| `npm run build` | **PASS** — web and server builds completed. |
| `npm run package:check` | **PASS** — 279 tracked files, 0 forbidden artifacts. The rule explicitly checks backup-path exclusion without opening `data/backups/`. |

## Database and browser boundaries

- The HTTP, realtime, and multigame server suites require PostgreSQL. No disposable DB was started: Docker, Podman, PostgreSQL server/client, `initdb`, and `pg_ctl` are not installed in this environment. DB migrations and live HTTP/online/load checks are therefore **NOT RUN** here.
- Real-browser and real-phone QA are **NOT RUN**. The repository has JSDOM tests for route recovery, offline-save handling, and ten simulated bfcache cycles, but JSDOM is not a browser and does not verify actual browser bfcache, touch, rendering, audio autoplay policy, or WebSocket behavior on a phone.
- Docker image/Compose verification is **NOT RUN** because Docker/Podman are unavailable.

Do not convert these environment-limited results into a full-suite, live-DB, browser, or release-readiness PASS claim.
