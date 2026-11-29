import { loadConfig } from '../apps/server/src/config.js';
import { migrate, openDatabase } from '../apps/server/src/db.js';

const config = loadConfig();
const db = await openDatabase({
  connectionString: config.databaseUrl,
  schema: config.databaseSchema,
  ssl: config.databaseSsl,
  max: 2,
});

try {
  const applied = await migrate(db, config.migrationsDir);
  const versions = await db.many<{ version: number; name: string; applied_at: string }>(
    'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC',
  );
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        applied,
        schema: config.databaseSchema ?? 'public',
        migrations: versions,
      },
      null,
      2,
    ),
  );
} finally {
  await db.close();
}
