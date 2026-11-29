/**
 * Authenticated WebSocket gateway.
 *
 * - The client authenticates with its bearer token as the FIRST message; tokens
 *   never appear in URLs or access logs.
 * - Every inbound message is runtime-validated with the shared zod schema.
 * - State is projected per seat; a player never receives another player's hand.
 * - Successful mutating requests are de-duplicated per user by requestId.
 */
import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { ClientEventSchema, GenericGameViewSchema, PlayerViewSchema, RoomStateSchema, type ClientEvent } from '@cardarena/protocol';
import type { GameAction } from '@cardarena/games';
import type { AuthService, AuthUser } from './features/auth/auth-service.js';
import type { ServerConfig } from './config.js';
import { AppError } from './errors.js';
import { log } from './logger.js';
import type { RoomService } from './rooms.js';

interface ClientContext {
  user: AuthUser | null;
  sessionId: string | null;
  ip: string;
  countedUnauth: boolean;
  alive: boolean;
  replaced: boolean;
  eventWindowStart: number;
  eventCount: number;
  authTimer: NodeJS.Timeout | null;
  queue: Promise<void>;
  queuedFrames: number;
}

interface UserSeenState {
  seen: Set<string>;
  order: string[];
}

const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_QUEUED_FRAMES = 64;
const MAX_SEEN_REQUESTS = 200;
const MAX_TRACKED_SEEN_USERS = 10_000;
const MAX_TRACKED_UNAUTH_IPS = 10_000;
const EVENT_WINDOW_MS = 5_000;
const DEFAULT_AUTH_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_UNAUTH_PER_IP = 10;

export interface RealtimeDeps {
  server: HttpServer;
  auth: AuthService;
  rooms: RoomService;
  config: ServerConfig;
}

