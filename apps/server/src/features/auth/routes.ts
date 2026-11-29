import { Router } from 'express';
import type { AuthService } from './auth-service.js';
import { requireAuth } from './auth-service.js';
import type { ServerConfig } from '../../config.js';
import type { Db } from '../../db.js';
import { AppError, asyncHandler } from '../../errors.js';
import { RateLimiter } from '../../rateLimit.js';
import type { RoomService } from '../../rooms.js';
import type { ShopService } from '../../purchases.js';
import { invalidateLeaderboardCache, statsForUser } from '../../stats.js';

export interface AuthRouteDeps {
  config: ServerConfig;
  db: Db;
  auth: AuthService;
  rooms: RoomService;
  shop: ShopService;
}

export function createAuthRouter(deps: AuthRouteDeps): Router {
  const { config, db, auth, rooms, shop } = deps;
  const router = Router();
  const loginLimiter = new RateLimiter({
    windowMs: 15 * 60_000,
    max: config.rateLimits.loginPer15Minutes,
  });
  const loginUserLimiter = new RateLimiter({
    windowMs: 15 * 60_000,
    max: config.rateLimits.loginPerUser15Minutes ?? 12,
  });
  const registerLimiter = new RateLimiter({
    windowMs: 60 * 60_000,
    max: config.rateLimits.registerPerHour,
  });

  router.post(
    '/auth/register',
    asyncHandler(async (req, res) => {
      const regKey = `register:${req.ip ?? 'unknown'}`;
      if (!registerLimiter.hit(regKey)) {
        throw AppError.tooMany(
          'Too many accounts created from this address',
          registerLimiter.retryAfterSeconds(regKey),
        );
      }
      const session = await auth.register(req.body, { userAgent: req.header('user-agent') });
      res.status(201).json(session);
    }),
  );

  router.post(
    '/auth/login',
    asyncHandler(async (req, res) => {
      const ipKey = `login:${req.ip ?? 'unknown'}`;
      if (!loginLimiter.hit(ipKey)) {
        throw AppError.tooMany(
          'Too many sign-in attempts; wait a few minutes',
          loginLimiter.retryAfterSeconds(ipKey),
        );
      }
      const rawUsername =
        typeof (req.body as { username?: unknown })?.username === 'string'
          ? (req.body as { username: string }).username.trim().toLowerCase()
          : '';
      const userKey = rawUsername ? `loginUser:${rawUsername}` : null;
      if (userKey && loginUserLimiter.remaining(userKey) <= 0) {
        throw AppError.tooMany(
          'Too many failed sign-in attempts for this account; wait a few minutes',
          loginUserLimiter.retryAfterSeconds(userKey),
        );
      }
      try {
        const session = await auth.login(req.body, { userAgent: req.header('user-agent') });
        if (userKey) loginUserLimiter.reset(userKey);
        res.json(session);
      } catch (error) {
        if (userKey && error instanceof AppError && error.code === 'INVALID_CREDENTIALS') {
          loginUserLimiter.hit(userKey);
        }
        throw error;
      }
    }),
  );

  router.post(
    '/auth/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      await auth.revoke(req.auth!.sessionId);
      res.status(204).end();
    }),
  );

  router.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.auth!.user.id;
      const [stats, cosmetics] = await Promise.all([
        statsForUser(db, userId),
        shop.equippedItems(userId),
      ]);
      res.json({ user: req.auth!.user, stats, cosmetics });
    }),
  );

  router.patch(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const user = await auth.updateProfile(req.auth!.user.id, req.body);
      res.json({ user });
    }),
  );

  router.post(
    '/auth/password',
    requireAuth,
    asyncHandler(async (req, res) => {
      await auth.changePassword(req.auth!.user.id, req.auth!.sessionId, req.body);
      res.status(204).end();
    }),
  );

  router.delete(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.auth!.user.id;
      await rooms.leaveRoom(userId);
      await auth.deleteAccount(userId, req.body);
      invalidateLeaderboardCache();
      res.status(204).end();
    }),
  );

  return router;
}
