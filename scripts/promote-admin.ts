import { randomUUID } from 'node:crypto';
import { loadConfig } from '../apps/server/src/config.js';
import { closeDatabase, migrate, openDatabase } from '../apps/server/src/db.js';

const username = process.argv[2]?.trim();
if (!username || !/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
  throw new Error('Usage: npm run admin:promote -- <existing-username>');
}
if (process.env.PROMOTE_ADMIN_CONFIRM?.trim().toLowerCase() !== username.toLowerCase()) {
  throw new Error('Set PROMOTE_ADMIN_CONFIRM to the exact username to confirm this privileged operation.');
}

const config = loadConfig();
const db = await openDatabase({
  connectionString: config.databaseUrl,
  schema: config.databaseSchema,
  ssl: config.databaseSsl,
  sslCaFile: config.databaseSslCaFile,
  max: 2,
});

try {
  await migrate(db, config.migrationsDir);
  const promoted = await db.tx(async (tx) => {
    const user = await tx.one<{
      id: string;
      username: string;
      role: string;
      status: string;
      deleted_at: string | null;
    }>(
      `SELECT id, username, role, status, deleted_at
       FROM users
       WHERE LOWER(username) = LOWER($1)
       FOR UPDATE`,
      [username],
    );
    if (!user || user.deleted_at) throw new Error(`No active account exists for username "${username}".`);
    if (user.status !== 'active') throw new Error('Suspended accounts cannot be promoted to administrator.');
    if (user.role === 'admin') return { username: user.username, alreadyAdmin: true };

    await tx.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [user.id]);
    await tx.query(
      `INSERT INTO admin_actions (id, actor_user_id, target_user_id, action, reason)
       VALUES ($1, NULL, $2, 'bootstrap_admin', 'Privileged local CLI promotion')`,
      [randomUUID(), user.id],
    );
    return { username: user.username, alreadyAdmin: false };
  });
  console.log(promoted.alreadyAdmin ? `${promoted.username} is already an admin.` : `Promoted ${promoted.username} to admin.`);
} finally {
  await closeDatabase(db);
}
