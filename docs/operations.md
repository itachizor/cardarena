# Operations

## 1. Running

### PostgreSQL Setup (Local or Docker)

Using Docker Compose:
```bash
docker compose up -d postgres
```

Or use a local PostgreSQL 15 or newer installation (the Docker Compose example pins PostgreSQL 17). The example credentials below are for local development only; use a strong generated password outside a disposable local setup:
```bash
sudo pg_ctlcluster 17 main start
sudo -u postgres psql -c "CREATE ROLE cardarena WITH LOGIN PASSWORD 'cardarena' CREATEDB;"
sudo -u postgres psql -c "CREATE DATABASE cardarena OWNER cardarena;"
sudo -u postgres psql -c "CREATE DATABASE cardarena_test OWNER cardarena;"
```

### Apply Migrations & Import Existing SQLite Data (If Migrating)

```bash
npm run db:migrate
npm run db:import-sqlite
```

### Development

```bash
npm install
npm run dev            # Coordinated launcher: boots @cardarena/server, waits for /api/health, then boots Vite (:5173)
# Or run separately:
npm run dev:server     # 0.0.0.0:8080 — REST + WebSocket backed by PostgreSQL
npm run dev:web        # 0.0.0.0:5173 — Vite, proxies /api and /ws to VITE_API_TARGET (default http://127.0.0.1:8080)
```

### Docker Compose (Full Stack: `postgres` + `app`)

```bash
docker compose up --build -d
curl -fsS http://127.0.0.1:8080/api/health
```
Inside `docker-compose.yml`, the `app` container waits for `postgres` healthcheck (`pg_isready`) and connects via `postgresql://cardarena:cardarena@postgres:5432/cardarena` (service hostname `postgres`, never `127.0.0.1`).

### Single-port production

```bash
npm ci
npm run build:web                    # apps/web/dist
NODE_ENV=production \
DATABASE_URL=postgresql://cardarena:secret@db.internal:5432/cardarena \
DATABASE_SSL=require \
PORT=8080 \
ALLOWED_ORIGINS=https://cardarena.example \
npm start
```

### Health check

`GET /api/health` → `{"status":"ok","database":"postgresql","time":"..."}`. It executes `SELECT 1 AS ok` against the PostgreSQL pool and returns `503` if PostgreSQL is unreachable.

## 2. Configuration

