# API Contract

All schemas are implemented with `zod` in `packages/protocol/src/index.ts` and are
the single source of truth for both client and server.

- Base path: `/api`
- Content type: `application/json` (request bodies limited to **16 kB**)
- Authentication: `Authorization: Bearer <session token>`
- Errors always use the same envelope:

```json
{ "error": { "code": "ROOM_FULL", "message": "That room is full", "details": {} } }
```

`details` is optional and never contains secrets or hidden cards.

## Error Codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `VALIDATION` | 400 | Body/params failed schema validation (includes malformed JSON) |
| `NOT_AUTHENTICATED` | 401 | Missing, expired, or revoked session |
| `INVALID_CREDENTIALS` | 401 | Wrong username or password (same response for unknown users) |
| `FORBIDDEN` | 403 | Authenticated but not allowed (not your seat, cross-origin, not the host) |
| `USERNAME_TAKEN` | 409 | Username already registered |
| `NOT_FOUND` | 404 | Unknown route or item |
| `ROOM_NOT_FOUND` | 404 | Bad or expired room code |
| `ROOM_FULL` | 409 | Maximum seats for the room's game are already taken |
| `ALREADY_STARTED` | 409 | Match already running/finished or user is already seated in an active room |
| `NOT_IN_ROOM` | 403 | You do not hold a seat in this room |
| `INVALID_STATE` | 400/409 | Action not valid in the current room/match state (or offline-only game requested online) |
| `STALE_STATE` | 409 | `expectedVersion` no longer matches; refresh |
| `ILLEGAL_MOVE` | 400/409 | Rules engine rejected the action (`details.rule` has the engine code) |
| `DUPLICATE_REQUEST` | 409 | WebSocket `requestId` already applied |
| `RATE_LIMITED` | 429 | Too many attempts |
| `PAYMENTS_NOT_CONFIGURED` | 501 | Purchase attempted; no verified store integration exists |
| `NOT_IMPLEMENTED` | 501 | Public matchmaking is not available on this server |
| `INTERNAL` | 500 | Unexpected server error (message is generic) |

---

## REST Endpoints

### `GET /api/health`
Public. `{ "status": "ok", "time": "…" }`

### `GET /api/config`
Public capability flags. The client renders disabled features honestly.

```json
{ "version": "2.0.0", "paymentsEnabled": false, "matchmakingEnabled": false,
  "adsEnabled": false, "storeProvider": null, "wsPath": "/ws" }
```

### `GET /api/games`
Public (rate-limited). Returns the enabled games registry metadata (`ENABLED_GAMES` defaults to the 10 primary release games: `hokm`, `pasur`, `rummy`, `spades`, `hearts`, `crazy-eights`, `go-fish`, `sevens`, `solitaire`, `blackjack`; set `ENABLED_GAMES=*` to expose all 49 registered games).

### `POST /api/auth/register`
Body: `{ "username": "3–20 [A-Za-z0-9_]", "password": "10–72 chars (strong passphrase)", "displayName": "2–24 chars" }`
→ `201 { "token": "…", "user": { "id", "username", "displayName", "createdAt", … } }`
Errors: `VALIDATION`, `USERNAME_TAKEN`, `RATE_LIMITED` (includes `Retry-After` header).
Side effect: grants the starter free cosmetics.

### `POST /api/auth/login`
Body: `{ "username", "password" }` → `200 { token, user }`
Errors: `VALIDATION`, `INVALID_CREDENTIALS`, `RATE_LIMITED` (per-IP and per-username failed-attempt throttling).

### `POST /api/auth/logout` *(auth)*
Revokes the current session and closes any active WebSocket bound to that session with code `4001` → `204`.

### `POST /api/auth/password` *(auth)*
Body `{ "currentPassword": "…", "newPassword": "10–72 chars" }` → `204`.
Updates password hash, keeps the current session active, and revokes all other sessions for the user (closing their WebSockets with `4001`).

### `GET /api/me` *(auth)*
→ `{ "user": {…}, "stats": { "matches", "wins", "roundsPlayed", "onlineMatches" }, "cosmetics": {…} }`

### `PATCH /api/me` *(auth)*
Body `{ "displayName": "2–24 chars" }` → `{ user }`.

