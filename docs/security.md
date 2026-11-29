# Security & Threat Model

This document records the concrete security controls implemented in the
repository, the threats they address, and the residual risks an operator must
handle at deployment time.

## 1. Threat model

| Asset | Threat | Control in this repo | Where |
| --- | --- | --- | --- |
| Card shuffle & deal unpredictability | Attacker brute-forces a 32-bit PRNG seed from visible cards or reads raw seed from DB | Authoritative online matches generate a 256-bit CSPRNG shuffle seed (`generateShuffleSeedHex` via Web Crypto `getRandomValues`), derive the initial deck deterministically via domain-separated counter-mode SHA-256 (`cardarena-drbg-v1` with rejection-sampled Fisher–Yates, full $52! \approx 2^{225.58}$ permutation reachability), canonically serialize the deck (`s_A,h_10,...`), and compute a domain-separated commitment `dealCommitment = SHA-256("cardarena-deal-commitment-v1|matchId=...|roomCode=...|gameType=...|round=...|deck=...|seed=...")`. `match_events` persists only `dealCommitment` and public metadata, never raw seeds or deck order | `packages/rules-engine/src/rng.ts`, `packages/rules-engine/src/commitment.ts`, `packages/rules-engine/src/engine.ts`, `packages/games/src/shared/cards.ts`, `apps/server/src/rooms.ts` |
| Hidden hands & stock | Client reads opponents' cards from network traffic or bot AI inspects hidden state | Server never serializes `GameState`; every outbound `room.state` runs `projectFor(state, seat)` (Hokm) or `def.view(state, seat)` (all other games, including scoping `drawnFromDiscardId` in Rummy to the active turn seat) and is validated with `PlayerViewSchema` / `GenericGameViewSchema` before `ws.send`. All 40 game AI modules compute decisions strictly from `this.view(state, seat)` without accessing raw `state` properties | `packages/rules-engine/src/projection.ts`, `packages/games/src/game/*/index.ts`, `apps/server/src/realtime.ts` |
| Turn order & rules | Client plays out of turn, plays a card not in hand, reneges on led suit, declares trump when not hakem | Server runs `declareTrump` / `playCard` / `def.act` against its own `room.game` / `room.engineState` (tracking `ledSuit` on active tricks and enforcing monotonic `+1` state versions), checking caller's `userId -> seat` mapping first | `apps/server/src/rooms.ts`, `packages/rules-engine/src/engine.ts`, `packages/games/src/game/*/index.ts` |
| Replay / double-tap / socket multiplication / concurrent room races | Same move applied twice over a flaky link, across multiple concurrent tabs, or concurrent room/match mutations interleaving across `await` boundaries | Single active WebSocket per user (`activeSocketByUser` closes displaced socket with `4009 Duplicate session`), per-user `seenByUser` `requestId` deduplication (bounded FIFO of 200 per user), per-room async mutex queue (`withRoomLock` in `RoomService`) serializing joins, starts, actions, forfeits, and idle cleanups, plus `expectedVersion` optimistic concurrency check on every mutating game event | `apps/server/src/realtime.ts`, `apps/server/src/rooms.ts`, `apps/web/src/core/ws.ts` |
| Room hijacking | Non-member reads room state, toggles ready, or starts a match | `GET /api/rooms/:code` and `POST /api/rooms/:code/ready` check `room.seats.some(s => s?.userId === req.auth.user.id)`; `room.start` checks `room.hostUserId === userId` | `apps/server/src/app.ts`, `apps/server/src/rooms.ts` |
| Credential stuffing / brute force | High-rate login or registration attempts, or event-loop starvation | Asynchronous `crypto.scrypt` (`N=32768, r=8, p=1`, 16-byte random salt, 64-byte key, `timingSafeEqual`, 4-slot libuv concurrency semaphore, 64-byte `DUMMY_PASSWORD_HASH` for unknown usernames, automatic rehashing of legacy `N=16384` hashes on login, 10-character minimum + common-password blocklist) + per-IP & per-username failed-attempt `RateLimiter` (`Retry-After` header) on `/api/auth/register` and `/api/auth/login` | `apps/server/src/password.ts`, `apps/server/src/auth.ts`, `apps/server/src/app.ts` |
| Session theft or lingering sockets | Read-only SQL injection or backup leak exposes live tokens; revoked session keeps WebSocket open | Only `SHA-256(token)` is stored in `sessions.token_hash`; `POST /api/auth/logout`, `POST /api/auth/password`, and `DELETE /api/me` immediately close revoked WebSockets with code `4001` (`Session revoked`), and privileged WS events re-verify session validity | `apps/server/src/auth.ts`, `apps/server/src/realtime.ts` |
| Room-code enumeration & social spam | Attacker guesses 6-char room codes over HTTP/WS or spams friend requests / invitations | Shared per-user & per-IP `roomJoinLimiter` (`15/min`, `429 RATE_LIMITED` + `Retry-After`) across `POST /api/rooms/join` and WS `room.subscribe`, friend-only non-duplicate expiring room invitations (`INVITATION_TTL_MINUTES=10`, `MAX_PENDING_INVITES_PER_USER=20`), and `friendRequestLimiter` (`20/min`) | `apps/server/src/rooms.ts`, `apps/server/src/stats.ts`, `apps/server/src/app.ts`, `apps/server/src/realtime.ts` |
| Collusion / rating farming / AFK griefing | Early leave or multi-player FFA abandonment used to farm wins, or player stalls turn indefinitely | Configurable `MIN_VALID_MATCH_MOVES=4` and `MIN_VALID_MATCH_SECONDS=30` (early abandonment marks match `status = 'void'`, excluded from wins/leaderboard), FFA abandonment voids match instead of granting free wins, authoritative server-side turn timers (`TURN_TIMEOUT_SECONDS=35`, `AFK_TURN_TIMEOUT_SECONDS=5`) invoke `view()`-only AI fallback, and `RECONNECT_GRACE_SECONDS=60` handles disconnects | `apps/server/src/rooms.ts`, `apps/server/src/stats.ts`, `infra/migrations/005_match_status_and_void.sql` |
| Cross-site request forgery / WS hijacking | Evil page posts to `/api/*` or opens `/ws` | Origin check middleware on state-changing HTTP methods and on the HTTP `upgrade` handler; bearer header (not cookies) used for auth | `apps/server/src/app.ts`, `apps/server/src/realtime.ts` |
| XSS & Content Injection | Untrusted content or inline script execution | DOM built via `document.createElement` / `textContent` (`h()` helper) plus `Content-Security-Policy` header blocking external scripts and `object-src 'none'` | `apps/web/src/core/dom.ts`, `apps/server/src/app.ts` |
| Fake purchases / free paid items | Client calls `/api/shop/claim` on a paid SKU or `/api/shop/purchase` with a forged receipt | `claim` requires `price_coins = 0 AND enabled = 1` in SQL; `purchase` is hard-disabled (`501 PAYMENTS_NOT_CONFIGURED`) until a server-to-server verifier calls `fulfilVerifiedPurchase` | `apps/server/src/purchases.ts` |
| Oversized / malformed payloads | Memory exhaustion or type-confusion via huge JSON, arbitrary WS action blobs, or extra properties | `express.json({ limit: '16kb' })`, `WebSocketServer({ maxPayload: 16 * 1024 })`, strict `zod@4.6.7` validation on every body and frame including a strict discriminated union `GameActionSchema` (`z.discriminatedUnion('type', [...])` with `.strict()` on all action variants across all 40 games) | `packages/protocol/src/index.ts`, `apps/server/src/app.ts`, `apps/server/src/realtime.ts` |
| Sensitive data in logs | Tokens, passwords, or private hands written to stdout | Logger redacts keys matching `token`, `authorization`, `password`, `passwordHash`, `tokenHash`, `hand`, `hands`, `cards`, `receipt` | `apps/server/src/logger.ts` |

