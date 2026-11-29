import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/db.js';
import { AuthService } from '../src/features/auth/auth-service.js';
import { hashPassword } from '../src/features/auth/password.js';

const loginInput = { username: 'tester', password: 'StrongPass123!' };

function authDb(passwordHash: string, status: 'active' | 'suspended'): Db {
  const row = {
    id: 'user-1',
    username: 'tester',
    display_name: 'Test User',
    password_hash: passwordHash,
    avatar_id: null,
    frame_id: null,
    coin_balance: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    deleted_at: null,
    role: 'player' as const,
    status,
  };
  return {
    one: vi.fn(async () => row),
    query: vi.fn(async () => ({ rows: [], rowCount: 1 })),
  } as unknown as Db;
}

describe('AuthService support contact', () => {
  it('returns the optional contact only in the suspended-account error details', async () => {
    const passwordHash = await hashPassword(loginInput.password);
    const suspendedAuth = new AuthService(authDb(passwordHash, 'suspended'), 7, 'help@example.test');
    const activeAuth = new AuthService(authDb(passwordHash, 'active'), 7, 'help@example.test');

    try {
      await expect(suspendedAuth.login(loginInput)).rejects.toMatchObject({
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        details: { supportContact: 'help@example.test' },
      });

      const activeResult = await activeAuth.login(loginInput);
      expect(activeResult).not.toHaveProperty('supportContact');
      expect(activeResult.user).not.toHaveProperty('supportContact');
    } finally {
      suspendedAuth.dispose();
      activeAuth.dispose();
    }
  });
});
