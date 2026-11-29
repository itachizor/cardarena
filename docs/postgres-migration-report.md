# CardArena — Complete SQLite-to-PostgreSQL Migration Report

**Date:** 2026-10-22  
**Target Database:** PostgreSQL `17.11` (`pg` connection pool)

> **Historical migration report:** The operational migration evidence and PASS statements below were recorded for the 2026-10-22 snapshot. They do not establish that database suites or migrations were run in the current workspace; those are **NOT RUN** here. See [`release-readiness-audit.md`](release-readiness-audit.md) for current evidence.

---

## 1. Executive Summary

CardArena has been completely migrated from local SQLite (`better-sqlite3`) to **PostgreSQL** (`pg` pool) as its sole operational database across development, testing, CI, and production:

- **Zero SQLite runtime dependencies remain:** `better-sqlite3` and `@types/better-sqlite3` have been removed from `apps/server/package.json` and `package-lock.json` (eliminating 37 native-addon/prebuild packages and leaving `0` npm audit vulnerabilities).
- **Full schema reconciliation:** Reconciled all divergences between the legacy SQLite migrations (`infra/migrations/001..004.sql`), the draft `infra/postgres/001_schema.sql`, and live server code (`cosmetic_ownership` + `player_equipment` vs. obsolete `user_inventory`; `purchases.provider_txn_id`/`amount_cents`/`currency` and `'refunded'` status vs. obsolete `external_id`/`'restored'`).
- **Complete data preservation & verification:** Checkpointed and backed up the existing SQLite database (`data/backups/cardarena.sqlite.pre-postgres.bak` and `data/backups/cardarena-sqlite-export.json`), migrated all 14 tables into PostgreSQL via `npm run db:import-sqlite`, reset sequences (`match_events_id_seq`), and verified 100% row-count and foreign-key parity.
- **Full automated test & load verification against real PostgreSQL 17:** All **10 test suites (`192` tests)**, the **11-check HTTP smoke suite**, and the **4-stage concurrency load test (`5`, `20`, `50`, and `75` rooms / `300` concurrent clients)** passed with `0` errors.

---

## 2. Schema Reconciliation & PostgreSQL Design

