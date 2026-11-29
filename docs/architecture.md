# Architecture

## 1. Summary

CardArena is a **modular monolith** with one authoritative Node.js server and a
responsive browser client that shares the 49-game rules platform (`@cardarena/games`),
the Hokm core engine & verifiable deal commitment module (`@cardarena/rules-engine`),
and the AI heuristics (`@cardarena/ai`) as pure TypeScript packages.

```text
┌──────────────────────────┐        HTTPS /api        ┌───────────────────────────┐
│  Browser client (Vite)   │ ───────────────────────► │  Node + TypeScript server │
│                          │        WSS /ws           │                           │
│  screens / table views   │ ◄──────────────────────► │  REST controllers         │
│  card-flight / modals    │   per-seat projections   │  WebSocket gateway        │
│  ─────────────────────   │                          │  ───────────────────────  │
│  @cardarena/games        │   (offline mode only)    │  @cardarena/games         │
│  @cardarena/rules-engine │                          │  @cardarena/rules-engine  │
│  @cardarena/ai           │                          │  @cardarena/protocol      │
│  @cardarena/protocol     │                          │  rooms / sessions / stats │
└──────────────────────────┘                          │  PostgreSQL (pg.Pool)     │
                                                      └───────────────────────────┘
```

Key property: **every game engine is a pure function module with zero dependency on
the UI, timers, or the network.** Offline play runs it in the browser via
`OfflineGame` (Hokm) and `MultiOfflineSession` (all games); online play runs it on
the server inside `RoomService`. The same unit and property tests cover both.

## 2. Stack Decision and Documented Deviation

The original brief referenced **Flutter** for mobile packaging. This working
environment has no Flutter SDK, no Dart SDK, and no Android SDK (`flutter`, `dart`,
and `adb` are absent; Node.js `v20.20.2` and Playwright Chromium are present).

Rather than deliver unverifiable Dart code, the client is implemented in
**TypeScript + Vite**. The rules packages are shared between browser and server;
use the workspace typecheck, focused Vitest suites, build, and browser QA scripts
for current verification. No Android APK/AAB is produced in this environment.

## 3. Workspace Packages

### `packages/games` (`@cardarena/games`)
A shared `GameDefinition<State, View>` contract and registry for all **49 games**.
Each engine is isolated in `packages/games/src/game/<game-id>/index.ts`; shared
contracts and registry utilities live in `packages/games/src/shared/`.

`packages/games/src/shared/game-ids.ts` is the single source for the runtime ID
tuple and the `GameId` type. The protocol's Zod enum consumes the same tuple, so
the game package and wire contract cannot silently drift. The catalog and
per-game exports are in `packages/games/src/game/index.ts`; the stable public
facade in `packages/games/src/index.ts` registers that catalog for
`@cardarena/games` consumers. See [`docs/game-module-guide.md`](game-module-guide.md)
for the per-game module map and a short add-a-game checklist.

Each game definition provides metadata, deterministic creation, legal actions,
pure state transitions, per-seat views, outcomes, and information-safe AI. Rules
stay out of the UI: browser renderers may display a view and dispatch typed
actions, but do not implement game mechanics.

### `packages/rules-engine` (`@cardarena/rules-engine`)
Pure functions over immutable Hokm state (`createMatch`, `declareTrump`, `playCard`,
`startNextRound`, `getLegalMoves`, `projectFor`, `projectPublic`, `cryptoShuffle`, `cryptoRandomInt`, `mulberry32`),
plus the **verifiable cryptographic shuffle commitment protocol** (`commitment.ts`: `generateShuffleNonce`, `deriveCommittedDeck`, `computeDealCommitment`, `createVerifiableDeal`, `verifyDealOpening`).
In online authoritative play, `RoomService.startMatch` generates a 256-bit CSPRNG `shuffleNonce`, deterministically derives the canonical 52-card permutation via `cardarena-drbg-v1`, commits to `(matchId, gameType, roundNumber, shuffleNonce, deckOrder)` via SHA-256 (`cardarena-deal-commitment-v1`), persists only `dealCommitment` during active play, and records the opening proof on match completion (`GET /api/matches/:matchId/verify`).

