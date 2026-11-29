# CardArena — Comprehensive Engineering & Source-Code Audit Report

**Audit Date:** 2026-10-22  
**Audited Version:** `2.0.1` (`commit 5f0759d`)  
**Runtime Environment:** Debian 13, Node.js `v20.20.2`, npm `10.8.2`, SQLite (`better-sqlite3`), TypeScript `5.7.2`, Vite `6.4.5`, Vitest `2.1.9`

> **Historical audit snapshot:** This `v2.0.1` source/data description predates the PostgreSQL migration and later changes; treat its findings as historical, not as a description of the current architecture or verification status. Current workspace evidence is in [`release-readiness-audit.md`](release-readiness-audit.md).
>
> **Audit Scope & Safety Guarantee:**  
> This audit was performed directly against the live repository source code without modifying any application code, authentication/account modules (`apps/server/src/auth.ts`, `apps/web/src/screens/auth.ts`, `apps/web/src/core/session.ts`, `apps/web/src/screens/profile.ts`), monetization boundaries, or existing SQLite user data (`data/cardarena.sqlite`).

---

## 1. Project Overview

### 1.1 Architecture & Monorepo Structure
CardArena is a bilingual (**English LTR** and **Persian / فارسی RTL**) multi-game card platform built as an npm workspaces TypeScript monorepo:

- **`packages/rules-engine` (`@cardarena/rules-engine`):** Pure, deterministic, seedable state machine for 4-player partnership **Hokm**, including 5-card hakem trump declaration, 13-trick rounds, `13–0` kot bonus scoring, and information-safe per-seat `PlayerView` projection.
- **`packages/ai` (`@cardarena/ai`):** Information-safe Hokm AI bots (`easy`, `medium`, `hard`) that decide moves using only the player's own hand and public table state.
- **`packages/games` (`@cardarena/games`):** Unified 10-game rules and AI platform implementing:
  1. **Hokm (`hokm`)** — 4 players (2v2 partnership), offline vs AI + online private rooms.
  2. **Pasur / Four-Card (`pasur`)** — 2 or 4 players (1v1 or 2v2), 11-sum captures, Jacks, Suris, 20-point deck breakdown, offline + online.
  3. **Rummy (`rummy`)** — 2–4 players (free-for-all), sets & suited runs (Ace-low and Ace-high), layoffs, offline + online.
  4. **Spades (`spades`)** — 4 players (2v2 partnership), Nil/contract bidding, overtrick bag penalties, offline + online.
  5. **Hearts (`hearts`)** — 4 players (free-for-all), 3-card pass rotation, `2♣` lead, `Q♠` penalty, Shoot the Moon, offline + online.
  6. **Crazy Eights (`crazy-eights`)** — 2–4 players (free-for-all), wild `8` suit declaration, blocked-round hand-value resolution, offline + online.
  7. **Go Fish (`go-fish`)** — 2–4 players (free-for-all), rank fishing, bonus turns on catch, 4-of-a-kind books, offline + online.
  8. **Sevens / Fan Tan (`sevens`)** — 3–4 players (free-for-all), mandatory `7♦` opener, suit-lane building (`6→2`, `8→A`), offline + online.
  9. **Solitaire Klondike (`solitaire`)** — 1 player (offline solo only), Draw-1/Draw-3, 40-step undo, AI hints.
  10. **Blackjack / 21 (`blackjack`)** — 1–4 players vs Dealer (offline + online), Hit/Stand/Double/Split, non-redeemable points only.
- **`packages/protocol` (`@cardarena/protocol`):** Shared `zod` validation schemas for REST requests/responses, `RoomState`, `PlayerView`, `GenericGameView`, and WebSocket events.
- **`apps/server` (`@cardarena/server`):** Express + `ws` + `better-sqlite3` authoritative backend (`apps/server/src/app.ts`, `rooms.ts`, `realtime.ts`, `auth.ts`, `stats.ts`, `purchases.ts`, `db.ts`).
- **`apps/web` (`@cardarena/web`):** Custom TypeScript + Vite SPA (`apps/web/src/`) with a hash router, two table renderers (`GameTableView` for Hokm and `ArenaTableRenderer` for the other 9 games), Pointer Events drag-to-play + double-tap (`card-flight.ts`), WebAudio synthesis (`sound.ts`), and bundled `Vazirmatn` fonts.