## 2. Authentication & session lifecycle

1. **Passwords:** 10–72 chars for new registrations and password changes (up to 1024 UTF-8 bytes), validated against common/trivial/repeated-character/username-matching passwords (`validatePasswordStrength`), and hashed asynchronously off the main event loop with Node's built-in `crypto.scrypt` (`promisify(scrypt)`, `N=32768, r=8, p=1`, ~74 ms on reference hardware, 16-byte random salt, 64-byte derived key, guarded by a 4-slot worker-pool concurrency semaphore). Stored as `scrypt$32768$8$1$<saltB64>$<keyB64>`. Legacy `scrypt$16384$8$1$...` hashes remain verifiable and are automatically upgraded (`needsRehash`) on successful login. Verified with `crypto.timingSafeEqual`, with strict parameter validation and a 64-byte `DUMMY_PASSWORD_HASH` fallback for unknown usernames.
2. **Tokens:** 32 random bytes (`base64url`, 43 chars). The database stores only
   `sha256(token)` in `sessions.token_hash`. `last_seen_at` writes are throttled to at most once per 5 minutes per session, and expired/old-revoked sessions are swept automatically (`cleanupSessions()`).
3. **Transport:** `Authorization: Bearer <token>` on HTTP; `{ type: 'auth', payload: { token } }`
   as the first WebSocket frame (with a 5 s auth timeout, max 10 simultaneous
   unauthenticated connections per IP, and immediate `4001` close on any non-`auth`
   or malformed first frame). Tokens are never placed in query strings.