export function attachRealtime(deps: RealtimeDeps): { close: () => void } {
  const { server, auth, rooms, config } = deps;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const contexts = new WeakMap<WebSocket, ClientContext>();
  const activeSocketByUser = new Map<string, WebSocket>();
  const seenByUser = new Map<string, UserSeenState>();
  const unauthByIp = new Map<string, number>();
  const maxUnauthPerIp = config.rateLimits.wsUnauthPerIp ?? DEFAULT_MAX_UNAUTH_PER_IP;
  const authTimeoutMs = config.rateLimits.wsAuthTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;

  function clientIpFromRequest(request: { headers: Record<string, string | string[] | undefined>; socket: { remoteAddress?: string } }): string {
    if (config.trustProxy !== false) {
      const xff = request.headers['x-forwarded-for'];
      const raw = Array.isArray(xff) ? xff[0] : xff;
      if (typeof raw === 'string' && raw.trim().length > 0) {
        const forwarded = raw.split(',').map((address) => address.trim());
        const trustedHops = config.trustProxy === true ? 1 : config.trustProxy;
        return forwarded[Math.max(0, forwarded.length - trustedHops)] || request.socket.remoteAddress || 'unknown';
      }
    }
    return request.socket.remoteAddress ?? 'unknown';
  }

  function releaseUnauthSlot(context: ClientContext): void {
    if (!context.countedUnauth) return;
    context.countedUnauth = false;
    const count = unauthByIp.get(context.ip) ?? 0;
    if (count <= 1) unauthByIp.delete(context.ip);
    else unauthByIp.set(context.ip, count - 1);
  }

  function getUserSeen(userId: string): UserSeenState {
    let entry = seenByUser.get(userId);
    if (!entry) {
      if (seenByUser.size >= MAX_TRACKED_SEEN_USERS) {
        const oldestKey = seenByUser.keys().next().value;
        if (oldestKey !== undefined) seenByUser.delete(oldestKey);
      }
      entry = { seen: new Set(), order: [] };
      seenByUser.set(userId, entry);
    }
    return entry;
  }

  function hasSeenRequest(userId: string, requestId: string): boolean {
    return seenByUser.get(userId)?.seen.has(requestId) ?? false;
  }

  function markSeen(userId: string, requestId: string): void {
    const entry = getUserSeen(userId);
    if (entry.seen.has(requestId)) return;
    entry.seen.add(requestId);
    entry.order.push(requestId);
    if (entry.order.length > MAX_SEEN_REQUESTS) {
      const oldest = entry.order.shift();
      if (oldest) entry.seen.delete(oldest);
    }
  }

  function send(ws: WebSocket, message: unknown): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(message));
  }

  function sendError(ws: WebSocket, code: string, message: string, requestId?: string): void {
    send(ws, { type: 'error', payload: { code, message, requestId } });
  }

  function sendRoomState(userId: string, code: string): void {
    const ws = activeSocketByUser.get(userId);
    if (!ws) return;
    const room = rooms.getRoom(code);
    if (!room) {
      sendError(ws, 'ROOM_NOT_FOUND', 'That room is no longer available');
      return;
    }
    const roomState = rooms.roomState(room);
    const parsedRoom = RoomStateSchema.safeParse(roomState);
    if (!parsedRoom.success) {
      log.error('ws.room_state_invalid', { code, issues: parsedRoom.error.issues.length });
      return;
    }
    const view = rooms.playerView(room, userId);
    let wireView = null;
    if (view) {
      const parsedView = room.gameType === 'hokm' ? PlayerViewSchema.safeParse(view) : GenericGameViewSchema.safeParse(view);
      if (!parsedView.success) {
        log.error('ws.player_view_invalid', {
          code,
          issues: parsedView.error.issues.map((issue) => issue.path.join('.')),
        });
        sendError(ws, 'INTERNAL', 'Could not build a safe game view');
        return;
      }
      wireView = parsedView.data;
    }
    send(ws, { type: 'room.state', payload: { room: parsedRoom.data, view: wireView } });
  }

  function broadcastRoom(code: string): void {
    const room = rooms.getRoom(code);
    if (!room) return;
    for (const seat of room.seats) {
      if (seat) sendRoomState(seat.userId, code);
    }
  }

  const unsubscribe = rooms.onRoomChanged((code) => broadcastRoom(code));
  const unsubscribeRevocation = auth.onSessionRevoked(({ sessionId, userId, exceptSessionId }) => {
    for (const client of wss.clients) {
      const ctx = contexts.get(client);
      if (!ctx?.user) continue;
      const matchesSession = Boolean(sessionId && ctx.sessionId === sessionId);
      const matchesUser = Boolean(
        userId &&
          ctx.user.id === userId &&
          (!exceptSessionId || ctx.sessionId !== exceptSessionId),
      );
      if (matchesSession || matchesUser) {
        ctx.replaced = true;
        if (activeSocketByUser.get(ctx.user.id) === client) {
          activeSocketByUser.delete(ctx.user.id);
          rooms.setConnected(ctx.user.id, false);
        }
        sendError(client, 'NOT_AUTHENTICATED', 'Session has been revoked');
        client.close(4001, 'Session revoked');
      }
    }
  });

  async function handleEvent(ws: WebSocket, context: ClientContext, event: ClientEvent): Promise<void> {
    const user = context.user;
    if (!user) {
      sendError(ws, 'NOT_AUTHENTICATED', 'Authenticate before sending events', event.requestId);
      ws.close(4001, 'unauthenticated');
      return;
    }
    if (context.replaced || activeSocketByUser.get(user.id) !== ws) {
      return;
    }
    if (
      event.type !== 'auth' &&
      event.type !== 'ping' &&
      context.sessionId &&
      !(await auth.isSessionActive(context.sessionId))
    ) {
      context.replaced = true;
      if (activeSocketByUser.get(user.id) === ws) {
        activeSocketByUser.delete(user.id);
        rooms.setConnected(user.id, false);
      }
      sendError(ws, 'NOT_AUTHENTICATED', 'Session is invalid or expired', event.requestId);
      ws.close(4001, 'Session revoked');
      return;
    }

    if (ws.readyState !== WebSocket.OPEN || context.replaced || activeSocketByUser.get(user.id) !== ws) return;

    if (hasSeenRequest(user.id, event.requestId)) {
      // Idempotent retry: reply with current state instead of re-applying.
      const room = rooms.getRoomForUser(user.id);
      if (room) sendRoomState(user.id, room.code);
      else sendError(ws, 'DUPLICATE_REQUEST', 'Duplicate request ignored', event.requestId);
      return;
    }

    try {
      switch (event.type) {
        case 'auth':
          break; // handled before dispatch
        case 'ping':
          send(ws, { type: 'pong', payload: { requestId: event.requestId, serverTime: new Date().toISOString() } });
          break;
        case 'room.subscribe': {
          const room = rooms.getRoom(event.payload.code);
          const seated = room?.seats.some((seat) => seat?.userId === user.id) ?? false;
          if (!room || !seated) {
            rooms.checkRoomJoinRateLimit(user.id, context.ip);
          }
          if (!room) throw new AppError(404, 'ROOM_NOT_FOUND', 'No room with that code');
          if (!seated) throw new AppError(403, 'FORBIDDEN', 'You do not hold a seat in this room');
          rooms.setConnected(user.id, true);
          sendRoomState(user.id, room.code);
          break;
        }
        case 'room.ready': {
          rooms.setReady(user.id, event.payload.ready);
          markSeen(user.id, event.requestId);
          break;
        }
        case 'room.start': {
          await rooms.startMatch(user.id);
          markSeen(user.id, event.requestId);
          break;
        }
        case 'room.leave': {
          const room = rooms.getRoomForUser(user.id);
          await rooms.leaveRoom(user.id);
          markSeen(user.id, event.requestId);
          if (room) sendRoomState(user.id, room.code);
          break;
        }
        case 'game.declareTrump': {
          await rooms.declareTrump(user.id, event.payload.suit, event.payload.expectedVersion);
          markSeen(user.id, event.requestId);
          break;
        }
        case 'game.playCard': {
          await rooms.playCard(user.id, event.payload.cardId, event.payload.expectedVersion);
          markSeen(user.id, event.requestId);
          break;
        }
        case 'game.nextRound': {
          await rooms.nextRound(user.id, expectedVersionFrom(event));
          markSeen(user.id, event.requestId);
          break;
        }
        case 'game.action': {
          await rooms.applyAction(user.id, event.payload.action as GameAction, event.payload.expectedVersion);
          markSeen(user.id, event.requestId);
          break;
        }
      }
    } catch (error) {
      if (error instanceof AppError) {
        if (error.status >= 500) log.error('ws.action_failed', { type: event.type, code: error.code });
        sendError(ws, error.code, error.message, event.requestId);
        return;
      }
      log.error('ws.unhandled', { type: event.type, message: (error as Error).message });
      sendError(ws, 'INTERNAL', 'Unexpected server error', event.requestId);
    }
  }

  function expectedVersionFrom(event: Extract<ClientEvent, { type: 'game.nextRound' }>): number {
    return event.payload.expectedVersion;
  }

  wss.on('connection', (ws: WebSocket, request) => {
    const ip = clientIpFromRequest(request);
    const currentUnauth = unauthByIp.get(ip) ?? 0;
    if (currentUnauth >= maxUnauthPerIp) {
      log.warn('ws.unauth_ip_limit', { ip, currentUnauth });
      sendError(ws, 'RATE_LIMITED', 'Too many unauthenticated connections');
      ws.close(4008, 'too many unauthenticated connections');
      return;
    }
    if (!unauthByIp.has(ip) && unauthByIp.size >= MAX_TRACKED_UNAUTH_IPS) {
      const oldestIp = unauthByIp.keys().next().value;
      if (oldestIp !== undefined) unauthByIp.delete(oldestIp);
    }
    unauthByIp.set(ip, currentUnauth + 1);

    const context: ClientContext = {
      user: null,
      sessionId: null,
      ip,
      countedUnauth: true,
      alive: true,
      replaced: false,
      eventWindowStart: Date.now(),
      eventCount: 0,
      authTimer: null,
      queue: Promise.resolve(),
      queuedFrames: 0,
    };
    contexts.set(ws, context);

    context.authTimer = setTimeout(() => {
      if (!context.user) {
        releaseUnauthSlot(context);
        ws.close(4001, 'auth timeout');
      }
    }, authTimeoutMs);
    context.authTimer.unref?.();

    ws.on('pong', () => {
      context.alive = true;
    });

    const processFrame = async (data: WebSocket.RawData, isBinary: boolean): Promise<void> => {
      if (ws.readyState !== WebSocket.OPEN || context.replaced) return;
      if (isBinary) {
        sendError(ws, 'VALIDATION', 'Binary frames are not supported');
        if (!context.user) {
          releaseUnauthSlot(context);
          ws.close(4001, 'unauthenticated');
        }
        return;
      }
      const raw = data.toString('utf8');
      if (raw.length > MAX_MESSAGE_BYTES) {
        sendError(ws, 'VALIDATION', 'Message too large');
        if (!context.user) {
          releaseUnauthSlot(context);
          ws.close(4001, 'unauthenticated');
        }
        return;
      }
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch {
        sendError(ws, 'VALIDATION', 'Malformed JSON');
        if (!context.user) {
          releaseUnauthSlot(context);
          ws.close(4001, 'unauthenticated');
        }
        return;
      }
      const parsed = ClientEventSchema.safeParse(parsedJson);
      if (!parsed.success) {
        sendError(ws, 'VALIDATION', 'Event failed schema validation');
        if (!context.user) {
          releaseUnauthSlot(context);
          ws.close(4001, 'unauthenticated');
        }
        return;
      }
      const event = parsed.data;

      if (!context.user) {
        if (event.type !== 'auth') {
          sendError(ws, 'NOT_AUTHENTICATED', 'Authenticate first', event.requestId);
          releaseUnauthSlot(context);
          ws.close(4001, 'unauthenticated');
          return;
        }
        const authResult = await auth.authenticate(event.payload.token);
        if (ws.readyState !== WebSocket.OPEN) return;
        if (!authResult) {
          log.warn('ws.auth_failed', { remote: request.socket.remoteAddress });
          sendError(ws, 'NOT_AUTHENTICATED', 'Session is invalid or expired', event.requestId);
          releaseUnauthSlot(context);
          ws.close(4001, 'invalid token');
          return;
        }
        context.user = authResult.user;
        context.sessionId = authResult.sessionId;
        releaseUnauthSlot(context);
        if (context.authTimer) clearTimeout(context.authTimer);
        context.authTimer = null;

        const previousSocket = activeSocketByUser.get(authResult.user.id);
        activeSocketByUser.set(authResult.user.id, ws);
        if (previousSocket && previousSocket !== ws) {
          const prevContext = contexts.get(previousSocket);
          if (prevContext) prevContext.replaced = true;
          sendError(previousSocket, 'DUPLICATE_SESSION', 'Connected from another tab or device');
          previousSocket.close(4009, 'Duplicate session');
        }

        rooms.setConnected(authResult.user.id, true);
        send(ws, {
          type: 'hello',
          payload: {
            userId: authResult.user.id,
            displayName: authResult.user.displayName,
            serverTime: new Date().toISOString(),
          },
        });
        const room = rooms.getRoomForUser(authResult.user.id);
        if (room) sendRoomState(authResult.user.id, room.code);
        log.info('ws.authenticated', { userId: authResult.user.id });
        return;
      }

      await handleEvent(ws, context, event);
    };

    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== WebSocket.OPEN || context.replaced) return;
      const now = Date.now();
      if (now - context.eventWindowStart >= EVENT_WINDOW_MS) {
        context.eventWindowStart = now;
        context.eventCount = 0;
      }
      context.eventCount += 1;
      if (context.eventCount > config.rateLimits.wsEventsPerWindow || context.queuedFrames >= MAX_QUEUED_FRAMES) {
        log.warn('ws.rate_limited', { userId: context.user?.id });
        sendError(ws, 'RATE_LIMITED', 'Too many messages');
        ws.close(4008, 'rate limited');
        return;
      }
      context.queuedFrames += 1;
      context.queue = context.queue
        .then(() => processFrame(data, isBinary))
        .catch((error) => {
          log.error('ws.queue_error', { message: (error as Error).message });
        })
        .finally(() => {
          context.queuedFrames -= 1;
        });
    });

    ws.on('close', () => {
      if (context.authTimer) clearTimeout(context.authTimer);
      releaseUnauthSlot(context);
      const user = context.user;
      if (!user) return;
      if (activeSocketByUser.get(user.id) === ws) {
        activeSocketByUser.delete(user.id);
        rooms.setConnected(user.id, false);
        log.info('ws.disconnected', { userId: user.id });
      }
    });

    ws.on('error', (error) => {
      log.warn('ws.socket_error', { message: error.message, userId: context.user?.id });
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const context = contexts.get(ws);
      if (!context) continue;
      if (!context.alive) {
        ws.terminate();
        continue;
      }
      context.alive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  server.on('upgrade', (request, socket, head) => {
    if (request.url?.split('?', 1)[0] !== '/ws') {
      socket.destroy();
      return;
    }
    const origin = request.headers.origin;
    if (origin) {
      const host = request.headers.host;
      let ok = false;
      try {
        ok = config.allowedOrigins.length
          ? config.allowedOrigins.includes(origin)
          : new URL(origin).host === host;
      } catch {
        ok = false;
      }
      if (!ok) {
        log.warn('ws.origin_rejected', { origin });
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  return {
    close: () => {
      clearInterval(heartbeat);
      unsubscribe();
      unsubscribeRevocation();
      for (const client of wss.clients) client.close(1001, 'server shutting down');
      wss.close();
    },
  };
}
