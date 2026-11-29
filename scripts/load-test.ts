/**
 * CardArena Reproducible Load & Performance Test Suite (Phase Nine — PostgreSQL).
 *
 * Uses an isolated temporary PostgreSQL schema on `cardarena_test` so it NEVER
 * touches production/dev data in `cardarena`.
 *
 * Stages executed by default:
 *   Stage 1:  5 concurrent rooms ( 20 concurrent WebSocket clients)
 *   Stage 2: 20 concurrent rooms ( 80 concurrent WebSocket clients)
 *   Stage 3: 50 concurrent rooms (200 concurrent WebSocket clients)
 *
 * Usage:
 *   npm run test:load
 *   tsx scripts/load-test.ts [comma-separated room counts, e.g. "5,20,50"]
 */
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import { resolveTestDatabaseUrl } from '../apps/server/src/config.js';
import { buildRuntime } from '../apps/server/src/runtime.js';

const LOAD_DATABASE_URL = resolveTestDatabaseUrl();

process.env.LOG_LEVEL = 'error';

interface StageReport {
  rooms: number;
  clients: number;
  durationMs: number;
  httpRequests: number;
  wsActions: number;
  errors: number;
  dbErrors: number;
  unexpectedDisconnects: number;
  stateInconsistencies: number;
  latencyMs: { p50: number; p95: number; p99: number; max: number };
  wsLatencyMs: { p50: number; p95: number; p99: number; max: number };
  cpuMs: { user: number; system: number };
  memoryMB: { rssBefore: number; rssAfter: number; heapBefore: number; heapAfter: number };
  activeRoomsAfterCleanup: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

class LoadClient {
  readonly ws: WebSocket;
  latestVersion = 0;
  latestPhase = '';
  latestTurn: number | null = null;
  latestHakem = 0;
  latestLegalCardIds: string[] = [];
  latestRoomStatus = '';
  unexpectedClose = false;
  closingIntentionally = false;
  errors = 0;
  private waiters: Array<() => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
  }

