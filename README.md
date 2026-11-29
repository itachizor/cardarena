# CardArena — پلتفرم ۴۹ بازی ورق (حکم، پاسور، شلم، رامی، پیک، دل، ویست، بلوت، اسکات، دوراک و ۳۹ بازی دیگر)

Bilingual (**English LTR** + **Persian / فارسی RTL**) multi-game card platform
built as a TypeScript monorepo. One shared, deterministic rules layer
(`@cardarena/games` + `@cardarena/rules-engine` + `@cardarena/ai`) powers both
the offline single-player tables and the authoritative online multiplayer
server backed by **PostgreSQL** (`pg` connection pool) with **verifiable
cryptographic shuffle commitments** (`cardarena-deal-commitment-v1`).

> **Current code map:** The active 59-game ID list is `packages/games/src/shared/game-ids.ts`, and rules are isolated under `packages/games/src/game/<game-id>/`. Start with [`docs/game-module-guide.md`](docs/game-module-guide.md) for the current source layout and add-a-game checklist, and [`docs/auth-admin.md`](docs/auth-admin.md) for authentication and administrator setup. Use [`docs/pre-release-checklist.fa.md`](docs/pre-release-checklist.fa.md) for current release gates and verification status. [`docs/games-catalog-2.1.md`](docs/games-catalog-2.1.md) remains the historical design specification for the first 40 games.

---

## 1. Supported Games (59 Playable Games)

