import { describe, expect, it, vi } from 'vitest';
import type { Db, SqlExecutor } from '../src/db.js';
import { AdminUserService } from '../src/features/admin/admin-user-service.js';

const userRow = {
  id: 'user-2',
  username: 'player_two',
  display_name: 'Player Two',
  role: 'player' as const,
  status: 'active' as const,
  created_at: '2026-01-01T00:00:00.000Z',
  last_seen_at: '2026-01-02T00:00:00.000Z',
  match_count: 7,
};

function fakeDb(options: { role?: 'player' | 'admin'; status?: 'active' | 'suspended' } = {}) {
  const calls: { sql: string; params?: readonly unknown[] }[] = [];
  const selected = {
    id: 'user-2',
    role: options.role ?? 'player',
    status: options.status ?? 'active',
    deleted_at: null,
  };
  const executor = {
    query: vi.fn(async (sql: string, params?: readonly unknown[]) => {
      calls.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }),
    one: vi.fn(async (sql: string, params?: readonly unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes('COUNT(*)::int AS total')) return { total: 1 };
      if (sql.includes('FOR UPDATE')) return selected;
      if (sql.includes('UPDATE users')) {
        return { ...userRow, status: params?.[0] ?? 'active' };
      }
      if (sql.includes('SELECT u.id')) return userRow;
      return undefined;
    }),
    many: vi.fn(async (sql: string, params?: readonly unknown[]) => {
      calls.push({ sql, params });
      return [userRow];
    }),
    exec: vi.fn(async () => undefined),
  } as unknown as SqlExecutor;
  const db = {
    ...executor,
    pool: {} as Db['pool'],
    schema: undefined,
    tx: async <T>(fn: (tx: SqlExecutor) => Promise<T>) => fn(executor),
    healthcheck: async () => true,
    close: async () => undefined,
  } as Db;
  return { db, calls, executor };
}

describe('AdminUserService', () => {
  it('returns a paged, sanitized account list with server-side search filters', async () => {
    const { db, calls } = fakeDb();
    const result = await new AdminUserService(db).listUsers({
      query: 'player',
      status: 'active',
      limit: 25,
      offset: 0,
    });

    expect(result.total).toBe(1);
    expect(result.users).toEqual([
      {
        id: 'user-2',
        username: 'player_two',
        displayName: 'Player Two',
        role: 'player',
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastSeenAt: '2026-01-02T00:00:00.000Z',
        matchCount: 7,
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('password_hash');
    expect(calls[0]?.params).toEqual(['active', 'player', '%player%']);
  });

  it('escapes LIKE wildcards and escape characters in literal account searches', async () => {
    const { db, calls } = fakeDb();
    const query = 'a%_\\b';
    const expectedPattern = '%a\\%\\_\\\\b%';
    await new AdminUserService(db).listUsers({ query });

    expect(calls[0]?.params).toEqual([null, query, expectedPattern]);
    expect(calls[1]?.params).toEqual([null, query, expectedPattern, 25, 0]);
  });

  it('records a reason and revokes sessions when suspending an account', async () => {
    const { db, calls } = fakeDb();
    const updated = await new AdminUserService(db).setUserStatus(
      'admin-1',
      'user-2',
      'suspended',
      'Repeated abuse reports',
    );

    expect(updated.status).toBe('suspended');
    expect(calls.some((call) => call.sql.includes('UPDATE sessions SET revoked_at'))).toBe(true);
    const audit = calls.find((call) => call.sql.includes('INSERT INTO admin_actions'));
    expect(audit?.params?.[1]).toBe('admin-1');
    expect(audit?.params?.[3]).toBe('suspend_user');
    expect(audit?.params?.[4]).toBe('Repeated abuse reports');
  });

  it('prevents self-suspension and modifications to administrator accounts', async () => {
    const normalDb = fakeDb();
    await expect(
      new AdminUserService(normalDb.db).setUserStatus('user-2', 'user-2', 'suspended', 'self action'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const adminDb = fakeDb({ role: 'admin' });
    await expect(
      new AdminUserService(adminDb.db).setUserStatus('admin-1', 'user-2', 'suspended', 'reason'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(adminDb.calls.some((call) => call.sql.includes('UPDATE users'))).toBe(false);
  });
});
