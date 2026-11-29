# CardArena — Historical Test Plan & Verification Matrix

> **Historical test snapshot:** The inventory, counts, and PASS/verified statuses in this plan reflect an earlier repository state and are not current results. Use [`testing.md`](testing.md) and [`test-inventory.md`](test-inventory.md) for current commands and counts; current environment-limited checks are listed in [`release-readiness-audit.md`](release-readiness-audit.md).

## 1. Automated Verification Commands

Run all commands from the repository root (`D:\cardarena\cardarena` on Windows or `/home/user/cardarena` on Linux):

```bash
npm run typecheck
npm run lint
npm run test:unit
npm test
npm run build
npm run package:check
```

### Live Server, Browser E2E, and Load Verification

With the server running (`PORT=8090 npm start` or `npm run dev`):

```bash
node scripts/smoke.mjs http://127.0.0.1:8090
node scripts/browser-smoke.mjs http://127.0.0.1:8090
node scripts/e2e-online.mjs http://127.0.0.1:8090
npx tsx scripts/load-test.ts 5,20
```

---

## 2. Test Suite Inventory & Actual Results

| Suite | File | Tests | Scope Verified | Status |
| :--- | :--- | :---: | :--- | :---: |
| Card & Shuffle Integrity | `packages/rules-engine/test/cards.test.ts` | 17 | 52-card deck invariants, CSPRNG shuffle uniformity, cryptographic deal commitment & DRBG verification (`cardarena-deal-commitment-v1`) | **17 / 17 PASS** |
| Hokm Rules Engine | `packages/rules-engine/test/engine.test.ts` | 35 | 5-card hakem deal, trump declaration, follow-suit, trick winner, 7-round match victory, 40 full simulated matches | **35 / 35 PASS** |
| Hokm View Projection | `packages/rules-engine/test/projection.test.ts` | 6 | Per-seat hand privacy, hidden opponent hands, public trick & score state | **6 / 6 PASS** |
| Multi-Game Engines | `packages/games/test/games.test.ts` | 62 | Initialization, legal/illegal moves, turn order, scoring, round/match completion, and rule helpers across all registered games (including the 10 core games + 39 extended salon games) | **62 / 62 PASS** |
| Edge Cases & Packaging | `packages/games/test/edge-cases.test.ts` | 17 | Boundary conditions, Pasur 2/4-player validation, Pinochle 48-card deck, Cribbage 121-point target, packaging hygiene | **17 / 17 PASS** |
| AI Decision Engine | `packages/ai/test/ai.test.ts` | 14 | Easy/Medium/Hard AI skill hierarchy (`Medium > Easy`, `Hard >= Medium`), deterministic seeded decisions, Proxy guard proving AI only reads sanitized `view()` | **14 / 14 PASS** |
| Web Client & UI | `apps/web/test/client.test.ts` | 55 | Router, EN/FA i18n, RTL formatting, Popular Games, 2–5s configurable AI thinking indicator (`Thinking…` / `در حال فکر…`), Trick-Taking UX, all game table UIs, and **Profile Sign-Out regression suite** | **55 / 55 PASS** |
| HTTP API & Config | `apps/server/test/http.test.ts` | 37 | Healthcheck, register/login/logout, session revocation, scrypt password security, rate limiting, friends/invites, shop/inventory, `.env` parsing, test DB isolation, and `MIGRATIONS_DIR` / `WEB_DIST_DIR` path resolution | **37 / 37 PASS** |
| Realtime WebSocket | `apps/server/test/realtime.test.ts` | 18 | WS auth, 4-player Hokm lifecycle, zero wire card leakage, duplicate `requestId` idempotency, reconnect state recovery, forfeit on leave, single-socket-per-user (`4009`), post-match shuffle verification | **18 / 18 PASS** |
| Multi-Game Online Rooms | `apps/server/test/multigame.test.ts` | 12 | Authoritative online matches across all online-capable games, per-seat view sanitization, concurrent moves, disconnect/reconnect handling | **12 / 12 PASS** |

**Total Automated Vitest Suite:** **10 test files passed, 273 tests passed, 0 failed.**

---

## 3. Logout & Session Lifecycle Regression Matrix

| Scenario | Automated Test Location | Expected Behavior | Verified Outcome |
| :--- | :--- | :--- | :---: |
| Sign out from `#/profile` (normal network) | `apps/web/test/client.test.ts` & `scripts/browser-smoke.mjs` | Sends `POST /api/auth/logout` once (`204`), clears `localStorage` session, closes active WebSockets, shows sign-out toast, navigates to `#/` without looping | **PASS** |
| Re-entrant `onSessionChange` listener registration | `apps/web/test/client.test.ts` | `setSession()` iterates a snapshot (`[...listeners]`); newly added listeners are not invoked in the same pass (prevents `Set` iterator infinite loop) | **PASS** |
| Repeated clicks on Sign Out button | `apps/web/test/client.test.ts` | Button disables immediately; concurrent `api.logout()` calls share one in-flight promise and send only 1 `POST /api/auth/logout` | **PASS** |
| Network failure during `POST /api/auth/logout` | `apps/web/test/client.test.ts` | `api.logout()` resolves `{ remoteRevoked: false, error: ApiError('NETWORK') }` (no unhandled rejection), clears local session, displays offline sign-out notice | **PASS** |
| Hung server / timeout during `POST /api/auth/logout` | `apps/web/test/client.test.ts` | `AbortController` aborts request after `timeoutMs` (`4000ms` default), resolves `{ remoteRevoked: false, error: ApiError('TIMEOUT') }`, clears local session | **PASS** |
| Session expires (`401` on `/api/me`) while viewing `#/profile` | `apps/web/test/client.test.ts` | `profileScreen` updates to guest state in place without calling `navigate('/profile')` | **PASS** |
| Active/reconnecting `RealtimeClient` during sign-out | `apps/web/test/client.test.ts` | `onSessionChange` listener in `RealtimeClient` cancels `reconnectTimer`, closes WebSocket (`1000`), and transitions state to `'closed'` | **PASS** |
| Revoked token rejected by backend HTTP & WS | `apps/server/test/http.test.ts` | Subsequent `GET /api/me` with revoked token returns `401 NOT_AUTHENTICATED` | **PASS** |

---

## 4. Manual Browser Verification Checklist (Windows / Desktop Chrome)

If verifying interactively on Windows (`D:\cardarena\cardarena`):

1. Start the development stack from the repository root:
   ```powershell
   npm run dev
   ```
2. Open `http://localhost:5173/` in Google Chrome and open DevTools (**Network** and **Console** tabs).
3. Click **Sign in**, register or sign in to an account, and navigate to **Profile** (`#/profile`).
4. Click **Sign out** (`[data-testid="sign-out"]`):
   - Verify `POST /api/auth/logout` completes with `204 No Content`.
   - Verify the URL changes immediately to `#/` and the top bar shows **Sign in**.
   - Verify `localStorage.getItem('cardarena.session.v1')` is `null`.
   - Verify CPU/memory remain flat and zero errors appear in the Console.
5. Sign in again, navigate to `#/profile`, open DevTools **Network** tab, set throttling to **Offline**, and click **Sign out**:
   - Verify the app immediately clears the local session, displays `"Signed out locally (server unreachable)"`, and navigates to `#/` without hanging or throwing an unhandled rejection.
