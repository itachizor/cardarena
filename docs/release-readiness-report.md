# CardArena 2.0.1 — Historical Release-Readiness Report

Date: 2026-10-22 · Version: `2.0.1` · Runtime: Node.js `v20.20.2`, TypeScript `5.7`, Vitest `2.1.9`, Playwright Chromium `156.0.8078.4`

> **Historical snapshot only:** Its PASS/READY results and deployment verdict describe the `v2.0.1` state tested on 2026-10-22; they are not current verification. Current workspace evidence and NOT RUN items are in [`release-readiness-audit.md`](release-readiness-audit.md), which makes no release-readiness verdict.

---

## 1. Executive Summary

CardArena `2.0.1` is a bilingual (`English LTR` / `Persian فارسی RTL`) 10-game card platform with shared deterministic TypeScript rules engines, information-safe AI bots, authoritative WebSocket multiplayer rooms, interactive card flight & drag/double-tap controls, and SQLite persistence.

### Overall Release Verdict
- **Single-Node Web Deployment (Private Online Rooms + 10 Offline Games + Free Cosmetic Shop):** **RELEASE-READY**
- **Multi-Node Clustered Deployment / Paid Store Monetization / Native Android APK-AAB:** **NOT YET RELEASE-READY (Explicitly Blocked by External Infrastructure & Credentials — see §11–§15)**

All **190 automated tests across 10 test files**, production web build (`npm run build`), REST smoke suite (`11/11`), 10-game Playwright Chromium browser QA (`npm run qa:browser`), 4-browser WebSocket online E2E match (`npm run qa:online`), 4-stage concurrency load test up to **75 concurrent rooms / 300 concurrent WebSocket clients** (`npm run test:load`), and production dependency security audit (`npm audit --omit=dev`) were executed and passed with zero errors. See [`docs/ui-ux-and-bug-fix-report.md`](ui-ux-and-bug-fix-report.md) for the complete UI/UX redesign and bug-fix report.

### Account-System & Data Protection Compliance
- **Zero account or authentication files were modified** (`git diff 039226c -- apps/server/src/auth.ts apps/web/src/screens/auth.ts apps/web/src/core/session.ts apps/web/src/screens/profile.ts` is completely empty).
- Existing SQLite data (`data/cardarena.sqlite`) and WAL state were preserved intact; all automated unit, integration, and load tests use isolated `:memory:` or temporary `os.tmpdir()` databases.

---

## 2. Major Fixes & Files Changed