| # | Game ID | English Name | Persian Name | Players | Teams | Online Rooms |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `hokm` | **Hokm** | حکم | 4 | 2 vs 2 | Yes |
| 2 | `pasur` | **Pasur (Four-Card)** | پاسور (چهاربرگ) | 2 or 4 | 1v1 / 2v2 | Yes |
| 3 | `rummy` | **Rummy** | رامی | 2–4 | Free-for-all | Yes |
| 4 | `spades` | **Spades** | پیک (اسپیدز) | 4 | 2 vs 2 | Yes |
| 5 | `hearts` | **Hearts** | دل (هارتس) | 4 | Free-for-all | Yes |
| 6 | `crazy-eights` | **Crazy Eights** | هشت دیوانه | 2–4 | Free-for-all | Yes |
| 7 | `go-fish` | **Go Fish** | گو فیش (ماهی‌گیری) | 2–4 | Free-for-all | Yes |
| 8 | `sevens` | **Sevens (Fan Tan)** | هفت‌ها (فن‌تن) | 3–4 | Free-for-all | Yes |
| 9 | `solitaire` | **Solitaire Klondike** | سولیتیر (کلوندایک) | 1 | Solo | Offline solo |
| 10 | `blackjack` | **Blackjack (21)** | بلک‌جک (۲۱) | 1–4 | vs House | Yes |
| 11 | `whist` | **Classic Whist** | ویست کلاسیک | 4 | 2 vs 2 | Yes |
| 12 | `oh-hell` | **Oh Hell (Exact Bid)** | او هِل (شرط دقیق) | 3–4 | Free-for-all | Yes |
| 13 | `euchre` | **Euchre** | یوکر | 4 | 2 vs 2 | Yes |
| 14 | `sixty-six` | **Sixty-Six (Schnapsen)** | شصت‌وشش (اشناپسن) | 2 | 1 vs 1 | Yes |
| 15 | `briscola` | **Briscola** | بریسکولا | 2–4 | Free-for-all | Yes |
| 16 | `shelem` | **Shelem** | شلم | 4 | 2 vs 2 | Yes |
| 17 | `belote` | **Belote** | بلوت | 4 | 2 vs 2 | Yes |
| 18 | `skat` | **Skat** | اسکات | 3 | 1 vs 2 | Yes |
| 19 | `whist-bid` | **Bid Whist** | بید ویست | 4 | 2 vs 2 | Yes |
| 20 | `tressette` | **Tressette** | ترسته | 4 | 2 vs 2 | Yes |
| 21 | `durak` | **Durak** | دوراک | 2–4 | Free-for-all | Yes |
| 22 | `president` | **President (Daifugo)** | پرزیدنت (دایفوگو) | 3–4 | Free-for-all | Yes |
| 23 | `big-two` | **Big Two (Deuces)** | بیگ تو (دوهای بزرگ) | 2–4 | Free-for-all | Yes |
| 24 | `palace` | **Palace (Karma)** | پالاس (کارما / سه‌لایه) | 2–4 | Free-for-all | Yes |
| 25 | `mau-mau` | **Mau-Mau** | مائو-مائو | 2–4 | Free-for-all | Yes |
| 26 | `scopa` | **Scopa** | اسکوپا | 2–4 | Free-for-all | Yes |
| 27 | `cassino` | **Cassino** | کاسینو (کاسینوی کلاسیک) | 2–4 | Free-for-all | Yes |
| 28 | `gin-rummy` | **Gin Rummy** | جین رامی | 2 | 1 vs 1 | Yes |
| 29 | `thirty-one` | **Thirty-One (Scat)** | سی‌ویک (اسکت) | 2–4 | Free-for-all | Yes |
| 30 | `golf` | **Four-Card Golf** | گلف چهارکارتی | 2–4 | Free-for-all | Yes |
| 31 | `old-maid` | **Old Maid** | اُلد مِید (بی‌بی تنها) | 2–4 | Free-for-all | Yes |
| 32 | `war` | **Casino War** | جنگ ورق (وار) | 2 | 1 vs 1 | Yes |
| 33 | `cheat` | **Cheat (I Doubt It)** | بلوف (شک دارم) | 3–4 | Free-for-all | Yes |
| 34 | `baccarat` | **Baccarat (Punto Banco)** | باکارات (پونتو بانکو) | 1–4 | vs House | Yes |
| 35 | `red-dog` | **Red Dog (Acey-Deucey)** | رد داگ (بین دو کارت) | 1–4 | vs House | Yes |
| 36 | `pyramid` | **Pyramid Solitaire** | پاسور هرمی (جمع ۱۳) | 1 | Solo | Offline solo |
| 37 | `tripeaks` | **TriPeaks Solitaire** | پاسور سه‌قله (ترای‌پیکس) | 1 | Solo | Offline solo |
| 38 | `memory` | **Concentration (Memory)** | حافظه (جفت‌یابی کارت‌ها) | 2–4 | Free-for-all | Yes |
| 39 | `cribbage` | **Cribbage** | کریباج (شمارش ۱۵ و ۳۱) | 2 | 1 vs 1 | Yes |
| 40 | `pinochle` | **Pinochle** | پینوکل (ماریاژ و بی‌بی پیک) | 2–4 | Free-for-all | Yes |
| 41 | `texas-holdem` | **Texas Hold'em Poker** | پوکر تگزاس هولدم | 2–4 | Free-for-all | Yes |
| 42 | `bridge` | **Contract Bridge** | بریج قراردادی | 4 | 2 vs 2 | Yes |
| 43 | `canasta` | **Canasta** | کاناستا | 2–4 | Free-for-all | Yes |
| 44 | `rummy-500` | **Rummy 500** | رامی ۵۰۰ | 2–4 | Free-for-all | Yes |
| 45 | `slapjack` | **Slapjack** | اسلپ‌جک (سربازکوب) | 2–4 | Free-for-all | Yes |
| 46 | `snap` | **Snap** | اسنپ (جفت‌یاب) | 2–4 | Free-for-all | Yes |
| 47 | `freecell` | **FreeCell** | فری‌سل (سلول آزاد) | 1 | Solo | Offline solo |
| 48 | `spider-solitaire` | **Spider Solitaire** | پاسور عنکبوتی (اسپایدر) | 1 | Solo | Offline solo |
| 49 | `uno` | **Chroma Clash (UNO)** | کروما کلش (اونو) | 2–4 | Free-for-all | Yes |
| 50 | `aces-up` | **Aces Up** | چهار آس | 1 | Solo | Offline solo |
| 51 | `accordion` | **Accordion** | آکاردئون | 1 | Solo | Offline solo |
| 52 | `monte-carlo` | **Monte Carlo** | مونت کارلو | 1 | Solo | Offline solo |
| 53 | `golf-solitaire` | **Golf Solitaire** | گلف تک‌نفره | 1 | Solo | Offline solo |
| 54 | `simple-pairs` | **Simple Pairs** | جفت‌های ساده | 1 | Solo | Offline solo |
| 55 | `block-ten` | **Block Ten** | دهِ مسدود | 1 | Solo | Offline solo |
| 56 | `take-fourteen` | **Take Fourteen** | چهارده‌بردار | 1 | Solo | Offline solo |
| 57 | `doublets` | **Doublets** | دوتایی‌ها | 1 | Solo | Offline solo |
| 58 | `the-wish` | **The Wish** | آرزو | 1 | Solo | Offline solo |
| 59 | `nestor` | **Nestor** | نستور | 1 | Solo | Offline solo |

