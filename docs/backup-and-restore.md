# CardArena — PostgreSQL Backup and Restore Guide

## 1. Backup Strategy

CardArena stores all persistent state in PostgreSQL (`users`, `sessions`, `rooms`, `matches`, `match_participants`, `match_events`, `game_catalog`, `friendships`, `room_invitations`, `cosmetics_catalog`, `cosmetic_ownership`, `player_equipment`, `purchases`, and `schema_migrations`).

- **Pre-deployment snapshot:** Mandatory before applying new database migrations or upgrading PostgreSQL.
- **Scheduled backups:** Run daily custom-format (`-Fc`) dumps with `pg_dump` and retain encrypted off-host copies, supplemented by WAL archiving where Point-in-Time Recovery (PITR) is required.
- **Credential security:** Supply credentials via `.pgpass` (`chmod 0600 ~/.pgpass` on Linux or `%APPDATA%\postgresql\pgpass.conf` on Windows) or environment variables in a restricted service context; never hardcode passwords in scripts committed to Git.

---

## 2. Creating a Verified Backup (`pg_dump`)

### Linux / macOS

```bash
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="cardarena_${TIMESTAMP}.dump"

pg_dump \
  --host=127.0.0.1 \
  --port=5432 \
  --username=cardarena \
  --dbname=cardarena \
  --format=custom \
  --blobs \
  --file="${BACKUP_FILE}"

# Verify the archive table of contents is readable
pg_restore --list "${BACKUP_FILE}" | head -n 30
```

### Windows PowerShell (`postgresql-x64-18`)

```powershell
$Timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$BackupFile = "D:\cardarena\backups\cardarena_$Timestamp.dump"
New-Item -ItemType Directory -Force -Path "D:\cardarena\backups" | Out-Null

pg_dump `
  --host=127.0.0.1 `
  --port=5432 `
  --username=cardarena `
  --dbname=cardarena `
  --format=custom `
  --blobs `
  --file="$BackupFile"

pg_restore --list "$BackupFile" | Select-Object -First 30
```

---

## 3. Non-Destructive Restore Drill (Disposable Verification Database)

Always verify backups by restoring into a disposable database (`cardarena_restore_verify`) before touching the primary database:

```bash
# 1. Create a fresh disposable target database
psql -h 127.0.0.1 -U cardarena -d postgres -c "DROP DATABASE IF EXISTS cardarena_restore_verify;"
psql -h 127.0.0.1 -U cardarena -d postgres -c "CREATE DATABASE cardarena_restore_verify OWNER cardarena;"

# 2. Restore the dump into the disposable database
pg_restore \
  --host=127.0.0.1 \
  --port=5432 \
  --username=cardarena \
  --dbname=cardarena_restore_verify \
  --no-owner \
  --role=cardarena \
  --single-transaction \
  "${BACKUP_FILE}"

# 3. Verify schema migrations and core table counts
psql -h 127.0.0.1 -U cardarena -d cardarena_restore_verify -c "
  SELECT
    (SELECT COUNT(*) FROM schema_migrations) AS migrations,
    (SELECT COUNT(*) FROM cosmetics_catalog) AS cosmetics,
    (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM matches) AS matches;
"

# 4. Drop the disposable verification database when done
psql -h 127.0.0.1 -U cardarena -d postgres -c "DROP DATABASE cardarena_restore_verify;"
```

### Executed Restore Drill Evidence

Executed during release readiness verification against PostgreSQL:

- `pg_dump -Fc` of `cardarena` -> restored via `pg_restore` into `cardarena_restore_verify`:
  - `schema_migrations`: `4` rows (`001_init.sql`..`004_multi_game_and_social.sql`)
  - `cosmetics_catalog`: `15` rows
  - `users`: `8` rows
  - `matches`: `1` row
- Disposable database `cardarena_restore_verify` cleanly dropped after verification.

---

## 4. Production Recovery Procedure

If the primary `cardarena` database must be restored from backup:

1. **Stop the CardArena application server** so no new writes or pooled connections remain open.
2. **Take a safety dump of the current state** (even if degraded) before overwriting.
3. **Recreate or clean-restore into `cardarena`:**
   ```bash
   pg_restore \
     --host=127.0.0.1 \
     --port=5432 \
     --username=cardarena \
     --dbname=cardarena \
     --clean \
     --if-exists \
     --no-owner \
     --role=cardarena \
     --single-transaction \
     "${BACKUP_FILE}"
   ```
4. **Run `npm run db:migrate`** to verify `schema_migrations` is up to date.
5. **Start the server and verify `GET /api/health`** returns `200 OK` (`{"status":"ok","database":"postgresql"}`).