| Defect / Area | Root Cause | Fix Implemented | Files Changed |
| --- | --- | --- | --- |
| **1. Leave-Match & Confirmation Modal (`BUG-01`)** | `openModal()` invoked `closeModal()` (firing `options.onClose()`) *before* `action.onSelect()`, causing `confirmModal()` to resolve to `false` even when Confirm was clicked; rapid double-clicks could spawn duplicate modals; finished matches still prompted to forfeit. | Extracted `teardownDom(restoreFocus)` so `action.onSelect()` runs before `options.onClose()`; added `leaving` in-flight guards; skipped forfeit prompt when match is already `finished` / `matchOver`; added network-error toast + guaranteed local socket/timer cleanup. | `apps/web/src/core/modal.ts`, `apps/web/src/screens/game-offline.ts`, `apps/web/src/screens/table-multi.ts`, `apps/web/src/screens/room.ts` |
| **2. Online Room Lifecycle, Non-Team Forfeits & Seat Authorization (`BUG-02`, `BUG-07`)** | (a) Players stayed mapped in `this.userRoom` after `status = 'finished'`, blocking subsequent `createRoom()` calls with `409 ALREADY_STARTED`. (b) `joinRoom()` did not vacate a prior non-playing room or block joining while in a `'playing'` match. (c) Non-team forfeits credited winners by team parity (`1 - seat % 2`) instead of all remaining seats (`seat !== seatIndex`), and non-Hokm team forfeits (4P Spades/Pasur) did not persist `engineState.scores`. (d) `POST /api/rooms/:code/ready` did not verify seat membership in `:code`. (e) `GET /api/rooms/mine` returned `'finished'` rooms. | Auto-detached users from `'finished'` rooms on `createRoom`/`joinRoom`; routed all non-Hokm forfeits through `finalizeGenericMatch` with accurate winner seats/teams, scores, and rounds; enforced `403 FORBIDDEN` on cross-room `/ready`; excluded `'finished'` rooms from `activeRoomsForUser()`; deleted closed rooms during idle sweeps. | `apps/server/src/rooms.ts`, `apps/server/src/app.ts`, `apps/server/src/stats.ts`, `apps/server/src/purchases.ts` |
| **3. Match History Win Attribution (`BUG-03`)** | `historyForUser()` returned `winnerTeam` and `yourTeam` without consulting `mp.won`, causing non-team losers on the same even/odd seat parity as the winner to appear as `"Won"`. | Selected `mp.won` in `historyForUser()`, exposed `won: boolean` on `MatchHistoryEntry`, and aligned `winnerTeam`/`yourTeam` with `mp.won`. | `apps/server/src/stats.ts`, `apps/web/src/core/api.ts`, `apps/web/src/screens/history.ts` |
| **4. Card Double-Tap, Drag-to-Play & Flight Animation (`BUG-04`)** | Cards updated in place without source-to-destination flight, configurable double-tap/double-click play, or Pointer Events drag-to-play. | Created `DoubleTapTracker`, `attachCardDragAndTap` (with `pointercancel` and `lostpointercapture` cleanup), and `CardFlightAnimator` (human hand + opponent seat-to-center flight honoring reduced motion). | `apps/web/src/features/game/card-flight.ts`, `apps/web/src/features/game/table-view.ts`, `apps/web/src/features/arena/game-tables.ts`, `apps/web/src/components/card.ts`, `apps/web/src/styles/table.css` |
| **5. Game Engine Edge Cases, Tie-Breaking & Seat Validation (`BUG-08`)** | (a) Rummy's `findHandMelds()` omitted valid Ace-high runs (`Q-K-A`), and `legalActions`/`ai` offered `drawStock` when `stock` was empty and `discard` had 1 card. (b) Crazy Eights entered an infinite `pass` loop if the stock was exhausted and all players were blocked, and accepted invalid `suit` strings on wild `8`s. (c) Out-of-range seats in `act()` were not rejected before `nextRound`/`nextDeal`. (d) `outcome()` in Rummy, Crazy Eights, Sevens, and Hearts returned only `indexOf(max/min)` on ties. | Added Ace-high run detection and `canDrawStock` guard in `rummy`; resolved blocked rounds by lowest hand value and validated wild `suit` in `crazy-eights`; enforced `INVALID_SEAT` across all 10 games; returned all tied winning seats in `outcome()`. | `packages/games/src/game/pasur/index.ts`, `packages/games/src/game/rummy/index.ts`, `packages/games/src/game/spades/index.ts`, `packages/games/src/game/hearts/index.ts`, `packages/games/src/game/crazy-eights/index.ts`, `packages/games/src/game/go-fish/index.ts`, `packages/games/src/game/sevens/index.ts`, `packages/games/src/game/blackjack/index.ts`, `packages/games/src/game/hokm/index.ts`, `packages/games/src/shared/cards.ts` |
| **6. Offline Bot Timer Disposal & Security Headers (`BUG-05`, `BUG-09`)** | Starting a new offline session or rematching did not dispose the prior session's bot timers; responses lacked a `Content-Security-Policy` header and conditional production `Strict-Transport-Security`. | Auto-disposed prior sessions in `setActiveOfflineGame()`, `setActiveMultiSession()`, and `onRematch`; added `Content-Security-Policy` and HTTPS-aware production `Strict-Transport-Security` in `app.ts`; synchronized package versions to `2.0.1` and added `.github/workflows/ci.yml` + `scripts/load-test.ts`. | `apps/web/src/features/game/controller.ts`, `apps/web/src/features/arena/offline-runner.ts`, `apps/server/src/app.ts`, `.github/workflows/ci.yml`, `scripts/load-test.ts`, `package.json` |

---

## 3. Executed Test Results & Exact Commands

### 3.1 Reconciled Test Count Progression
- **`125` tests:** Initial Hokm-only 1.0 baseline (Milestone 8).
- **`159` tests:** CardArena 2.0 10-game expansion baseline (`039226c`).
- **`190` tests (`10 test files`):** Current `2.0.1` release after adding **31 regression tests** (`apps/web/test/client.test.ts` +23, `packages/games/test/games.test.ts` +2, `packages/games/test/edge-cases.test.ts` +3, `apps/server/test/multigame.test.ts` +3).