### 1.2 What Is Actually Implemented vs. Disabled by Design
- **Implemented & Working:** All 10 card games offline against bots; 9 online games via 6-character private room codes over WebSocket (`/ws`); user registration/login/session tokens (protected & untouched); match history (`GET /api/matches`); global & per-game leaderboards (`GET /api/leaderboard`); adding/removing friends (`GET/POST/DELETE /api/friends`); free cosmetic claims, equipping, and purchase restoration (`/api/shop/*`); bilingual EN/FA UI with local settings persistence.
- **Hard-Disabled by Design (`501`):** Real-money / store purchases (`POST /api/shop/purchase` → `501 PAYMENTS_NOT_CONFIGURED`) and public queue matchmaking (`ALL /api/matchmaking/*` → `501 NOT_IMPLEMENTED`).

---

## 2. Confirmed Bugs (Verified Directly in Source Code)

Unlike previous summary reports that claimed zero remaining defects, direct inspection of the current source code uncovered **8 confirmed bugs** across online forfeit state projection, waiting-room start validation, multi-game team result overlays, offline Hokm error/localization handling, and Persian numeral formatting.

---

### BUG-01 — Online Forfeit Leaves Remaining Players Frozen on an Active-Looking Table Without a Victory Screen
- **Severity:** **High**
- **File Paths:**
  - `apps/server/src/rooms.ts` (lines `242–272`, `439–498`, `562–572`)
  - `apps/web/src/screens/room.ts` (lines `181–205`, `467–481`)
  - `apps/web/src/features/game/table-view.ts` (lines `357–359`)
  - `apps/web/src/features/arena/game-tables.ts` (lines `1785–1825`)
- **Root Cause:**
  When a player leaves an active online match (`room.status === 'playing'`), `RoomService.leaveRoom()` writes the forfeit winner to SQLite via `finalizeMatch()` (for Hokm) or `finalizeGenericMatch()` (for the other 8 online games) and sets `room.status = 'finished'`.  
  **However, `leaveRoom()` never updates `room.game` (Hokm) or `room.engineState` (multi-game) to `phase: 'matchOver'` with the forfeit outcome.**  
  When `this.notify(room.code)` broadcasts the post-forfeit `room.state` to the remaining connected players:
  - `room.status` is `'finished'`, so `roomScreen` renders the game table (`renderTable()`).
  - `rooms.playerView(room, userId)` still projects `view.phase === 'playing'` (or `'awaitingTrump'` / `'bidding'`) and `outcome: null` / `result: null`.
  - Neither `GameTableView` (`view.phase === 'matchOver'`) nor `ArenaTableRenderer` (`view.phase === 'matchOver' && view.outcome`) displays the Match Complete overlay. Worse, if the remaining player clicks a card, the server responds with `409 INVALID_STATE ("No active match in this room")` because `room.status` is already `'finished'`.
- **Steps to Reproduce:**
  1. Open two browser sessions (Player 1 and Player 2), sign in, and create/join a 2-player online **Pasur** or **Blackjack** room (or 4 players in **Hokm**).
  2. Mark all players Ready and click **Start match**.
  3. Once cards are dealt (`status === 'playing'`), have Player 2 click **Leave** and confirm the forfeit.
  4. Observe Player 1's screen: although the database recorded Player 1's forfeit win, Player 1's table stays in `phase: 'playing'` with no victory overlay (`[data-testid="match-over-overlay"]` or `[data-testid="match-over"]`), and attempting to play any card triggers an error toast.

---

### BUG-02 — Waiting Room Enables "Start Match" for 3 Players in Pasur, Which the Server Immediately Rejects
- **Severity:** **Medium**
- **File Paths:**
  - `apps/web/src/screens/room.ts` (lines `374–377`, `412–418`)
  - `apps/server/src/rooms.ts` (lines `170–175`, `294–296`)