4. **Revocation, Password Change & Account Deletion:**
   - `POST /api/auth/logout` sets `revoked_at` and immediately closes any active WebSocket bound to that session with code `4001` (`Session revoked`).
   - `POST /api/auth/password` verifies `currentPassword`, updates `password_hash`, revokes all other sessions for that user, and closes their WebSockets with `4001`.
   - `DELETE /api/me` verifies `currentPassword`, anonymizes the user record (`Deleted Player`, `deleted_at = NOW()`), deletes sessions/friendships/invitations/equipment, closes active WebSockets with `4001`, removes the user from public leaderboards, and preserves opponent match history integrity.

## 3. Production database credential policy

When `NODE_ENV=production`, `loadConfig()` checks the URL-decoded password in
`DATABASE_URL`. It rejects an empty password, passwords shorter than 16
characters, a case-insensitive built-in common/default list (`cardarena`,
`password`, `changeme`, `postgres`, `admin`, `12345678`, `qwerty`, `letmein`,
`cardarena123`, `postgres123`, and selected longer variants), fewer than 6
distinct characters, and passwords made entirely of a repeated or sequential
pattern. The diagnostic is static and does not echo the password. The gate is
skipped in `development` and `test`. `DATABASE_URL` is the only password-like
setting validated by `loadConfig()`; `DATABASE_SSL_CA_FILE` is a file path, not
a credential.

Generate a URL-safe hexadecimal candidate with `openssl rand -hex 24` (48 hex
characters); percent-encode any other special characters placed in the URI.

`SUPPORT_CONTACT` is optional, defaults to empty, is trimmed, limited to 200
Unicode code points, and rejects control characters. It is returned only in the
error details for a suspended-account login response; it is not exposed by the
public `/api/config` response.

## 4. Rate limits (defaults, configurable via env)

| Scope | Default | Env override |
| --- | --- | --- |
| `POST /api/auth/register` | 10 / hour / IP | `RATE_LIMIT_REGISTER_PER_HOUR` |
| `POST /api/auth/login` (per IP) | 40 / 15 min / IP | `RATE_LIMIT_LOGIN_PER_15_MIN` |
| `POST /api/auth/login` (failed attempts per username) | 12 / 15 min / username | `RATE_LIMIT_LOGIN_PER_USER_15_MIN` |
| `POST /api/rooms` | 10 / min / user | `RATE_LIMIT_ROOM_CREATES_PER_MIN` |
| `POST /api/rooms/join` & WS `room.subscribe` | 15 / min / user & IP | `RATE_LIMIT_ROOM_JOINS_PER_MIN` |
| `POST /api/friends` | 20 / min / user | `RATE_LIMIT_FRIEND_REQUESTS_PER_MIN` |
| `POST /api/friends/invite` | 10 / min / user | `RATE_LIMIT_INVITES_PER_MIN` |
| `GET /api/games` & `GET /api/leaderboard` | 120 / min / IP | `RATE_LIMIT_PUBLIC_API_PER_MIN` |
| WebSocket inbound frames | 60 / 5 s / connection (closes with `4008`) | `RATE_LIMIT_WS_EVENTS` |
| Simultaneous unauthenticated WebSockets | 10 / IP (closes with `4008`) | `RATE_LIMIT_WS_UNAUTH_PER_IP` |
| WebSocket auth handshake timeout | 5,000 ms (closes with `4001`) | `WS_AUTH_TIMEOUT_MS` |

The in-memory `RateLimiter` (`apps/server/src/rateLimit.ts`) enforces a bounded
key table (`maxKeys: 10,000` by default) with expired-entry sweeps and LRU
eviction so spoofed-IP floods cannot exhaust server memory. Express `trust proxy`
is controlled via `TRUST_PROXY` (defaults to `1` in production and `false` in
development/test). Behind a load balancer with multiple server replicas, replace
it with a Redis-backed fixed/sliding window or enforce rate limits at the
ingress proxy.

## 5. HTTP Security Headers (`apps/server/src/app.ts`)

