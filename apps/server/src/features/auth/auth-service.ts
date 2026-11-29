import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  ChangePasswordSchema,
  DeleteAccountSchema,
  LoginSchema,
  RegisterSchema,
  UpdateProfileSchema,
} from '@cardarena/protocol';
import type { Db, SqlExecutor } from '../../db.js';
import { AppError } from '../../errors.js';
import { log } from '../../logger.js';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  needsRehash,
  validatePasswordStrength,
  verifyPassword,
} from './password.js';

export type UserRole = 'player' | 'admin';
export type UserStatus = 'active' | 'suspended';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
  avatarId: string | null;
  frameId: string | null;
  coinBalance: number;
  role: UserRole;
  status: UserStatus;
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  avatar_id: string | null;
  frame_id: string | null;
  coin_balance: number;
  created_at: string;
  deleted_at?: string | null;
  role: UserRole;
  status: UserStatus;
}

export interface SessionRevocationEvent {
  sessionId?: string;
  userId?: string;
  exceptSessionId?: string;
}

const LAST_SEEN_THROTTLE_MS = 5 * 60_000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: { user: AuthUser; sessionId: string };
    }
  }
}

export interface SessionResult {
  token: string;
  user: AuthUser;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    avatarId: row.avatar_id,
    frameId: row.frame_id,
    coinBalance: Number(row.coin_balance) || 0,
    role: row.role,
    status: row.status,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

export class AuthService {
  private revocationListeners = new Set<(event: SessionRevocationEvent) => void>();
  private lastSeenWriteAt = new Map<string, number>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Db,
    private readonly sessionTtlDays: number,
    private readonly supportContact = '',
  ) {
    this.cleanupTimer = setInterval(() => {
      this.cleanupSessions().catch((error) => {
        log.warn('auth.session_cleanup_failed', { message: (error as Error).message });
      });
    }, 15 * 60_000);
    this.cleanupTimer.unref?.();
  }

  onSessionRevoked(listener: (event: SessionRevocationEvent) => void): () => void {
    this.revocationListeners.add(listener);
    return () => this.revocationListeners.delete(listener);
  }

  private notifySessionRevoked(event: SessionRevocationEvent): void {
    for (const listener of [...this.revocationListeners]) {
      try {
        listener(event);
      } catch (error) {
        log.warn('auth.revocation_listener_error', { message: (error as Error).message });
      }
    }
  }

  dispose(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    this.revocationListeners.clear();
    this.lastSeenWriteAt.clear();
  }

  async register(
    input: unknown,
    meta: { userAgent?: string } = {},
  ): Promise<SessionResult> {
    const parsed = RegisterSchema.safeParse(input);
    if (!parsed.success) {
      throw AppError.badRequest('VALIDATION', 'Invalid registration details', parsed.error.flatten());
    }
    const { username, password, displayName } = parsed.data;
    const strength = validatePasswordStrength(password, username);
    if (!strength.valid) {
      throw AppError.badRequest('VALIDATION', strength.reason ?? 'Password is too weak');
    }
    const existing = await this.db.one<{ id: string }>(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1)',
      [username],
    );
    if (existing) throw new AppError(409, 'USERNAME_TAKEN', 'That username is already taken');

    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();
    const userId = randomUUID();

