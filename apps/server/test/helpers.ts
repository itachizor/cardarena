import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WebSocket } from 'ws';
import { registeredMeta } from '@cardarena/games';
import type { PlayerView } from '@cardarena/rules-engine';
import type { RoomState } from '@cardarena/protocol';
import { resolveTestDatabaseUrl, type ServerConfig } from '../src/config.js';
import { buildRuntime, type Runtime } from '../src/runtime.js';

export const TEST_DATABASE_URL = resolveTestDatabaseUrl();

let testDatabaseVerified = false;

function redactConnectionString(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.password) {
      parsed.password = '***';
    }
    return parsed.toString();
  } catch {
    return '<invalid-database-url>';
  }
}

async function ensureTestDatabaseReady(databaseUrl: string): Promise<void> {
  if (testDatabaseVerified) return;

  const probe = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 5_000,
  });

  try {
    await probe.query('SELECT 1');
    testDatabaseVerified = true;
    return;
  } catch (error: unknown) {
    const pgErr = error as { code?: string; message?: string };

    // 3D000 = invalid_catalog_name (dedicated test database `cardarena_test` does not exist yet)
    if (pgErr?.code === '3D000') {
      const parsed = new URL(databaseUrl);
      const targetDb = parsed.pathname.replace(/^\/+/, '') || 'cardarena_test';
      if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(targetDb) && targetDb !== 'cardarena') {
        parsed.pathname = '/postgres';
        const adminPool = new pg.Pool({
          connectionString: parsed.toString(),
          max: 1,
          connectionTimeoutMillis: 5_000,
        });
        try {
          await adminPool.query(`CREATE DATABASE "${targetDb}"`);
          testDatabaseVerified = true;
          return;
        } catch (createErr: unknown) {
          // 42P04 = duplicate_database (created concurrently by another Vitest worker)
          if ((createErr as { code?: string })?.code === '42P04') {
            testDatabaseVerified = true;
            return;
          }
          throw createErr;
        } finally {
          await adminPool.end().catch(() => undefined);
        }
      }
    }

    // 28P01 / 28000 = PostgreSQL authentication rejected
    if (pgErr?.code === '28P01' || pgErr?.code === '28000') {
      const redacted = redactConnectionString(databaseUrl);
      throw new Error(
        `PostgreSQL authentication failed for test connection (${redacted}): ${pgErr.message ?? 'invalid credentials'}. ` +
          `Configure TEST_DATABASE_URL (or DATABASE_URL) in .env at the repository root with valid local PostgreSQL credentials pointing to the dedicated "cardarena_test" database.`,
      );
    }

    throw error;
  } finally {
    await probe.end().catch(() => undefined);
  }
}

export interface TestServer {
  runtime: Runtime;
  baseUrl: string;
  wsUrl: string;
  close: () => Promise<void>;
}