- **Root Cause:**
  Pasur has `minPlayers: 2, maxPlayers: 4`, but its rules only allow **2 or 4** players (never 3). On the server, `canRoomBeReady()` (line `173`) explicitly checks `if (room.gameType === 'pasur' && occupied.length === 3) return false;`, keeping `room.status === 'waiting'`.  
  However, in `apps/web/src/screens/room.ts` (line `376`), the client computes button readiness as:
  ```ts
  const allReady = occupied.length >= minP && occupied.every((seat) => seat.ready);
  ```
  It ignores `room.status === 'ready'` and omits the `pasur` 3-player check. When 3 players in a Pasur room mark themselves Ready, the host's **Start match** button (`[data-testid="start-match"]`) becomes enabled, and clicking it fails with `409 INVALID_STATE: "Pasur requires either 2 or 4 players"`.
- **Steps to Reproduce:**
  1. Sign in with 3 players, create an online **Pasur** room, and have all 3 join.
  2. Have all 3 players click **Ready**.
  3. Notice the room status badge still says **Waiting for players**, yet the host's **Start match** button is enabled.
  4. Click **Start match** as host → server rejects with `409 INVALID_STATE` error toast.

---

### BUG-03 — Multi-Game "Match Complete" Overlay Mislabels Team Scores with Individual Player Names in 4-Player Team Games
- **Severity:** **Medium**
- **File Paths:**
  - `apps/web/src/features/arena/game-tables.ts` (lines `1785–1798`)
  - `packages/games/src/game/spades/index.ts` (lines `349–365`)
  - `packages/games/src/game/pasur/index.ts` (lines `494–509`)
- **Root Cause:**
  In 4-player team games handled by `ArenaTableRenderer` (**Spades** and **4-player Pasur**), `view.outcome.byTeam` is `true` and `view.outcome.scores` is a 2-element array `[teamAScore, teamBScore]`.  
  However, `renderOverlayIfAny()` in `apps/web/src/features/arena/game-tables.ts` (lines `1791–1795`) renders score badges by indexing `view.seats[idx]?.name`:
  ```ts
  view.outcome.scores.map((sc, idx) =>
    h('span', {
      class: `badge ${view.outcome!.winners.includes(idx) ? 'badge--ok' : ''}`,
      text: `${view.seats[idx]?.name ?? `#${n(idx + 1)}`}: ${n(sc)}`,
    }),
  )
  ```
  As a result, Team A's score (`idx = 0`) is labeled with Seat 0's individual name, Team B's score (`idx = 1`) is labeled with Seat 1's individual name, and Seats 2 and 3 are omitted altogether.
- **Steps to Reproduce:**
  1. Play a 4-player **Spades** or 4-player **Pasur** match to completion (`phase === 'matchOver'`).
  2. Inspect the score badges inside `[data-testid="match-over-overlay"]`.
  3. Observe that the two team totals are labeled with Seat 0's and Seat 1's personal names instead of `Team A` / `Team B` (`تیم الف` / `تیم ب`).

---

### BUG-04 — Offline Hokm Displays Raw i18n Keys (`"table.mustFollow"`, `"common.error"`) Instead of Translated Error Messages
- **Severity:** **Medium**
- **File Paths:**
  - `apps/web/src/features/offline/controller.ts` (lines `40–46`, `258`, `278`, `292`)
  - `apps/web/src/features/game/table-view.ts` (lines `753–756`)
- **Root Cause:**
  When a move in `OfflineGame` fails validation, `controller.ts` sets `this.notice` to an i18n key string such as `'table.mustFollow'` or `'common.error'`.  
  In `GameTableView.renderHint()` (`apps/web/src/features/game/table-view.ts` line `754`), `meta.notice` is assigned directly to `text` without calling `t(...)`:
  ```ts
  if (meta.notice) {
    text = meta.notice;
    cls += ' turn-hint--warn';
  }
  ```
  Moreover, `t('table.mustFollow')` expects a `{ suit }` interpolation parameter (`"Follow {suit} if you can"`), which `controller.ts` never supplies.
- **Steps to Reproduce:**
  1. Start an offline **Hokm** match (`#/play/offline` → **Start match**).
  2. When `OfflineGame.playHumanCard()` is called with a card that violates follow-suit or out-of-turn rules (or via keyboard/programmatic invocation), inspect `[data-testid="turn-hint"]`.
  3. Observe the literal key `"table.mustFollow"` or `"common.error"` rendered in the hint bar.