    let row: UserRow;
    let token: string;
    try {
      const created = await this.db.tx(async (tx) => {
        const inserted = await tx.one<UserRow>(
          `INSERT INTO users (id, username, display_name, password_hash, created_at)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [userId, username, displayName, passwordHash, now],
        );

        // Grant only the default equipped cosmetics (free card back + table theme).
        // Other free items are claimed explicitly, so claiming stays observable.
        const starters = await tx.many<{ id: string; category: string }>(
          `SELECT id, category FROM cosmetics_catalog
           WHERE id IN ('cb_classic_teal', 'theme_classic') AND enabled = TRUE`,
        );
        for (const item of starters) {
          await tx.query(
            `INSERT INTO cosmetic_ownership (user_id, item_id, source, acquired_at)
             VALUES ($1, $2, 'starter', $3)
             ON CONFLICT (user_id, item_id) DO NOTHING`,
            [userId, item.id, now],
          );
        }

        const cardBack = starters.find((item) => item.category === 'cardBack')?.id ?? null;
        const tableTheme = starters.find((item) => item.category === 'tableTheme')?.id ?? null;
        await tx.query(
          `INSERT INTO player_equipment (user_id, card_back_id, table_theme_id, updated_at)
           VALUES ($1, $2, $3, $4)`,
          [userId, cardBack, tableTheme, now],
        );

        const sessionToken = await this.issueSession(userId, meta.userAgent, tx);
        return { userRow: inserted!, sessionToken };
      });
      row = created.userRow;
      token = created.sessionToken;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(409, 'USERNAME_TAKEN', 'That username is already taken');
      }
      throw error;
    }

    log.info('auth.registered', { userId });
    return { token, user: toAuthUser(row) };
  }

  async login(input: unknown, meta: { userAgent?: string } = {}): Promise<SessionResult> {
    const parsed = LoginSchema.safeParse(input);
    if (!parsed.success) throw AppError.badRequest('VALIDATION', 'Invalid login details');
    const { username, password } = parsed.data;
    const row = await this.db.one<UserRow>(
      'SELECT * FROM users WHERE LOWER(username) = LOWER($1)',
      [username],
    );
    // Always run a full 64-byte scrypt verification to keep timing uniform for unknown users.
    const valid = await verifyPassword(
      password,
      row && !row.deleted_at ? row.password_hash : DUMMY_PASSWORD_HASH,
    );
    if (!row || row.deleted_at || !valid) {
      log.warn('auth.login_failed', { usernameLength: username.length });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Username or password is incorrect');
    }
    if (row.status !== 'active') {
      throw new AppError(
        403,
        'ACCOUNT_SUSPENDED',
        'This account is suspended; contact support',
        this.supportContact ? { supportContact: this.supportContact } : undefined,
      );
    }
    if (needsRehash(row.password_hash)) {
      try {
        const upgradedHash = await hashPassword(password);
        await this.db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
          upgradedHash,
          row.id,
        ]);
        log.info('auth.password_rehashed', { userId: row.id });
      } catch (error) {
        log.warn('auth.password_rehash_failed', {
          userId: row.id,
          message: (error as Error).message,
        });
      }
    }
    const token = await this.issueSession(row.id, meta.userAgent);
    log.info('auth.login', { userId: row.id });
    return { token, user: toAuthUser(row) };
  }

  private async issueSession(
    userId: string,
    userAgent?: string,
    executor: SqlExecutor = this.db,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expires = new Date(now.getTime() + this.sessionTtlDays * 24 * 60 * 60 * 1000);
    await executor.query(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        userId,
        hashToken(token),
        now.toISOString(),
        expires.toISOString(),
        userAgent?.slice(0, 300) ?? null,
      ],
    );
    return token;
  }

  /** Resolve a bearer token to a user, rejecting expired, revoked, or deleted-account sessions. */
  async authenticate(token: string | null | undefined): Promise<{ user: AuthUser; sessionId: string } | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const row = await this.db.one<UserRow & { session_id: string; expires_at: string; revoked_at: string | null }>(
      `SELECT s.id AS session_id, s.expires_at, s.revoked_at, u.*
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1`,
      [hashToken(token)],
    );
    if (!row) return null;
    if (row.revoked_at || row.deleted_at || row.status !== 'active') return null;
    const nowMs = Date.now();
    if (new Date(row.expires_at).getTime() <= nowMs) return null;

    const lastWrite = this.lastSeenWriteAt.get(row.session_id) ?? 0;
    if (nowMs - lastWrite >= LAST_SEEN_THROTTLE_MS) {
      if (this.lastSeenWriteAt.size >= 10_000 && !this.lastSeenWriteAt.has(row.session_id)) {
        const oldest = this.lastSeenWriteAt.keys().next().value;
        if (oldest !== undefined) this.lastSeenWriteAt.delete(oldest);
      }
      this.lastSeenWriteAt.set(row.session_id, nowMs);
      await this.db.query('UPDATE sessions SET last_seen_at = $1 WHERE id = $2', [
        new Date(nowMs).toISOString(),
        row.session_id,
      ]);
    }
    return { user: toAuthUser(row), sessionId: row.session_id };
  }

  async isSessionActive(sessionId: string): Promise<boolean> {
    if (!sessionId) return false;
    const row = await this.db.one<{ id: string }>(
      `SELECT s.id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
         AND u.deleted_at IS NULL
         AND u.status = 'active'`,
      [sessionId],
    );
    return Boolean(row);
  }

  async revoke(sessionId: string): Promise<void> {
    await this.db.query('UPDATE sessions SET revoked_at = $1 WHERE id = $2', [
      new Date().toISOString(),
      sessionId,
    ]);
    this.lastSeenWriteAt.delete(sessionId);
    this.notifySessionRevoked({ sessionId });
  }

  async revokeAllForUser(userId: string, exceptSessionId?: string): Promise<void> {
    const now = new Date().toISOString();
    if (exceptSessionId) {
      await this.db.query(
        'UPDATE sessions SET revoked_at = $1 WHERE user_id = $2 AND id <> $3 AND revoked_at IS NULL',
        [now, userId, exceptSessionId],
      );
    } else {
      await this.db.query(
        'UPDATE sessions SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL',
        [now, userId],
      );
    }
    this.notifySessionRevoked({ userId, exceptSessionId });
  }

  async changePassword(userId: string, currentSessionId: string, input: unknown): Promise<void> {
    const parsed = ChangePasswordSchema.safeParse(input);
    if (!parsed.success) {
      throw AppError.badRequest('VALIDATION', 'Invalid password change request', parsed.error.flatten());
    }
    const { currentPassword, newPassword } = parsed.data;
    if (currentPassword === newPassword) {
      throw AppError.badRequest('VALIDATION', 'New password must be different from your current password');
    }
    const row = await this.db.one<UserRow>('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL', [
      userId,
    ]);
    if (!row) throw AppError.notFound('User not found');

    const strength = validatePasswordStrength(newPassword, row.username);
    if (!strength.valid) {
      throw AppError.badRequest('VALIDATION', strength.reason ?? 'Password is too weak');
    }
    const valid = await verifyPassword(currentPassword, row.password_hash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    const newHash = await hashPassword(newPassword);
    const now = new Date().toISOString();
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, userId]);
      await tx.query(
        'UPDATE sessions SET revoked_at = $1 WHERE user_id = $2 AND id <> $3 AND revoked_at IS NULL',
        [now, userId, currentSessionId],
      );
    });
    this.notifySessionRevoked({ userId, exceptSessionId: currentSessionId });
    log.info('auth.password_changed', { userId });
  }

  async deleteAccount(userId: string, input: unknown): Promise<void> {
    const parsed = DeleteAccountSchema.safeParse(input);
    if (!parsed.success) {
      throw AppError.badRequest('VALIDATION', 'Current password is required to delete account');
    }
    const { currentPassword } = parsed.data;
    const row = await this.db.one<UserRow>('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL', [
      userId,
    ]);
    if (!row) throw AppError.notFound('User not found');

    const valid = await verifyPassword(currentPassword, row.password_hash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    const now = new Date().toISOString();
    const anonymizedUsername = `deleted_${userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toLowerCase()}`;
    await this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE users
         SET username = $1,
             display_name = 'Deleted Player',
             password_hash = 'deleted$account$disabled',
             avatar_id = NULL,
             frame_id = NULL,
             coin_balance = 0,
             deleted_at = $2
         WHERE id = $3`,
        [anonymizedUsername, now, userId],
      );
      await tx.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM friendships WHERE user_id = $1 OR friend_id = $1', [userId]);
      await tx.query(
        'DELETE FROM room_invitations WHERE from_user_id = $1 OR to_user_id = $1',
        [userId],
      );
      await tx.query('DELETE FROM player_equipment WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM cosmetic_ownership WHERE user_id = $1', [userId]);
    });
    this.notifySessionRevoked({ userId });
    log.info('auth.account_deleted', { userId });
  }

