import { randomUUID } from 'node:crypto';
import type { AdminUserStatus } from '@cardarena/protocol';
import type { Db, SqlExecutor } from '../../db.js';
import { AppError } from '../../errors.js';
import type { UserRole, UserStatus } from '../auth/auth-service.js';

export interface AdminUserSummary {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  lastSeenAt: string | null;
  matchCount: number;
}

interface AdminUserRow {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  status: UserStatus;
  created_at: string;
  last_seen_at: string | null;
  match_count: number;
}

interface LockedUserRow {
  id: string;
  role: UserRole;
  status: UserStatus;
  deleted_at: string | null;
}

export interface AdminUserListOptions {
  query?: string;
  status?: 'all' | AdminUserStatus;
  limit?: number;
  offset?: number;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function toAdminUser(row: AdminUserRow): AdminUserSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    matchCount: Number(row.match_count) || 0,
  };
}

export class AdminUserService {
  constructor(private readonly db: Db) {}

  async listUsers(options: AdminUserListOptions = {}): Promise<{
    users: AdminUserSummary[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const query = (options.query ?? '').trim();
    if (query.length > 80) throw AppError.badRequest('VALIDATION', 'Search text is too long');
    const status = options.status ?? 'all';
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 25), 1), 100);
    const offset = Math.min(Math.max(Math.trunc(options.offset ?? 0), 0), 1_000_000);
    const pattern = `%${escapeLikePattern(query)}%`;
    const statusParam = status === 'all' ? null : status;

    const [countRow, rows] = await Promise.all([
      this.db.one<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM users u
         WHERE u.deleted_at IS NULL
           AND ($1::text IS NULL OR u.status = $1)
           AND ($2 = '' OR u.username ILIKE $3 OR u.display_name ILIKE $3)`,
        [statusParam, query, pattern],
      ),
      this.db.many<AdminUserRow>(
        `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at,
                (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at,
                (SELECT COUNT(*)::int FROM match_participants mp WHERE mp.user_id = u.id) AS match_count
         FROM users u
         WHERE u.deleted_at IS NULL
           AND ($1::text IS NULL OR u.status = $1)
           AND ($2 = '' OR u.username ILIKE $3 OR u.display_name ILIKE $3)
         ORDER BY u.created_at DESC, u.id ASC
         LIMIT $4 OFFSET $5`,
        [statusParam, query, pattern, limit, offset],
      ),
    ]);

    return {
      users: rows.map(toAdminUser),
      total: Number(countRow?.total) || 0,
      limit,
      offset,
    };
  }

  async setUserStatus(
    actorId: string,
    targetId: string,
    status: AdminUserStatus,
    reason: string,
  ): Promise<AdminUserSummary> {
    if (actorId === targetId) {
      throw AppError.forbidden('Administrators cannot suspend their own account');
    }
    const cleanReason = reason.trim();
    if (cleanReason.length < 3 || cleanReason.length > 500) {
      throw AppError.badRequest('VALIDATION', 'A reason between 3 and 500 characters is required');
    }

    const result = await this.db.tx(async (tx) => {
      const user = await tx.one<LockedUserRow>(
        `SELECT id, role, status, deleted_at
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [targetId],
      );
      if (!user || user.deleted_at) throw AppError.notFound('User not found');
      if (user.role === 'admin') {
        throw AppError.forbidden('Administrator accounts cannot be changed from user management');
      }
      if (user.status === status) {
        const unchanged = await this.loadSummary(tx, targetId);
        if (!unchanged) throw AppError.notFound('User not found');
        return unchanged;
      }

      const updated = await tx.one<AdminUserRow>(
        `UPDATE users
         SET status = $1
         WHERE id = $2 AND deleted_at IS NULL
         RETURNING id, username, display_name, role, status, created_at,
                   (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = users.id) AS last_seen_at,
                   (SELECT COUNT(*)::int FROM match_participants mp WHERE mp.user_id = users.id) AS match_count`,
        [status, targetId],
      );
      if (!updated) throw AppError.notFound('User not found');

      const now = new Date().toISOString();
      await tx.query(
        `INSERT INTO admin_actions (id, actor_user_id, target_user_id, action, reason, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), actorId, targetId, status === 'suspended' ? 'suspend_user' : 'activate_user', cleanReason, now],
      );
      if (status === 'suspended') {
        await tx.query(
          `UPDATE sessions SET revoked_at = $1
           WHERE user_id = $2 AND revoked_at IS NULL`,
          [now, targetId],
        );
      }
      return toAdminUser(updated);
    });

    return result;
  }

  private async loadSummary(executor: SqlExecutor, userId: string): Promise<AdminUserSummary | null> {
    const row = await executor.one<AdminUserRow>(
      `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at,
              (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at,
              (SELECT COUNT(*)::int FROM match_participants mp WHERE mp.user_id = u.id) AS match_count
       FROM users u
       WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [userId],
    );
    return row ? toAdminUser(row) : null;
  }
}