### `packages/ai` (`@cardarena/ai`)
Information-safe Hokm AI (`easy`, `medium`, `hard`) operating strictly on `PlayerView`.

### `packages/protocol` (`@cardarena/protocol`)
Shared `zod` (`^4.6.7`) schemas for REST payloads, `RoomStateSchema`, `PlayerViewSchema`,
`GenericGameViewSchema`, and all WebSocket `ClientEventSchema` variants (`auth`,
`room.*`, `game.declareTrump`, `game.playCard`, `game.nextRound`, `game.action`, `ping`).
`game.action` enforces a strict discriminated union (`GameActionSchema`) with `.strict()`
object bounds, card-ID format regex (`^(?:10|[2-9JQKA])-[SHDC]$`), bounded array lengths,
and numeric range checks across the registered games.

## 4. Server (`apps/server/src`)

| Module | Responsibility |
| --- | --- |
| `features/auth/` | Registration, login, bearer sessions (SHA-256 token hash), profiles and account lifecycle; non-blocking `crypto.scrypt` password hashing; auth HTTP routes are isolated from the app router |
| `features/admin/` | Role-guarded user search, suspend/reactivate actions, session revocation and append-only admin audit records; first admin is promoted by a local CLI command |
| `rooms.ts` | Multi-game room lifecycle, per-room async mutex serialization (`withRoomLock`), seat readiness, authoritative match transitions, forfeit & completion persistence |
| `realtime.ts` | Authenticated WebSocket gateway, per-IP unauthenticated connection cap (`10`), 5s auth timeout, single active socket per user (`4009` replacement), per-seat `PlayerView` / `GenericGameView` projection, per-user `requestId` deduplication, rate limiting |
| `app.ts` / `rateLimit.ts` | REST routes (`/api/games`, `/api/rooms`, `/api/matches`, `/api/leaderboard`, `/api/friends`, `/api/shop/*`), bounded LRU `RateLimiter` (`maxKeys: 10,000`), `TRUST_PROXY` support, security headers, origin checks, static SPA hosting |
| `purchases.ts` | Cosmetic catalog, free claims, equipping, inventory restore, and `501 PAYMENTS_NOT_CONFIGURED` boundary |
| `stats.ts` | Match history (`won` accuracy for team and individual games), aggregate stats, leaderboard, friends, room invitations |
| `db.ts` | PostgreSQL connection pool (`pg.Pool`), single-client transactions (`db.tx`), schema isolation, versioned SQL migrations (`001..004.sql`) |
| `config.ts` | Environment configuration and truthful capability flags |

## 5. Web Client (`apps/web/src`)

- **Core (`src/core/`, `src/app/`):** Hyperscript DOM helper (`dom.ts`), hash router (`router.ts` with automatic modal teardown on navigation and deduplicated `hashchange` binding), bilingual `en`/`fa` catalog (`i18n.ts`), accessible modal & `confirmModal` (`modal.ts`), settings & local stats (`settings.ts`), WebAudio cues & ambient chord pad (`sound.ts`), REST client (`api.ts`), and reconnecting WebSocket client (`ws.ts`).
- **Shared Game UI (`src/features/game/shared/`):** renderer context and registry, card rendering and flight/drag helpers, localization, text/trick helpers, a universal surface, and shared fishing-table renderer.
- **Table Renderers:** Hokm has its dedicated `src/features/game/hokm/table-view.ts`. The shared `ArenaTableRenderer` host lives in `src/features/arena/game-tables.ts`; bespoke surfaces are in `src/features/game/<game-id>/renderer.ts`, selected by `shared/renderer-registry.ts`, with the universal renderer as fallback. Scopa and Cassino intentionally share a fishing-table surface.
- **Interactions:** `DoubleTapTracker` and `CardFlightAnimator` preserve shared tap/rearm timing and animate cards from their source to the destination while honoring reduced-motion preferences.
