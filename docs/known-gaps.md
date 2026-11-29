# CardArena — Known Boundaries & Current Validation Gaps (`v2.2.0`)

**Updated:** 2026-10-27. This document records known product boundaries and verification gaps; it is not a release-readiness verdict.

## 1. Current verification gaps for this workspace

- **PostgreSQL suites:** `npm test` could not complete because the server integration suites could not connect to `127.0.0.1:5432` (`ECONNREFUSED`). The 78 test cases in HTTP, realtime, and multigame suites were skipped after three suite setup failures; they were not verified in this run.
- **Disposable database and migrations:** No Docker/Podman/PostgreSQL server/client tools are installed here. Live migration, HTTP, realtime, online E2E, and load checks are **NOT RUN**.
- **Real browser / phone bfcache:** Router recovery has JSDOM coverage, including ten synthetic `pagehide`/`pageshow` cycles, but this is not a real-browser test. Confirm `pageshow.persisted`, room recovery, audio behavior, and duplicate-connection absence on actual iOS Safari and Android Chrome using [`pre-release-checklist.fa.md`](pre-release-checklist.fa.md).
- **Docker image:** Docker/Podman build and Compose verification are **NOT RUN** in this workspace.
- **Offline save policy:** Active Hokm and multi-game offline saves are identity-scoped and expire 24 hours after their last `updatedAt`; anonymous saves are supported. Saves from older schema versions are discarded rather than migrated. Storage access can fail without crashing the app; those environments cannot guarantee persistence.
- **Version source of truth:** The changelog, root/workspace package manifests, lockfile and `/api/config` report `2.2.0`. The older 2.0.1/2.1 reports below are historical snapshots, not current evidence.
- **Database compatibility:** The declared minimum is PostgreSQL 15; Compose and CI pin PostgreSQL 17. SQL syntax was reviewed for the declared baseline, but PostgreSQL 15 was not live-tested in this workspace.

Current command-by-command evidence is maintained in [`release-readiness-audit.md`](release-readiness-audit.md). No status here should be interpreted as an overall readiness verdict.

---

## 2. Single-Instance In-Memory Active Room State

- **Current architecture:** Active room state, turn timers, disconnect grace timers, per-room lock queues, and WebSocket registries are held in memory in a single authoritative `@cardarena/server` process. PostgreSQL stores durable user/session data, room metadata, completed/void matches, participant scores, and deal commitments.
- **Crash/restart behavior:** On startup, `reconcileStaleStateOnStartup()` closes stale waiting/ready/playing rooms, marks unfinished matches void with `server_restart`, and removes orphaned invitations. Active hands are not resumed after a process restart.
- **Horizontal scaling:** Multiple app instances need sticky routing or distributed coordination/shared state (for example Redis/pub-sub). This workspace's load test was not run; no current throughput or p95 latency claim is made here.

---

## 3. Public Matchmaking Queue (`501 NOT_IMPLEMENTED`)

- Online multiplayer uses private six-character room codes and friend invitations. `/api/config` advertises `matchmakingEnabled: false`; public matchmaking is not implemented.
- Skill-rated public queues would require rating calibration, anti-collusion controls, and game-specific seat-count matching.

---

## 4. Real-Money / Store Payment Provider (`501 PAYMENTS_NOT_CONFIGURED`)

- `/api/config` advertises `paymentsEnabled: false`. Free cosmetics can be claimed/equipped; live purchase fulfillment requires a store receipt-verification provider and production credentials.

---

## 5. Email / External Identity Recovery

- Accounts use username/passphrase authentication. No email address or phone number is collected, so unauthenticated self-service password reset is not available.

---

## 6. Catalog Freeze vs. Full 49-Game Library

- All 49 registered game packages remain in the source tree and are covered by TypeScript/unit/AI checks. By default, `ENABLED_GAMES` limits online room creation to the 10 primary release games; `ENABLED_GAMES=*` enables the full registry.
- Real-browser QA across the game catalog is not evidenced by this workspace's JSDOM or unit-test runs and remains a separate manual/Playwright check.