### `DELETE /api/me` *(auth)*
Body `{ "currentPassword": "…" }` → `204`.
Leaves any active room, anonymizes the account (`Deleted Player`, `deleted_at = NOW()`), deletes sessions/friendships/invitations/equipment, closes active WebSockets with `4001`, removes the user from public leaderboards, and preserves opponent match history.

### `GET /api/matches?limit=20` *(auth)*
`limit` clamped to 1–50. Returns completed/void/abandoned matches you participated in, including per-participant scores (`yourSeat`, `yourScore`, `seatScores`, `participants`).

```json
{ "matches": [ { "id": "…", "game": "blackjack", "playedAt": "…", "status": "completed",
  "winnerTeam": 0, "yourTeam": 0, "yourSeat": 2, "yourScore": 21, "seatScores": [18, 20, 21, 17],
  "participants": [ { "seat": 0, "userId": "…", "displayName": "…", "team": 0, "score": 18, "won": false, "forfeited": false } ],
  "won": true, "scores": [18, 20], "rounds": 5, "opponents": ["…"] } ] }
```

### `GET /api/leaderboard?game=all`
Public (rate-limited, 45s TTL cache invalidated on match completion). Validates `game` against registered game IDs (`400 VALIDATION` on unknown game). Returns top 25 active players ranked by authoritative completed online wins (`userId`, `displayName`, `avatarId`, `frameId`, `wins`, `matches`, `winRate` — login `username` is never exposed publicly).

### `GET /api/friends` *(auth)*
→ `{ "friends": [...], "invitations": [...] }`

### `POST /api/friends` *(auth)*
Body `{ "username": "…" }` → `201 { "friend": { "userId", "username", "displayName", … } }`. Symmetric friendship.

### `DELETE /api/friends/:friendId` *(auth)*
Removes symmetric friendship → `204`.

### `POST /api/friends/invite` *(auth)*
Body `{ "toUserId": "…", "roomCode": "ABC123", "game": "hokm" }` → `201 { "invitation": {…} }`.
Errors: `VALIDATION` (missing fields, self-invite, or invalid 6-character code), `NOT_FOUND`.

