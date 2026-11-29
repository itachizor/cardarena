import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { log } from './logger.js';

const { Pool, types } = pg;

// Normalize PostgreSQL TIMESTAMPTZ (1184) and TIMESTAMP (1114) to ISO-8601 strings
// so application domain models and Zod wire schemas receive consistent ISO strings.
types.setTypeParser(1184, (val: string) => new Date(val).toISOString());
types.setTypeParser(1114, (val: string) => new Date(`${val}Z`).toISOString());

// Parse BIGINT / INT8 (20) to safe JS numbers when within safe integer bounds (e.g. COUNT/SUM).
types.setTypeParser(20, (val: string) => {
  const num = Number(val);
  return Number.isSafeInteger(num) ? num : val;
});

export interface SqlExecutor {
  query<T extends pg.QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<pg.QueryResult<T>>;
  one<T extends pg.QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<T | undefined>;
  many<T extends pg.QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<T[]>;
  exec(sql: string): Promise<void>;
}

export interface Db extends SqlExecutor {
  readonly pool: pg.Pool;
  readonly schema?: string;
  tx<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  healthcheck(): Promise<boolean>;
  close(options?: { dropSchema?: boolean }): Promise<void>;
}

export interface DatabaseOptions {
  connectionString: string;
  schema?: string;
  ssl?: boolean | 'require' | 'verify-full';
  sslCaFile?: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

export function resolveSslConfig(
  ssl?: boolean | 'require' | 'verify-full',
  sslCaFile?: string,
): { rejectUnauthorized: boolean; ca?: string } | undefined {
  if (!ssl) return undefined;
  const ca = sslCaFile ? fs.readFileSync(sslCaFile, 'utf8') : undefined;
  if (ssl === 'verify-full' || ssl === true) {
    return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
  }
  if (ssl === 'require') {
    return { rejectUnauthorized: false, ...(ca ? { ca } : {}) };
  }
  return undefined;
}

function validateSchemaName(schema: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(schema)) {
    throw new Error(`Invalid PostgreSQL schema identifier: "${schema}"`);
  }
  return schema;
}

function buildExecutor(target: { query: (text: string, values?: unknown[]) => Promise<pg.QueryResult<any>> }): SqlExecutor {
  return {
    async query<T extends pg.QueryResultRow = Record<string, unknown>>(
      text: string,
      params?: readonly unknown[],
    ): Promise<pg.QueryResult<T>> {
      return target.query(text, params ? [...params] : undefined);
    },
    async one<T extends pg.QueryResultRow = Record<string, unknown>>(
      text: string,
      params?: readonly unknown[],
    ): Promise<T | undefined> {
      const res = await target.query(text, params ? [...params] : undefined);
      return res.rows[0] as T | undefined;
    },
    async many<T extends pg.QueryResultRow = Record<string, unknown>>(
      text: string,
      params?: readonly unknown[],
    ): Promise<T[]> {
      const res = await target.query(text, params ? [...params] : undefined);
      return res.rows as T[];
    },
    async exec(sql: string): Promise<void> {
      await target.query(sql);
    },
  };
}