Every response emitted by `createApp()` includes:
- `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' <configured ALLOWED_ORIGINS>; object-src 'none'; base-uri 'self'; form-action 'self'` (never wildcard `ws:` or `wss:`)
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `X-Permitted-Cross-Domain-Policies: none`
- `Cache-Control: no-store` (on all `/api/*` endpoints)
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` (automatically emitted when `NODE_ENV=production` and `req.secure` or `X-Forwarded-Proto: https` is present, per RFC 6797).

## 6. Verifiable Shuffle Commitment & RNG Architecture (`packages/rules-engine/src/commitment.ts`)

1. **Cryptographic Randomness (`rng.ts` & `commitment.ts`):**
   - Online and unseeded shuffles use Web Crypto CSPRNG (`globalThis.crypto.getRandomValues`) with rejection sampling (`cryptoRandomInt`, `cryptoShuffle`) and never fall back to `Math.random()` or `Date.now()`.
   - Deterministic `mulberry32(seed)` is restricted to unit tests, AI simulations, and explicitly seeded offline replays. Client-supplied seeds are rejected with `400 VALIDATION` in `RoomService.startMatch`.
2. **Commitment Format (`cardarena-deal-commitment-v1`):**
   - At online match start, `RoomService.startMatch` generates a 256-bit CSPRNG secret `shuffleSeedHex` (`64` lowercase hex characters).
   - `deriveCommittedDeck(shuffleSeedHex, context, baseDeck)` derives the initial shuffled deck using counter-mode SHA-256 (`cardarena-drbg-v1|${shuffleSeedHex}|${matchId}|${roomCode}|${gameType}|${roundNumber}|${counter}`) with unbiased rejection sampling over `getCanonicalBaseDeckForGame(gameType)` (`52` cards for standard games, `48` distinct cards for Pinochle).
   - `serializeCanonicalDeck(deck)` serializes the complete deck order as a comma-separated list of canonical card IDs (`s_A,h_10,...`).
   - `computeDealCommitment` hashes:
     `SHA256("cardarena-deal-commitment-v1|matchId=<matchId>|roomCode=<roomCode>|gameType=<gameType>|round=<roundNumber>|deck=<canonicalDeck>|seed=<shuffleSeedHex>")`.
3. **Persistence, Verification & Lifecycle Boundaries:**
   - **During active play:** Only `{ roomCode, game, dealCommitment, roundNumber: 1, canonicalCardCount, commitmentScheme: 'cardarena-deal-commitment-v1' }` is written to `match_events` (`seq = 1`, `match.started`), and subsequent Hokm rounds record `match.round_started` (`seq = 100 + roundNumber`) with each round's `dealCommitment`. The raw `shuffleSeedHex` and full deck order are held strictly in private server memory (`RoomService.dealSecrets`) and never logged or sent in HTTP/WebSocket payloads. Any call to `GET /api/matches/:matchId/verify` while a match is active returns `409 INVALID_STATE`.
   - **Abandoned or forfeited matches:** When a match ends via `forfeit` or `abandoned`, `RoomService` immediately purges the in-memory `MatchDealSecret` so unplayed hands and seeds are never exposed.
   - **Completed matches:** When a match completes normally (`match.completed`), `RoomService` runs `verifyDealCommitment` across Round 1 and all subsequent rounds to recompute each deck order and commitment in constant time, and records `{ dealCommitment, recomputedCommitment, commitmentVerified, canonicalCardCount, roundCommitments }` in `match_events` (`seq = 2`). Participants can call `GET /api/matches/:matchId/verify` after completion to confirm the commitment verification summary (`canonicalCardCount`, `roundCommitments`, `verified`) without exposing raw seeds in HTTP responses, or inspect the full server-side proof via `RoomService.getCompletedDealProof(matchId, userId, roundNumber)`.
   - **Post-restart verification:** When a completed match's in-memory `dealSecrets` entry is no longer present (e.g., after a process restart), `verifyMatchDeal` reads `match.started` (`seq = 1`) and `match.completed` (`seq = 2`) from PostgreSQL, verifies in constant time (`constantTimeEqualHex`) that `started.dealCommitment === completed.dealCommitment === completed.recomputedCommitment`, verifies all recorded `roundCommitments`, and returns the persisted `canonicalCardCount` (`48` for Pinochle, `52` for standard games). Any database tampering with `dealCommitment` or `recomputedCommitment` causes `verified` to evaluate to `false`.

## 7. Production checklist for operators

- [ ] Set `NODE_ENV=production` and a strong process supervisor (`systemd` / container runtime).
- [ ] Terminate TLS (HTTPS + WSS) at a reverse proxy (Caddy, Nginx, Cloudflare, AWS ALB) and forward `X-Forwarded-For` and `X-Forwarded-Proto`. (`app.set('trust proxy', 1)` is enabled in production.)
- [ ] Set `ALLOWED_ORIGINS=https://play.example.com` so the origin check uses an explicit allowlist rather than same-host fallback.
- [ ] Tighten `RATE_LIMIT_REGISTER_PER_HOUR` (e.g., `10`) and `RATE_LIMIT_LOGIN_PER_15_MIN` (e.g., `15`) once behind a proxy that forwards real client IPs.
- [ ] Restrict PostgreSQL network access (`pg_hba.conf` / security groups), use `DATABASE_SSL=require` or `verify-full` in production, and schedule automated `pg_dump` backups.
- [ ] Run `npm audit --omit=dev` in CI. Latest `npm ci` (2026-10-27) reported 0 vulnerabilities across 304 audited packages; a separate `npm audit --omit=dev` was not run in the current verification.