### 3.2 Suite-by-Suite Breakdown (`npm test`)

| Suite | File | Discovered | Passed | Failed | Skipped |
| --- | --- | --- | --- | --- | --- |
| Games Platform & Rules | `packages/games/test/games.test.ts` | 20 | 20 | 0 | 0 |
| Games Cross-Engine Edge Cases | `packages/games/test/edge-cases.test.ts` | 14 | 14 | 0 | 0 |
| Hokm Deck & Primitives | `packages/rules-engine/test/cards.test.ts` | 10 | 10 | 0 | 0 |
| Hokm State Machine | `packages/rules-engine/test/engine.test.ts` | 35 | 35 | 0 | 0 |
| Hokm Per-Seat Projection | `packages/rules-engine/test/projection.test.ts` | 6 | 6 | 0 | 0 |
| Hokm AI Heuristics & Simulation | `packages/ai/test/ai.test.ts` | 12 | 12 | 0 | 0 |
| Server HTTP REST & Security | `apps/server/test/http.test.ts` | 28 | 28 | 0 | 0 |
| Server Realtime WebSocket (Hokm) | `apps/server/test/realtime.test.ts` | 13 | 13 | 0 | 0 |
| Server Multi-Game & Concurrency | `apps/server/test/multigame.test.ts` | 7 | 7 | 0 | 0 |
| Web Client, Modals, Drag & Flight | `apps/web/test/client.test.ts` | 45 | 45 | 0 | 0 |
| **Total (`npm test`)** | **10 test files** | **190** | **190** | **0** | **0** |

### 3.3 Verification Matrix (Passed / Failed / Skipped / Blocked / Not Tested)

| Check / Command | Status | Result Details |
| --- | --- | --- |
| `npm run typecheck` | **PASSED** | `tsc --noEmit -p tsconfig.json` → `0` errors |
| `npm run lint` | **PASSED** | `tsc --noEmit -p tsconfig.json` → `0` errors |
| `npm test` | **PASSED** | `10` test files, `190` passed, `0` failed, `0` skipped |
| `npm run build` | **PASSED** | Built in `1.17s` (`dist/assets/index-Cgrfb7nQ.js` `294.94 kB` / `85.83 kB` gzip; `dist/assets/index-oLGOPGUB.css` `59.33 kB` / `11.60 kB` gzip) |
| `npm run smoke` (`:8090`) | **PASSED** | `11 / 11` REST smoke checks passed |
| `npm run qa:browser` (`:8090`) | **PASSED** | All 10 games + desktop (`1440×900`), tablet (`820×1180`), and mobile (`390×844`) English & Persian RTL screens verified in Chromium `156.0.8078.4` with `0` console/page/network/overflow errors |
| `npm run qa:online` (`:8090`) | **PASSED** | 4 independent Chromium browser contexts completed a 9-round online match (`3JJKYX`, score `7-4`, `477` UI actions) with SQLite history persistence |
| `npm run test:load` | **PASSED** | 4 stages (`5`, `20`, `50`, and `75` concurrent rooms / up to `300` concurrent WebSocket clients) completed with `0` errors, `0` disconnects, `0` state inconsistencies, and `0` leaked rooms |
| `npm audit --omit=dev` | **PASSED** | `0` vulnerabilities |
| Store Payment Verification | **BLOCKED** | Requires Google Play Billing / App Store Server API credentials (`POST /api/shop/purchase` returns `501 PAYMENTS_NOT_CONFIGURED`) |
| Native Android APK / AAB Build | **BLOCKED** | Requires Android SDK / Gradle / Capacitor toolchain outside this sandbox |
| Safari (WebKit) / Firefox (Gecko) & Multi-Hour Soak | **NOT TESTED** | Only Chromium `156.0.8078.4` and `jsdom` are installed in this environment |

---

## 4. Game-by-Game Verification Status

All 10 games in `@cardarena/games` were verified for deck initialization, card distribution, turn order, legal/illegal moves, card ownership, special rules, scoring, round transitions, match completion, tie-breaking, invalid/malformed actions, and AI play:

| # | Game | Players | Mode | Special Rules Verified | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | **Hokm (`hokm`)** | 4P (2 teams) | Offline + Online | 5-card hakem deal, trump declaration, follow-suit, `13–0` sweep (`2` pts), kot & hakem rotation | **Verified (`engine.test.ts` 35 + `realtime.test.ts` 13 + `qa:online`)** |
| 2 | **Pasur (`pasur`)** | 2P or 4P | Offline + Online | Initial Jack replacement, 11-sum captures, Jack sweeps (excluding K/Q), 5-pt Suris & cancellation, 20-pt deck breakdown (`7+♣`, `10♦`, `2♣`, Aces, Jacks), tie continuation | **Verified (`games.test.ts`, `edge-cases.test.ts`, `multigame.test.ts`, `qa:browser`)** |
| 3 | **Rummy (`rummy`)** | 2–4P | Offline + Online | 10/7-card deals, stock/discard draw, discard recycle, Ace-low (`A-2-3`) & Ace-high (`Q-K-A`) runs, 3/4-card sets with distinct suits, layoffs, no immediate re-discard | **Verified (`games.test.ts`, `edge-cases.test.ts`, `qa:browser`)** |
| 4 | **Spades (`spades`)** | 4P (2 teams) | Offline + Online | `0` (Nil)–`13` bidding, spades-broken lead restriction, combined team contracts, overtrick bags, `-100` 10-bag penalty, `±100` Nil bonus/penalty | **Verified (`games.test.ts`, `edge-cases.test.ts`, `multigame.test.ts`, `qa:browser`)** |
| 5 | **Hearts (`hearts`)** | 4P | Offline + Online | Rotating 3-card pass (`left`, `right`, `across`, `hold`), `2♣` opening lead, no trick-1 penalty drop, hearts-broken lead rule, `Q♠` (`13` pts), Shoot the Moon (`0` / `+26`), tie continuation | **Verified (`games.test.ts`, `edge-cases.test.ts`, `multigame.test.ts`, `qa:browser`)** |
| 6 | **Crazy Eights (`crazy-eights`)** | 2–4P | Offline + Online | Non-8 starter card, wild `8` suit selection (`INVALID_SUIT` validation), single draw per turn, discard recycle, blocked-round lowest-hand resolution | **Verified (`games.test.ts`, `edge-cases.test.ts`, `qa:browser`)** |
| 7 | **Go Fish (`go-fish`)** | 2–4P | Offline + Online | `7`/`5`-card deals, `RANK_NOT_HELD` enforcement, bonus turn on catch or fished rank, automatic 4-of-a-kind book extraction, 13-book completion | **Verified (`games.test.ts`, `edge-cases.test.ts`, `qa:browser`)** |
| 8 | **Sevens (`sevens`)** | 3–4P | Offline + Online | Mandatory `7♦` opening move, suit-lane expansion (`6→2` and `8→A`), pass allowed only when blocked (`CANNOT_PASS`) | **Verified (`games.test.ts`, `edge-cases.test.ts`, `qa:browser`)** |
| 9 | **Solitaire Klondike (`solitaire`)** | 1P | Offline Solo | 7 tableau columns (`0..6` hidden cards), alternating-color descending stacks, Kings on empty columns, Ace-to-King foundations, Draw-1/Draw-3, waste recycle, 40-step undo | **Verified (`games.test.ts`, `edge-cases.test.ts`, `multigame.test.ts`, `qa:browser`)** |
| 10 | **Blackjack (`blackjack`)** | 1–4P vs Dealer | Offline + Online | Soft/hard Aces, natural `21` (`+150`), Hit/Stand/Double (`±200`)/Split, hidden dealer hole card until settlement, dealer hits to `16` and stands on all `17`s, non-redeemable points only | **Verified (`games.test.ts`, `edge-cases.test.ts`, `multigame.test.ts`, `qa:browser`)** |

---

## 5. Multiplayer Reliability Findings (10 Scenarios Verified)

All 10 required multiplayer integration scenarios were executed and verified in `apps/server/test/realtime.test.ts` and `apps/server/test/multigame.test.ts`:

1. **Two players completing a full match:** Verified in `multigame.test.ts` (2-player online Blackjack played across all 5 deals to `matchOver` with SQLite history persistence) and 2-player online Pasur.
2. **Four players completing a supported multiplayer match:** Verified in `realtime.test.ts` (`plays a complete match through four independent clients and persists the result`) and `npm run qa:online` (4 Chromium contexts).
3. **Player disconnecting during their turn:** Verified in `realtime.test.ts` (`restores full state after a reconnect without replaying actions` — seat `connected` transitions to `false` and broadcasts to peers).
4. **Player reconnecting:** Verified in `realtime.test.ts` and `multigame.test.ts` — reconnecting with the bearer token restores the exact seat hand and `version`.
5. **Player leaving before the match begins:** Verified in `multigame.test.ts` — when the host leaves before start, `hostUserId` transfers to the next occupied seat; when the last player leaves, the room closes (`status = 'closed'`).
6. **Player leaving during a match (forfeit):** Verified in `realtime.test.ts` (Hokm team forfeit) and `multigame.test.ts` (4-player Hearts non-team forfeit crediting all 3 remaining seats with `won = true`).
7. **Two conflicting moves arriving concurrently:** Verified in `multigame.test.ts` — sending two moves with the same `expectedVersion` applies the first move (`version + 1`) and rejects the second with `409 STALE_STATE`.
8. **Repeated move request (idempotency):** Verified in `realtime.test.ts` (`ignores duplicate request ids instead of replaying the action`).
9. **Server error / illegal move rejection:** Verified in `realtime.test.ts` (`rejects moves from the wrong seat, foreign cards, and stale versions` — server state version remains unchanged).
10. **Match finishing while a client is disconnected:** Verified in `multigame.test.ts` — Seat 0 disconnects during the final deal before Seat 1 makes the match-ending move; the match transitions to `finished`, persists to SQLite for both players, and Seat 0 receives the `matchOver` view upon reconnecting.

---

## 6. Security Review & Hardening Findings

1. **Authoritative Server & Information Hiding:** Every move is validated on the server (`rooms.ts`); per-seat state projections (`projectFor` / `def.view`) are validated against `PlayerViewSchema` or `GenericGameViewSchema` before transmission so opponent hands and unrevealed stock/hole cards never leave the server.
2. **HTTP Security Headers (`apps/server/src/app.ts`):**
   - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; form-action 'self'`
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: no-referrer`
   - `X-Permitted-Cross-Domain-Policies: none`
   - `Cache-Control: no-store` on all `/api/*` routes
   - `Strict-Transport-Security: max-age=31536000; includeSubDomains` automatically emitted when `NODE_ENV=production` and the request is served over HTTPS (`req.secure` or `X-Forwarded-Proto: https`).
3. **CSRF & Origin Protection:** State-changing HTTP requests (`POST`, `PATCH`, `DELETE`) and WebSocket upgrades (`/ws`) validate the `Origin` header against `ALLOWED_ORIGINS` (or same-host origin when `ALLOWED_ORIGINS` is unset).
4. **Rate Limiting & Payload Caps:** `express.json({ limit: '16kb' })`, WebSocket `maxPayload: 16 * 1024`, per-IP rate limiters on registration, login, and room creation (`RateLimiter`), and per-socket sliding window (`60` events / `5s`).
5. **Log Redaction & Secret Hygiene:** `apps/server/src/logger.ts` redacts `token`, `authorization`, `password`, `passwordHash`, `tokenHash`, `hand`, `hands`, `cards`, and `receipt`. `.gitignore` excludes `.env*` and `data/*.sqlite*`.
6. **Scope Note:** This verification represents a static/dynamic code review, automated security test suite, and dependency vulnerability scan (`npm audit --omit=dev` → `0` vulnerabilities), **not** an external third-party penetration test.

---

## 7. Reproducible Load & Performance Test Results (`npm run test:load`)

Executed via `npm run test:load` (`scripts/load-test.ts`) against an isolated temporary SQLite database in `os.tmpdir()`. In each stage, `N` 4-player rooms (`4 × N` concurrent users) register, create/join rooms, authenticate over WebSockets, ready up, start matches, declare trump, play a full 4-card trick (`6` broadcast transitions per room), and leave cleanly, followed by `cleanupIdleRooms()`:

| Stage | Concurrent Rooms | Concurrent WS Clients | Total Duration | HTTP Requests | WS Actions | WS Broadcast Latency (`p50` / `p95` / `p99` / `max`) | Server CPU (`user+sys`) | Heap Used (`before → after`) | Errors / DB Errors / Disconnects / Inconsistencies / Leaked Rooms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Stage 1** | 5 | 20 | `677 ms` | 60 | 70 | `3.15 ms` / `22.32 ms` / `22.99 ms` / `22.99 ms` | `1,251 ms` | `13.7 → 24.9 MB` | `0 / 0 / 0 / 0 / 0` |
| **Stage 2** | 20 | 80 | `1,909 ms` | 240 | 280 | `2.78 ms` / `22.48 ms` / `32.87 ms` / `36.71 ms` | `3,614 ms` | `25.5 → 28.9 MB` | `0 / 0 / 0 / 0 / 0` |
| **Stage 3** | 50 | 200 | `4,544 ms` | 600 | 700 | `1.82 ms` / `22.48 ms` / `30.27 ms` / `36.72 ms` | `8,845 ms` | `29.4 → 35.1 MB` | `0 / 0 / 0 / 0 / 0` |
| **Stage 4** | 75 | 300 | `6,913 ms` | 900 | 1,050 | `1.07 ms` / `22.61 ms` / `33.60 ms` / `36.94 ms` | `13,286 ms` | `35.8 → 39.8 MB` | `0 / 0 / 0 / 0 / 0` |

*Observation:* Gameplay WebSocket broadcast latency remains sub-`37 ms` (`p50` `1.07–3.15 ms`, `p99` `22.99–33.60 ms`) even at **75 concurrent rooms / 300 concurrent WebSocket clients**, and `activeRoomsAfterCleanup` drops to `0` after every stage. Total stage wall-clock time is dominated by CPU-bound `scrypt` (`N=16384`) password hashing during simultaneous user registrations (by design, ~18 ms per registration to resist offline brute-force attacks).

---

## 8. Database, Persistence & Restart Recovery Considerations

1. **Atomic Transactions & Idempotency:**
   - Migrations (`001_init.sql` through `004_multi_game_and_social.sql`), match creation (`startMatch`), match finalization (`finalizeMatch` / `finalizeGenericMatch`), free cosmetic claims (`claim`), equipment updates (`equip`), and verified store purchase fulfillment (`fulfilVerifiedPurchase` with `UNIQUE(provider, provider_txn_id)`) all execute inside `db.transaction(...)` blocks.
2. **Backup & Migration Rollback Strategy:**
   - Before applying any new migration in production, run an online SQLite backup:
     ```bash
     sqlite3 ./data/cardarena.sqlite ".backup './data/cardarena.sqlite.bak-$(date +%Y%m%d%H%M%S)'"
     ```
   - If a deployment must be rolled back, stop the server (`SIGTERM` triggers `wal_checkpoint(TRUNCATE)`), restore the backup file to `./data/cardarena.sqlite`, and start the previous release tag.
3. **Active Match Server-Restart Recovery (Architectural Status — Not Implemented):**
   - **Current behavior:** Completed and forfeited matches are persisted in SQLite (`matches`, `match_participants`, `match_events`), and client reconnects while the server process is running restore full state. However, active in-progress match state (`room.game` / `room.engineState`) is held in `RoomService.rooms` in process memory and is **not** recovered if the Node.js server process restarts mid-match.
   - **Design & prerequisites for full restart recovery:**
     1. Add a `state_json TEXT` and `game_type TEXT` column migration (`005_room_state_snapshots.sql`) on the `rooms` table.
     2. Serialize `def.serialize(room.engineState)` (or `room.game` JSON) and `room.seats` into `rooms.state_json` inside `startMatch`, `applyAction`, `declareTrump`, `playCard`, and `nextRound`.
     3. On `RoomService` startup, query `SELECT * FROM rooms WHERE status IN ('waiting', 'ready', 'playing')`, rehydrate `this.rooms` and `this.userRoom` with `connected = false` for all seats, and allow connected WebSockets to resume via `room.subscribe`.

---

## 9. Product Feature Status: Matchmaking, Shop/Payments & Android Packaging

### 9.1 Public Matchmaking (`501 NOT_IMPLEMENTED`)
- **Current status:** Private 6-character rooms (`POST /api/rooms`, `/api/rooms/join`) and friend room invitations (`POST /api/friends/invite`) are fully implemented and verified. Public matchmaking (`ALL /api/matchmaking/*`) intentionally returns `501 NOT_IMPLEMENTED` (`matchmakingEnabled: false` in `/api/config`) rather than faking human queues with silent bots.
- **Concrete implementation plan for public matchmaking:**
  1. Create a `MatchmakingQueueService` keyed by `(gameType, playerCount)` storing `{ userId, displayName, joinedAt, socketStatus }`.
  2. Expose `POST /api/matchmaking/enqueue`, `DELETE /api/matchmaking/enqueue`, and WebSocket `matchmaking.matched` notifications.
  3. Enforce one queue entry per `userId`, automatic removal on WebSocket disconnect or 90-second queue timeout, and atomic room creation (`rooms.createRoom` + auto-join + auto-ready) when `minPlayers` compatible players are queued.

