# CardArena — Historical Bug Fix & Stabilization Report (2026-10-22)

Last updated: 2026-10-22 · Historical build/test snapshot: `10 test files / 190 passing tests` (`v2.0.1`)

> **Historical snapshot only:** The PASS results and statements such as “Excluding Account System” describe the repository diff at that date; they are not current test results or current scope constraints. Later work did change server configuration/auth-related files. Current workspace evidence and NOT RUN items are in [`release-readiness-audit.md`](release-readiness-audit.md).

Historical Release Report: [`docs/release-readiness-report.md`](release-readiness-report.md) · Historical UI/UX Report: [`docs/ui-ux-and-bug-fix-report.md`](ui-ux-and-bug-fix-report.md)

---

## 1. Strict Scope Restriction Compliance (Account System Untouched)

Per Section 1.1 of the Master Plan, **zero account-system or authentication files were modified** (`git diff 039226c -- apps/server/src/auth.ts apps/web/src/screens/auth.ts apps/web/src/core/session.ts apps/web/src/screens/profile.ts` is completely empty):

- Registration, login, logout, session token generation/revocation, auth middleware, `scrypt` password hashing, profile update endpoints, and account database tables (`users`, `sessions`) were left untouched.
- Existing SQLite data (`data/cardarena.sqlite`) and WAL state were preserved intact without any resets or destructive migrations.

### Separate Cross-Cutting Observation Involving the Account Screen (Untouched)
- **`apps/web/src/screens/auth.ts` (`?mode=register` query parameter):** The hash router (`apps/web/src/app/router.ts`) exposes query parameters via `currentQuery()`, and if an external link navigates to `#/online?mode=register` or `#/signin?mode=register`, `authScreen` opens on the Sign-In tab (`mode = 'login'`) unless the user clicks the Register tab (`[data-testid="auth-tab-register"]`). Because `apps/web/src/screens/auth.ts` is part of the account UI, it was intentionally left untouched per Section 1.1 and is documented here separately.

---

## 2. Historical vs. Current Pass Defect Ledger

### 2.1 Previously Reported & Verified Defects (Earlier Passes)

| ID | Severity | Subsystem | Root Cause & Fix Verified in Source | Status |
| --- | --- | --- | --- | --- |
| **HIST-01** | High | Hash Router Query-String Matching (`apps/web/src/app/router.ts`) | `currentPath()` did not strip `?game=...` query strings, sending `/#/online?game=pasur` to 404. Fixed by stripping query strings in `currentPath()` and exposing `currentQuery()`. | **Verified in Source & Tested** |
| **HIST-02** | Medium | Waiting Room Multi-Game Capacity & Icons (`apps/web/src/screens/room.ts`, `game-tables.ts`) | Waiting room hardcoded `filled/4` seats and used `'volume'` instead of `'sound'` icon. Fixed by slicing to `room.maxPlayers` and using `'sound'`. | **Verified in Source & Tested** |
| **HIST-03** | Medium | Shop Purchase Restore Button (`apps/web/src/screens/shop.ts`) | `[data-testid="restore-purchases"]` was hardcoded `disabled: true`. Fixed to enable for signed-in users and call `POST /api/shop/restore`. | **Verified in Source & Tested** |
| **HIST-04** | Medium | Mobile Solitaire 7-Column Wrap (`apps/web/src/styles/table.css`) | `@media (max-width: 640px)` wrapped `.sol-tableau` to 4+3 columns. Fixed to keep `repeat(7, minmax(0, 1fr))` on mobile. | **Verified in Source & Tested** |
| **BUG-01** | **Critical** | Leave Match & Confirmation Modal (`apps/web/src/core/modal.ts`, `game-offline.ts`, `table-multi.ts`, `room.ts`) | `openModal()` invoked `closeModal()` *before* `action.onSelect()`, causing `confirmModal()` to resolve to `false` via `onClose` before the Confirm button's `resolve(true)` ran. Fixed via `teardownDom(restoreFocus)` so `action.onSelect()` executes before `options.onClose()`, plus direct post-match exit when `finished` / `matchOver`. | **Verified in Source & Tested** |
| **BUG-04** | **High** | Card Interaction & Flight Animation (`apps/web/src/features/game/card-flight.ts`, `table-view.ts`, `game-tables.ts`, `card.ts`, `table.css`) | Added `DoubleTapTracker` (configurable double-tap/double-click with synthesized-click suppression and online rollback), `attachCardDragAndTap` (Pointer Events drag-to-center with drop-zone highlighting, `pointercancel`/`lostpointercapture` cleanup, and `.card--snap-back`), and `CardFlightAnimator` (human + opponent seat-to-table card flight honoring reduced motion). | **Verified in Source & Tested** |
| **BUG-05** | **Medium** | Offline Bot Timers & Session Disposal (`controller.ts`, `offline-runner.ts`, `game-tile.ts`, `game-details.ts`) | Starting a new offline game overwrote the active singleton without calling `.dispose()`. Fixed so `setActiveOfflineGame` and `setActiveMultiSession` always dispose the previous instance. | **Verified in Source & Tested** |
| **BUG-06** | **Medium** | Online Action Lock & Multi-Game Renderer Cleanup (`apps/web/src/screens/room.ts`) | Added 6-second `pendingTimer` recovery and `multiRenderer?.destroy()` on `roomScreen` unmount. | **Verified in Source & Tested** |