/** Boots the real server on an ephemeral port with an isolated PostgreSQL schema. */
export async function startTestServer(overrides: Partial<ServerConfig> = {}): Promise<TestServer> {
  const databaseUrl = resolveTestDatabaseUrl();
  await ensureTestDatabaseReady(databaseUrl);

  const schema = `test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const runtime = await buildRuntime({
    port: 0,
    host: '127.0.0.1',
    databaseUrl,
    databaseSchema: schema,
    databasePoolMax: 6,
    nodeEnv: 'test',
    allowedOrigins: [],
    enabledGames: registeredMeta().map((m) => m.id),
    minValidMatchMoves: 4,
    minValidMatchSeconds: 0,
    // Tests create many synthetic accounts from one IP; rate limiting itself is
    // covered by a dedicated test.
    rateLimits: {
      registerPerHour: 10_000,
      loginPer15Minutes: 10_000,
      loginPerUser15Minutes: 10_000,
      roomCreatesPerMinute: 10_000,
      roomJoinsPerMinute: 10_000,
      invitesPerMinute: 10_000,
      friendRequestsPerMinute: 10_000,
      publicApiPerMinute: 10_000,
      wsEventsPerWindow: 10_000,
    },
    ...overrides,
  });
  const port = await runtime.listen();
  return {
    runtime,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    close: async () => {
      await runtime.dispose({ dropSchema: true });
    },
  };
}

export interface ApiResult<T> {
  status: number;
  body: T;
}

export async function apiCall<T = Record<string, unknown>>(
  server: TestServer,
  method: string,
  route: string,
  options: { token?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${server.baseUrl}/api${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as T) : (undefined as T);
  return { status: response.status, body };
}

let counter = 0;

export interface TestUser {
  token: string;
  user: { id: string; username: string; displayName: string };
}

export async function registerUser(server: TestServer, prefix = 'player'): Promise<TestUser> {
  counter += 1;
  const username = `${prefix}${counter}`.slice(0, 20);
  const result = await apiCall<{ token: string; user: TestUser['user'] }>(
    server,
    'POST',
    '/auth/register',
    {
      body: { username, password: 'correct horse battery', displayName: `${prefix} ${counter}`.slice(0, 24) },
    },
  );
  if (result.status !== 201) throw new Error(`register failed: ${result.status} ${JSON.stringify(result.body)}`);
  return result.body;
}

/* ------------------------------------------------------------------- ws --- */

export interface WsMessage {
  type: string;
  payload: Record<string, unknown>;
}

export class TestClient {
  readonly socket: WebSocket;
  private readonly inbox: WsMessage[] = [];
  private waiters: { predicate: (message: WsMessage) => boolean; resolve: (message: WsMessage) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }[] = [];
  readonly errors: { code: string; message: string }[] = [];
  latestRoomState: { room: RoomState; view: PlayerView | null } | null = null;
  closed = false;
  closeCode: number | null = null;
  closeReason = '';

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString('utf8')) as WsMessage;
      if (message.type === 'error') {
        this.errors.push(message.payload as unknown as { code: string; message: string });
      }
      if (message.type === 'room.state') {
        this.latestRoomState = message.payload as unknown as { room: RoomState; view: PlayerView | null };
      }
      const waiterIndex = this.waiters.findIndex((waiter) => waiter.predicate(message));
      if (waiterIndex >= 0) {
        const [waiter] = this.waiters.splice(waiterIndex, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        this.inbox.push(message);
      }
    });
    socket.on('close', (code, reason) => {
      this.closed = true;
      this.closeCode = code;
      this.closeReason = reason.toString('utf8');
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('socket closed while waiting'));
      }
    });
    socket.on('error', () => undefined);
  }

  static async connect(server: TestServer, token: string): Promise<TestClient> {
    const socket = new WebSocket(server.wsUrl);
    const client = new TestClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    client.send('auth', { token });
    await client.waitFor('hello');
    return client;
  }

  send(type: string, payload: Record<string, unknown> = {}, requestId?: string): string {
    const id = requestId ?? `req-${Math.random().toString(36).slice(2, 14)}`;
    this.socket.send(JSON.stringify({ type, requestId: id, payload }));
    return id;
  }

  waitFor(type: string, timeoutMs = 4000): Promise<WsMessage> {
    const existing = this.inbox.findIndex((message) => message.type === type);
    if (existing >= 0) {
      const [message] = this.inbox.splice(existing, 1);
      return Promise.resolve(message);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.timer === timer);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`timed out waiting for ${type}; inbox=${this.inbox.map((m) => m.type).join(',')}`));
      }, timeoutMs);
      this.waiters.push({ predicate: (message) => message.type === type, resolve, reject, timer });
    });
  }

  waitForRoomState(predicate: (room: RoomState, view: PlayerView | null) => boolean, timeoutMs = 4000): Promise<{ room: RoomState; view: PlayerView | null }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for room state')), timeoutMs);
      const check = () => {
        const state = this.latestRoomState;
        if (state && predicate(state.room, state.view)) {
          clearTimeout(timer);
          resolve(state);
        } else {
          setTimeout(check, 25);
        }
      };
      check();
    });
  }

  close(): void {
    this.socket.close();
  }

  waitForClose(timeoutMs = 4000): Promise<{ code: number; reason: string }> {
    if (this.closed && this.closeCode !== null) {
      return Promise.resolve({ code: this.closeCode, reason: this.closeReason });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for socket close')), timeoutMs);
      this.socket.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString('utf8') });
      });
    });
  }
}

/** All card ids the client can currently see (own hand + table). */
export function visibleIds(view: PlayerView | null): Set<string> {
  if (!view) return new Set();
  const ids = new Set<string>(view.hand.map((card) => card.id));
  for (const play of view.trick) ids.add(play.card.id);
  for (const card of view.playedCards) ids.add(card.id);
  if (view.lastTrick) for (const play of view.lastTrick.plays) ids.add(play.card.id);
  return ids;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