The original design catalog remains documented in [`docs/game-rules.md`](docs/game-rules.md) (Games 1–10) and [`docs/games-catalog-2.1.md`](docs/games-catalog-2.1.md) (Games 11–40). Current rules and metadata for the original 49 games live in `packages/games/src/game/<game-id>/index.ts`. See [Traditional patience expansion](docs/patience-expansion.md) for the ten new solo games and their rules references.

---

## 2. Capabilities & Current Implementation Status

| Capability | Status | Details |
| --- | --- | --- |
| **59 Card Games & Rules Engines** | **Implemented; unit-tested** | `@cardarena/games` + `@cardarena/rules-engine` — deterministic, seedable, zero UI/IO coupling, information-safe per-seat `view(state, seat)` projection across the registry. Latest unit run: 227 tests passed. |
| **Information-Safe AI Bots** | **Implemented; unit-tested** | `easy`, `medium`, and `hard` bots across the registered games; bots use the public + own-seat projection (`view(state, seat)`) rather than unrevealed deck cards or opponent hands. |
| **Card Selection, Double-Tap, Drag & Flight** | **Implemented; client-unit tested** | Single-tap select, configurable double-tap/double-click play (`DoubleTapTracker`), Pointer Events drag-to-center with drop-zone highlighting, snap-back on cancel/invalid drop (`pointercancel` & `lostpointercapture` safe), and `CardFlightAnimator` from player/opponent seats to the table. JSDOM is not real-browser/device verification. |
| **Leave Match & Confirmation Modal** | **Implemented; client-unit tested** | Accessible focus-trapped `confirmModal` (`Escape`, backdrop click, Cancel, Confirm) with in-flight duplicate-click guards, clean timer/WebSocket disposal, and direct exit after match completion. |
| **Online Private Rooms (46 Online Games)** | **Implemented; DB integration NOT RUN in latest workspace** | 6-character room codes (`POST /api/rooms`, `/api/rooms/join`, `/api/rooms/:code/ready`, `/api/rooms/:code/leave`), WebSocket state sync (`/ws`), `requestId` deduplication, reconnect state recovery, verifiable per-round shuffle commitments (`GET /api/matches/:matchId/verify`), and PostgreSQL match persistence. The registry has 46 online-capable games; only 10 primary games are enabled by default (`ENABLED_GAMES=*` enables all). The latest server integration suites could not connect to PostgreSQL; see the current audit. |
| **PostgreSQL Persistence & Migrations** | **Implemented; live DB verification NOT RUN in current workspace** | `pg.Pool` connection pooling, single-client `BEGIN`/`COMMIT`/`ROLLBACK` transactions (`db.tx`), versioned migrations (`infra/migrations/001..009.sql`), and repeatable SQLite-to-PostgreSQL import (`npm run db:import-sqlite`). |
| **Social, Leaderboards & Match History** | **Implemented; DB integration NOT RUN here** | Friends list (`GET/POST/DELETE /api/friends`), room invitations (`POST /api/friends/invite`), global & per-game leaderboards (`GET /api/leaderboard`), and win/loss attribution (`GET /api/matches`). |
| **Cosmetic Shop, Inventory & Restore** | **Implemented; DB integration NOT RUN here** | Free cosmetics can be claimed (`POST /api/shop/claim`), equipped (`POST /api/shop/equip`), and restored (`POST /api/shop/restore`). |
| **Real Payment-Provider Integration** | **Blocked (Missing Credentials)** | `POST /api/shop/purchase` returns `501 PAYMENTS_NOT_CONFIGURED` (`paymentsEnabled: false`) until Google Play Billing / App Store Server API credentials are provided. |
| **Public Matchmaking Queue** | **Not Implemented** | `ALL /api/matchmaking/*` returns `501 NOT_IMPLEMENTED` (`matchmakingEnabled: false`); online play uses private 6-character room codes and friend invitations rather than fake bots. |
| **Android APK / AAB Packaging** | **Not in current web-client scope** | The web client targets mobile layouts and supports the Android Web Vibration API. Real-device QA was NOT RUN in this workspace; native APK/AAB packaging would require separate Android SDK / Capacitor scope. |
| **Match Recovery After Server Restart** | **Not Implemented** | Completed and forfeited matches are persisted in PostgreSQL, but active in-progress room state lives in memory (`RoomService`) and does not survive a full server process restart ([`docs/known-gaps.md`](docs/known-gaps.md)). |