### 2.2 Defects Discovered & Fixed in the Current Release (`v2.0.1`)

| ID | Severity | Subsystem | Root Cause | Fix & Affected Files | Regression Tests Added |
| --- | --- | --- | --- | --- | --- |
| **BUG-02** | **Critical** | Online Room Lifecycle & Forfeit Attribution (`apps/server/src/rooms.ts`) | (1) After a match finished (`status = 'finished'`), `this.userRoom` still mapped all players to the finished room, causing subsequent `createRoom()` calls to fail with `409 ALREADY_STARTED`. (2) `joinRoom()` did not check if the user was already in another room. (3) Non-team multiplayer forfeits credited winners by team parity (`1 - seat % 2`) instead of all remaining seats (`seat !== seatIndex`), and non-Hokm team forfeits (4P Spades/Pasur) did not persist `engineState.scores`. (4) `startMatch()` only checked `room.status === 'playing'`, and `activeRoomsForUser()` (`GET /api/rooms/mine`) returned `'finished'` rooms as active. | Updated `createRoom()`, `joinRoom()`, `leaveRoom()`, `startMatch()`, `finalizeGenericMatch()`, `closeRoom()`, `cleanupIdleRooms()`, and `activeRoomsForUser()` in `apps/server/src/rooms.ts`. | `apps/server/test/multigame.test.ts` (2 tests covering 4P Hearts forfeit, post-match room create/join, `/rooms/mine`, 2P Blackjack full completion, pre-match departure, concurrent moves, and match completion during disconnect) |
| **BUG-03** | **High** | Match History Win Attribution for Non-Team Games (`apps/server/src/stats.ts`, `apps/web/src/screens/history.ts`, `apps/web/src/core/api.ts`) | `historyForUser()` returned `winnerTeam: row.winner_team` and `yourTeam: row.team` without consulting `mp.won`. In 4-player individual games, a losing player whose seat shared even/odd parity with the winner had `winnerTeam === yourTeam` and was falsely shown as `"Won"`. | Selected `mp.won` in `historyForUser()`, exposed `won: boolean` on `MatchHistoryEntry`, and aligned `winnerTeam`/`yourTeam` with `mp.won` in `apps/server/src/stats.ts` and `apps/web/src/screens/history.ts`. | `apps/server/test/multigame.test.ts` |
| **BUG-07** | **High** | Cross-Room Ready Authorization & Invitation Validation (`apps/server/src/app.ts`, `apps/server/src/stats.ts`, `apps/server/src/purchases.ts`) | (1) `POST /api/rooms/:code/ready` checked that `:code` existed but did not verify that the caller held a seat in `:code`, so a player seated in Room A calling `/api/rooms/:roomB/ready` mutated Room A instead of receiving `403 FORBIDDEN`. (2) `sendRoomInvitation()` did not reject self-invitations or malformed room codes. (3) `shop.claim()` did not filter by `enabled = 1`. | Added seat membership verification in `POST /api/rooms/:code/ready` (`app.ts`), validated 6-char room codes and blocked self-invites in `sendRoomInvitation()` (`stats.ts`), and enforced `AND enabled = 1` in `shop.claim()` (`purchases.ts`). | `apps/server/test/multigame.test.ts` (`rejects cross-room ready requests with 403 FORBIDDEN and validates room invitation payloads`) |
| **BUG-08** | **Medium** | Game Rules Edge Cases, Deadlock Resolution, Tie-Breaking & Seat Validation (`packages/games/src/`) | (1) Rummy's `findHandMelds()` omitted Ace-high runs (`Q-K-A`), and `legalActions`/`ai` offered `drawStock` when `stock` was empty and `discard` had 1 card. (2) Crazy Eights entered an infinite `pass` loop when the stock was exhausted and all players were blocked, and ignored invalid `suit` strings on wild `8`s. (3) Out-of-range seats in `act()` were not rejected before `nextRound`/`nextDeal`. (4) `outcome()` in Rummy, Crazy Eights, Sevens, and Hearts returned only `indexOf(max/min)` on ties. (5) `isSet` did not check distinct suits. | Updated `pasur`, `rummy`, `spades`, `hearts`, `crazy-eights`, `go-fish`, `sevens`, `blackjack`, `hokm`, and `shared/cards.ts`. | `packages/games/test/games.test.ts` (+2 tests) and `packages/games/test/edge-cases.test.ts` (+3 tests) |
| **BUG-09** | **Medium** | Duplicate Leave Requests, Async Error Recovery & Security Headers (`game-offline.ts`, `table-multi.ts`, `room.ts`, `inventory.ts`, `friends.ts`, `history.ts`, `app.ts`) | Rapid double-clicks on Leave could open duplicate modals or send duplicate requests; rematch in `table-multi.ts` did not dispose the outgoing session; async handlers in `inventory.ts`, `friends.ts`, and `history.ts` lacked `try/catch` and `busy` guards; HTTP responses lacked `Content-Security-Policy` and conditional production `Strict-Transport-Security`. | Added `leaving` in-flight guards and network-error toast recovery; disposed prior session on rematch; added `busy` + `try/catch` guards; added `Content-Security-Policy` and HTTPS-aware production `Strict-Transport-Security` in `app.ts`. | `apps/web/test/client.test.ts` and `apps/server/test/http.test.ts` |

