import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  REPO_ROOT,
  loadConfig,
  parseDotEnvContent,
  resolveRepoPath,
  resolveTestDatabaseUrl,
  validateDatabaseUrl,
} from '../src/config.js';
import { migrate } from '../src/db.js';
import { DUMMY_PASSWORD_HASH, hashPassword, needsRehash, verifyPassword } from '../src/features/auth/password.js';
import { RateLimiter } from '../src/rateLimit.js';
import { apiCall, registerUser, startTestServer, type TestServer } from './helpers.js';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer({ supportContact: 'support@example.test' });
});

afterAll(async () => {
  await server?.close();
});

describe('health and config', () => {
  it('reports health', async () => {
    const result = await apiCall<{ status: string; database: string }>(server, 'GET', '/health');
    expect(result.status).toBe(200);
    expect(result.body.status).toBe('ok');
    expect(result.body.database).toBe('postgresql');
  });

  it('rolls back failed PostgreSQL transactions without partial writes', async () => {
    const before = await server.runtime.db.one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM users',
    );
    await expect(
      server.runtime.db.tx(async (tx) => {
        await tx.query(
          `INSERT INTO users (id, username, display_name, password_hash)
           VALUES ($1, $2, $3, $4)`,
          ['tx-rollback-id', 'txrollbackuser', 'Tx Rollback', 'hash'],
        );
        throw new Error('simulated rollback error');
      }),
    ).rejects.toThrow('simulated rollback error');

    const after = await server.runtime.db.one<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM users',
    );
    expect(after?.count).toBe(before?.count);
  });

  it('enforces PostgreSQL foreign keys, idempotent migrations, and purchase idempotency', async () => {
    const migrations = await server.runtime.db.many<{ version: number; name: string }>(
      'SELECT version, name FROM schema_migrations ORDER BY version ASC',
    );
    expect(migrations.length).toBeGreaterThanOrEqual(5);
    expect(migrations.map((m) => m.version)).toEqual(migrations.map((_, idx) => idx + 1));

    // Foreign key constraint on sessions.user_id -> users.id
    await expect(
      server.runtime.db.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '1 day')`,
        ['fk-bad-session', 'non-existent-user-id', 'fk-bad-token-hash'],
      ),
    ).rejects.toThrow();

    // Idempotent server-side purchase fulfilment boundary
    const buyer = await registerUser(server, 'buyer');
    const first = await server.runtime.shop.fulfilVerifiedPurchase({
      userId: buyer.user.id,
      itemId: 'cb_midnight',
      provider: 'stripe_test',
      providerTxnId: 'txn_unique_001',
      amountCents: 199,
      currency: 'USD',
    });
    expect(first.status).toBe('fulfilled');

    const duplicate = await server.runtime.shop.fulfilVerifiedPurchase({
      userId: buyer.user.id,
      itemId: 'cb_midnight',
      provider: 'stripe_test',
      providerTxnId: 'txn_unique_001',
      amountCents: 199,
      currency: 'USD',
    });
    expect(duplicate.status).toBe('duplicate');
  });

  it('advertises only implemented capabilities and does not expose support contact in public config', async () => {
    const result = await apiCall<{
      version: string;
      paymentsEnabled: boolean;
      matchmakingEnabled: boolean;
      adsEnabled: boolean;
    }>(server, 'GET', '/config');
    expect(result.body).toMatchObject({
      version: '2.2.0',
      paymentsEnabled: false,
      matchmakingEnabled: false,
      adsEnabled: false,
    });
    expect(result.body).not.toHaveProperty('supportContact');
  });

  it('validates DATABASE_URL, PORT, and protects primary database during test runs', () => {
    expect(() => validateDatabaseUrl('./data/cardarena.sqlite')).toThrow(/Invalid DATABASE_URL/);
    expect(() => validateDatabaseUrl('http://127.0.0.1:5432/cardarena')).toThrow(/Invalid DATABASE_URL/);
    expect(() => validateDatabaseUrl('postgresql://127.0.0.1:5432/')).toThrow(/database name is required/);
    expect(validateDatabaseUrl('postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena')).toBe(
      'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena',
    );

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        PORT: '99999',
        DATABASE_URL: 'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena',
      }),
    ).toThrow(/Invalid PORT/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena',
      }),
    ).toThrow(/Refusing to run test suite against primary "cardarena" database/);

    const isolatedTestConfig = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena',
      DATABASE_SCHEMA: 'test_isolated_1',
    });
    expect(isolatedTestConfig.databaseSchema).toBe('test_isolated_1');

    // Verify .env parser and dedicated test DB URL resolution
    const parsedEnv = parseDotEnvContent(`
      # Comment line
      DATABASE_URL="postgresql://cardarena:custom_secret@127.0.0.1:5432/cardarena"
      TEST_DATABASE_URL=postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena_test # example default
    `);
    expect(parsedEnv.DATABASE_URL).toBe('postgresql://cardarena:custom_secret@127.0.0.1:5432/cardarena');
    expect(resolveTestDatabaseUrl(parsedEnv)).toBe(
      'postgresql://cardarena:custom_secret@127.0.0.1:5432/cardarena_test',
    );
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: 'postgresql://cardarena:custom_secret@127.0.0.1:5432/cardarena',
      }),
    ).toBe('postgresql://cardarena:custom_secret@127.0.0.1:5432/cardarena_test');
    expect(
      resolveTestDatabaseUrl({
        PGUSER: 'postgres',
        PGPASSWORD: 'local_pg_password',
      }),
    ).toBe('postgresql://postgres:local_pg_password@127.0.0.1:5432/cardarena_test');
  });
});

describe('registration and login', () => {
  it('registers a user and issues a session token', async () => {
    const result = await apiCall<{ token: string; user: { username: string; role: string; status: string } }>(server, 'POST', '/auth/register', {
      body: { username: 'alice_1', password: 'correct horse battery', displayName: 'Alice' },
    });
    expect(result.status).toBe(201);
    expect(result.body.token.length).toBeGreaterThan(30);
    expect(result.body.user.username).toBe('alice_1');
    expect(result.body.user).toMatchObject({ role: 'player', status: 'active' });
    expect(JSON.stringify(result.body)).not.toContain('password');
  });

  it('rejects public attempts to self-assign privileged account fields', async () => {
    const result = await apiCall<{ error: { code: string } }>(server, 'POST', '/auth/register', {
      body: {
        username: 'selfadmin',
        password: 'correct horse battery',
        displayName: 'Self Admin',
        role: 'admin',
        status: 'active',
      },
    });
    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe('VALIDATION');
  });

  it('rejects duplicate usernames regardless of case', async () => {
    await apiCall(server, 'POST', '/auth/register', {
      body: { username: 'bob_1', password: 'correct horse battery', displayName: 'Bob' },
    });
    const dupe = await apiCall<{ error: { code: string } }>(server, 'POST', '/auth/register', {
      body: { username: 'BOB_1', password: 'correct horse battery', displayName: 'Bob 2' },
    });
    expect(dupe.status).toBe(409);
    expect(dupe.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('validates input', async () => {
    const short = await apiCall<{ error: { code: string } }>(server, 'POST', '/auth/register', {
      body: { username: 'x', password: 'short', displayName: 'x' },
    });
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe('VALIDATION');

    const badChars = await apiCall(server, 'POST', '/auth/register', {
      body: { username: 'bad name!', password: 'correct horse battery', displayName: 'Bad Name' },
    });
    expect(badChars.status).toBe(400);
  });

  it('never stores plaintext passwords', async () => {
    const user = await registerUser(server, 'hash');
    const row = await server.runtime.db.one<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [user.user.id],
    );
    expect(row!.password_hash.startsWith('scrypt$')).toBe(true);
    expect(row!.password_hash).not.toContain('correct horse battery');
  });

  it('logs in with correct credentials and refuses wrong ones', async () => {
    const user = await registerUser(server, 'login');
    const username = user.user.username;
    const ok = await apiCall<{ token: string }>(server, 'POST', '/auth/login', {
      body: { username, password: 'correct horse battery' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();

    const wrong = await apiCall<{ error: { code: string } }>(server, 'POST', '/auth/login', {
      body: { username, password: 'wrong password here' },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');

    const unknown = await apiCall<{ error: { code: string } }>(server, 'POST', '/auth/login', {
      body: { username: 'nobody_here', password: 'whatever password' },
    });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects unauthenticated profile requests', async () => {
    const result = await apiCall<{ error: { code: string } }>(server, 'GET', '/me');
    expect(result.status).toBe(401);
    expect(result.body.error.code).toBe('NOT_AUTHENTICATED');
  });

  it('rejects garbage tokens', async () => {
    const result = await apiCall(server, 'GET', '/me', { token: 'not-a-real-token-but-long-enough' });
    expect(result.status).toBe(401);
  });

  it('revokes the session on logout', async () => {
    const user = await registerUser(server, 'logout');
    const before = await apiCall(server, 'GET', '/me', { token: user.token });
    expect(before.status).toBe(200);
    const logout = await apiCall(server, 'POST', '/auth/logout', { token: user.token });
    expect(logout.status).toBe(204);
    const after = await apiCall(server, 'GET', '/me', { token: user.token });
    expect(after.status).toBe(401);
  });

  it('updates the display name with validation', async () => {
    const user = await registerUser(server, 'rename');
    const ok = await apiCall<{ user: { displayName: string } }>(server, 'PATCH', '/me', {
      token: user.token,
      body: { displayName: 'New Name' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.user.displayName).toBe('New Name');

    const bad = await apiCall(server, 'PATCH', '/me', { token: user.token, body: { displayName: 'x' } });
    expect(bad.status).toBe(400);
  });
});

describe('admin account management', () => {
  it('protects user administration, suspends accounts, revokes sessions, and restores access', async () => {
    const admin = await registerUser(server, 'admin');
    const target = await registerUser(server, 'moderated');
    await server.runtime.db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.user.id]);

    const denied = await apiCall<{ error: { code: string } }>(server, 'GET', '/admin/users', {
      token: target.token,
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    const listed = await apiCall<{ users: { id: string; role: string; status: string }[]; total: number }>(
      server,
      'GET',
      '/admin/users?q=moderated&status=active',
      { token: admin.token },
    );
    expect(listed.status).toBe(200);
    expect(listed.body.total).toBe(1);
    expect(listed.body.users[0]).toMatchObject({ id: target.user.id, role: 'player', status: 'active' });
    expect(JSON.stringify(listed.body)).not.toContain('password_hash');

    const suspended = await apiCall<{ user: { status: string } }>(server, 'PATCH', `/admin/users/${target.user.id}/status`, {
      token: admin.token,
      body: { status: 'suspended', reason: 'Verified abuse report' },
    });
    expect(suspended.status).toBe(200);
    expect(suspended.body.user.status).toBe('suspended');
    expect((await apiCall(server, 'GET', '/me', { token: target.token })).status).toBe(401);

    const blockedLogin = await apiCall<{
      error: { code: string; details?: { supportContact?: string } };
    }>(server, 'POST', '/auth/login', {
      body: { username: target.user.username, password: 'correct horse battery' },
    });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(blockedLogin.body.error.details).toEqual({ supportContact: 'support@example.test' });

    const reactivated = await apiCall<{ user: { status: string } }>(server, 'PATCH', `/admin/users/${target.user.id}/status`, {
      token: admin.token,
      body: { status: 'active', reason: 'Review completed' },
    });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.user.status).toBe('active');
    expect((await apiCall(server, 'POST', '/auth/login', {
      body: { username: target.user.username, password: 'correct horse battery' },
    })).status).toBe(200);

    const selfSuspend = await apiCall<{ error: { code: string } }>(
      server,
      'PATCH',
      `/admin/users/${admin.user.id}/status`,
      { token: admin.token, body: { status: 'suspended', reason: 'self test' } },
    );
    expect(selfSuspend.status).toBe(403);
  });
});

describe('rooms over REST', () => {
  it('creates, joins, readies and starts a room', async () => {
    const host = await registerUser(server, 'host');
    const created = await apiCall<{ room: { code: string; seats: unknown[] } }>(server, 'POST', '/rooms', {
      token: host.token,
      body: { visibility: 'private' },
    });
    expect(created.status).toBe(201);
    const code = created.body.room.code;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    expect(created.body.room.seats.filter(Boolean)).toHaveLength(1);

    const guest = await registerUser(server, 'guest');
    const joined = await apiCall<{ room: { seats: { displayName: string }[] } }>(server, 'POST', '/rooms/join', {
      token: guest.token,
      body: { code },
    });
    expect(joined.status).toBe(200);
    expect(joined.body.room.seats.filter(Boolean)).toHaveLength(2);

    const ready = await apiCall<{ room: { status: string } }>(server, 'POST', `/rooms/${code}/ready`, {
      token: guest.token,
      body: { ready: true },
    });
    expect(ready.status).toBe(200);
    expect(ready.body.room.status).toBe('waiting');

    const leave = await apiCall(server, 'POST', `/rooms/${code}/leave`, { token: guest.token });
    expect(leave.status).toBe(204);
  });

  it('rejects unknown room codes and invalid formats', async () => {
    const user = await registerUser(server, 'joiner');
    const missing = await apiCall<{ error: { code: string } }>(server, 'POST', '/rooms/join', {
      token: user.token,
      body: { code: 'ZZZZZZ' },
    });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('ROOM_NOT_FOUND');

    const malformed = await apiCall<{ error: { code: string } }>(server, 'POST', '/rooms/join', {
      token: user.token,
      body: { code: 'ab' },
    });
    expect(malformed.status).toBe(400);
  });

  it('enforces four-seat capacity', async () => {
    const host = await registerUser(server, 'cap');
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: host.token,
      body: { visibility: 'private' },
    });
    const code = created.body.room.code;
    for (let index = 0; index < 3; index += 1) {
      const guest = await registerUser(server, 'fill');
      const joined = await apiCall(server, 'POST', '/rooms/join', { token: guest.token, body: { code } });
      expect(joined.status).toBe(200);
    }
    const extra = await registerUser(server, 'extra');
    const full = await apiCall<{ error: { code: string } }>(server, 'POST', '/rooms/join', {
      token: extra.token,
      body: { code },
    });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('ROOM_FULL');
  });

  it('does not expose rooms to non-members', async () => {
    const host = await registerUser(server, 'owner');
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: host.token,
      body: { visibility: 'private' },
    });
    const outsider = await registerUser(server, 'outsider');
    const peek = await apiCall(server, 'GET', `/rooms/${created.body.room.code}`, { token: outsider.token });
    expect(peek.status).toBe(403);
  });

  it('refuses to start without four ready players', async () => {
    const host = await registerUser(server, 'start');
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: host.token,
      body: { visibility: 'private' },
    });
    const code = created.body.room.code;
    const state = server.runtime.rooms.getRoom(code)!;
    await expect(server.runtime.rooms.startMatch(host.user.id)).rejects.toThrow(/required/);
    void state;
  });
});

describe('shop', () => {
  it('lists the catalog with both languages', async () => {
    const result = await apiCall<{ items: { name: { en: string; fa: string }; priceCoins: number }[] }>(
      server,
      'GET',
      '/shop/catalog',
    );
    expect(result.status).toBe(200);
    expect(result.body.items.length).toBeGreaterThan(4);
    for (const item of result.body.items) {
      expect(item.name.en.length).toBeGreaterThan(0);
      expect(item.name.fa.length).toBeGreaterThan(0);
    }
  });

  it('grants starter cosmetics on registration', async () => {
    const user = await registerUser(server, 'starter');
    const inventory = await apiCall<{ items: { category: string }[]; equipped: Record<string, string | null> }>(
      server,
      'GET',
      '/shop/inventory',
      { token: user.token },
    );
    expect(inventory.status).toBe(200);
    expect(inventory.body.items.some((item) => item.category === 'cardBack')).toBe(true);
    expect(inventory.body.equipped.cardBack).toBeTruthy();
  });

  it('claims a free item idempotently', async () => {
    const user = await registerUser(server, 'claim');
    const first = await apiCall<{ alreadyOwned: boolean }>(server, 'POST', '/shop/claim', {
      token: user.token,
      body: { itemId: 'avatar_rookie' },
    });
    expect(first.status).toBe(201);
    expect(first.body.alreadyOwned).toBe(false);
    const second = await apiCall<{ alreadyOwned: boolean }>(server, 'POST', '/shop/claim', {
      token: user.token,
      body: { itemId: 'avatar_rookie' },
    });
    expect(second.status).toBe(200);
    expect(second.body.alreadyOwned).toBe(true);
  });

  it('treats starter cosmetics as already owned', async () => {
    const user = await registerUser(server, 'starterclaim');
    const claim = await apiCall<{ alreadyOwned: boolean }>(server, 'POST', '/shop/claim', {
      token: user.token,
      body: { itemId: 'theme_classic' },
    });
    expect(claim.status).toBe(200);
    expect(claim.body.alreadyOwned).toBe(true);
  });

  it('refuses paid purchases without a verified integration', async () => {
    const user = await registerUser(server, 'pay');
    const purchase = await apiCall<{ error: { code: string } }>(server, 'POST', '/shop/purchase', {
      token: user.token,
      body: { itemId: 'cb_midnight', receipt: { provider: 'google_play', payload: 'fake-receipt' } },
    });
    expect(purchase.status).toBe(501);
    expect(purchase.body.error.code).toBe('PAYMENTS_NOT_CONFIGURED');

    const purchases = await apiCall<{ purchases: unknown[] }>(server, 'GET', '/shop/purchases', {
      token: user.token,
    });
    expect(purchases.body.purchases).toEqual([]);

    const inventory = await apiCall<{ items: { id: string }[] }>(server, 'GET', '/shop/inventory', {
      token: user.token,
    });
    expect(inventory.body.items.some((item) => item.id === 'cb_midnight')).toBe(false);
  });

  it('refuses to claim a paid item for free', async () => {
    const user = await registerUser(server, 'paidclaim');
    const claim = await apiCall<{ error: { code: string } }>(server, 'POST', '/shop/claim', {
      token: user.token,
      body: { itemId: 'cb_midnight' },
    });
    expect(claim.status).toBe(501);
    expect(claim.body.error.code).toBe('PAYMENTS_NOT_CONFIGURED');
  });

  it('only equips owned items', async () => {
    const user = await registerUser(server, 'equip');
    const denied = await apiCall<{ error: { code: string } }>(server, 'POST', '/shop/equip', {
      token: user.token,
      body: { itemId: 'avatar_rookie' },
    });
    expect(denied.status).toBe(403);

    await apiCall(server, 'POST', '/shop/claim', { token: user.token, body: { itemId: 'avatar_rookie' } });
    const allowed = await apiCall<{ equipped: Record<string, string | null> }>(server, 'POST', '/shop/equip', {
      token: user.token,
      body: { itemId: 'avatar_rookie' },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.body.equipped.avatar).toBe('avatar_rookie');
  });
});

describe('matchmaking boundary', () => {
  it('reports not implemented rather than faking a queue', async () => {
    const user = await registerUser(server, 'mm');
    const result = await apiCall<{ error: { code: string } }>(server, 'POST', '/matchmaking/queue', {
      token: user.token,
    });
    expect(result.status).toBe(501);
    expect(result.body.error.code).toBe('NOT_IMPLEMENTED');
  });
});

describe('request hygiene', () => {
  it('rejects malformed JSON', async () => {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(response.status).toBe(400);
  });

  it('rejects oversized bodies', async () => {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'a'.repeat(30000), password: 'x' }),
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('rejects cross-origin state changes', async () => {
    const response = await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ username: 'a', password: 'b' }),
    });
    expect(response.status).toBe(403);
  });

  it('sets defensive headers and no-store on API responses', async () => {
    const response = await fetch(`${server.baseUrl}/api/config`);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-permitted-cross-domain-policies')).toBe('none');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-powered-by')).toBeNull();
  });
});

describe('asynchronous scrypt password hashing', () => {
  it('verifies correct passwords, rejects wrong passwords, and remains backward compatible with stored hashes', async () => {
    const hash = await hashPassword('CorrectHorseBatteryStaple!');
    expect(hash.startsWith('scrypt$32768$8$1$')).toBe(true);
    expect(needsRehash(hash)).toBe(false);
    expect(await verifyPassword('CorrectHorseBatteryStaple!', hash)).toBe(true);
    expect(await verifyPassword('WrongHorseBatteryStaple!', hash)).toBe(false);
    expect(await verifyPassword('CorrectHorseBatteryStaple!', DUMMY_PASSWORD_HASH)).toBe(false);

    // Verify backward compatibility and needsRehash detection for legacy N=16384 hashes
    const legacyDummy = DUMMY_PASSWORD_HASH.replace('scrypt$32768$', 'scrypt$16384$');
    expect(needsRehash(legacyDummy)).toBe(true);
  });

  it('safely returns false on corrupted or malformed stored hashes without throwing', async () => {
    const malformed = [
      '',
      'bcrypt$12$abc',
      'scrypt$16384$8$1$onlyfive',
      'scrypt$0$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
      'scrypt$15000$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', // N not power of 2
      'scrypt$1073741824$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', // absurd N
      'scrypt$16384$8$1$$',
    ];
    for (const candidate of malformed) {
      await expect(verifyPassword('ValidPassword123', candidate)).resolves.toBe(false);
    }
    await expect(hashPassword('short')).rejects.toThrow(/short/i);
    await expect(hashPassword('a'.repeat(2000))).rejects.toThrow(/long/i);
  });

  it('keeps the Node.js event loop responsive during concurrent password hashing', async () => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 5);
    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => hashPassword(`ConcurrentPass_${i}_98765`)),
      );
      expect(results).toHaveLength(6);
      // Because scrypt runs asynchronously on libuv worker threads, timers fire while hashing is in flight
      expect(ticks).toBeGreaterThanOrEqual(1);
    } finally {
      clearInterval(timer);
    }
  });
});

describe('bounded RateLimiter and proxy configuration', () => {
  it('enforces maxKeys cap under a flood of unique keys and evicts expired/LRU entries', () => {
    const limiter = new RateLimiter({ windowMs: 10_000, max: 2, maxKeys: 50 });
    try {
      const t0 = 1_000_000;
      expect(limiter.hit('active-ip', t0)).toBe(true);
      expect(limiter.hit('active-ip', t0 + 10)).toBe(true);
      expect(limiter.hit('active-ip', t0 + 20)).toBe(false); // 3rd hit exceeds max=2

      // Flood with 200 unique spoofed keys while refreshing active-ip periodically
      for (let i = 0; i < 200; i += 1) {
        limiter.hit(`spoof-${i}`, t0 + 100 + i);
        if (i % 20 === 0) {
          expect(limiter.hit('active-ip', t0 + 100 + i)).toBe(false);
        }
        expect(limiter.size()).toBeLessThanOrEqual(50);
      }
      expect(limiter.size()).toBe(50);
      // active-ip was kept warm in LRU order, so it remains rate-limited
      expect(limiter.hit('active-ip', t0 + 500)).toBe(false);

      // Advance time past windowMs; expired entries are swept on next hit or sweep()
      limiter.sweep(t0 + 20_000);
      expect(limiter.size()).toBe(0);
      expect(limiter.hit('active-ip', t0 + 20_000)).toBe(true);
    } finally {
      limiter.dispose();
    }
  });

  it('parses TRUST_PROXY configuration across development and production environments', () => {
    const devCfg = loadConfig({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/cardarena' });
    expect(devCfg.trustProxy).toBe(false);
    const prodCfg = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:StrongProdPass_2026!@127.0.0.1:5432/cardarena',
    });
    expect(prodCfg.trustProxy).toBe(1);
    const customCfg = loadConfig({
      NODE_ENV: 'production',
      TRUST_PROXY: '2',
      DATABASE_URL: 'postgresql://u:StrongProdPass_2026!@127.0.0.1:5432/cardarena',
    });
    expect(customCfg.trustProxy).toBe(2);
  });

  it('resolves relative MIGRATIONS_DIR and WEB_DIST_DIR against REPO_ROOT even when started from apps/server and fails with a clear diagnostic when migrationsDir is missing', async () => {
    const serverWorkspaceCwd = path.join(REPO_ROOT, 'apps', 'server');
    expect(
      resolveRepoPath('./infra/migrations', path.join('infra', 'migrations'), REPO_ROOT, serverWorkspaceCwd),
    ).toBe(path.join(REPO_ROOT, 'infra', 'migrations'));
    expect(
      resolveRepoPath('./apps/web/dist', path.join('apps', 'web', 'dist'), REPO_ROOT, serverWorkspaceCwd),
    ).toBe(path.join(REPO_ROOT, 'apps', 'web', 'dist'));

    const cfg = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/cardarena',
      MIGRATIONS_DIR: './infra/migrations',
      WEB_DIST_DIR: './apps/web/dist',
    });
    expect(cfg.migrationsDir).toBe(path.join(REPO_ROOT, 'infra', 'migrations'));
    expect(cfg.webDistDir).toBe(path.join(REPO_ROOT, 'apps', 'web', 'dist'));

    await expect(
      migrate(server.runtime.db, path.join(REPO_ROOT, 'apps', 'server', 'infra', 'migrations')),
    ).rejects.toThrow(/Migrations directory not found/i);
  });
});


