import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import { expect, it, vi } from 'vitest';
import { attachRealtime } from '../src/realtime.js';
import { loadConfig } from '../src/config.js';
import type { AuthService } from '../src/features/auth/auth-service.js';
import type { RoomService } from '../src/rooms.js';

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    WebSocket: { OPEN: 1 },
    WebSocketServer: class extends EventEmitter {
      clients = new Set();
      handleUpgrade(_request: unknown, socket: unknown, _head: unknown, connected: (socket: unknown) => void) {
        connected(socket);
      }
      close() {}
    },
  };
});

it('discards authentication results when the client disconnects during sign-in', async () => {
  const server = new EventEmitter();
  let completeAuth!: (result: unknown) => void;
  const authenticate = vi.fn(() => new Promise((resolve) => { completeAuth = resolve; }));
  const setConnected = vi.fn();
  const auth = { authenticate, onSessionRevoked: () => () => undefined };
  const rooms = { setConnected, onRoomChanged: () => () => undefined };
  const realtime = attachRealtime({
    server: server as unknown as Server,
    auth: auth as unknown as AuthService,
    rooms: rooms as unknown as RoomService,
    config: loadConfig({ NODE_ENV: 'test' }),
  });
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1, send: vi.fn(), close: vi.fn(),
  });
  try {
    server.emit('upgrade', { url: '/ws', headers: {}, socket: { remoteAddress: '127.0.0.1' } }, socket, Buffer.alloc(0));
    socket.emit('message', Buffer.from(JSON.stringify({
      type: 'auth', requestId: 'test-auth', payload: { token: 'test-token-token-token-token-token' },
    })), false);
    await vi.waitFor(() => expect(authenticate).toHaveBeenCalledOnce());
    socket.readyState = 3;
    socket.emit('close');
    completeAuth({ user: { id: 'player', displayName: 'Player' }, sessionId: 'session' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(socket.send).not.toHaveBeenCalled();
    expect(setConnected).not.toHaveBeenCalled();
  } finally {
    realtime.close();
  }
});