---

## 3. Executed Verification & Test Results

All verification commands were executed in the workspace and passed with zero errors:

| Command | Result | Details |
| --- | --- | --- |
| `npm run typecheck` & `npm run lint` | **Pass (`0 errors`)** | `tsc --noEmit -p tsconfig.json` |
| `npm test` | **Pass (`10 test files, 190 passed, 0 failed, 0 skipped`)** | `packages/games` (34), `packages/rules-engine` (51), `packages/ai` (12), `apps/server` (48), `apps/web` (45) |
| `npm run build` | **Pass (`1.17s`)** | `dist/assets/index-Cgrfb7nQ.js` (`294.94 kB` / `85.83 kB` gzip), `dist/assets/index-oLGOPGUB.css` (`59.33 kB` / `11.60 kB` gzip) |
| `npm run smoke` (`:8090`) | **Pass (`11/11 checks`)** | Health, config flags, registration, auth profile, room create/join, catalog, `501` payment & matchmaking boundaries |
| `npm run qa:browser` (`:8090`) | **Pass (`0 errors`)** | All 10 games + desktop/tablet/mobile English & Persian RTL screens verified in Chromium `156.0.8078.4` |
| `npm run qa:online` (`:8090`) | **Pass (`0 errors`)** | 4 Chromium browser contexts completed a 9-round online match (`3JJKYX`, `477` UI actions) |
| `npm run test:load` | **Pass (`0 errors`)** | `5`, `20`, `50`, and `75` concurrent rooms (`20` to `300` concurrent WS clients) with sub-`37 ms` WS broadcast latency and `0` leaked rooms |
| `npm audit --omit=dev` | **Pass (`0 vulnerabilities`)** | Production dependency tree clean |