---

### BUG-05 — Offline Hokm Does Not Update the "Continue / Recently Played" List and Uses English Bot Names in Persian Mode
- **Severity:** **Low**
- **File Paths:**
  - `apps/web/src/features/offline/controller.ts` (lines `22`, `58–86`)
  - `apps/web/src/features/arena/offline-runner.ts` (lines `22–23`, `64`)
- **Root Cause:**
  1. `MultiOfflineSession` calls `recordRecentGame(this.gameId)` when starting any of the 9 multi-game tables, so they move to the front of the Home screen's **Continue / Recently Played** strip. `OfflineGame` (`controller.ts`) never calls `recordRecentGame('hokm')`.
  2. `OfflineGame` hardcodes `const BOT_NAMES = ['Rostam', 'Simin', 'Parviz']` even when the UI language is Persian (`fa`), whereas `MultiOfflineSession` switches to `['سیمین', 'رستم', 'پرویز']`.
  3. `OfflineGame` also uses fixed bot timers (`THINK_MS = 620`, `TRICK_PAUSE_MS = 1050`) without checking `motionIsReduced()`.
- **Steps to Reproduce:**
  1. Switch language to **فارسی (Persian)**.
  2. Play a round of **Pasur**, then start an offline **Hokm** match via `#/play/offline`.
  3. Observe that the 3 Hokm bots have Latin names (`Rostam`, `Simin`, `Parviz`) on the Persian table, and returning to Home (`#/`) does not move Hokm to the front of the Recently Played strip.

---

### BUG-06 — Rematching in Multi-Game Offline Tables Loses Custom Game Options (`options`)
- **Severity:** **Low**
- **File Paths:**
  - `apps/web/src/features/arena/offline-runner.ts` (lines `31–36`, `60–63`)
  - `apps/web/src/screens/table-multi.ts` (lines `50–61`)
- **Root Cause:**
  `MultiOfflineSession` accepts `opts.options` in its constructor (e.g., custom target scores, deals, or draw mode) and passes it to `def.create({ players, seed, options: opts.options })`, but does not store `readonly options?: Record<string, unknown>` on the instance. When the player clicks **Play again** (`onRematch` in `table-multi.ts`), `new MultiOfflineSession({ gameId, playerCount, difficulty })` is constructed without `options`, reverting the table to default rules.
- **Steps to Reproduce:**
  1. Construct a `MultiOfflineSession` with custom `options` (e.g., `drawMode: 3` or custom `deals`) and finish the match.
  2. Click **Play again** (`[data-testid="play-again-btn"]`).
  3. Observe the new session resets `options` to `undefined`.

---

### BUG-07 — Unlocalized Mode Labels and Raw Category Badges in Persian (`fa`) Mode
- **Severity:** **Low**
- **File Paths:**
  - `apps/web/src/screens/room.ts` (line `185`)
  - `apps/web/src/screens/table-multi.ts` (line `43`)
  - `apps/web/src/screens/inventory.ts` (lines `49`, `99`)
- **Root Cause:**
  1. In `apps/web/src/screens/room.ts` line `185`, online multi-game tables pass a hardcoded English string `modeLabel: \`Online · ${code}\`` to `ArenaTableRenderer` even when Persian (`fa`) is active.
  2. In `apps/web/src/screens/table-multi.ts` line `43`, `tr(\`Offline · ${session.playerCount}P\`, \`آفلاین · ${session.playerCount} نفره\`)` interpolates `${session.playerCount}` without `n(...)`, rendering Latin digits (`آفلاین · 4 نفره`) in Persian mode.
  3. In `apps/web/src/screens/inventory.ts` line `49`, unequipped items display `item.category` as raw camelCase (`"cardBack"`, `"tableTheme"`, `"profileFrame"`) instead of localized labels, and line `99` renders `${res.restoredCount}` without `n(...)`.