  static async connect(wsUrl: string, token: string): Promise<LoadClient> {
    const ws = new WebSocket(wsUrl);
    const client = new LoadClient(ws);
    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        ws.off('error', onErr);
        resolve();
      };
      const onErr = (err: Error) => reject(err);
      ws.once('open', onOpen);
      ws.once('error', onErr);
    });

    ws.on('close', () => {
      if (!client.closingIntentionally) client.unexpectedClose = true;
    });

    const authPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS auth timeout')), 10_000);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as {
          type: string;
          payload: Record<string, unknown>;
        };
        if (msg.type === 'hello') {
          clearTimeout(timer);
          resolve();
        } else if (msg.type === 'error') {
          client.errors += 1;
        } else if (msg.type === 'room.state') {
          const room = msg.payload.room as { status: string; gameVersion: number };
          const view = msg.payload.view as {
            version?: number;
            phase?: string;
            turn?: number | null;
            hakem?: number;
            legalCardIds?: string[];
          } | null;
          client.latestRoomStatus = room.status;
          if (view) {
            client.latestVersion = view.version ?? room.gameVersion;
            client.latestPhase = view.phase ?? '';
            client.latestTurn = view.turn ?? null;
            client.latestHakem = view.hakem ?? 0;
            client.latestLegalCardIds = view.legalCardIds ?? [];
          }
          const pending = client.waiters.splice(0, client.waiters.length);
          for (const w of pending) w();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: 'auth',
        requestId: `auth-${Math.random().toString(36).slice(2, 10)}`,
        payload: { token },
      }),
    );
    await authPromise;
    return client;
  }

  send(type: string, payload: Record<string, unknown>): void {
    this.ws.send(
      JSON.stringify({
        type,
        requestId: `req-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`,
        payload,
      }),
    );
  }

  async waitFor(predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
    if (predicate()) return;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `LoadClient timeout (status=${this.latestRoomStatus}, phase=${this.latestPhase}, v=${this.latestVersion})`,
          ),
        );
      }, timeoutMs);
      const check = () => {
        if (predicate()) {
          clearTimeout(timer);
          resolve();
        } else {
          this.waiters.push(check);
        }
      };
      this.waiters.push(check);
    });
  }

  close(): void {
    this.closingIntentionally = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function runStage(roomCount: number): Promise<StageReport> {
  const schema = `load_${roomCount}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

  const runtime = await buildRuntime({
    host: '127.0.0.1',
    port: 0,
    nodeEnv: 'test',
    databaseUrl: LOAD_DATABASE_URL,
    databaseSchema: schema,
    databasePoolMax: 24,
    rateLimits: {
      registerPerHour: 50_000,
      loginPer15Minutes: 50_000,
      roomCreatesPerMinute: 50_000,
      roomJoinsPerMinute: 50_000,
      wsEventsPerWindow: 50_000,
      wsUnauthPerIp: 500,
    },
  });

  const port = await runtime.listen();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  let httpRequests = 0;
  let wsActions = 0;
  let errors = 0;
  let dbErrors = 0;
  let stateInconsistencies = 0;
  const latencies: number[] = [];
  const wsLatencies: number[] = [];

  async function api<T>(method: string, route: string, token?: string, body?: unknown): Promise<T> {
    const t0 = performance.now();
    httpRequests += 1;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}/api${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    latencies.push(performance.now() - t0);
    if (!res.ok && res.status !== 204) {
      errors += 1;
      const txt = await res.text();
      throw new Error(`HTTP ${res.status} on ${route}: ${txt}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const memBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  const startWall = performance.now();

  const allClients: LoadClient[] = [];

  try {
    // Drive `roomCount` concurrent 4-player rooms (total `roomCount * 4` clients)
    await Promise.all(
      Array.from({ length: roomCount }, async (_, rIdx) => {
        const users = await Promise.all(
          [0, 1, 2, 3].map(async (sIdx) => {
            const uname = `ld_${roomCount}_${rIdx}_${sIdx}`;
            return api<{ token: string; user: { id: string } }>('POST', '/auth/register', undefined, {
              username: uname,
              password: 'load test password 123',
              displayName: `Load ${rIdx}-${sIdx}`,
            });
          }),
        );

        const created = await api<{ room: { code: string } }>('POST', '/rooms', users[0].token, {
          gameType: 'hokm',
          visibility: 'private',
        });
        const code = created.room.code;

        for (let sIdx = 1; sIdx < 4; sIdx += 1) {
          await api('POST', '/rooms/join', users[sIdx].token, { code });
        }

        const clients = await Promise.all(users.map((u) => LoadClient.connect(wsUrl, u.token)));
        allClients.push(...clients);

        for (const cl of clients) {
          cl.send('room.subscribe', { code });
          cl.send('room.ready', { ready: true });
          wsActions += 2;
        }

        await Promise.all(clients.map((cl) => cl.waitFor(() => cl.latestRoomStatus === 'ready')));

        const tStart = performance.now();
        clients[0].send('room.start', {});
        wsActions += 1;
        await Promise.all(
          clients.map((cl) => cl.waitFor(() => cl.latestRoomStatus === 'playing' && cl.latestPhase === 'awaitingTrump')),
        );
        const dStart = performance.now() - tStart;
        latencies.push(dStart);
        wsLatencies.push(dStart);

        // Declare trump and play 4 trick cards (1 full trick across all 4 seats) per room
        const hakem = clients[0].latestHakem;
        const v0 = clients[0].latestVersion;
        const tTrump = performance.now();
        clients[hakem].send('game.declareTrump', { suit: 'spades', expectedVersion: v0 });
        wsActions += 1;
        await Promise.all(clients.map((cl) => cl.waitFor(() => cl.latestVersion === v0 + 1)));
        const dTrump = performance.now() - tTrump;
        latencies.push(dTrump);
        wsLatencies.push(dTrump);

        for (let move = 0; move < 4; move += 1) {
          const curV = clients[0].latestVersion;
          const turn = clients[0].latestTurn;
          if (turn === null) {
            stateInconsistencies += 1;
            break;
          }
          // Verify all 4 clients agree on version and turn
          if (!clients.every((c) => c.latestVersion === curV && c.latestTurn === turn)) {
            stateInconsistencies += 1;
          }
          const actor = clients[turn];
          const cardId = actor.latestLegalCardIds[0];
          if (!cardId) {
            stateInconsistencies += 1;
            break;
          }
          const tMove = performance.now();
          actor.send('game.playCard', { cardId, expectedVersion: curV });
          wsActions += 1;
          await Promise.all(clients.map((cl) => cl.waitFor(() => cl.latestVersion === curV + 1)));
          const dMove = performance.now() - tMove;
          latencies.push(dMove);
          wsLatencies.push(dMove);
        }

        // Cleanly leave room after test
        await api('POST', `/rooms/${code}/leave`, users[0].token);
        for (let sIdx = 1; sIdx < 4; sIdx += 1) {
          await api('POST', `/rooms/${code}/leave`, users[sIdx].token);
        }
      }),
    );
  } catch (err) {
    errors += 1;
    console.error(`Stage ${roomCount} error:`, err);
  }

  for (const cl of allClients) {
    errors += cl.errors;
    cl.close();
  }

  const unexpectedDisconnects = allClients.filter((c) => c.unexpectedClose).length;

  // Sweep idle/closed rooms to verify zero room/listener leaks
  await runtime.rooms.cleanupIdleRooms(Date.now() + 60 * 60_000);
  const activeRoomsAfterCleanup = (runtime.rooms as unknown as { rooms: Map<string, unknown> }).rooms.size;

  try {
    const ok = await runtime.db.healthcheck();
    if (!ok) dbErrors += 1;
  } catch {
    dbErrors += 1;
  }

  const durationMs = Math.round(performance.now() - startWall);
  const cpuDelta = process.cpuUsage(cpuBefore);
  const memAfter = process.memoryUsage();

  await runtime.dispose({ dropSchema: true });

  const sortedLat = latencies.slice().sort((a, b) => a - b);
  const sortedWsLat = wsLatencies.slice().sort((a, b) => a - b);

  return {
    rooms: roomCount,
    clients: roomCount * 4,
    durationMs,
    httpRequests,
    wsActions,
    errors,
    dbErrors,
    unexpectedDisconnects,
    stateInconsistencies,
    latencyMs: {
      p50: percentile(sortedLat, 50),
      p95: percentile(sortedLat, 95),
      p99: percentile(sortedLat, 99),
      max: percentile(sortedLat, 100),
    },
    wsLatencyMs: {
      p50: percentile(sortedWsLat, 50),
      p95: percentile(sortedWsLat, 95),
      p99: percentile(sortedWsLat, 99),
      max: percentile(sortedWsLat, 100),
    },
    cpuMs: {
      user: Math.round(cpuDelta.user / 1000),
      system: Math.round(cpuDelta.system / 1000),
    },
    memoryMB: {
      rssBefore: Number((memBefore.rss / (1024 * 1024)).toFixed(1)),
      rssAfter: Number((memAfter.rss / (1024 * 1024)).toFixed(1)),
      heapBefore: Number((memBefore.heapUsed / (1024 * 1024)).toFixed(1)),
      heapAfter: Number((memAfter.heapUsed / (1024 * 1024)).toFixed(1)),
    },
    activeRoomsAfterCleanup,
  };
}

const rawStages = process.argv[2] ?? '5,20,50,75';
const stages = rawStages
  .split(',')
  .map((s) => Number.parseInt(s.trim(), 10))
  .filter((n) => Number.isFinite(n) && n > 0);

console.log(`CardArena Load Test Suite — stages: ${stages.map((r) => `${r} rooms (${r * 4} clients)`).join(', ')}`);
const reports: StageReport[] = [];

for (const r of stages) {
  const report = await runStage(r);
  reports.push(report);
  console.log(
    `  Stage ${String(report.rooms).padStart(2, ' ')} rooms (${String(report.clients).padStart(3, ' ')} clients): ` +
      `${report.durationMs}ms | HTTP=${report.httpRequests} WS=${report.wsActions} | ` +
      `WS p50=${report.wsLatencyMs.p50}ms p95=${report.wsLatencyMs.p95}ms p99=${report.wsLatencyMs.p99}ms max=${report.wsLatencyMs.max}ms | ` +
      `All p50=${report.latencyMs.p50}ms p95=${report.latencyMs.p95}ms | ` +
      `CPU=${report.cpuMs.user + report.cpuMs.system}ms | Heap=${report.memoryMB.heapBefore}->${report.memoryMB.heapAfter}MB | ` +
      `errors=${report.errors} dbErr=${report.dbErrors} disc=${report.unexpectedDisconnects} incon=${report.stateInconsistencies} leakedRooms=${report.activeRoomsAfterCleanup}`,
  );
  if (
    report.errors > 0 ||
    report.dbErrors > 0 ||
    report.unexpectedDisconnects > 0 ||
    report.stateInconsistencies > 0 ||
    report.activeRoomsAfterCleanup > 0
  ) {
    process.exitCode = 1;
  }
}
