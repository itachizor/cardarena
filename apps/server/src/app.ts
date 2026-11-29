import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import { JoinRoomSchema, ReadySchema } from '@cardarena/protocol';
import type { AuthService } from './features/auth/auth-service.js';
import { requireAuth } from './features/auth/auth-service.js';
import { createAuthRouter } from './features/auth/routes.js';
import { createAdminRouter } from './features/admin/routes.js';
import type { AdminUserService } from './features/admin/admin-user-service.js';
import type { ServerConfig } from './config.js';
import type { Db } from './db.js';
import { AppError, asyncHandler, errorHandler, notFoundHandler } from './errors.js';
import { log } from './logger.js';
import type { RoomService } from './rooms.js';
import { registeredMeta, tryGetGame } from '@cardarena/games';
import {
  addFriendByUsername,
  friendsForUser,
  historyForUser,
  invitationsForUser,
  leaderboard,
  removeFriend,
  sendRoomInvitation,
} from './stats.js';
import { RateLimiter } from './rateLimit.js';
import type { ShopService } from './purchases.js';

export interface AppDeps {
  config: ServerConfig;
  db: Db;
  auth: AuthService;
  rooms: RoomService;
  shop: ShopService;
  adminUsers: AdminUserService;
}

function sameHost(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function createApp(deps: AppDeps): Express {
  const { config, db, auth, rooms, shop, adminUsers } = deps;
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy);

  const roomCreateLimiter = new RateLimiter({
    windowMs: 60_000,
    max: config.rateLimits.roomCreatesPerMinute,
  });
  const inviteLimiter = new RateLimiter({
    windowMs: 60_000,
    max: config.rateLimits.invitesPerMinute ?? 10,
  });
  const friendRequestLimiter = new RateLimiter({
    windowMs: 60_000,
    max: config.rateLimits.friendRequestsPerMinute ?? 20,
  });
  const publicApiLimiter = new RateLimiter({
    windowMs: 60_000,
    max: config.rateLimits.publicApiPerMinute ?? 120,
  });

  const connectSrcParts = ["'self'"];
  for (const origin of config.allowedOrigins) {
    if (!connectSrcParts.includes(origin)) connectSrcParts.push(origin);
    const wsOrigin = origin.replace(/^http/, 'ws');
    if (!connectSrcParts.includes(wsOrigin)) connectSrcParts.push(wsOrigin);
  }
  const cspHeaderValue = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src ${connectSrcParts.join(' ')}; object-src 'none'; base-uri 'self'; form-action 'self'`;

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Content-Security-Policy', cspHeaderValue);
    if (config.nodeEnv === 'production' && (req.secure || req.header('x-forwarded-proto') === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '16kb' }));

  // Reject cross-site state-changing requests from browsers.
  app.use((req, _res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.header('origin');
    if (!origin) return next();
    const allowed = config.allowedOrigins.length
      ? config.allowedOrigins.includes(origin)
      : sameHost(origin, req.header('host'));
    if (!allowed) {
      log.warn('http.origin_rejected', { origin, path: req.path });
      return next(new AppError(403, 'FORBIDDEN', 'Origin not allowed'));
    }
    return next();
  });

  app.use(auth.bearerMiddleware());

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const ok = await db.healthcheck();
      res.status(ok ? 200 : 503).json({
        status: ok ? 'ok' : 'degraded',
        database: 'postgresql',
        time: new Date().toISOString(),
      });
    }),
  );

  app.get('/api/config', (_req, res) => {
    res.json({
      version: '2.2.0',
      paymentsEnabled: config.paymentsEnabled,
      matchmakingEnabled: config.matchmakingEnabled,
      adsEnabled: config.adsEnabled,
      enabledGames: config.enabledGames,
      storeProvider: null,
      wsPath: '/ws',
    });
  });

  /* ------------------------------------------------------ auth & accounts */

  app.use('/api', createAuthRouter({ config, db, auth, rooms, shop }));
  app.use('/api/admin', createAdminRouter({ users: adminUsers, auth }));

  app.get(
    '/api/matches',
    requireAuth,
    asyncHandler(async (req, res) => {
      const limitRaw = Number.parseInt(String(req.query.limit ?? '20'), 10);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 50) : 20;
      res.json({ matches: await historyForUser(db, req.auth!.user.id, limit) });
    }),
  );

  app.get(
    '/api/matches/:matchId/verify',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.matchId ?? '').trim();
      if (!matchId || matchId.length > 128) {
        throw AppError.badRequest('VALIDATION', 'Invalid matchId');
      }
      const verification = await rooms.verifyMatchDeal(matchId, req.auth!.user.id);
      res.json({ verification });
    }),
  );

  /* ------------------------------------------------------------------ rooms */

  app.post(
    '/api/rooms',
    requireAuth,
    (req, _res, next) => {
      if (!roomCreateLimiter.hit(`room:${req.auth!.user.id}`)) {
        next(AppError.tooMany('You are creating rooms too quickly'));
        return;
      }
      next();
    },
    asyncHandler(async (req, res) => {
      const gameType =
        typeof (req.body as { gameType?: unknown })?.gameType === 'string'
          ? (req.body as { gameType: string }).gameType
          : undefined;
      const room = await rooms.createRoom(req.auth!.user, { gameType });
      res.status(201).json({ room: rooms.roomState(room) });
    }),
  );

  app.get('/api/rooms/mine', requireAuth, (req, res) => {
    res.json({ rooms: rooms.activeRoomsForUser(req.auth!.user.id) });
  });

  app.post(
    '/api/rooms/join',
    requireAuth,
    asyncHandler(async (req, res) => {
      rooms.checkRoomJoinRateLimit(req.auth!.user.id, req.ip ?? 'unknown');
      const parsed = JoinRoomSchema.safeParse(req.body);
      if (!parsed.success) throw AppError.badRequest('VALIDATION', 'Enter a valid six-character room code');
      const room = await rooms.joinRoom(parsed.data.code, req.auth!.user);
      res.json({ room: rooms.roomState(room) });
    }),
  );

  app.get('/api/rooms/:code', requireAuth, (req, res) => {
    const room = rooms.getRoom(String(req.params.code));
    if (!room) throw AppError.notFound('No room with that code');
    const seated = room.seats.some((seat) => seat?.userId === req.auth!.user.id);
    if (!seated) throw AppError.forbidden('You do not hold a seat in this room');
    res.json({ room: rooms.roomState(room) });
  });

  app.post(
    '/api/rooms/:code/leave',
    requireAuth,
    asyncHandler(async (req, res) => {
      const room = rooms.getRoom(String(req.params.code));
      if (!room) throw AppError.notFound('No room with that code');
      const seated = room.seats.some((seat) => seat?.userId === req.auth!.user.id);
      if (!seated) throw new AppError(403, 'NOT_IN_ROOM', 'You do not hold a seat in this room');
      await rooms.leaveRoom(req.auth!.user.id);
      res.status(204).end();
    }),
  );

  app.post('/api/rooms/:code/ready', requireAuth, (req, res) => {
    const parsed = ReadySchema.safeParse(req.body);
    if (!parsed.success) throw AppError.badRequest('VALIDATION', 'Invalid ready payload');
    const room = rooms.getRoom(String(req.params.code));
    if (!room) throw AppError.notFound('No room with that code');
    const seated = room.seats.some((seat) => seat?.userId === req.auth!.user.id);
    if (!seated) throw AppError.forbidden('You do not hold a seat in this room');
    const updated = rooms.setReady(req.auth!.user.id, parsed.data.ready);
    res.json({ room: rooms.roomState(updated) });
  });

  /* --------------------------------------------------- games & leaderboard */

  app.get('/api/games', (req, res) => {
    const pubKey = `pubGames:${req.ip ?? 'unknown'}`;
    if (!publicApiLimiter.hit(pubKey)) {
      throw AppError.tooMany(
        'Too many requests; please wait a moment',
        publicApiLimiter.retryAfterSeconds(pubKey),
      );
    }
    const enabledSet = new Set<string>(config.enabledGames);
    res.json({ games: registeredMeta().filter((meta) => enabledSet.has(meta.id)) });
  });

  app.get(
    '/api/leaderboard',
    asyncHandler(async (req, res) => {
      const pubKey = `pubLb:${req.ip ?? 'unknown'}`;
      if (!publicApiLimiter.hit(pubKey)) {
        throw AppError.tooMany(
          'Too many leaderboard requests; please wait a moment',
          publicApiLimiter.retryAfterSeconds(pubKey),
        );
      }
      const rawGame = typeof req.query.game === 'string' ? req.query.game.trim() : undefined;
      if (rawGame && rawGame !== 'all' && !tryGetGame(rawGame)) {
        throw AppError.badRequest('VALIDATION', `Unknown game filter "${rawGame}"`);
      }
      res.json({ entries: await leaderboard(db, rawGame, 25) });
    }),
  );

  /* --------------------------------------------------- friends & invites */

  app.get(
    '/api/friends',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.auth!.user.id;
      const [friends, invitations] = await Promise.all([
        friendsForUser(db, userId),
        invitationsForUser(db, userId, config.invitationTtlMinutes),
      ]);
      res.json({
        friends,
        invitations,
      });
    }),
  );

  app.post(
    '/api/friends',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userKey = `friendReqUser:${req.auth!.user.id}`;
      const ipKey = `friendReqIp:${req.ip ?? 'unknown'}`;
      if (!friendRequestLimiter.hit(userKey) || !friendRequestLimiter.hit(ipKey)) {
        const retryAfter = Math.max(
          friendRequestLimiter.retryAfterSeconds(userKey),
          friendRequestLimiter.retryAfterSeconds(ipKey),
        );
        throw AppError.tooMany('Too many friend requests; please wait a moment', retryAfter);
      }
      const username = String((req.body as { username?: unknown })?.username ?? '');
      const friend = await addFriendByUsername(db, req.auth!.user.id, username);
      res.status(201).json({ friend });
    }),
  );

  app.delete(
    '/api/friends/:friendId',
    requireAuth,
    asyncHandler(async (req, res) => {
      await removeFriend(db, req.auth!.user.id, String(req.params.friendId));
      res.status(204).end();
    }),
  );

  app.post(
    '/api/friends/invite',
    requireAuth,
    asyncHandler(async (req, res) => {
      const inviteKey = `invite:${req.auth!.user.id}`;
      if (!inviteLimiter.hit(inviteKey)) {
        throw AppError.tooMany(
          'You are sending invitations too quickly',
          inviteLimiter.retryAfterSeconds(inviteKey),
        );
      }
      const body = req.body as { toUserId?: unknown; roomCode?: unknown; game?: unknown };
      if (typeof body?.toUserId !== 'string' || typeof body?.roomCode !== 'string') {
        throw AppError.badRequest('VALIDATION', 'toUserId and roomCode are required');
      }
      const code = body.roomCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) {
        throw AppError.badRequest('VALIDATION', 'Room code must be 6 alphanumeric characters');
      }
      if (req.auth!.user.id === body.toUserId) {
        throw AppError.badRequest('VALIDATION', 'You cannot invite yourself');
      }
      const room = rooms.getRoom(code);
      if (!room) {
        throw new AppError(404, 'ROOM_NOT_FOUND', 'No room with that code');
      }
      const inviterSeated = room.seats.some((seat) => seat?.userId === req.auth!.user.id);
      if (!inviterSeated) {
        throw AppError.forbidden('You do not hold a seat in this room');
      }
      if (room.status !== 'waiting' && room.status !== 'ready') {
        throw AppError.conflict('ALREADY_STARTED', 'That match has already started');
      }
      const def = tryGetGame(room.gameType);
      const maxPlayers = def?.meta.maxPlayers ?? 4;
      const occupiedCount = room.seats.filter(Boolean).length;
      if (occupiedCount >= maxPlayers) {
        throw new AppError(409, 'ROOM_FULL', 'That room is full');
      }
      if (room.seats.some((seat) => seat?.userId === body.toUserId)) {
        throw AppError.conflict('ALREADY_STARTED', 'Player is already seated in this room');
      }
      if (typeof body.game === 'string' && body.game.trim() && body.game !== room.gameType) {
        throw AppError.badRequest('VALIDATION', `Room ${code} is for ${room.gameType}, not ${body.game}`);
      }
      const invitation = await sendRoomInvitation(
        db,
        req.auth!.user.id,
        body.toUserId,
        code,
        room.gameType,
        {
          ttlMinutes: config.invitationTtlMinutes,
          maxPendingPerUser: config.maxPendingInvitesPerUser,
        },
      );
      res.status(201).json({ invitation });
    }),
  );

  app.post(
    '/api/shop/restore',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await shop.restore(req.auth!.user));
    }),
  );

  /* ------------------------------------------------------------------- shop */

  app.get(
    '/api/shop/catalog',
    asyncHandler(async (req, res) => {
      res.json({ items: await shop.catalog(req.auth?.user.id) });
    }),
  );

  app.get(
    '/api/shop/inventory',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json(await shop.inventory(req.auth!.user));
    }),
  );

  app.post(
    '/api/shop/claim',
    requireAuth,
    asyncHandler(async (req, res) => {
      const itemId = (req.body as { itemId?: unknown })?.itemId;
      if (typeof itemId !== 'string') throw AppError.badRequest('VALIDATION', 'itemId is required');
      const result = await shop.claim(req.auth!.user, itemId);
      res.status(result.alreadyOwned ? 200 : 201).json(result);
    }),
  );

  app.post(
    '/api/shop/equip',
    requireAuth,
    asyncHandler(async (req, res) => {
      const equipped = await shop.equip(req.auth!.user, req.body);
      res.json({ equipped });
    }),
  );

  app.get(
    '/api/shop/purchases',
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ purchases: await shop.purchases(req.auth!.user.id) });
    }),
  );

  app.post(
    '/api/shop/purchase',
    requireAuth,
    asyncHandler(async (req, res) => {
      // Always throws 501 PAYMENTS_NOT_CONFIGURED in this build.
      shop.purchase(req.auth!.user, req.body);
      res.status(501).json({ error: { code: 'PAYMENTS_NOT_CONFIGURED', message: 'Not configured' } });
    }),
  );

  /* ------------------------------------------------------------ matchmaking */

  app.all('/api/matchmaking/*', requireAuth, (_req, _res) => {
    // Public matchmaking is not implemented. No fake queues or bot opponents.
    throw new AppError(501, 'NOT_IMPLEMENTED', 'Public matchmaking is not available on this server');
  });

  /* --------------------------------------------------------------- static UI */

  const indexFile = path.join(config.webDistDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    app.use(
      '/assets',
      express.static(path.join(config.webDistDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
        fallthrough: true,
      }),
    );
    app.use(express.static(config.webDistDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|ws).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(indexFile);
    });
  }

  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}
