import http from 'node:http';
import { createApp } from './app.js';
import { AuthService } from './features/auth/auth-service.js';
import { AdminUserService } from './features/admin/admin-user-service.js';
import { loadConfig, type ServerConfig } from './config.js';
import { closeDatabase, migrate, openDatabase, type Db } from './db.js';
import { log } from './logger.js';
import { ShopService } from './purchases.js';
import { attachRealtime } from './realtime.js';
import { RoomService } from './rooms.js';
import { invalidateLeaderboardCache } from './stats.js';

export interface Runtime {
  config: ServerConfig;
  db: Db;
  auth: AuthService;
  rooms: RoomService;
  shop: ShopService;
  adminUsers: AdminUserService;
  server: http.Server;
  listen(): Promise<number>;
  dispose(options?: { dropSchema?: boolean }): Promise<void>;
}

export async function buildRuntime(configOverrides: Partial<ServerConfig> = {}): Promise<Runtime> {
  const base = loadConfig();
  const config: ServerConfig = {
    ...base,
    ...configOverrides,
    rateLimits: { ...base.rateLimits, ...(configOverrides.rateLimits ?? {}) },
  };
  const db = await openDatabase({
    connectionString: config.databaseUrl,
    schema: config.databaseSchema,
    ssl: config.databaseSsl,
    sslCaFile: config.databaseSslCaFile,
    max: config.databasePoolMax,
  });
  await migrate(db, config.migrationsDir);
  invalidateLeaderboardCache();

  const auth = new AuthService(db, config.sessionTtlDays, config.supportContact);
  await auth.cleanupSessions();
  const rooms = new RoomService(db, config);
  await rooms.reconcileStaleStateOnStartup();
  const shop = new ShopService(db, config);
  const adminUsers = new AdminUserService(db);
  const app = createApp({ config, db, auth, rooms, shop, adminUsers });
  const server = http.createServer(app);
  const realtime = attachRealtime({ server, auth, rooms, config });

  return {
    config,
    db,
    auth,
    rooms,
    shop,
    adminUsers,
    server,
    listen: () =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          const address = server.address();
          const port = typeof address === 'object' && address ? address.port : config.port;
          log.info('server.listening', { port, host: config.host, env: config.nodeEnv });
          resolve(port);
        });
      }),
    dispose: async (options?: { dropSchema?: boolean }) => {
      realtime.close();
      rooms.dispose();
      auth.dispose();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        // Give in-flight sockets a moment, then close the DB.
        setTimeout(resolve, 250).unref();
      });
      await closeDatabase(db, options);
    },
  };
}