| Entity / Table | Reconciled PostgreSQL Schema & Constraints | Notes |
| --- | --- | --- |
| `schema_migrations` | `version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Tracks incremental migrations `001..004` |
| `users` | `id TEXT PRIMARY KEY, username TEXT NOT NULL, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, avatar_id TEXT, frame_id TEXT, coin_balance INTEGER NOT NULL DEFAULT 0 CHECK (coin_balance >= 0), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` + `UNIQUE INDEX idx_users_username_lower ON users (LOWER(username))` | Case-insensitive username uniqueness without requiring superuser extensions |
| `sessions` | `id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ, expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ, last_seen_at TIMESTAMPTZ, user_agent TEXT` | Indexed on `user_id` and `expires_at` |
| `rooms` | `id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, game TEXT NOT NULL DEFAULT 'hokm', host_user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK (status IN ('waiting','ready','playing','finished','closed')), created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ, closed_at TIMESTAMPTZ` | Indexed on `(status, updated_at)` |
| `matches` | `id TEXT PRIMARY KEY, game TEXT NOT NULL DEFAULT 'hokm', room_code TEXT, winner_team INTEGER CHECK (winner_team IN (0,1)), score_team0 INTEGER NOT NULL DEFAULT 0, score_team1 INTEGER NOT NULL DEFAULT 0, rounds INTEGER NOT NULL DEFAULT 0, started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ, created_at TIMESTAMPTZ` | Indexed on `ended_at DESC` |
| `match_participants` | `match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 3), team INTEGER NOT NULL CHECK (team IN (0,1)), won INTEGER NOT NULL CHECK (won IN (0,1)), PRIMARY KEY (match_id, seat)` | Indexed on `user_id` |
| `match_events` | `id BIGSERIAL PRIMARY KEY, match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE, seq INTEGER NOT NULL, type TEXT NOT NULL, payload JSONB NOT NULL, created_at TIMESTAMPTZ, UNIQUE (match_id, seq)` | Native `JSONB` event payload |
| `cosmetics_catalog` | `id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE, category TEXT NOT NULL CHECK (category IN ('cardBack','tableTheme','avatar','profileFrame','effect')), name_en TEXT, name_fa TEXT, description_en TEXT, description_fa TEXT, price_coins INTEGER NOT NULL CHECK (price_coins >= 0), enabled BOOLEAN NOT NULL DEFAULT TRUE` | 15 seeded bilingual cosmetics |
| `cosmetic_ownership` | `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES cosmetics_catalog(id), source TEXT NOT NULL CHECK (source IN ('starter','claim','purchase','grant')), acquired_at TIMESTAMPTZ, PRIMARY KEY (user_id, item_id)` | Reconciled with `auth.ts` and `purchases.ts` |
| `player_equipment` | `user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, card_back_id TEXT, table_theme_id TEXT, avatar_id TEXT, frame_id TEXT, effect_id TEXT, updated_at TIMESTAMPTZ` | Reconciled with `auth.ts` and `purchases.ts` |
| `purchases` | `id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), item_id TEXT NOT NULL REFERENCES cosmetics_catalog(id), provider TEXT NOT NULL, provider_txn_id TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','verified','rejected','refunded')), amount_cents INTEGER, currency TEXT, created_at TIMESTAMPTZ, verified_at TIMESTAMPTZ, UNIQUE (provider, provider_txn_id)` | Reconciled with `ShopService.fulfilVerifiedPurchase` |
| `game_catalog` | `id TEXT PRIMARY KEY, name_en TEXT, name_fa TEXT, min_players INTEGER, max_players INTEGER, team_play BOOLEAN, offline BOOLEAN, online BOOLEAN, sort_order INTEGER` | 10 seeded games |
| `friendships` | `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMPTZ, PRIMARY KEY (user_id, friend_id), CHECK (user_id <> friend_id)` | Symmetric friendship rows |
| `room_invitations` | `id TEXT PRIMARY KEY, from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, room_code TEXT NOT NULL, game TEXT NOT NULL DEFAULT 'hokm', created_at TIMESTAMPTZ` | Indexed on `(to_user_id, created_at DESC)` |

---

## 3. SQLite-to-PostgreSQL Data Migration Verification

Backup artifacts created prior to migration:
- Binary backup: `data/backups/cardarena.sqlite.pre-postgres.bak` (`PRAGMA integrity_check` = `ok`)
- JSON snapshot: `data/backups/cardarena-sqlite-export.json`

Executed `npm run db:import-sqlite` (`scripts/migrate-sqlite-to-postgres.ts`):

| Table | Pre-Migration SQLite Rows | Post-Migration PostgreSQL Rows | Status |
| --- | --- | --- | --- |
| `users` | `25` | `25` | Verified (`100%`) |
| `sessions` | `25` | `25` | Verified (`100%`) |
| `player_equipment` | `25` | `25` | Verified (`100%`) |
| `cosmetic_ownership` | `55` | `55` | Verified (`100%`) |
| `cosmetics_catalog` | `15` | `15` | Verified (`100%`) |
| `game_catalog` | `10` | `10` | Verified (`100%`) |
| `rooms` | `8` | `8` | Verified (`100%`) |
| `matches` | `2` | `2` | Verified (`100%`) |
| `match_participants` | `8` | `8` | Verified (`100%`) |
| `match_events` | `4` | `4` | Verified (`100%`, sequence reset to `4`) |
| `friendships` | `0` | `0` | Verified (`100%`) |
| `room_invitations` | `0` | `0` | Verified (`100%`) |
| `purchases` | `0` | `0` | Verified (`100%`) |
| `schema_migrations` | `4` | `4` | Verified (`100%`) |