---

## 3. Repository Layout

```text
packages/
  rules-engine/     Pure deterministic Hokm engine, deck, seeded RNG & projections
  ai/               Information-safe Hokm AI bots (Easy / Medium / Hard) + simulator
  games/            49-game platform contract, canonical IDs, registry & rules engines
  protocol/         Shared REST + WebSocket Zod schemas
apps/
  server/           Express + ws + pg (PostgreSQL) authoritative backend
  web/              Vite + TypeScript bilingual (EN/FA RTL) responsive web client
infra/
  migrations/       Idempotent PostgreSQL SQL migrations (001..009)
  postgres/         Consolidated PostgreSQL schema reference (001_schema.sql)
scripts/
  migrate-db.ts                  CLI PostgreSQL migration runner (npm run db:migrate)
  migrate-sqlite-to-postgres.ts  Idempotent SQLite -> PostgreSQL importer & verifier
  smoke.mjs                      11-check HTTP/REST smoke verification script
  browser-smoke.mjs              Playwright Chromium 49-game + responsive EN/FA visual QA suite
  e2e-online.mjs                 Playwright 4-browser-context full online match E2E test
  load-test.ts                   Reproducible 4-stage concurrency load test (5, 20, 50, 75 rooms)
screenshots/
  desktop/          Historical desktop screenshots (1440×900)
  mobile/           Historical mobile Persian RTL screenshots (390×844)
  responsive/       Historical tablet (820×1180) and mobile EN screenshots
docs/               Architecture, API contract, rules, security, testing & migration reports
```

---

## 4. Installation, Windows & WSL Synchronization, Build & Verification

### Supported Operating Systems & Toolchain Reference (`v2.2.0`)

Node.js `v20.20.2` and npm `10.8.2` were observed in the 2026-10-27 workspace; TypeScript/Vite/Vitest/ESLint versions below come from the installed lockfile. PostgreSQL, Docker, and a real Playwright browser were not available here (see the current audit).

| Component | Minimum / requirement | Observed or pinned version / availability |
| --- | --- | --- |
| **Windows** | Windows 10 22H2 / Windows 11 (x64, PowerShell 5.1 / 7+) | Not exercised in this workspace |
| **WSL / Linux** | WSL 2 (Ubuntu 22.04/24.04 or Debian 12/13) | Linux workspace; exact host distro not recorded here |
| **Node.js** | `>= 20.19.0` (LTS) | `v20.20.2` observed in this workspace |
| **npm** | `>= 10.0.0` | `10.8.2` observed in this workspace |
| **TypeScript** | `5.x` | `5.9.3` |
| **Vite** | `6.x`–`8.x` | `8.3.5` |
| **Vitest** | `4.x` | `4.1.12` (`jsdom 30.1.3`) |
| **ESLint** | `10.x` | `10.13.0` (`typescript-eslint 8.72.0`) |
| **PostgreSQL** | `>= 15` | Compose/CI pin 17; server not installed here (`pg` client library `8.23.1`) |
| **Docker & Compose** | Docker Engine `24+`, Compose `v2.20+` | Not installed in this workspace; build not run |
| **Playwright** | `1.49+` | `1.64.1` installed; browser binary not available in this workspace |