export async function openDatabase(input: DatabaseOptions | string): Promise<Db> {
  const opts: DatabaseOptions = typeof input === 'string' ? { connectionString: input } : input;
  const schema = opts.schema ? validateSchemaName(opts.schema) : undefined;

  const sslConfig = resolveSslConfig(opts.ssl, opts.sslCaFile);

  // If an isolated schema is requested (e.g. for test suites), ensure it exists before
  // pooled connections bind their search_path to it.
  if (schema && schema !== 'public') {
    const bootstrapPool = new Pool({
      connectionString: opts.connectionString,
      ssl: sslConfig,
      max: 1,
      connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 10_000,
    });
    try {
      await bootstrapPool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    } finally {
      await bootstrapPool.end();
    }
  }

  const pool = new Pool({
    connectionString: opts.connectionString,
    ssl: sslConfig,
    max: opts.max ?? 20,
    idleTimeoutMillis: opts.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 10_000,
    ...(schema ? { options: `-c search_path=${schema},public` } : {}),
  });

  pool.on('error', (error: Error) => {
    log.error('db.pool_error', { message: error.message });
  });

  const base = buildExecutor(pool);
  let closed = false;

  const db: Db = {
    ...base,
    pool,
    schema,
    async tx<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const txExecutor = buildExecutor(client);
        const result = await fn(txExecutor);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          log.warn('db.rollback_failed', { message: (rollbackError as Error).message });
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async healthcheck(): Promise<boolean> {
      try {
        const row = await base.one<{ ok: number }>('SELECT 1 AS ok');
        return row?.ok === 1;
      } catch (error) {
        log.error('db.healthcheck_failed', { message: (error as Error).message });
        return false;
      }
    },
    async close(closeOpts?: { dropSchema?: boolean }): Promise<void> {
      if (closed) return;
      closed = true;
      try {
        if (closeOpts?.dropSchema && schema && schema !== 'public') {
          await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        }
      } catch (error) {
        log.warn('db.drop_schema_failed', { schema, message: (error as Error).message });
      }
      try {
        await pool.end();
      } catch (error) {
        log.warn('db.close_failed', { message: (error as Error).message });
      }
    },
  };

  return db;
}

/**
 * Apply pending PostgreSQL migrations in deterministic filename order.
 * Serialized per schema via a PostgreSQL advisory lock (`pg_advisory_lock`) so concurrent
 * server startups never race on `schema_migrations` or DDL statements.
 */
export async function migrate(db: Db, migrationsDir: string): Promise<number> {
  if (!fs.existsSync(migrationsDir) || !fs.statSync(migrationsDir).isDirectory()) {
    throw new Error(
      `Migrations directory not found at "${migrationsDir}" (cwd="${process.cwd()}"). Verify MIGRATIONS_DIR points to a valid directory containing SQL migrations.`,
    );
  }

  const lockKey = `cardarena_migrate_${db.schema ?? 'public'}`;
  const lockClient = await db.pool.connect();
  try {
    await lockClient.query('SELECT pg_advisory_lock(hashtext($1))', [lockKey]);

    await db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const files = fs
      .readdirSync(migrationsDir)
      .filter((file) => /^\d+_.+\.sql$/.test(file))
      .sort((a, b) => {
        const va = Number.parseInt(a.split('_')[0], 10);
        const vb = Number.parseInt(b.split('_')[0], 10);
        return va - vb;
      });

    const appliedRows = await db.many<{ version: number }>(
      'SELECT version FROM schema_migrations ORDER BY version ASC',
    );
    const applied = new Set(appliedRows.map((row) => Number(row.version)));
    let count = 0;

    for (const file of files) {
      const version = Number.parseInt(file.split('_')[0], 10);
      if (!Number.isInteger(version)) {
        throw new Error(`Invalid migration filename "${file}"`);
      }
      if (applied.has(version)) continue;

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      try {
        await db.tx(async (tx) => {
          await tx.exec(sql);
          await tx.query(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)',
            [version, file, new Date().toISOString()],
          );
        });
        applied.add(version);
        count += 1;
        log.info('db.migration_applied', { version, file });
      } catch (error) {
        log.error('db.migration_failed', { version, file, message: (error as Error).message });
        throw new Error(`Migration ${file} (v${version}) failed: ${(error as Error).message}`);
      }
    }

    return count;
  } finally {
    try {
      await lockClient.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]);
    } catch (unlockError) {
      log.warn('db.migration_unlock_failed', { message: (unlockError as Error).message });
    }
    lockClient.release();
  }
}

export async function closeDatabase(db: Db, options?: { dropSchema?: boolean }): Promise<void> {
  await db.close(options);
}