### 9.2 Shop, Free Cosmetics & Real-Money Payment Boundary
- **Implemented & verified:** The bilingual cosmetic catalog (`GET /api/shop/catalog`), starter cosmetic grants, idempotent free cosmetic claiming (`POST /api/shop/claim` for `price_coins = 0` and `enabled = 1`), equipping (`POST /api/shop/equip`), and purchase restoration (`POST /api/shop/restore`) are fully implemented and tested.
- **Blocked by external credentials (`501 PAYMENTS_NOT_CONFIGURED`):** Paid items (`price_coins > 0`) and `POST /api/shop/purchase` return `501 PAYMENTS_NOT_CONFIGURED`. The idempotent server-side fulfillment method (`ShopService.fulfilVerifiedPurchase` with `UNIQUE(provider, provider_txn_id)`) is implemented in `apps/server/src/purchases.ts` and awaits Google Play Developer API (`purchases.products.get`) or Apple App Store Server API credentials.

### 9.3 Android Release Packaging Status
- **Current status:** The web client is mobile-responsive (`390×844` verified in English LTR and Persian RTL), uses Pointer Events touch drag/double-tap and Web Vibration API haptics (`navigator.vibrate`), and has no desktop-only dependencies. Native Android `.apk` / `.aab` generation is **blocked in this environment** because neither the Android SDK/NDK nor Java/Gradle is installed.
- **Recommended least-disruptive packaging path (Capacitor or Trusted Web Activity):**
  1. Add `@capacitor/core`, `@capacitor/cli`, and `@capacitor/android` wrapping `apps/web/dist` (`webDir: "apps/web/dist"`).
  2. Configure `server.url` or HTTPS API base URL and hardware back-button listener (`App.addListener('backButton', () => window.history.back())`).
  3. Build signed release bundle in CI with Android SDK 34 (`./gradlew bundleRelease`) using CI keystore secrets injected via environment variables (never committed to Git).

---

## 10. Deployment, CI & Rollback Instructions

### 10.1 Local & CI Verification Commands
The GitHub Actions workflow (`.github/workflows/ci.yml`) runs the exact same commands used locally:
```bash
npm ci --no-audit --no-fund
npm run typecheck
npm run lint
npm test
npm run build
npm audit --omit=dev
```
Additional live-server and load checks:
```bash
HOST=0.0.0.0 PORT=8090 npm start
npm run smoke -- http://127.0.0.1:8090
npm run qa:browser
npm run qa:online
npm run test:load
```

### 10.2 Production Deployment & Rollback
1. **Build:** `npm ci && npm run build`
2. **Backup DB:** `sqlite3 "$DATABASE_PATH" ".backup '${DATABASE_PATH}.bak'"`
3. **Start:** `NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATABASE_PATH=/var/lib/cardarena/cardarena.sqlite ALLOWED_ORIGINS=https://play.example.com npm start`
4. **Health check:** `curl -fsS http://127.0.0.1:8080/api/health`
5. **Rollback:** Send `SIGTERM` to the Node process (which checkpoints the SQLite WAL cleanly), restore `${DATABASE_PATH}.bak` if a schema change occurred, and redeploy the prior release artifact.

---

## 11. Summary of Remaining Blockers & Known Limitations

1. **Paid Store Receipt Verification (`501 PAYMENTS_NOT_CONFIGURED`):** Blocked until Google Play / App Store server credentials are provided.
2. **Public Matchmaking Queue (`501 NOT_IMPLEMENTED`):** Intentionally disabled; online play uses private 6-character room codes and friend invitations.
3. **Active Match Recovery Across Server Process Restarts:** In-progress room state is in-memory; completed/forfeited matches persist in SQLite.
4. **Multi-Node Horizontal Scaling:** Requires replacing in-memory `RoomService` and `RateLimiter` with Redis pub/sub and PostgreSQL (`infra/postgres/001_schema.sql`).
5. **Native Android APK / AAB Artifact:** Blocked by missing Android SDK / Gradle in this environment.
6. **Account Screen `?mode=register` Query Parameter:** Untouched per Section 1.1 account-system protection rule.