- **Steps to Reproduce:**
  1. Set language to **فارسی (Persian)**.
  2. Open an offline Pasur table (`#/table/pasur`) → top-right mode badge shows `آفلاین · 4 نفره` (Latin `4`).
  3. Open an online Pasur room (`#/room/ABCDEF`) → top-right mode badge shows `Online · ABCDEF` in English.
  4. Sign in and open `#/inventory` → unequipped item badges show raw `"cardBack"` / `"tableTheme"`.

---

### BUG-08 — Room Invitations Can Reference Non-Existent or Closed Rooms and Never Expire
- **Severity:** **Low**
- **File Paths:**
  - `apps/server/src/stats.ts` (lines `217–264`)
  - `apps/server/src/app.ts` (lines `255–264`)
- **Root Cause:**
  `sendRoomInvitation()` in `apps/server/src/stats.ts` validates that `roomCode` is 6 alphanumeric characters, but never checks `rooms.getRoom(code)` to verify that the room actually exists, is in `'waiting'`/`'ready'` state, or that `fromUserId` holds a seat in that room. Furthermore, `invitationsForUser()` returns the last 20 rows from `room_invitations` forever, even after the room has closed or finished, so clicking **Join room** in `#/friends` on stale invitations fails with `404 ROOM_NOT_FOUND` or `409 ALREADY_STARTED`.
- **Steps to Reproduce:**
  1. Call `POST /api/friends/invite` with `{ "toUserId": "<friendId>", "roomCode": "ZZZZZZ", "game": "hokm" }`.
  2. Observe `201 Created` even though room `ZZZZZZ` does not exist.
  3. Open `#/friends` as the recipient and click **Join room** → fails with error toast `No room with that code`.

---

## 3. Suspected Security & Operational Issues (Requiring Further Investigation or Deployment Controls)

In accordance with audit rules, the following items are separated from confirmed functional bugs and categorized accurately into **verified architectural observations** vs. **suspected issues requiring operator attention**:

1. **Development Dependency Advisories (`npm audit` vs. `npm audit --omit=dev`):**
   - **Production dependencies (`npm audit --omit=dev`):** **0 vulnerabilities.**
   - **Dev/test dependencies (`npm audit`):** Reports 6 advisories in `vitest@2.1.9` / `vite@6.4.5` (`esbuild <=0.24.2` dev-server request reading `GHSA-67mh-4wv8-2f99`, `tinypool <=2.1.1`, `@vitest/mocker`). These affect local `vite` dev server / test runner packages only and are not shipped in production (`npm start`), but upgrading `vitest` in a controlled branch should be evaluated.
2. **Permissive Default Auth Rate Limits (`apps/server/src/config.ts` lines `54–59`):**
   - By default, `RATE_LIMIT_REGISTER_PER_HOUR` is `100` per IP and `RATE_LIMIT_LOGIN_PER_15_MIN` is `40` per IP (set high so automated E2E/load tests can register many users from `127.0.0.1`). In a public internet deployment, operators should lower these via environment variables (e.g., `10/hr` and `15/15m`).
3. **Origin Validation Fallback When `ALLOWED_ORIGINS` Is Unset (`apps/server/src/app.ts` lines `68–76`, `realtime.ts` lines `334–349`):**
   - When `ALLOWED_ORIGINS` is empty, CSRF/WebSocket origin checks compare `new URL(origin).host === req.header('host')`. If deployed behind a misconfigured reverse proxy that forwards arbitrary `Host` headers, an attacker could match a forged `Host` header. Setting `ALLOWED_ORIGINS` explicitly in production eliminates this risk.
4. **In-Memory Rate Limiters & Room State (`apps/server/src/rooms.ts`, `rateLimit.ts`):**
   - Both `RoomService` and `RateLimiter` store state in process memory. Memory growth is bounded by sweepers (`cleanupIdleRooms` every 60s and `RateLimiter.sweep`), and `req.ip` uses `trust proxy = 1` in production, but multi-instance horizontal scaling would require Redis.

---

## 4. Incomplete Features, Unwired UI & Documentation Inconsistencies