> **Shared NTFS Checkout Note (`D:\cardarena\cardarena` ↔ `/mnt/d/cardarena/cardarena`):**
> `.gitattributes` enforces `LF` line endings on all source/SQL/Docker/shell files and `CRLF` on `.ps1`/`.bat`/`.cmd` scripts so Git status stays clean in both Windows and WSL. Do **not** run `npm install`/`npm ci` or `npm run dev` in Windows PowerShell and WSL simultaneously on the same NTFS folder; install dependencies from the environment where you run Node.js, or use separate clones synchronized via Git. When running Vite inside WSL on `/mnt/d/...`, `apps/web/vite.config.ts` automatically enables file-watcher polling (`usePolling: true`).

### Option A — Windows Setup (PowerShell in `D:\cardarena\cardarena`)
```powershell
Set-Location D:\cardarena\cardarena

# Automated check/install (Node 22 LTS via winget if missing, npm ci, lint, db:migrate, build):
powershell -ExecutionPolicy Bypass -File .\scripts\sync-windows.ps1

# Or step-by-step:
npm.cmd ci
npm.cmd run db:migrate          # applies infra/migrations/001..009.sql to DATABASE_URL
npm.cmd run db:import-sqlite    # optional: imports & verifies legacy SQLite backup into PostgreSQL
```

### Option B — WSL / Linux Setup (Bash in `/mnt/d/cardarena/cardarena` or Linux checkout)
```bash
cd /mnt/d/cardarena/cardarena   # or your Linux checkout path

# Automated check/install (PostgreSQL 17 & SQLite3 via apt if missing, npm ci, lint, db:migrate, build):
bash scripts/sync-wsl.sh

# Or step-by-step:
npm ci
npm run db:migrate              # applies infra/migrations/001..009.sql to DATABASE_URL
npm run db:import-sqlite        # optional: imports & verifies legacy SQLite backup into PostgreSQL
```

### Run Automated Verification (Typecheck, Lint, Unit/Integration Tests & Build)
```bash
npm run typecheck     # tsc --noEmit -p tsconfig.json across all workspaces (0 errors)
npm run lint          # eslint . && tsc --noEmit -p tsconfig.json across all workspaces (0 errors)
npm test              # full Vitest suite; PostgreSQL suites require an isolated TEST_DATABASE_URL
npm run test:unit     # current unit/web suite: 8 test files, 227 tests (see docs/testing.md for latest run)
npm run build         # web and server production bundles
npm run package:check # tracked-file packaging hygiene (does not read backup contents)
npm run test:load     # DB-backed load test: 5, 20, 50, and 75 concurrent rooms (up to 300 WS clients; not run in current workspace)
npm run sim           # 1,000-match Hokm AI simulation across all difficulty pairings
npm run qa:browser    # Playwright Chromium visual/functional checks across all 49 games (requires browser; NOT RUN here)
npm run qa:online     # PostgreSQL-backed Playwright 4-context multiplayer E2E (not run in current workspace)
```

### Start the Server (Serves Both API/WebSocket and Built Web Client)
```bash
# WSL / Linux:
npm run build
HOST=0.0.0.0 PORT=8090 DATABASE_URL=postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena npm start  # local development example only
```
```powershell
# Windows PowerShell:
npm.cmd run build
$env:HOST="0.0.0.0"; $env:PORT="8090"; $env:DATABASE_URL="postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena"
npm.cmd start
```
Open `http://127.0.0.1:8090` in a browser.