See `.env.example` for the full list. Highlights:

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `8080` | |
| `DATABASE_URL` | `postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena` | PostgreSQL connection string |
| `TEST_DATABASE_URL` | `postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena_test` | Used by integration & load tests |
| `DATABASE_SSL` | `false` | `false`, `require`, or `verify-full` |
| `DATABASE_POOL_MAX` | `20` | Maximum pool size (`pg.Pool`) |
| `ALLOWED_ORIGINS` | empty | Empty = same-host only. Set explicitly if the client is served from another origin. |
| `SESSION_TTL_DAYS` | `7` | |
| `RATE_LIMIT_REGISTER_PER_HOUR` | `100` | Per IP. Tighten per deployment. |
| `RATE_LIMIT_LOGIN_PER_15_MIN` | `40` | Per IP |
| `RATE_LIMIT_ROOM_CREATES_PER_MIN` | `10` | Per user |
| `RATE_LIMIT_WS_EVENTS` | `60` | Per socket per 5 s |
| `ROOM_IDLE_MINUTES` | `30` | Inactive rooms are closed by the sweeper |
| `LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |

Feature flags for payments, ads and matchmaking are **hard-wired off in code**
(`apps/server/src/config.ts`), because the integrations do not exist. Setting an
environment variable will not enable them, and `/api/config` reports them as false.

## 3. Backups and restore

Online consistent PostgreSQL backup using `pg_dump` (custom compressed format):

```bash
pg_dump --format=custom --no-owner --file="/backups/cardarena-$(date +%F).dump" "$DATABASE_URL"
```

Restore:

```bash
systemctl stop cardarena
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" "/backups/cardarena-2026-10-22.dump"
systemctl start cardarena
curl -fsS localhost:8080/api/health
```

Schedule daily backups and keep 14 days. Live matches are in memory and are **not**
covered by a database backup — a restart abandons them (see limitation below).

## 4. Migrations

- Files in `infra/migrations`, named `NNN_description.sql`, applied in order at
  boot (or via `npm run db:migrate`) inside a single-client PostgreSQL transaction (`BEGIN ... COMMIT`), recorded in `schema_migrations`.
- Applied migrations are never edited. Add a new numbered file.
- Migrations `002`, `003`, and `004` seed the cosmetic and game catalogs with `ON CONFLICT DO NOTHING` / `ON CONFLICT DO UPDATE`, so re-running against an existing database is safe.

## 5. Load testing

Run the 4-stage concurrency load test (5, 20, 50, and 75 concurrent rooms = up to 300 concurrent WebSocket clients) against an isolated PostgreSQL schema on `TEST_DATABASE_URL`:

```bash
npm run test:load
```

## 6. Known operational limitations

1. **Live matches are in memory.** Restart = matches abandoned, clients get a
   `ROOM_NOT_FOUND` on reconnect and can start a new room. Completed and forfeited matches are persisted in PostgreSQL.
2. **Single node room state.** While the database is now PostgreSQL, active room state (`RoomService`), rate limits, and socket registries live in process memory; multi-node horizontal scaling of active rooms requires Redis pub/sub.
3. **No metrics endpoint.** Logs are structured JSON; wire them to your log
   aggregator. Add Prometheus metrics before scaling.
4. **Event retention.** `match_events` grows with match volume; add a periodic retention job for events older than N days if needed.
5. **Playwright/Chromium is a dev dependency of the QA scripts**, not required to
   run the product.

## 7. Troubleshooting (Windows, WSL, Ports, Proxies, WebSockets & PostgreSQL)

1. **Port `8080` or `5173` already in use (`[dev] Port 8080 is already in use`):**
   - `npm run dev` (`scripts/dev.mjs`) checks both `PORT` (default `8080`) and `VITE_PORT` (default `5173`) before starting so it never silently kills unrelated processes.
   - **WSL / Linux:** Find the process with `ss -ltnp | grep -E ':8080|:5173'` or override ports via `PORT=8081 VITE_PORT=5174 npm run dev`.
   - **Windows PowerShell:** Find the PID with `Get-NetTCPConnection -LocalPort 8080,5173` or override ports via `$env:PORT="8081"; $env:VITE_PORT="5174"; npm.cmd run dev`.
2. **Vite `/api` or `/ws` proxy `ECONNREFUSED 127.0.0.1:8080`:**
   - Occurs if `npm run dev:web` is started without the backend running, or if the backend is listening on a non-default `PORT` (such as `8090`) while Vite defaults to `8080`.
   - Solution: Either run `npm run dev` (which starts the backend first, waits for `/api/health`, and passes `VITE_API_TARGET` and `VITE_WS_TARGET` automatically) or set `VITE_API_TARGET=http://127.0.0.1:<backend_port>` when running `npm run dev:web`.
3. **Vite HMR not triggering when editing on `/mnt/d/cardarena/cardarena` in WSL 2:**
   - Linux `inotify` events do not cross the WSL 2 9P (`drvfs`) mount boundary by default. `apps/web/vite.config.ts` automatically detects `/mnt/<drive>/` paths and enables `server.watch.usePolling = true`. You can also force polling anywhere with `VITE_USE_POLLING=true`.
4. **PostgreSQL connection refused (`ECONNREFUSED 127.0.0.1:5432`):**
   - Verify PostgreSQL is running:
     - **WSL / Linux:** `pg_isready -h 127.0.0.1 -p 5432` (start with `sudo pg_ctlcluster 17 main start` or `docker compose up -d postgres`).
     - **Windows PowerShell:** `Get-Service postgresql*` or `docker compose up -d postgres`.
   - Inside Docker Compose, the `app` container must connect to host `postgres` (`@postgres:5432`), never `127.0.0.1`.

## 8. Incident checklist

1. `curl -fsS localhost:8080/api/health` — is the process alive and the PostgreSQL pool healthy?
2. Check logs for `http.unhandled`, `ws.unhandled`, `db.migration_applied`,
   `db.pool_error`, `match.finalized`.
3. If clients report desync: they can always resend `room.subscribe` (the UI does
   this automatically on reconnect) to receive a fresh authoritative snapshot.
4. If a room is stuck: `POST /api/rooms/:code/leave` by each seat releases them;
   the idle sweeper closes the room after `ROOM_IDLE_MINUTES`.
5. If abuse is suspected: raise `LOG_LEVEL=debug` temporarily, inspect
   `auth.login_failed`, `ws.rate_limited`, `http.origin_rejected`.