### 4.1 Incomplete / Unwired Features
1. **No UI Button to Send Friend Room Invitations (`apps/web/src/screens/friends.ts`, `room.ts`, `core/api.ts`):**
   - The backend endpoint `POST /api/friends/invite` (`sendRoomInvitation`) and the frontend client method `api.inviteFriend(toUserId, roomCode, game)` (`apps/web/src/core/api.ts:221`) are implemented, and `#/friends` renders incoming invitations (`[data-testid="friend-invitations"]`). However, **neither the Waiting Room screen (`room.ts`) nor the Friends screen (`friends.ts`) has an "Invite Friend" button** that calls `api.inviteFriend(...)`.
2. **Equipped Cosmetics Are Not Rendered on Game Tables (`apps/web/src/features/game/table-view.ts`, `features/arena/game-tables.ts`):**
   - Players can claim and equip `cardBack`, `tableTheme`, `avatar`, and `profileFrame` items in `#/shop` and `#/inventory`, and `#/profile` displays the equipped avatar name and frame. However, neither `GameTableView` nor `ArenaTableRenderer` reads the user's equipped `cardBack` or `tableTheme` to restyle the table felt or card backs during actual gameplay (the table only reads the local `settings.theme` toggle).
3. **Offline Setup Screen (`#/play/offline`) Only Configures Hokm (`apps/web/src/screens/offline-setup.ts`, `game-details.ts`):**
   - `#/play/offline` (`offlineSetupScreen`) is hardcoded to launch `OfflineGame` (Hokm) with target scores `5 / 7 / 9`. For the other 9 games, clicking **Play vs AI** on a game card or `#/games/:id` immediately starts `MultiOfflineSession` with `def.meta.maxPlayers` and the global difficulty setting from `settings.ts`, without offering a pre-game setup screen to pick 2 vs 3 vs 4 players (for Rummy, Crazy Eights, Go Fish, Blackjack, or 2P vs 4P Pasur).
4. **Protected Observation in `apps/web/src/screens/auth.ts` (Untouched per Rules):**
   - Navigating to `#/online?mode=register` opens the Sign-In tab by default because `auth.ts` initializes `let mode: 'login' | 'register' = 'login'` without reading `currentQuery().get('mode')`. Per project rules, `auth.ts` is protected and must not be modified.
5. **External / Out-of-Scope Platform Capabilities:**
   - Store payment verification (`501 PAYMENTS_NOT_CONFIGURED`), public matchmaking (`501 NOT_IMPLEMENTED`), persistent mid-match crash recovery across server restarts, and native Android APK/AAB packaging remain unimplemented by design/environment constraints.

### 4.2 Conflicting or Outdated Documentation Files
Inspection of `docs/` revealed **4 documentation files with stale or contradictory claims**:
1. **`docs/operations.md` (lines `15` and `144–155`):**
   - Line `15` instructs operators to run `npm run build:web`, which does not exist in root `package.json` (the actual script is `npm run build`).
   - Lines `144–155` state: *"Load testing (planned, not yet run)... `scripts/load-test.ts` — That script is not yet written"*, contradicting `scripts/load-test.ts` and `docs/release-readiness-report.md`, where `scripts/load-test.ts` (`npm run test:load`) is implemented and tested up to 75 rooms / 300 clients.
2. **`docs/api-contract.md` (line `52`):**
   - Shows `"version": "2.0.0"` in the `GET /api/config` response example, whereas `apps/server/src/app.ts` line `86` returns `"version": "2.0.1"`.
3. **`docs/architecture.md` (lines `39` and `100`):**
   - Line `39` cites `181` tests and line `100` cites `293.41 kB JS` / `59.33 kB CSS`, whereas the actual repository has `190` tests and builds `310.25 kB JS` / `65.18 kB CSS`.
4. **`docs/testing.md` (lines `9`, `22–38`):**
   - Lists `185` tests (`40` in `apps/web/test/client.test.ts`), whereas `npm test` actually executes `190` tests (`45` in `apps/web/test/client.test.ts`).

---

## 5. Executed Commands & Actual Test / Build Results

All commands below were executed against the unmodified workspace during this audit:

| Command Executed | Exit Code | Actual Result |
| --- | --- | --- |
| `npm ci` | `0` | Installed `233` packages (`240` audited) cleanly from `package-lock.json` in `4s`. |
| `npm run typecheck` | `0` | `tsc --noEmit -p tsconfig.json` → **0 errors**. |
| `npm run lint` | `0` | `tsc --noEmit -p tsconfig.json` → **0 errors**. |
| `npm test` | `0` | `vitest run` → **10 test files passed (10), 190 tests passed (190), 0 failed, 0 skipped** (`27.00s`). |
| `npm run build` | `0` | `vite build` → Built `apps/web/dist` in `951ms` (`dist/index.html` `0.82 kB`, `dist/assets/index-Buuu5sIt.css` `65.18 kB` / `12.82 kB` gzip, `dist/assets/index-EHx7atWg.js` `310.25 kB` / `89.06 kB` gzip). |
| `npm run smoke -- http://127.0.0.1:8090` | `0` | **11 / 11 live HTTP/REST checks passed** against running server on `:8090`. |
| `npm audit --omit=dev` | `0` | **found 0 vulnerabilities** in production dependencies (`npm audit` including devDependencies reports 6 advisories in `vitest`/`vite`/`esbuild`/`tinypool`). |

---

## 6. Recommended Repair Order (Prioritized Action Plan)

No application code has been modified during this audit. Upon your approval, I recommend fixing the issues in the following prioritized order:

1. **Priority 1 (High — Online Gameplay Correctness): Fix Online Forfeit State Projection (`BUG-01`)**
   - Update `RoomService.leaveRoom()` in `apps/server/src/rooms.ts` so that when a player forfeits during `status === 'playing'`, both `room.game` (for Hokm) and `room.engineState` (for the 8 other online games) transition to `phase: 'matchOver'` with an explicit forfeit outcome/summary before broadcasting `room.state`.
   - Add an automated integration test in `apps/server/test/multigame.test.ts` and `apps/server/test/realtime.test.ts` verifying that remaining players immediately receive `view.phase === 'matchOver'` and a non-null `outcome`/`result` upon opponent forfeit.
2. **Priority 2 (Medium — Multiplayer Waiting Room & Team Results): Fix Pasur 3-Player Start Button (`BUG-02`) & Team Score Labels (`BUG-03`)**
   - Update `apps/web/src/screens/room.ts` (`updateWaitingRoom`) so `allReady` requires `room.status === 'ready'` (or blocks `room.gameType === 'pasur' && occupied.length === 3`), matching the server rule.
   - Update `ArenaTableRenderer.renderOverlayIfAny()` in `apps/web/src/features/arena/game-tables.ts` so that when `view.outcome.byTeam` is `true`, score pills display `Team A` / `Team B` (`تیم الف` / `تیم ب`) instead of `view.seats[0].name` / `view.seats[1].name`.
3. **Priority 3 (Medium — Offline UX & Player Choice): Fix Offline Hokm Error Translation (`BUG-04`), Multi-Game Player-Count Selector, and Rematch Options (`BUG-05`, `BUG-06`)**
   - Translate `meta.notice` in `apps/web/src/features/game/table-view.ts`, localize bot names and `motionIsReduced()` pacing in `apps/web/src/features/offline/controller.ts`, and call `recordRecentGame('hokm')`.
   - Preserve `options` across rematches in `MultiOfflineSession` (`apps/web/src/features/arena/offline-runner.ts` and `table-multi.ts`), and allow selecting player count (`2P / 3P / 4P` where supported) when launching offline multi-game tables.
4. **Priority 4 (Low — Social Invitations, Localization & Documentation Sync): Wire "Invite Friend" UI, Validate Invitations (`BUG-07`, `BUG-08`), and Synchronize Docs**
   - Validate active room existence/membership in `sendRoomInvitation()` (`apps/server/src/stats.ts`), filter out closed rooms in `invitationsForUser()`, and add an **Invite Friend** button in the Waiting Room (`apps/web/src/screens/room.ts`).
   - Localize `modeLabel` in `room.ts`, wrap `${session.playerCount}` in `n(...)` in `table-multi.ts`, and localize category badges and `n(res.restoredCount)` in `inventory.ts`.
   - Update `docs/operations.md`, `docs/api-contract.md`, `docs/architecture.md`, and `docs/testing.md` so all script names, version numbers, and test counts (`190` tests) match the actual codebase.