### `POST /api/rooms` *(auth)*
Body `{ "gameType"?: "hokm" | "pasur" | "rummy" | "spades" | "hearts" | "crazy-eights" | "go-fish" | "sevens" | "blackjack" }` → `201 { room }`.
One active room per user (if the user's previous room is already `'finished'`, they are automatically detached first). Requesting `'solitaire'` returns `400 INVALID_STATE`.

### `POST /api/rooms/join` *(auth)*
Body `{ "code": "AB12CD" }` (6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, normalised to uppercase) → `{ room }`.
Errors: `VALIDATION`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `ALREADY_STARTED`.
Joining your own room reconnects you to your seat. Joining a new room while seated in a non-playing room (`waiting`, `ready`, `finished`) cleanly vacates the old seat first; joining while in an active `'playing'` room returns `409 ALREADY_STARTED`.

### `GET /api/rooms/:code` *(auth)*
Seat holders only → `{ room }`; otherwise `403 FORBIDDEN`.

### `POST /api/rooms/:code/leave` *(auth)*
Seat holders only → `204`. During a live match (`playing`) this is a **forfeit**: for team games (`hokm`, `spades`, 4-player `pasur`) the opposing team wins; for individual games (`hearts`, `rummy`, `crazy-eights`, `go-fish`, `sevens`, `blackjack`, 2-player `pasur`) all remaining non-forfeiting seats are credited with a win, and the room moves to `finished`.

### `POST /api/rooms/:code/ready` *(auth)*
Seat holders in `:code` only (otherwise `403 FORBIDDEN`). Body `{ "ready": boolean }` → `{ room }`. `status` becomes `ready` when at least `minPlayers` (and for Pasur, 2 or 4) seats are occupied and every occupied seat is ready.

### `GET /api/rooms/mine` *(auth)*
→ `{ "rooms": [room…] }` for active (`waiting`, `ready`, `playing`) rooms the user holds a seat in.

### `GET /api/shop/catalog`
Public → `{ items: [{ id, sku, category, name: {en,fa}, description, priceCoins, enabled, owned?, equipped? }] }`

### `GET /api/shop/inventory` *(auth)*
→ `{ items, equipped: { cardBack, tableTheme, avatar, profileFrame, effect }, coinBalance }`

### `POST /api/shop/claim` *(auth)*
Body `{ "itemId" }`. Enabled free items only → `201` (new) or `200` with `{ "alreadyOwned": true }`. Paid items → `501 PAYMENTS_NOT_CONFIGURED`.

### `POST /api/shop/equip` *(auth)*
Body `{ "itemId" }`. Must be owned and enabled → `{ equipped }`; otherwise `FORBIDDEN`.

### `POST /api/shop/restore` *(auth)*
Restores server-authoritative inventory and verified purchase records for the signed-in user → `{ restoredCount, items, equipped, purchases }`.

### `GET /api/shop/purchases` *(auth)*
→ `{ purchases: [] }` in this build; rows only ever appear via a verified server-side provider callback.

### `POST /api/shop/purchase` *(auth)*
Body `{ "itemId", "receipt": { "provider", "payload" } }`.
**Always** `501 PAYMENTS_NOT_CONFIGURED` until a real store provider is configured.

### `ALL /api/matchmaking/*` *(auth)*
**Always** `501 NOT_IMPLEMENTED`. Deliberate: no fake queue, no fake opponents.

---

## WebSocket Contract

Endpoint: `ws(s)://<host>/ws`. Message size ≤ 16 kB. Binary frames rejected.

### Handshake
1. Open the socket.
2. Send `auth` as the **first frame** (tokens never appear in the URL or access logs). Unauthenticated sockets are closed after 10 s with code `4001`.
3. The server replies `hello` and, if you hold a seat, an immediate `room.state`.

### Client → Server Events

Every event has this envelope. `requestId` must be unique per logical action; the
server keeps the last 200 ids per connection and **does not re-apply** duplicates.

```json
{ "type": "game.action", "requestId": "uuid", "payload": { "action": { "type": "play", "cardId": "h_10" }, "expectedVersion": 12 } }
```

| Event | Auth | Payload | Idempotent | Description |
| --- | --- | --- | --- | --- |
| `auth` | — | `{ token }` | no (must be first) | Authenticate socket |
| `ping` | yes | `{}` | yes | Heartbeat (`pong`) |
| `room.subscribe` | yes | `{ code }` | yes | Subscribe and receive seat view |
| `room.ready` | yes | `{ ready }` | yes | Toggle seat ready state |
| `room.start` | yes | `{}` | yes | Start match (host only, when room is `ready`) |
| `room.leave` | yes | `{}` | yes | Leave room (forfeits if match is `playing`) |
| `game.action` | yes | `{ action, expectedVersion }` | no (version-guarded) | Generic action for all 9 online games (`play`, `bid`, `pass`, `draw`, `meld`, `layoff`, `discard`, `ask`, `hit`, `stand`, `double`, `split`, `nextRound`, etc.) |
| `game.declareTrump` | yes | `{ suit, expectedVersion }` | no (version-guarded) | Hokm trump declaration |
| `game.playCard` | yes | `{ cardId, expectedVersion }` | no (version-guarded) | Hokm card play |
| `game.nextRound` | yes | `{ expectedVersion }` | no (version-guarded) | Hokm next round |

### Server → Client Messages

```jsonc
{ "type": "hello", "payload": { "userId", "displayName", "serverTime" } }

{ "type": "room.state", "payload": {
    "room": { "code", "status", "hostUserId", "seats": [seat|null ×4],
              "createdAt", "gameVersion", "gameId", "gameType", "minPlayers", "maxPlayers" },
    "view": { /* PlayerView (Hokm) or GenericGameView (other 8 online games) for your seat */ }
} }

{ "type": "error", "payload": { "code", "message", "requestId?" } }
{ "type": "pong",  "payload": { "requestId", "serverTime" } }
```

There is **no** field in `PlayerView` or `GenericGameView` that carries another player's hand, hidden stock, or dealer hole card. Every outbound `room.state` is validated against `PlayerViewSchema` or `GenericGameViewSchema` + `RoomStateSchema` before transmission.
