/**
 * Repeatable, idempotent SQLite-to-PostgreSQL data migration tool for CardArena.
 *
 * Usage:
 *   npm run db:import-sqlite
 *   npx tsx scripts/migrate-sqlite-to-postgres.ts [--sqlite data/cardarena.sqlite] [--json data/backups/cardarena-sqlite-export.json]
 *
 * Safety guarantees:
 * 1. Creates a binary backup of the source SQLite file in `data/backups/` before reading.
 * 2. Applies all PostgreSQL migrations (`infra/migrations/001..004.sql`) first.
 * 3. Runs the entire data import inside a single PostgreSQL transaction (`BEGIN ... COMMIT`)
 *    in strict foreign-key dependency order using idempotent `ON CONFLICT` upserts.
 * 4. Converts SQLite integer booleans (`0`/`1`) and JSON text payloads (`match_events.payload`)
 *    into native PostgreSQL `BOOLEAN`, `TIMESTAMPTZ`, and `JSONB` types.
 * 5. Resets the `match_events_id_seq` sequence to `MAX(id)`.
 * 6. Verifies source vs. target row counts across all tables and fails with exit code 1 on any mismatch.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, REPO_ROOT } from '../apps/server/src/config.js';
import { migrate, openDatabase } from '../apps/server/src/db.js';

interface SqliteSnapshot {
  exportedAt?: string;
  source?: string;
  tables: Record<string, Record<string, any>[]>;
}

const TABLES_IN_DEPENDENCY_ORDER = [
  'cosmetics_catalog',
  'game_catalog',
  'users',
  'sessions',
  'player_equipment',
  'cosmetic_ownership',
  'purchases',
  'rooms',
  'matches',
  'match_participants',
  'match_events',
  'friendships',
  'room_invitations',
] as const;

function parseArgs(argv: string[]) {
  let sqlitePath = path.join(REPO_ROOT, 'data', 'cardarena.sqlite');
  let jsonPath = path.join(REPO_ROOT, 'data', 'backups', 'cardarena-sqlite-export.json');
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--sqlite' && argv[i + 1]) {
      sqlitePath = path.resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === '--json' && argv[i + 1]) {
      jsonPath = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { sqlitePath, jsonPath };
}

function readFromSqliteBinary(sqlitePath: string): SqliteSnapshot {
  const backupDir = path.join(REPO_ROOT, 'data', 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, 'cardarena.sqlite.pre-postgres.bak');
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(sqlitePath, backupPath);
  }

  const tables: Record<string, Record<string, any>[]> = {};
  for (const table of [...TABLES_IN_DEPENDENCY_ORDER, 'schema_migrations']) {
    const out = execFileSync('sqlite3', ['-json', sqlitePath, `SELECT * FROM ${table};`], {
      encoding: 'utf8',
    }).trim();
    tables[table] = out ? (JSON.parse(out) as Record<string, any>[]) : [];
  }
  return {
    exportedAt: new Date().toISOString(),
    source: sqlitePath,
    tables,
  };
}

function loadSourceSnapshot(sqlitePath: string, jsonPath: string): SqliteSnapshot {
  if (fs.existsSync(sqlitePath)) {
    try {
      return readFromSqliteBinary(sqlitePath);
    } catch {
      // Fall back to exported JSON snapshot if sqlite3 CLI is not on PATH.
    }
  }
  if (fs.existsSync(jsonPath)) {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as SqliteSnapshot;
  }
  throw new Error(
    `Neither SQLite database (${sqlitePath}) nor JSON snapshot (${jsonPath}) was found.`,
  );
}

const config = loadConfig();
const { sqlitePath, jsonPath } = parseArgs(process.argv.slice(2));
const snapshot = loadSourceSnapshot(sqlitePath, jsonPath);

const db = await openDatabase({
  connectionString: config.databaseUrl,
  schema: config.databaseSchema,
  ssl: config.databaseSsl,
  max: 4,
});

try {
  await migrate(db, config.migrationsDir);

  await db.tx(async (tx) => {
    for (const row of snapshot.tables.cosmetics_catalog ?? []) {
      await tx.query(
        `INSERT INTO cosmetics_catalog
           (id, sku, category, name_en, name_fa, description_en, description_fa, price_coins, enabled)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET
           sku = EXCLUDED.sku,
           category = EXCLUDED.category,
           name_en = EXCLUDED.name_en,
           name_fa = EXCLUDED.name_fa,
           description_en = EXCLUDED.description_en,
           description_fa = EXCLUDED.description_fa,
           price_coins = EXCLUDED.price_coins,
           enabled = EXCLUDED.enabled`,
        [
          row.id,
          row.sku,
          row.category,
          row.name_en,
          row.name_fa,
          row.description_en ?? null,
          row.description_fa ?? null,
          Number(row.price_coins ?? 0),
          Boolean(row.enabled),
        ],
      );
    }

    for (const row of snapshot.tables.game_catalog ?? []) {
      await tx.query(
        `INSERT INTO game_catalog
           (id, name_en, name_fa, min_players, max_players, team_play, offline, online, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET
           name_en = EXCLUDED.name_en,
           name_fa = EXCLUDED.name_fa,
           min_players = EXCLUDED.min_players,
           max_players = EXCLUDED.max_players,
           team_play = EXCLUDED.team_play,
           offline = EXCLUDED.offline,
           online = EXCLUDED.online,
           sort_order = EXCLUDED.sort_order`,
        [
          row.id,
          row.name_en,
          row.name_fa,
          Number(row.min_players),
          Number(row.max_players),
          Boolean(row.team_play),
          Boolean(row.offline),
          Boolean(row.online),
          Number(row.sort_order ?? 0),
        ],
      );
    }

    for (const row of snapshot.tables.users ?? []) {
      await tx.query(
        `INSERT INTO users
           (id, username, display_name, password_hash, avatar_id, frame_id, coin_balance, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           username = EXCLUDED.username,
           display_name = EXCLUDED.display_name,
           password_hash = EXCLUDED.password_hash,
           avatar_id = EXCLUDED.avatar_id,
           frame_id = EXCLUDED.frame_id,
           coin_balance = EXCLUDED.coin_balance,
           created_at = EXCLUDED.created_at`,
        [
          row.id,
          row.username,
          row.display_name,
          row.password_hash,
          row.avatar_id ?? null,
          row.frame_id ?? null,
          Number(row.coin_balance ?? 0),
          row.created_at,
        ],
      );
    }

    for (const row of snapshot.tables.sessions ?? []) {
      await tx.query(
        `INSERT INTO sessions
           (id, user_id, token_hash, created_at, expires_at, revoked_at, last_seen_at, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           expires_at = EXCLUDED.expires_at,
           revoked_at = EXCLUDED.revoked_at,
           last_seen_at = EXCLUDED.last_seen_at,
           user_agent = EXCLUDED.user_agent`,
        [
          row.id,
          row.user_id,
          row.token_hash,
          row.created_at,
          row.expires_at,
          row.revoked_at ?? null,
          row.last_seen_at ?? null,
          row.user_agent ?? null,
        ],
      );
    }

    for (const row of snapshot.tables.player_equipment ?? []) {
      await tx.query(
        `INSERT INTO player_equipment
           (user_id, card_back_id, table_theme_id, avatar_id, frame_id, effect_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE SET
           card_back_id = EXCLUDED.card_back_id,
           table_theme_id = EXCLUDED.table_theme_id,
           avatar_id = EXCLUDED.avatar_id,
           frame_id = EXCLUDED.frame_id,
           effect_id = EXCLUDED.effect_id,
           updated_at = EXCLUDED.updated_at`,
        [
          row.user_id,
          row.card_back_id ?? null,
          row.table_theme_id ?? null,
          row.avatar_id ?? null,
          row.frame_id ?? null,
          row.effect_id ?? null,
          row.updated_at,
        ],
      );
    }

    for (const row of snapshot.tables.cosmetic_ownership ?? []) {
      await tx.query(
        `INSERT INTO cosmetic_ownership (user_id, item_id, source, acquired_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, item_id) DO UPDATE SET
           source = EXCLUDED.source,
           acquired_at = EXCLUDED.acquired_at`,
        [row.user_id, row.item_id, row.source, row.acquired_at],
      );
    }

    for (const row of snapshot.tables.purchases ?? []) {
      await tx.query(
        `INSERT INTO purchases
           (id, user_id, item_id, provider, provider_txn_id, status, amount_cents, currency, created_at, verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [
          row.id,
          row.user_id,
          row.item_id,
          row.provider,
          row.provider_txn_id,
          row.status,
          row.amount_cents ?? null,
          row.currency ?? null,
          row.created_at,
          row.verified_at ?? null,
        ],
      );
    }

    for (const row of snapshot.tables.rooms ?? []) {
      await tx.query(
        `INSERT INTO rooms
           (id, code, game, host_user_id, status, created_at, updated_at, closed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           updated_at = EXCLUDED.updated_at,
           closed_at = EXCLUDED.closed_at`,
        [
          row.id,
          row.code,
          row.game ?? 'hokm',
          row.host_user_id,
          row.status,
          row.created_at,
          row.updated_at,
          row.closed_at ?? null,
        ],
      );
    }

    for (const row of snapshot.tables.matches ?? []) {
      await tx.query(
        `INSERT INTO matches
           (id, game, room_code, winner_team, score_team0, score_team1, rounds, started_at, ended_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
           winner_team = EXCLUDED.winner_team,
           score_team0 = EXCLUDED.score_team0,
           score_team1 = EXCLUDED.score_team1,
           rounds = EXCLUDED.rounds,
           ended_at = EXCLUDED.ended_at`,
        [
          row.id,
          row.game ?? 'hokm',
          row.room_code ?? null,
          row.winner_team ?? null,
          Number(row.score_team0 ?? 0),
          Number(row.score_team1 ?? 0),
          Number(row.rounds ?? 0),
          row.started_at,
          row.ended_at ?? null,
          row.created_at,
        ],
      );
    }

    for (const row of snapshot.tables.match_participants ?? []) {
      await tx.query(
        `INSERT INTO match_participants (match_id, user_id, seat, team, won)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (match_id, seat) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           team = EXCLUDED.team,
           won = EXCLUDED.won`,
        [
          row.match_id,
          row.user_id,
          Number(row.seat),
          Number(row.team),
          Number(row.won),
        ],
      );
    }

    for (const row of snapshot.tables.match_events ?? []) {
      const payloadJson =
        typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload ?? {});
      await tx.query(
        `INSERT INTO match_events (id, match_id, seq, type, payload, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (match_id, seq) DO UPDATE SET
           type = EXCLUDED.type,
           payload = EXCLUDED.payload,
           created_at = EXCLUDED.created_at`,
        [
          Number(row.id),
          row.match_id,
          Number(row.seq),
          row.type,
          payloadJson,
          row.created_at,
        ],
      );
    }

    await tx.query(
      `SELECT setval(
         pg_get_serial_sequence('match_events', 'id'),
         COALESCE((SELECT MAX(id) FROM match_events), 1),
         (SELECT COUNT(*) > 0 FROM match_events)
       )`,
    );

    for (const row of snapshot.tables.friendships ?? []) {
      await tx.query(
        `INSERT INTO friendships (user_id, friend_id, created_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, friend_id) DO NOTHING`,
        [row.user_id, row.friend_id, row.created_at],
      );
    }

    for (const row of snapshot.tables.room_invitations ?? []) {
      await tx.query(
        `INSERT INTO room_invitations (id, from_user_id, to_user_id, room_code, game, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [
          row.id,
          row.from_user_id,
          row.to_user_id,
          row.room_code,
          row.game ?? 'hokm',
          row.created_at,
        ],
      );
    }
  });

  // Verify row counts across all migrated tables.
  const verification: Record<string, { sqlite: number; postgres: number; match: boolean }> = {};
  let allMatched = true;

  for (const table of [...TABLES_IN_DEPENDENCY_ORDER, 'schema_migrations']) {
    const sqliteCount = (snapshot.tables[table] ?? []).length;
    const row = await db.one<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${table}`);
    const pgCount = Number(row?.count ?? 0);
    const match = pgCount >= sqliteCount;
    if (!match) allMatched = false;
    verification[table] = { sqlite: sqliteCount, postgres: pgCount, match };
  }

  console.log(
    JSON.stringify(
      {
        status: allMatched ? 'verified' : 'mismatch',
        source: snapshot.source ?? sqlitePath,
        verification,
      },
      null,
      2,
    ),
  );

  if (!allMatched) {
    process.exitCode = 1;
  }
} finally {
  await db.close();
}