For coordinated hot-reload development (checks port availability on `:8080` and `:5173`, starts the backend, waits for `/api/health` readiness, launches Vite on `:5173` with `VITE_API_TARGET` and `VITE_WS_TARGET` pointed at the backend, and tears down the full process tree on exit in both Windows and WSL):
```bash
npm run dev           # coordinated cross-platform backend + Vite dev launcher
# or run separately:
npm run dev:server    # starts @cardarena/server on :8080 (or PORT env)
npm run dev:web       # starts Vite dev server on :5173 (or VITE_PORT env, proxies to VITE_API_TARGET)
```

For full containerized deployment with Docker Compose (`postgres` + `app` services):
```bash
docker compose config -q
docker compose up --build -d
```

---

## 5. Environment Configuration & Database Initialization

Copy `.env.example` to `.env` if customizing development defaults. Example database credentials are development-only; production must use a strong URL-decoded `DATABASE_URL` password (see [`docs/security.md`](docs/security.md) and [`docs/deployment.md`](docs/deployment.md)).

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address (`0.0.0.0` required for container/preview hosts) |
| `PORT` | `8080` | HTTP + WebSocket listen port (`8090` in live preview) |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `VITE_API_TARGET` | `http://127.0.0.1:8080` | Backend target URL for Vite `/api` and `/ws` dev proxy |
| `DATABASE_URL` | `postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena` | Development-only example URL (`@postgres:5432` inside Compose); production requires a strong URL-decoded password per `docs/security.md`. |
| `TEST_DATABASE_URL` | `postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena_test` | PostgreSQL URL used by integration & load tests (per-suite isolated schemas) |
| `DATABASE_SSL` | `false` | `false`, `require`, or `verify-full` for managed cloud PostgreSQL |
| `DATABASE_POOL_MAX` | `20` | Maximum connections in `pg.Pool` |
| `SUPPORT_CONTACT` | *(empty)* | Optional trimmed contact (up to 200 Unicode code points; control characters rejected); returned only in suspended-account login error details, never `/api/config` |
| `MIGRATIONS_DIR` | `./infra/migrations` | Directory containing idempotent PostgreSQL migrations `001` through `009` |
| `WEB_DIST_DIR` | `./apps/web/dist` | Built frontend static bundle served by Express |
| `SESSION_TTL_DAYS` | `7` | Bearer session token lifetime in days |
| `TRUST_PROXY` | `1` *(prod)* / `false` *(dev)* | Express `trust proxy` hop count or boolean behind reverse proxies |
| `ALLOWED_ORIGINS` | *(same-host)* | Comma-separated origin allowlist for state-changing HTTP & WS upgrades |
| `ROOM_IDLE_MINUTES` | `30` | Minutes before idle rooms are automatically closed |

---

## 6. Documentation Index

- **[`docs/release-readiness-audit.md`](docs/release-readiness-audit.md) — Current workspace verification evidence and NOT RUN items; no release verdict**
- [`docs/postgres-migration-report.md`](docs/postgres-migration-report.md) — Historical SQLite-to-PostgreSQL migration report; refer to the current audit for present verification status
- [`docs/release-readiness-report.md`](docs/release-readiness-report.md) — Historical `v2.0.1` report, not current release verification
- [`docs/architecture.md`](docs/architecture.md) — monorepo boundaries, data flow, and ADRs
- [`docs/game-rules.md`](docs/game-rules.md) — complete rules and scoring for all 10 games
- [`docs/api-contract.md`](docs/api-contract.md) — REST endpoints and WebSocket event schemas
- [`docs/security.md`](docs/security.md) — threat model, CSP/HSTS headers, rate limits, and redaction
- [`docs/operations.md`](docs/operations.md) — deployment, PostgreSQL backups (`pg_dump`/`pg_restore`), and monitoring
- [`docs/testing.md`](docs/testing.md) — current automated test results and environment-limited verification boundaries
- [`docs/test-inventory.md`](docs/test-inventory.md) — package-by-package test inventory & verification commands
- [`docs/project-audit.md`](docs/project-audit.md) — comprehensive repository audit
- [`CHANGELOG.md`](CHANGELOG.md) — chronological release history (`0.1.0` → `2.0.0` → `2.0.1` → `2.1.0` → `2.2.0`)
