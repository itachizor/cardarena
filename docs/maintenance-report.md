# CardArena 2.0.1 — Historical Maintenance, Operational Risks & Hygiene Report

Date: 2026-10-22 · Historical `2.0.1` snapshot (`10 test files, 190 passing tests`)

> **Historical snapshot only:** PASS/test statements and the linked release-era assessments describe the repository as of 2026-10-22, not current verification. Current workspace evidence and NOT RUN items are in [`release-readiness-audit.md`](release-readiness-audit.md).

Historical Release Report: [`release-readiness-report.md`](release-readiness-report.md) · Historical UI/UX Report: [`ui-ux-and-bug-fix-report.md`](ui-ux-and-bug-fix-report.md)

---

## 1. Problems Discovered & Resolved Across Maintenance Passes

### Pass 1 — CardArena 2.0 Quality Recovery & UI/UX Audit
1. **Hash Router Query-String Matching Defect (`apps/web/src/app/router.ts`):**
   - `currentPath()` stripped `#` without stripping query parameters (`?game=pasur`), routing `/#/online?game=pasur` to 404. Fixed by stripping query strings in `currentPath()` and exposing `currentQuery()`.
2. **Waiting Room Multi-Game Seat Capacity & Metadata (`apps/web/src/screens/room.ts`):**
   - Rendered 4 seats even for 2-player games and did not pass live WebSocket connection status into `ArenaTableRenderer`. Fixed to slice seats to `room.maxPlayers` and display localized game badges.
3. **Shop Purchase Restore Button Disabled (`apps/web/src/screens/shop.ts`):**
   - Enabled `[data-testid="restore-purchases"]` for signed-in users and wired it to `POST /api/shop/restore`.
4. **Visual & Responsive Table Fixes (`apps/web/src/features/arena/game-tables.ts`, `table.css`, `screens.css`):**
   - Fixed `'sound'` icon on the 9 multi-game tables, preserved 7 Klondike columns on mobile (`repeat(7, minmax(0, 1fr))`), fixed RTL team badge wrapping, and adjusted mobile/tablet hero felt height.
5. **SQLite WAL Checkpointing & Obsolete Screenshot Cleanup:**
   - Checkpointed `data/cardarena.sqlite-wal` (`3.1 MB → 0 KB`) while preserving all user/match records, added automatic WAL checkpointing (`wal_autocheckpoint = 200` and `wal_checkpoint(TRUNCATE)` on close) in `apps/server/src/db.ts`, and replaced superseded 1.0 debug captures with 17 verified CardArena 2.0 screenshots in `screenshots/`.

### Pass 2 — Gameplay, Modal, Animation, Room Lifecycle, Security & Load Verification (`v2.0.1`)
6. **Confirmation Modal Resolution Order (`apps/web/src/core/modal.ts`):**
   - Fixed `openModal()` callback ordering so `action.onSelect()` runs before `options.onClose()`, ensuring `confirmModal()` resolves `true` on Confirm.
7. **Card Double-Tap, Drag-to-Play & Flight Animation (`apps/web/src/features/game/card-flight.ts`, `table-view.ts`, `game-tables.ts`):**
   - Added `DoubleTapTracker`, Pointer Events drag-to-play with `pointercancel`/`lostpointercapture` cleanup and `.card--snap-back`, and source-to-destination `CardFlightAnimator`.
8. **Online Room Lifecycle, Non-Team Forfeits & Seat Authorization (`apps/server/src/rooms.ts`, `app.ts`, `stats.ts`, `purchases.ts`):**
   - Fixed post-match `createRoom()` / `joinRoom()` detachment from `'finished'` rooms, non-team and non-Hokm team forfeit win/score attribution, `GET /api/rooms/mine` filtering, `POST /api/rooms/:code/ready` seat membership authorization (`403 FORBIDDEN`), `POST /api/friends/invite` validation, `MatchHistoryEntry.won` accuracy, and closed-room deletion in `cleanupIdleRooms()`.
9. **Game Rules Edge Cases, Deadlock Resolution & Tie-Breaking (`packages/games/src/`):**
   - Enforced `INVALID_SEAT` across all 10 games, fixed Rummy Ace-high (`Q-K-A`) melds and empty-stock `drawStock` guard, resolved Crazy Eights blocked-round deadlocks by lowest hand value, validated wild `8` suit names, and returned all tied winning seats in `outcome()`.
10. **Security Headers, Version Consistency, CI & Load Testing:**
    - Added `Content-Security-Policy` and HTTPS-aware production `Strict-Transport-Security` in `apps/server/src/app.ts`, synchronized package versions to `2.0.1`, added `.github/workflows/ci.yml`, and verified up to `75` concurrent rooms (`300` WebSocket clients) via `scripts/load-test.ts`.

---

## 2. Operational Risks & Maintenance Instructions

1. **In-Memory Active Room State (`apps/server/src/rooms.ts`):**
   - Active rooms live in process memory (`RoomService.rooms`). Restarting the Node.js process terminates in-progress matches (completed and forfeited matches are persisted in SQLite). Schedule maintenance windows or drain active rooms (`GET /api/health` + checking active rooms) before restarting.
2. **Single-Node SQLite Concurrency (`data/cardarena.sqlite`):**
   - `better-sqlite3` runs in `WAL` mode with `busy_timeout = 5000` and handles `75` concurrent rooms (`300` clients) on a single node with `0` database errors. Do not mount `data/cardarena.sqlite` over NFS or shared network filesystems; for multi-node horizontal scaling, migrate to PostgreSQL (`infra/postgres/001_schema.sql`) and Redis pub/sub.
3. **Database Backups & Rollback:**
   - Back up SQLite online prior to upgrades using:
     ```bash
     sqlite3 ./data/cardarena.sqlite ".backup './data/cardarena.sqlite.bak-$(date +%Y%m%d%H%M%S)'"
     ```
   - Never delete `.sqlite-wal` or `.sqlite-shm` files while the server is running or before running `PRAGMA wal_checkpoint(TRUNCATE)`.
4. **Rate Limiting Behind Reverse Proxies:**
   - In production (`NODE_ENV=production`), `app.set('trust proxy', 1)` is enabled so per-IP rate limiters read the client IP from the first trusted reverse proxy (`X-Forwarded-For`). Ensure your reverse proxy (Nginx/Caddy/Cloudflare) strips untrusted `X-Forwarded-For` headers.

---

## 3. Verification Progression Summary

- **Pass 1 Baseline (`039226c`):** `10 test files, 159 tests passing`.
- **Pass 2 & UI/UX Redesign Release (`v2.0.1`):** Added **31 regression tests**, bringing the verified suite to **10 test files, 190 tests passing (`0 failed, 0 skipped`)**, plus 4-stage load testing (`npm run test:load`) up to `75` concurrent rooms (`300` WebSocket clients).
