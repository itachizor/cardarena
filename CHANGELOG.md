# Changelog

All notable changes to the **CardArena** project are documented in this file.
For current workspace verification evidence (not a release verdict), see [`docs/release-readiness-audit.md`](docs/release-readiness-audit.md). The `v2.0.1` release report and UI/UX report are historical snapshots, not current verification.

## [2.2.0] — 2026-10-26

### Pre-release Gap Closure (2026-10-27)
- Aligned the root/workspace package manifests, lockfile and `/api/config` version to the changelog's `2.2.0`.
- Enforced a production-only quality policy for the URL-decoded `DATABASE_URL` password; added focused configuration tests and the `openssl rand -hex 24` generation hint.
- Added `pageshow.persisted` route recovery with JSDOM coverage for ten restore cycles and audio/music resume gating. These tests are not real-browser verification.
- Added a documented 24-hour `updatedAt` TTL, account/anonymous identity scoping, logout/account-switch cleanup, and guarded storage/legacy/corrupt-save handling for offline game saves.
- Escaped `%`, `_`, and `\` in admin `ILIKE` search patterns; added optional validated `SUPPORT_CONTACT` only to suspended-account error details; set the documented PostgreSQL minimum to 15 after reviewing migrations 001–009 while Compose/CI pin 17.
- Extended `package:check` to require `data/backups` exclusions and reject tracked backup paths. No migrations 001–009 were changed.
- Current checks and environment-limited items are recorded in `docs/release-readiness-audit.md`; no readiness verdict is made there.

### Phase 2 Hardening, Online Integrity, Security & Production Engineering (Phases 0–9)
- **Phase 0 — Repository Snapshot & `ENABLED_GAMES` Catalog Freeze (`packages/games/src/shared/registry.ts`, `apps/server/src/{config,rooms,app}.ts`):**
  - Snapshotted the 49-game working tree (`54b460d`) including Games 41–49 (`texas-holdem`, `bridge`, `canasta`, `rummy-500`, `slapjack`, `snap`, `freecell`, `spider-solitaire`, `uno`), Popular Games, 2–5s AI thinking indicator, Trick-Taking UX, and Section 4/5 logout & path-resolution fixes.
  - Added `ENABLED_GAMES` configuration defaulting the public release catalog to the 10 primary games (`PRIMARY_RELEASE_GAME_IDS`) while keeping all 49 game packages compiled and tested (`ENABLED_GAMES=*`). Online room creation rejects disabled games with `400 GAME_DISABLED`.
- **Phase 1 — Match Forfeiture, Void Results & Leaderboard Integrity (`infra/migrations/005_match_status_and_void.sql`, `apps/server/src/{config,rooms,stats}.ts`):**
  - Added `matches.status` (`completed | void | abandoned`), `matches.void_reason`, and `match_participants.forfeited`.
  - Added `MIN_VALID_MATCH_MOVES` (`4`) and `MIN_VALID_MATCH_SECONDS` (`30`): early leaves before threshold void the match (`void_reason = 'insufficient_progress'`, `won = 0`), 3+ player FFA abandonments void the match (`void_reason = 'ffa_player_abandoned'`), and only `status = 'completed'` matches count toward wins, win rate, and leaderboards. Lowered default `RATE_LIMIT_REGISTER_PER_HOUR` to `10`.
- **Phase 2 — Server-Side Turn Timeouts, AI Fallback & Reconnect Grace (`apps/server/src/{config,rooms}.ts`):**
  - Added authoritative server-side turn timers (`TURN_TIMEOUT_SECONDS=35`, `AFK_TURN_TIMEOUT_SECONDS=5`, `MAX_CONSECUTIVE_AFK_TURNS=3`), `view()`-only AI fallback on turn timeout, and disconnect grace timers (`RECONNECT_GRACE_SECONDS=60`).
- **Phase 3 — Rate Limiting & Social Abuse Protection (`apps/server/src/{rateLimit,errors,config,rooms,stats,app,realtime}.ts`):**
  - Added `retryAfterSeconds()` and HTTP `Retry-After` headers on `429 RATE_LIMITED`, shared HTTP/WS room-join rate limiting (`RATE_LIMIT_ROOM_JOINS_PER_MIN=15`), friend-only non-duplicate expiring room invitations (`INVITATION_TTL_MINUTES=10`, `MAX_PENDING_INVITES_PER_USER=20`), friend-request rate limiting (`20/min`), and per-username failed-login throttling (`12/15min`).
- **Phase 4 — Leaderboard Privacy, Query/Index Optimization & TTL Cache (`infra/migrations/006_leaderboard_indexes.sql`, `apps/server/src/{stats,app,rooms,runtime}.ts`, `apps/web/src/{core/api,screens/leaderboard}.ts`):**
  - Removed login `username` from public leaderboard responses, validated `GET /api/leaderboard?game=...` against registered game IDs, added partial/covering indexes and pre-aggregation CTE (`16.249ms` -> `4.486ms` on 5,000 matches / 20,000 participants), and added a bounded 45s TTL cache invalidated on match completion.
- **Phase 5 — Per-Player Scores & Monotonic Match Events (`infra/migrations/007_participant_scores.sql`, `apps/server/src/{config,rooms,stats}.ts`):**
  - Added `match_participants.score INTEGER` with safe historical backfill, exposed `yourSeat`, `yourScore`, `seatScores`, and `participants` in `GET /api/matches`, enforced strictly monotonic `match_events.seq`, and added configurable `LOG_MATCH_MOVES`.
- **Phase 6 — Startup Reconciliation, Migration Advisory Lock & Graceful Shutdown (`apps/server/src/{db,rooms,runtime,index}.ts`):**
  - Added idempotent `reconcileStaleStateOnStartup()` (closing stale rooms, voiding unfinished matches with `void_reason = 'server_restart'`, and deleting orphaned invites), wrapped `migrate()` in a PostgreSQL `pg_advisory_lock`, and added a 10s bounded `SIGTERM` shutdown timer.
- **Phase 7 — Session Revocation WS Close, Password Change, Account Deletion & Scrypt Upgrade (`infra/migrations/008_account_lifecycle.sql`, `apps/server/src/{password,auth,realtime,app,stats}.ts`, `packages/protocol/src/index.ts`):**
  - Closed revoked sessions' WebSockets immediately with `4001`, added `POST /api/auth/password` and `DELETE /api/me` (anonymizing user while preserving opponent match history), throttled `last_seen_at` writes to 5 minutes, and upgraded `scrypt` to `N=32768` (~74ms) with automatic login rehashing and 10-character password policy.
- **Phase 8 — Production Config, Compiled Server Bundle, Verified DB TLS & CSP (`Dockerfile`, `docker-compose.yml`, `scripts/build-server.mjs`, `apps/server/src/{config,db,app}.ts`):**
  - Rejected missing or default-password `DATABASE_URL` and wildcard `ALLOWED_ORIGINS` in `NODE_ENV=production`, compiled `apps/server/dist/index.js` via `esbuild` so the runtime container runs directly on `node`, enforced verified TLS (`rejectUnauthorized: true`) for `DATABASE_SSL=true|verify-full`, and removed wildcard `ws: wss:` from CSP `connect-src`.

## [2.1.0] — 2026-10-25

### Security, Verifiable Shuffle Commitments & Release Hygiene
- **Phase 1 — Verifiable Cryptographic Shuffle Commitments (`packages/rules-engine/src/commitment.ts`, `apps/server/src/{rooms,app,logger}.ts`, `docs/security.md`):**
  - Replaced the unbound `dealCommitment` digest with a verifiable commitment & deterministic deck derivation protocol (`cardarena-deal-commitment-v1` and `cardarena-drbg-v1`).
  - Bound `(matchId, gameType, roundNumber, shuffleNonce, deckOrder)` into `dealCommitment = SHA-256(...)`, derived the authoritative online deck deterministically from `(shuffleNonce, matchId, gameType, roundNumber)`, kept `shuffleNonce` and `deckOrder` strictly in server memory during active matches, persisted the opening proof only at match termination (`match.ended`), and exposed `GET /api/matches/:matchId/verify` (`409 MATCH_STILL_ACTIVE` while active; `200` with `verified: true` after completion).
  - Expanded structured logger redaction to redact `shuffleNonce`, `deckOrder`, and `seed` keys.
- **Phase 2 — Expanded 52-Card Shuffle Distribution Tests & Packaging Hygiene (`packages/rules-engine/test/cards.test.ts`, `scripts/package-check.mjs`, `.gitignore`, `.dockerignore`):**
  - Expanded `cards.test.ts` to verify positional and quartile uniformity across **all 52 cards** (`600` CSPRNG trials + `240` `deriveCommittedDeck` trials), deck sizes `1, 24, 32, 36, 40, 48, 52, 104`, and duplicate/missing card detection.
  - Removed `/home/user/.docker/.token_seed` and `/home/user/.sudo_as_admin_successful`, hardened `.gitignore` and `.dockerignore`, and added `npm run package:check` (`scripts/package-check.mjs`).

### 30 New Playable Card Games (Expanding Catalog from 10 to 40 Games)
- **Batch 1 (`56ed0cc`):** Added **Classic Whist** (`whist`), **Oh Hell** (`oh-hell`), **Euchre** (`euchre`), **Sixty-Six / Schnapsen** (`sixty-six`), and **Briscola** (`briscola`).
- **Batch 2 (`7612eaf`):** Added **Shelem** (`shelem`), **Belote** (`belote`), **Skat** (`skat`), **Bid Whist** (`whist-bid`), and **Tressette** (`tressette`).
- **Batch 3 (`8c6e82a`):** Added **Durak** (`durak`), **President / Daifugo** (`president`), **Big Two** (`big-two`), **Palace / Karma** (`palace`), and **Mau-Mau** (`mau-mau`).
- **Batch 4 (`38fb75e`):** Added **Scopa** (`scopa`), **Cassino** (`cassino`), **Gin Rummy** (`gin-rummy`), **Thirty-One / Scat** (`thirty-one`), and **Four-Card Golf** (`golf`).
- **Batch 5 (`75d9f90`):** Added **Old Maid** (`old-maid`), **Casino War** (`war`), **Cheat / I Doubt It** (`cheat`), **Baccarat / Punto Banco** (`baccarat`), and **Red Dog / Acey-Deucey** (`red-dog`).
- **Batch 6 (`56e13b0`):** Added **Pyramid Solitaire** (`pyramid`), **TriPeaks Solitaire** (`tripeaks`), **Concentration / Memory Pairs** (`memory`), **Cribbage** (`cribbage`), and **Pinochle** (`pinochle`).
- **Authentic 48-Card Pinochle & 121-Point Multi-Hand Cribbage (`packages/games/src/{pinochle,cribbage}/index.ts`):**
  - Upgraded **Pinochle** to a true 48-card Pinochle deck (`9, 10, J, Q, K, A` × 2 copies per suit with unique card IDs `S-A` / `S-A_2`), explicit contract bidding (`contractBid` / `pass`), trump declaration (`declareTrump`), Class A/B/C single & double meld evaluation, first-played duplicate-card trick resolution, and multi-round contract make/set progression.
  - Upgraded **Cribbage** to complete 121-point multi-hand rules with **His Heels** (`+2` when starter is a Jack), full pegging (`15`, `31`, pairs/triples/quadruples, pegging runs of `3..7`, `Go` & Last Card), full Show & Crib scoring (including 4-card hand flush & 5-card hand/crib flush), strict chronological peg-out termination (`Non-Dealer hand → Dealer hand → Dealer Crib`), and dealer rotation across hands (`nextRound`).
- **Failure-Safe Match Persistence & Multi-Round Deal Verification (`apps/server/src/rooms.ts`):**
  - Made `startMatch()`, `finalizeMatch()`, `finalizeGenericMatch()`, and `leaveRoom()` atomic so in-memory room state (`room.status`, `room.resultSaved`, `room.game`, `room.engineState`, `this.dealSecrets`) mutates only after PostgreSQL `this.db.tx(...)` commits, and added `retryFinalizeMatch(code)` recovery.
  - Added `getCanonicalBaseDeckForGame(gameType)`, per-round `dealCommitment` recording in `nextRound()`, constant-time digest comparison (`constantTimeEqualHex`), and multi-round proof verification in `GET /api/matches/:matchId/verify`.
- **Registry-Driven 40-Game Test Suite & Browser QA (`257` Vitest Tests across `10` Files):**
  - Expanded `packages/games/test/edge-cases.test.ts` (`17` tests), `packages/ai/test/ai.test.ts` (`14` tests), `apps/server/test/realtime.test.ts` (`18` tests), `apps/server/test/multigame.test.ts` (`12` tests), `apps/web/test/client.test.ts` (`50` tests), and `scripts/browser-smoke.mjs` to dynamically verify all `40` registered games (`37` online, `3` solo offline), including live Chromium gameplay actions across all 40 games.
- **Code-Split Production Bundle (`apps/web/vite.config.ts`):** Configured Rollup/Rolldown `manualChunks` to split `@cardarena/games` and `@cardarena/rules-engine` into a dedicated `games-engine` chunk (`320 kB` raw / `78 kB` gzip) alongside the UI shell (`240 kB` raw / `63 kB` gzip), eliminating chunk-size warnings.

## [2.0.1] — 2026-10-22

### Security & Stability Hardening (2026-10-24)
- **Phase 1 — Cryptographically Secure Shuffling & Raw Seed Removal (`packages/rules-engine/src/rng.ts`, `engine.ts`, `packages/games/src/shared/cards.ts`, `packages/games/src/*/index.ts`, `apps/server/src/rooms.ts`):**
  - Replaced 32-bit `mulberry32` shuffling in online and unseeded matches across all 10 games with unbiased CSPRNG Fisher–Yates shuffling (`cryptoShuffle` / `cryptoRandomInt` via Web Crypto `getRandomValues`, full $52! \approx 2^{225.58}$ permutation entropy) with zero fallback to `Math.random()` or `Date.now()`.
  - Removed raw seeds and deck order from `match_events` persistence (`match.started`), storing only a salted 256-bit SHA-256 `dealCommitment` digest, and replaced `Math.random()` room code generation with `crypto.randomInt`.
- **Phase 2 — Non-Blocking `scrypt` Password Hardening (`apps/server/src/password.ts`, `apps/server/src/auth.ts`):**
  - Hardened asynchronous `crypto.scrypt` password hashing with a 4-slot libuv worker-pool concurrency semaphore, strict power-of-two `N` and memory-bound validation (`maxmem: 64MB`), safe `false` return on corrupted hashes, and a full 64-byte `DUMMY_PASSWORD_HASH` fallback for uniform login verification timing on unknown usernames.
- **Phase 3 — Single Active WebSocket per User (`apps/server/src/realtime.ts`, `apps/web/src/core/ws.ts`):**
  - Replaced `socketsByUser: Map<string, Set<WebSocket>>` with `activeSocketByUser: Map<string, WebSocket>`, closing displaced connections with code `4009` (`Duplicate session`) without falsely marking the user disconnected, and moved `requestId` deduplication (`seenByUser`) to per-user scope across socket replacements.
- **Phase 4 — Bounded `RateLimiter` & Proxy Trust Configuration (`apps/server/src/rateLimit.ts`, `config.ts`, `app.ts`, `.env.example`):**
  - Added `maxKeys` (`10,000` default) with expired-entry sweeps and LRU eviction to `RateLimiter`, bounded the periodic sweep interval to `<= 60s`, and added explicit `TRUST_PROXY` environment configuration.
- **Phase 5 — Pre-Authentication WebSocket Hardening (`apps/server/src/realtime.ts`, `config.ts`, `scripts/load-test.ts`, `.env.example`):**
  - Capped simultaneous unauthenticated WebSocket connections per IP (`RATE_LIMIT_WS_UNAUTH_PER_IP=10` default, closing excess with `4008`), lowered authentication timeout from `10s` to `5s` (`WS_AUTH_TIMEOUT_MS=5000`), and closed unauthenticated sockets immediately with `4001` on any non-`auth` or malformed first frame.
- **Phase 6 — Strict Discriminated `game.action` Protocol Schemas & `zod@4.6.7` (`packages/protocol/src/index.ts`, `packages/protocol/package.json`, `apps/server/package.json`):**
  - Replaced loose `z.record(z.unknown())` on `game.action` with a strict discriminated union `GameActionSchema` (`z.discriminatedUnion('type', [...])` with `.strict()` on all 22 action variants across all 10 games, regex-validated `CardIdSchema`, bounded array lengths, and numeric bounds), and upgraded `zod` to `^4.6.7` (`0` `npm audit` vulnerabilities).
- **Phase 7 — Per-Room Async Concurrency Serialization (`apps/server/src/rooms.ts`):**
  - Added per-room async lock queue (`withRoomLock` + `roomLocks: Map<string, Promise<unknown>>`) across `joinRoom`, `leaveRoom`, `startMatch`, `applyAction`, `declareTrump`, `playCard`, `nextRound`, `closeRoom`, and `cleanupIdleRooms` to prevent concurrent room/game mutations from interleaving across PostgreSQL `await` boundaries.
- **Phase 8 — Information-Safe AI & View Sanitization Across All 10 Games (`packages/games/src/*/index.ts`):**
  - Refactored `ai(state, seat, difficulty, rng)` across all 10 games to compute decisions strictly from `this.view(state, seat)` without accessing any raw `state` property directly (verified by proxy-poisoned state tests), and scoped `drawnFromDiscardId` in `RummyView` to the active turn seat.
- **Phase 9 — Rules Engine Edge-Case Refinements (`packages/rules-engine/src/engine.ts`, `packages/games/src/{rummy,go-fish,solitaire,blackjack}/index.ts`):**
  - Set `ledSuit` on partial tricks in Hokm (`playCard`) and preserved deterministic round-seed derivation in `startNextRound` when an explicit test seed is active; removed duplicate `+1` version bump in Rummy `finishIfOut`; refilled empty hands after initial book extraction in Go Fish `create()`; filtered redundant empty-column King moves in Solitaire `legalActions()`; and kept `version: 1` on initial Blackjack natural-21 settlement.
- **Phase 10 — Frontend Route/Modal/WebSocket Cleanup & DevOps Polish (`apps/web/src/app/router.ts`, `apps/web/src/screens/room.ts`, `docker-compose.yml`, `.github/workflows/ci.yml`):**
  - Closed open modals automatically on route navigation (`closeModal()` in `router.ts`), deduplicated `hashchange` listeners in `startRouter()`, guarded `roomScreen` against connecting a WebSocket if unmounted while `api.room(code)` is pending, destroyed `multiRenderer` when returning to the waiting room, exposed `TRUST_PROXY` / `RATE_LIMIT_WS_UNAUTH_PER_IP` / `WS_AUTH_TIMEOUT_MS` in `docker-compose.yml`, and added `npm audit --omit=dev` to CI.

### Fixed (Excluding Account System — Account System Untouched)
- **Premium UI/UX Redesign, Playing Cards, Lobby Search & RTL Localization (`tokens.css`, `base.css`, `screens.css`, `table.css`, `dom.ts`, `shell.ts`, `card.ts`, `game-tile.ts`, `table-view.ts`, `game-tables.ts`, `home.ts`, `collection.ts`, `settings.ts`, `game-details.ts`, `offline-setup.ts`, `lobby.ts`, `room.ts`, `onboarding.ts`, `history.ts`, `leaderboard.ts`):**
  - Unified tabletop design tokens (`tokens.css`), added `'mute'`/`'search'`/`'grid'` icons, added `.icon--dir` RTL mirroring for directional icons, and expanded the mobile bottom tab bar to 5 destinations (`Home`, `Games`, `Online`, `Shop`, `Settings`).
  - Added bespoke inline SVG game banners (`GAME_BANNER_SVG`) for all 10 games, inline search inputs (`home-search-input`, `collection-search-input`), category filter pills, and empty-state reset buttons (`home-clear-search`, `collection-clear-search`).
  - Upgraded `.card` and `.ca-card` playing cards with court crowns (`♔`/`♕`/`♗`), inner gold frames, ornate `CARD_BACK_SVG` backs, localized Persian `aria-label` descriptions, and `aria-hidden="true"` on decorative corner/pip nodes.
  - Replaced blocking `window.confirm()` on `[data-testid="reset-settings"]` with accessible `confirmModal()`, synchronized live sound/mute icon and `aria-pressed` state on `[data-testid="toggle-sound"]`, added Solitaire stacked face-down cards (`.sol-col__backs`), fixed mobile hero felt and Solitaire column widths, and localized all numbers with `n(...)` in Persian mode.
- **Leave-Match & Confirmation Modal (`apps/web/src/core/modal.ts`, `game-offline.ts`, `table-multi.ts`, `room.ts`):**
  - Fixed `openModal()` callback ordering via `teardownDom(restoreFocus)` so `action.onSelect()` executes before `options.onClose()`, ensuring `confirmModal()` resolves `true` on Confirm and `false` on Cancel, Escape, or backdrop click.
  - Added `leaving` in-flight guards to prevent duplicate confirmation modals or duplicate `POST /api/rooms/:code/leave` requests on rapid double-clicks.
  - Skipped the forfeit confirmation prompt when leaving a completed match (`matchOver` / `finished`).
  - Added network-error toast notification and guaranteed local WebSocket/timer teardown when leaving an online room.
- **Online Room Lifecycle, Non-Team Forfeits & Authorization (`apps/server/src/rooms.ts`, `app.ts`, `stats.ts`, `purchases.ts`):**
  - Automatically detached users from `'finished'` rooms when calling `createRoom()` or `joinRoom()`, preventing `409 ALREADY_STARTED` lockouts after completed matches.
  - Updated `joinRoom()` to vacate any previous non-playing room (`waiting`, `ready`, `finished`) and reject with `409 ALREADY_STARTED` if the player is seated in an active `'playing'` match.
  - Updated `leaveRoom()` during non-Hokm matches to route both team (4P Spades, 4P Pasur) and non-team (2P Pasur, Rummy, Hearts, Crazy Eights, Go Fish, Sevens, Blackjack) forfeits through `finalizeGenericMatch()` so actual `scores`, `rounds`, and all winning seats/teams are persisted.
  - Enforced seat-membership authorization (`403 FORBIDDEN`) on `POST /api/rooms/:code/ready`.
  - Excluded `'finished'` rooms from `activeRoomsForUser()` (`GET /api/rooms/mine`), blocked restarting `'finished'`/`'closed'` rooms in `startMatch()`, and deleted closed rooms during `cleanupIdleRooms()` sweeps.
  - Validated 6-character room codes and blocked self-invitations in `POST /api/friends/invite`; enforced `enabled = 1` in `ShopService.claim()`.
- **Match History Win Attribution (`apps/server/src/stats.ts`, `apps/web/src/screens/history.ts`, `apps/web/src/core/api.ts`):**
  - Selected `mp.won` in `historyForUser()`, exposed `won: boolean` on `MatchHistoryEntry`, and aligned `winnerTeam`/`yourTeam` with `mp.won` so non-team losers on the same seat parity as the winner are never falsely shown as `"Won"`.
- **Card Interaction & Flight Animation (`apps/web/src/features/game/card-flight.ts`, `table-view.ts`, `game-tables.ts`, `card.ts`, `table.css`):**
  - Added `DoubleTapTracker` (configurable double-tap/double-click play, synthesized-click suppression, online pending lock & error rollback).
  - Added Pointer Events drag-to-play (`attachCardDragAndTap`, `isPointOverDropZone`) with center drop-target highlighting, smooth `.card--snap-back`, and safe `pointercancel` / `lostpointercapture` cleanup.
  - Added `CardFlightAnimator` for source-to-destination card flight animations from human hand and opponent seat badges, respecting `prefers-reduced-motion` and `animationIntensity`.
- **Game Rules Edge Cases, Tie-Breaking & Seat Validation (`packages/games/src/`):**
  - Enforced `INVALID_SEAT` validation at the start of `act()` across all 10 games.
  - Added Ace-high suited run (`Q-K-A`) detection in Rummy's `findHandMelds()` and guarded `drawStock` in `legalActions()`/`ai()` when the stock is empty and the discard pile has only 1 card.
  - Resolved blocked rounds by lowest hand value in Crazy Eights when the stock is exhausted and no player holds a playable card, and rejected invalid wild suit names with `INVALID_SUIT`.
  - Updated `outcome()` in Rummy, Crazy Eights, Sevens, and Hearts to return all tied winning seats consistently with Go Fish and Blackjack, and verified distinct suits in `isSet()`.
- **Offline Bot Timer Disposal & Frontend Async Guards (`controller.ts`, `offline-runner.ts`, `table-multi.ts`, `inventory.ts`, `friends.ts`, `history.ts`):**
  - Auto-disposed outgoing offline game sessions in `setActiveOfflineGame()`, `setActiveMultiSession()`, and `onRematch`.
  - Added `busy` guards and `try/catch` error handling to async actions in `inventory.ts`, `friends.ts`, and `history.ts`.

### Added
- **Security Hardening (`apps/server/src/app.ts`):** Added `Content-Security-Policy` header on all responses and automatic `Strict-Transport-Security` header in production over HTTPS (`req.secure` or `X-Forwarded-Proto: https`).
- **Load & Performance Suite (`scripts/load-test.ts`, `npm run test:load`):** Added reproducible 4-stage concurrency load test (`5`, `20`, `50`, and `75` concurrent rooms / up to `300` concurrent WebSocket clients) against an isolated temporary SQLite database.
- **CI Pipeline (`.github/workflows/ci.yml`):** Added GitHub Actions workflow running `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm audit --omit=dev`.
- **31 New Regression Tests:** Expanded the Vitest suite from `159` to **190 passing tests across 10 test files**.
- **Version Synchronization:** Synchronized package versions and `/api/config` to `2.0.1`, and created [`docs/release-readiness-report.md`](docs/release-readiness-report.md) and [`docs/ui-ux-and-bug-fix-report.md`](docs/ui-ux-and-bug-fix-report.md).

---

## [2.0.0] — 2026-10-22

### Added
- Expanded CardArena from Hokm-only into a **10-game platform** (`@cardarena/games`): Hokm, Pasur (Four-Card), Rummy, Spades, Hearts, Crazy Eights, Go Fish, Sevens (Fan Tan), Solitaire Klondike (offline solo), and Blackjack (21, non-redeemable points only).
- Added multi-game authoritative WebSocket support (`game.action` + `GenericGameViewSchema`), `ArenaTableRenderer`, `MultiOfflineSession`, game collection & details screens, leaderboards (`/api/leaderboard`), friends & room invitations (`/api/friends`), cosmetic inventory & purchase restoration (`/api/shop/restore`), and interactive onboarding.
- Captured 17 desktop, mobile RTL, and tablet screenshots in `screenshots/`.

---

## [0.1.0] — 2026-10-21

### Added
- Initial Hokm rules engine (`@cardarena/rules-engine`), information-safe AI (`@cardarena/ai`), Express + `ws` + SQLite backend (`@cardarena/server`), and bilingual English/Persian web client (`@cardarena/web`).