  async cleanupSessions(): Promise<number> {
    const res = await this.db.query(
      `DELETE FROM sessions
       WHERE expires_at < NOW()
          OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days')`,
    );
    return res.rowCount ?? 0;
  }

  async updateProfile(userId: string, input: unknown): Promise<AuthUser> {
    const parsed = UpdateProfileSchema.safeParse(input);
    if (!parsed.success) {
      throw AppError.badRequest('VALIDATION', 'Invalid profile details', parsed.error.flatten());
    }
    const row = await this.db.one<UserRow>(
      'UPDATE users SET display_name = $1 WHERE id = $2 RETURNING *',
      [parsed.data.displayName, userId],
    );
    if (!row) throw AppError.notFound('User not found');
    return toAuthUser(row);
  }

  bearerMiddleware(): RequestHandler {
    return (req: Request, _res: Response, next: NextFunction) => {
      const header = req.header('authorization') ?? '';
      const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : null;
      if (!token) {
        next();
        return;
      }
      this.authenticate(token)
        .then((auth) => {
          if (auth) req.auth = auth;
          next();
        })
        .catch(next);
    };
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(AppError.unauthorized());
    return;
  }
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(AppError.unauthorized());
    return;
  }
  if (req.auth.user.role !== 'admin') {
    next(AppError.forbidden('Administrator access is required'));
    return;
  }
  next();
}

/** Remove secrets from a user object before it crosses the wire. */
export function publicUser(user: AuthUser): AuthUser {
  return { ...user };
}
