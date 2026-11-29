# CardArena — Production Deployment & Operations Guide

## 1. Architecture Overview

In production, CardArena runs as a single stateless Node.js process (`@cardarena/server`) backed by PostgreSQL (`>= 15`; the Compose example pins PostgreSQL 17):

- **HTTP REST API:** Served under `/api/*` (`Cache-Control: no-store`).
- **Realtime WebSocket Gateway:** Upgraded at `/ws` on the same HTTP server port.
- **Static Frontend Bundle:** Built by Vite into `apps/web/dist` and served directly by `@cardarena/server` with immutable caching (`max-age=1y, immutable`) on `/assets/*` and `Cache-Control: no-store` on `index.html`.
- **Database:** PostgreSQL stores users, hashed session tokens (`sessions`), rooms, matches, participants, verifiable shuffle commitments (`match_events`), friendships, invitations, and cosmetics.

---

## 2. Environment Variables Reference

Configure via environment variables or a repo-root `.env` file (mode `0600`, never committed to Git):

| Variable | Default | Required in Prod | Description |
| :--- | :--- | :---: | :--- |
| `NODE_ENV` | `development` | **Yes** (`production`) | Enables HSTS over HTTPS and defaults `TRUST_PROXY` to `1`. |
| `HOST` | `0.0.0.0` | No | Bind address for the HTTP/WS server. |
| `PORT` | `8080` | No | Listening TCP port (`1`–`65535`). |
| `DATABASE_URL` | `postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena` | **Yes** | Development-only example URI; production must use a strong URL-decoded password per the policy below (`postgresql://<user>:<url_encoded_password>@<host>:<port>/<db>`). |
| `TEST_DATABASE_URL` | `postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena_test` | Test only | Dedicated PostgreSQL database for automated tests. Never point at the primary database. |
| `DATABASE_SSL` | `false` | Recommended | `false`, `require`, or `verify-full` for TLS connections to PostgreSQL. |
| `DATABASE_POOL_MAX` | `20` | No | Maximum connections in `pg.Pool`. |
| `MIGRATIONS_DIR` | `./infra/migrations` | No | Path to SQL migration files. Relative paths resolve against the repository root (`REPO_ROOT`). |
| `WEB_DIST_DIR` | `./apps/web/dist` | No | Path to compiled Vite frontend bundle. Relative paths resolve against `REPO_ROOT`. |
| `SESSION_TTL_DAYS` | `7` | No | Bearer session lifetime in days. |
| `SUPPORT_CONTACT` | *(empty)* | No | Optional trimmed plain-text contact; at most 200 Unicode code points, control characters rejected, returned only in `ACCOUNT_SUSPENDED` login error details. |
| `TRUST_PROXY` | `1` (prod) / `false` (dev) | Recommended | Number of reverse-proxy hops trusted by Express for `X-Forwarded-For` / `X-Forwarded-Proto`. |
| `ALLOWED_ORIGINS` | *(empty = same-host)* | **Yes** | Comma-separated list of allowed browser origins (e.g., `https://play.example.com`). |
| `ROOM_IDLE_MINUTES` | `30` | No | Minutes before inactive rooms are automatically swept. |
| `RATE_LIMIT_REGISTER_PER_HOUR` | `100` | No | Max account registrations per IP per hour. |
| `RATE_LIMIT_LOGIN_PER_15_MIN` | `40` | No | Max login attempts per IP per 15-minute window. |
| `RATE_LIMIT_ROOM_CREATES_PER_MIN` | `10` | No | Max room creations per user per minute. |
| `RATE_LIMIT_WS_EVENTS` | `60` | No | Max WebSocket frames per client per 5-second window. |
| `RATE_LIMIT_WS_UNAUTH_PER_IP` | `10` | No | Max concurrent unauthenticated WebSocket sockets per IP. |
| `WS_AUTH_TIMEOUT_MS` | `5000` | No | Milliseconds allowed for a new WebSocket to send its initial `auth` frame before closure (`4001`). |

---

For production (`NODE_ENV=production`), the URL-decoded `DATABASE_URL` password
must be non-empty, at least 16 characters, contain at least 6 distinct
characters, and not match a common/default, repeated, or sequential value. The
check is not applied in `development` or `test`, and diagnostics do not print
the password. Generate a candidate with `openssl rand -hex 24`; percent-encode
special characters if using a non-hex password in the URI.

## 3. Safe Credential Rotation Procedure

If a development database password was previously exposed in terminal logs or chat history, rotate it before exposing the host or deploying:

1. **Generate a strong 32-byte credential:**
   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```
2. **Update the PostgreSQL role password in `psql` (as `postgres` superuser):**
   ```sql
   ALTER ROLE cardarena WITH PASSWORD '<NEW_STRONG_PASSWORD>';
   ```
3. **Update `.env` at the repository root:**
   - Replace the password segment in both `DATABASE_URL` and `TEST_DATABASE_URL` (URL-encode special characters if any).
4. **Restart the CardArena server and verify health:**
   ```bash
   npm run db:migrate
   curl -fsS http://127.0.0.1:8080/api/health
   ```
5. **Revoke any pre-existing sessions if needed:**
   ```sql
   UPDATE sessions SET revoked_at = NOW() WHERE revoked_at IS NULL;
   ```

---

## 4. Production Build & Startup Procedure

### Option A — Bare-Metal / VM (Windows Server or Linux)

```bash
# 1. Install locked dependencies cleanly
npm ci

# 2. Run typecheck and build the production frontend bundle (apps/web/dist)
npm run typecheck
npm run build

# 3. Apply pending idempotent PostgreSQL migrations
npm run db:migrate

# 4. Start the production server (serves REST API, WebSocket /ws, and static UI)
NODE_ENV=production PORT=8080 npm start
```

### Option B — Docker Compose

```bash
# Supply a strong POSTGRES_PASSWORD in environment or .env
export POSTGRES_PASSWORD="<NEW_STRONG_PASSWORD>"
docker compose up -d --build
docker compose ps
```

The app binds its published port to loopback by default. Use a reverse proxy on the host for HTTPS and WebSocket traffic. `APP_BIND_HOST` overrides the host address when necessary.

Note: `docker-compose.yml` binds PostgreSQL to `127.0.0.1:${POSTGRES_PORT:-5432}:5432` so the database port is never exposed publicly on `0.0.0.0`.

---

## 5. HTTPS & Reverse Proxy Configuration (Nginx)

Terminate TLS at Nginx (or Caddy) and forward both HTTP `/api` and WebSocket `/ws` upgrades:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl http2;
    server_name play.example.com;

    ssl_certificate     /etc/letsencrypt/live/play.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/play.example.com/privkey.pem;

    location /ws {
        proxy_pass http://127.0.0.1:8080/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 6. Health Checks, Structured Logging, and Monitoring

- **Health & Readiness Endpoint:** `GET /api/health`
  - Executes `SELECT 1 AS ok` against PostgreSQL.
  - Returns `200 OK` with `{"status":"ok","database":"postgresql","time":"..."}` when healthy, or `503 Service Unavailable` with `{"status":"degraded",...}` if PostgreSQL is unreachable.
  - Note: Always query `/api/health` (not `/health`, which returns the SPA shell or `404` when `dist` is absent).
- **Structured JSON Logs:**
  - All server events are emitted as single-line JSON records on `stdout`/`stderr` (`ts`, `level`, `event`, and structured metadata).
  - Alert on `level: "error"` events (`db.pool_error`, `db.healthcheck_failed`, `db.migration_failed`, `server.failed_to_start`, `rooms.finish_persist_failed`, `http.unhandled`, `ws.unhandled`).

---

## 7. Rollback Procedure

1. **Application Rollback (No Schema Changes):**
   - Check out the previous release tag/commit, run `npm ci && npm run build`, and restart the server process (`SIGTERM` triggers graceful HTTP/WS drain and `pg.Pool` closure).
2. **Database Rollback (When a Migration Must Be Reverted):**
   - Stop the application server.
   - Restore the pre-deployment PostgreSQL snapshot created with `pg_dump -Fc` using the verified procedure in `docs/backup-and-restore.md`.
   - Start the previous application version and verify `GET /api/health`.
