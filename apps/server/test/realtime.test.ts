import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyDealCommitment, type PlayerView } from '@cardarena/rules-engine';
import {
  apiCall,
  registerUser,
  sleep,
  startTestServer,
  TestClient,
  visibleIds,
  type TestServer,
  type TestUser,
} from './helpers.js';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server?.close();
});

interface Table {
  host: TestUser;
  code: string;
  users: TestUser[];
  clients: TestClient[];
}

/** Create a room with four registered, seated, ready players. */
async function buildTable(): Promise<Table> {
  const users: TestUser[] = [];
  for (let index = 0; index < 4; index += 1) users.push(await registerUser(server, `rt${index}_`));
  const [host, ...others] = users;
  const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
    token: host.token,
    body: { visibility: 'private' },
  });
  if (created.status !== 201) throw new Error(`room create failed ${created.status}`);
  const code = created.body.room.code;
  for (const user of others) {
    const joined = await apiCall(server, 'POST', '/rooms/join', { token: user.token, body: { code } });
    if (joined.status !== 200) throw new Error(`join failed ${joined.status} ${JSON.stringify(joined.body)}`);
  }
  const clients: TestClient[] = [];
  for (const user of users) clients.push(await TestClient.connect(server, user.token));
  for (const client of clients) client.send('room.subscribe', { code });
  for (const client of clients) {
    await client.waitForRoomState((room) => room.seats.filter(Boolean).length === 4);
  }
  return { host, code, users, clients };
}

async function everyoneReady(table: Table): Promise<void> {
  for (const client of table.clients) {
    client.send('room.ready', { ready: true });
  }
  for (const client of table.clients) {
    await client.waitForRoomState((room) => room.status === 'ready');
  }
}

async function startMatch(table: Table): Promise<void> {
  await everyoneReady(table);
  table.clients[0].send('room.start', {});
  for (const client of table.clients) {
    await client.waitForRoomState((room) => room.status === 'playing');
  }
  for (const client of table.clients) {
    await client.waitForRoomState((_room, view) => view !== null && view.phase === 'awaitingTrump');
  }
}

function viewOf(client: TestClient): PlayerView {
  const state = client.latestRoomState;
  if (!state?.view) throw new Error('client has no view');
  return state.view;
}

/** Drive the match to completion using only the authoritative views. */
async function playFullMatch(table: Table, maxActions = 4000): Promise<PlayerView> {
  let actions = 0;
  for (;;) {
    if (actions++ > maxActions) throw new Error('match did not finish within action budget');
    const views = table.clients.map(viewOf);
    const reference = views[0];

    if (reference.phase === 'matchOver') return reference;

    if (reference.phase === 'awaitingTrump') {
      const hakem = reference.hakem;
      const client = table.clients[hakem];
      const view = viewOf(client);
      if (!view.canDeclareTrump) throw new Error('hakem view cannot declare trump');
      const suit = (['spades', 'hearts', 'diamonds', 'clubs'] as const)[hakem];
      client.send('game.declareTrump', { suit, expectedVersion: view.version });
      await waitForVersion(table, reference.version + 1);
      continue;
    }

    if (reference.phase === 'roundOver') {
      const client = table.clients[reference.turn ?? 0];
      client.send('game.nextRound', { expectedVersion: reference.version });
      await waitForVersion(table, reference.version + 1);
      continue;
    }

    if (reference.phase === 'playing') {
      const seat = reference.turn;
      if (seat === null) throw new Error('playing phase without a turn');
      const client = table.clients[seat];
      const view = viewOf(client);
      if (view.legalCardIds.length === 0) throw new Error('no legal moves in view');
      const cardId = view.legalCardIds[view.legalCardIds.length - 1];
      client.send('game.playCard', { cardId, expectedVersion: view.version });
      await waitForVersion(table, view.version + 1);
      continue;
    }
    throw new Error(`unexpected phase ${reference.phase}`);
  }
}

async function waitForVersion(table: Table, version: number, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (table.clients.every((client) => client.latestRoomState?.view?.version === version)) return;
    if (Date.now() > deadline) {
      throw new Error(
        `timed out waiting for version ${version}; have ${table.clients
          .map((client) => client.latestRoomState?.view?.version ?? 'none')
          .join(',')}`,
      );
    }
    await sleep(20);
  }
}

describe('websocket authentication', () => {
  it('requires authentication before any event', async () => {
    const socket = new WebSocket(server.wsUrl);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    socket.send(JSON.stringify({ type: 'room.subscribe', requestId: 'req-abcdef', payload: { code: 'ABC123' } }));
    const message = await new Promise<{ type: string; payload: { code: string } }>((resolve) => {
      socket.once('message', (data) => resolve(JSON.parse(data.toString())));
    });
    expect(message.type).toBe('error');
    expect(message.payload.code).toBe('NOT_AUTHENTICATED');
    socket.close();
  });

  it('rejects an invalid token and closes the socket', async () => {
    const socket = new WebSocket(server.wsUrl);
    await new Promise<void>((resolve) => socket.once('open', () => resolve()));
    socket.send(
      JSON.stringify({
        type: 'auth',
        requestId: 'req-invalid-auth',
        payload: { token: 'x'.repeat(40) },
      }),
    );
    const closed = await new Promise<number>((resolve) => socket.once('close', (code) => resolve(code)));
    expect(closed).toBe(4001);
  });

  it('rejects malformed events without crashing', async () => {
    const user = await registerUser(server, 'badframe');
    const client = await TestClient.connect(server, user.token);
    client.send('game.playCard', { cardId: 42, expectedVersion: 'nope' });
    await sleep(120);
    expect(client.errors.length).toBeGreaterThan(0);
    expect(client.errors[0].code).toBe('VALIDATION');
    client.close();
  });

  it('closes unauthenticated sockets immediately with 4001 on non-auth or malformed first frame and caps unauthenticated connections per IP', async () => {
    // 1. Non-auth first frame closes with 4001
    const badFirst = new WebSocket(server.wsUrl);
    await new Promise<void>((resolve) => badFirst.once('open', () => resolve()));
    const badFirstClose = new Promise<number>((resolve) => badFirst.once('close', (code) => resolve(code)));
    badFirst.send(JSON.stringify({ type: 'ping', requestId: 'req-unauth-ping', payload: {} }));
    expect(await badFirstClose).toBe(4001);

    // 2. Malformed JSON first frame closes with 4001
    const badJson = new WebSocket(server.wsUrl);
    await new Promise<void>((resolve) => badJson.once('open', () => resolve()));
    const badJsonClose = new Promise<number>((resolve) => badJson.once('close', (code) => resolve(code)));
    badJson.send('{not-valid-json');
    expect(await badJsonClose).toBe(4001);

    // 3. Per-IP simultaneous unauthenticated connection limit (default 10)
    const held: WebSocket[] = [];
    try {
      for (let i = 0; i < 10; i += 1) {
        const ws = new WebSocket(server.wsUrl);
        await new Promise<void>((resolve, reject) => {
          ws.once('open', () => resolve());
          ws.once('error', reject);
        });
        held.push(ws);
      }
      // 11th unauthenticated socket from the same IP is rejected with 4008
      const eleventh = new WebSocket(server.wsUrl);
      const eleventhCode = await new Promise<number>((resolve) =>
        eleventh.once('close', (code) => resolve(code)),
      );
      expect(eleventhCode).toBe(4008);
    } finally {
      await Promise.all(
        held.map(
          (ws) =>
            new Promise<void>((resolve) => {
              if (ws.readyState === WebSocket.CLOSED) return resolve();
              ws.once('close', () => resolve());
              ws.close();
            }),
        ),
      );
    }
  });
});

describe('private room multiplayer', () => {
  it('seats four players and starts only when all are ready', async () => {
    const table = await buildTable();
    expect(table.clients[0].latestRoomState?.room.seats.filter(Boolean)).toHaveLength(4);

    // Not ready yet: start must be refused.
    table.clients[0].send('room.start', {});
    await sleep(150);
    expect(table.clients[0].errors.some((error) => error.code === 'INVALID_STATE')).toBe(true);
    expect(table.clients[0].latestRoomState?.room.status).toBe('waiting');

    for (const client of table.clients) client.close();
  });

  it('never lets a non-host start the match', async () => {
    const table = await buildTable();
    await everyoneReady(table);
    table.clients[1].send('room.start', {});
    await sleep(200);
    expect(table.clients[1].errors.some((error) => error.code === 'FORBIDDEN')).toBe(true);
    for (const client of table.clients) client.close();
  });

  it('deals five cards to the hakem only, then 13 each after trump', async () => {
    const table = await buildTable();
    await startMatch(table);
    const waiting = table.clients.map(viewOf);
    const hakem = waiting[0].hakem;
    waiting.forEach((view, seat) => {
      expect(view.hand).toHaveLength(seat === hakem ? 5 : 0);
    });

    table.clients[hakem].send('game.declareTrump', {
      suit: 'diamonds',
      expectedVersion: waiting[0].version,
    });
    await waitForVersion(table, waiting[0].version + 1);
    const views = table.clients.map(viewOf);
    for (const view of views) expect(view.hand).toHaveLength(13);
    expect(new Set(views.flatMap((view) => view.hand.map((card) => card.id))).size).toBe(52);
    for (const client of table.clients) client.close();
  });

  it('never leaks opponents\' cards through the wire', async () => {
    const table = await buildTable();
    await startMatch(table);
    const start = viewOf(table.clients[0]);
    table.clients[start.hakem].send('game.declareTrump', {
      suit: 'diamonds',
      expectedVersion: start.version,
    });
    await waitForVersion(table, start.version + 1);

    const views = table.clients.map(viewOf);
    const hands = views.map((view) => view.hand.map((card) => card.id));

    // Each client's own hand must equal the server's authoritative hand.
    for (let seat = 0; seat < 4; seat += 1) {
      const authoritative = server.runtime.rooms
        .getRoom(table.code)!
        .game!.hands[seat].map((card) => card.id)
        .sort();
      expect([...hands[seat]].sort()).toEqual(authoritative);
    }

    // No view may contain a card that another seat holds privately.
    for (let viewer = 0; viewer < 4; viewer += 1) {
      const visible = visibleIds(views[viewer]);
      for (let other = 0; other < 4; other += 1) {
        if (other === viewer) continue;
        for (const cardId of hands[other]) {
          expect(visible.has(cardId), `seat ${viewer} can see seat ${other}'s ${cardId}`).toBe(false);
        }
      }
    }

    // The raw wire payload must not contain a `hands` array at all.
    for (const view of views) expect(JSON.stringify(view)).not.toContain('"hands"');

    for (const client of table.clients) client.close();
  });

  it('rejects moves from the wrong seat, foreign cards, and stale versions', async () => {
    const table = await buildTable();
    await startMatch(table);
    const reference = viewOf(table.clients[0]);
    const hakemSeat = reference.hakem;

    // Declare trump as the hakem so we reach the playing phase.
    table.clients[hakemSeat].send('game.declareTrump', {
      suit: 'hearts',
      expectedVersion: reference.version,
    });
    await waitForVersion(table, reference.version + 1);

    const playingView = viewOf(table.clients[hakemSeat]);
    expect(playingView.phase).toBe('playing');
    const turnSeat = playingView.turn!;
    const wrongSeat = (turnSeat + 1) % 4;
    const actingClient = table.clients[turnSeat];

    // 1. A different seat tries to play the active player's card.
    table.clients[wrongSeat].send('game.playCard', {
      cardId: playingView.legalCardIds[0],
      expectedVersion: playingView.version,
    });
    // 2. The active player tries a card that belongs to someone else.
    const authoritative = server.runtime.rooms.getRoom(table.code)!.game!;
    const foreignCard = authoritative.hands[(turnSeat + 1) % 4][0].id;
    actingClient.send('game.playCard', { cardId: foreignCard, expectedVersion: playingView.version });
    // 3. The active player uses an old version.
    actingClient.send('game.playCard', {
      cardId: playingView.legalCardIds[0],
      expectedVersion: Math.max(1, playingView.version - 1),
    });
    await sleep(250);

    const wrongSeatErrors = table.clients[wrongSeat].errors.map((error) => error.code);
    expect(wrongSeatErrors).toContain('ILLEGAL_MOVE');
    const actingErrors = actingClient.errors.map((error) => error.code);
    expect(actingErrors).toContain('ILLEGAL_MOVE');
    expect(actingErrors).toContain('STALE_STATE');

    // Nothing changed on the server.
    expect(server.runtime.rooms.getRoom(table.code)!.game!.version).toBe(playingView.version);

    for (const client of table.clients) client.close();
  });

  it('ignores duplicate request ids instead of replaying the action', async () => {
    const table = await buildTable();
    await startMatch(table);
    const reference = viewOf(table.clients[0]);
    const hakemSeat = reference.hakem;
    const hakemClient = table.clients[hakemSeat];
    const requestId = 'dup-request-0001';
    hakemClient.send('game.declareTrump', { suit: 'clubs', expectedVersion: reference.version }, requestId);
    await waitForVersion(table, reference.version + 1);

    const versionAfterFirst = server.runtime.rooms.getRoom(table.code)!.game!.version;
    // Re-send the exact same event; it must not declare trump twice or throw.
    hakemClient.send('game.declareTrump', { suit: 'clubs', expectedVersion: reference.version }, requestId);
    await sleep(200);
    expect(server.runtime.rooms.getRoom(table.code)!.game!.version).toBe(versionAfterFirst);

    for (const client of table.clients) client.close();
  });

  it('plays a complete match through four independent clients and persists the result', async () => {
    const table = await buildTable();
    await startMatch(table);
    const finalView = await playFullMatch(table);
    expect(finalView.phase).toBe('matchOver');
    expect(finalView.result).not.toBeNull();
    const result = finalView.result!;
    expect(Math.max(result.scores[0], result.scores[1])).toBeGreaterThanOrEqual(7);

    // Every client must agree on the final result.
    for (const client of table.clients) {
      const view = viewOf(client);
      expect(view.phase).toBe('matchOver');
      expect(view.result).toEqual(result);
      expect(view.scores).toEqual(result.scores);
    }

    // The room is finished and the authoritative result is stored server-side.
    const room = server.runtime.rooms.getRoom(table.code)!;
    expect(room.status).toBe('finished');
    await sleep(250);
    const row = await server.runtime.db.one<{
      winner_team: number;
      score_team0: number;
      score_team1: number;
      ended_at: string;
    }>('SELECT winner_team, score_team0, score_team1, ended_at FROM matches WHERE id = $1', [
      room.gameId!,
    ]);
    expect(row!.winner_team).toBe(result.winnerTeam);
    expect(row!.score_team0).toBe(result.scores[0]);
    expect(row!.score_team1).toBe(result.scores[1]);
    expect(row!.ended_at).toBeTruthy();

    const participants = await server.runtime.db.many<{
      user_id: string;
      team: number;
      won: number;
    }>('SELECT user_id, team, won FROM match_participants WHERE match_id = $1 ORDER BY seat', [
      room.gameId!,
    ]);
    expect(participants).toHaveLength(4);
    const winners = participants.filter((p) => p.won === 1);
    expect(winners).toHaveLength(2);
    expect(winners.every((p) => p.team === result.winnerTeam)).toBe(true);

    // Each participant's history shows the match.
    const history = await apiCall<{ matches: { scores: [number, number] }[] }>(server, 'GET', '/matches', {
      token: table.users[0].token,
    });
    expect(history.status).toBe(200);
    expect(history.body.matches.length).toBeGreaterThanOrEqual(1);

    for (const client of table.clients) client.close();
  }, 120_000);

  it('restores full state after a reconnect without replaying actions', async () => {
    const table = await buildTable();
    await startMatch(table);
    const reference = viewOf(table.clients[0]);
    const hakemSeat = reference.hakem;
    table.clients[hakemSeat].send('game.declareTrump', {
      suit: 'spades',
      expectedVersion: reference.version,
    });
    await waitForVersion(table, reference.version + 1);
    const playingView = viewOf(table.clients[hakemSeat]);
    const turnSeat = playingView.turn!;
    const actingClient = table.clients[turnSeat];
    actingClient.send('game.playCard', {
      cardId: playingView.legalCardIds[0],
      expectedVersion: playingView.version,
    });
    await waitForVersion(table, playingView.version + 1);

    const beforeClose = viewOf(table.clients[turnSeat]);
    // Drop the acting player's socket entirely.
    table.clients[turnSeat].close();
    await sleep(150);
    expect(server.runtime.rooms.getRoom(table.code)!.seats[turnSeat]!.connected).toBe(false);

    // Other players keep their session and see the disconnect.
    const observerState = await table.clients[(turnSeat + 1) % 4].waitForRoomState(
      (room) => room.seats[turnSeat]?.connected === false,
    );
    expect(observerState.room.seats[turnSeat]!.connected).toBe(false);

    // Reconnect with the same session token.
    const reconnected = await TestClient.connect(server, table.users[turnSeat].token);
    const restored = await reconnected.waitForRoomState(
      (room, view) => view !== null && view.version === beforeClose.version,
    );
    expect(restored.view!.hand.map((card) => card.id).sort()).toEqual(
      beforeClose.hand.map((card) => card.id).sort(),
    );
    expect(restored.room.seats[turnSeat]!.connected).toBe(true);

    // The match continues normally after reconnect.
    const current = restored.view!;
    if (current.turn === turnSeat) {
      reconnected.send('game.playCard', {
        cardId: current.legalCardIds[0],
        expectedVersion: current.version,
      });
      await waitForVersion(
        { ...table, clients: table.clients.map((client, index) => (index === turnSeat ? reconnected : client)) },
        current.version + 1,
      );
    }

    reconnected.close();
    for (const client of table.clients) {
      if (client !== table.clients[turnSeat]) client.close();
    }
  }, 60_000);

  it('treats leaving a live match as a forfeit and records the opponent win', async () => {
    const table = await buildTable();
    await startMatch(table);
    const room = server.runtime.rooms.getRoom(table.code)!;

    // Advance 4 moves (declareTrump + 3 card plays) so the match crosses MIN_VALID_MATCH_MOVES (4).
    const initialView = viewOf(table.clients[0]);
    const hakemSeat = initialView.hakem;
    table.clients[hakemSeat].send('game.declareTrump', {
      suit: 'spades',
      expectedVersion: initialView.version,
    });
    await waitForVersion(table, initialView.version + 1);
    for (let step = 0; step < 3; step += 1) {
      const current = viewOf(table.clients[0]);
      const turnSeat = current.turn!;
      const turnView = viewOf(table.clients[turnSeat]);
      table.clients[turnSeat].send('game.playCard', {
        cardId: turnView.legalCardIds[0],
        expectedVersion: turnView.version,
      });
      await waitForVersion(table, turnView.version + 1);
    }

    const leaverSeat = 1;
    table.clients[leaverSeat].send('room.leave', {});
    await sleep(300);
    expect(room.status).toBe('finished');
    // Remaining players receive a valid matchOver PlayerView with winnerTeam populated.
    const remainingState = await table.clients[0].waitForRoomState(
      (r, v) => r.status === 'finished' && v?.phase === 'matchOver',
    );
    expect(remainingState.view?.result?.winnerTeam).toBe(1 - (leaverSeat % 2));
    await sleep(150);
    const row = await server.runtime.db.one<{ status: string; winner_team: number; ended_at: string }>(
      'SELECT status, winner_team, ended_at FROM matches WHERE id = $1',
      [room.gameId!],
    );
    expect(row!.status).toBe('completed');
    expect(row!.winner_team).toBe(1 - (leaverSeat % 2));
    expect(row!.ended_at).toBeTruthy();
    for (const client of table.clients) client.close();
  }, 60_000);

  it('keeps four-player matches isolated from each other', async () => {
    const tableA = await buildTable();
    const tableB = await buildTable();
    await startMatch(tableA);
    await startMatch(tableB);
    const viewA = viewOf(tableA.clients[0]);
    const viewB = viewOf(tableB.clients[0]);
    tableA.clients[viewA.hakem].send('game.declareTrump', {
      suit: 'spades',
      expectedVersion: viewA.version,
    });
    tableB.clients[viewB.hakem].send('game.declareTrump', {
      suit: 'clubs',
      expectedVersion: viewB.version,
    });
    await waitForVersion(tableA, viewA.version + 1);
    await waitForVersion(tableB, viewB.version + 1);
    const handsA = tableA.clients.map(viewOf).flatMap((view) => view.hand.map((card) => card.id));
    const handsB = tableB.clients.map(viewOf).flatMap((view) => view.hand.map((card) => card.id));
    expect(handsA).toHaveLength(52);
    expect(handsB).toHaveLength(52);
    expect(tableA.code).not.toBe(tableB.code);
    // Each table deals independently; the remote hands must never be exposed
    // through the other table's socket, so version histories stay independent.
    expect(viewOf(tableA.clients[0]).matchId).not.toBe(viewOf(tableB.clients[0]).matchId);
    for (const client of [...tableA.clients, ...tableB.clients]) client.close();
  }, 60_000);

  it('persists only a cryptographic commitment in match_events and never stores raw seeds or deck order', async () => {
    const table = await buildTable();

    // Reject client-supplied seeds on startMatch
    await expect(
      server.runtime.rooms.startMatch(table.host.user.id, { seed: 42 }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION' });

    await startMatch(table);
    const room = server.runtime.rooms.getRoom(table.code)!;
    expect(room.game).not.toBeNull();
    expect(room.game!.seed).toBeNull();
    const matchId = room.gameId!;

    const eventRow = await server.runtime.db.one<{
      type: string;
      payload: Record<string, unknown>;
    }>('SELECT type, payload FROM match_events WHERE match_id = $1 AND seq = 1', [matchId]);
    expect(eventRow).not.toBeNull();
    expect(eventRow!.type).toBe('match.started');
    expect(eventRow!.payload).not.toHaveProperty('seed');
    expect(eventRow!.payload).not.toHaveProperty('shuffleSeedHex');
    expect(eventRow!.payload).not.toHaveProperty('deck');
    expect(eventRow!.payload).not.toHaveProperty('undealt');
    expect(JSON.stringify(eventRow!.payload)).not.toContain('"seed"');
    expect(typeof eventRow!.payload.dealCommitment).toBe('string');
    expect(eventRow!.payload.dealCommitment).toMatch(/^[0-9a-f]{64}$/);

    // Premature verification during an active match must be refused (409 INVALID_STATE)
    expect(() => server.runtime.rooms.getCompletedDealProof(matchId, table.host.user.id)).toThrow(
      /active/i,
    );
    const activeVerifyRes = await apiCall(server, 'GET', `/matches/${matchId}/verify`, {
      token: table.host.token,
    });
    expect(activeVerifyRes.status).toBe(409);

    // Non-participants are refused (403 FORBIDDEN), unauthenticated refused (401), unknown matchId refused (404)
    const unauthRes = await apiCall(server, 'GET', `/matches/${matchId}/verify`);
    expect(unauthRes.status).toBe(401);
    const outsider = await registerUser(server, 'outsider');
    const outsiderRes = await apiCall(server, 'GET', `/matches/${matchId}/verify`, {
      token: outsider.token,
    });
    expect(outsiderRes.status).toBe(403);
    const notFoundRes = await apiCall(server, 'GET', `/matches/nonexistent-match-id/verify`, {
      token: table.host.token,
    });
    expect(notFoundRes.status).toBe(404);

    // Forfeit/abandonment purges deal secrets and does not allow post-match reveal
    table.clients[1].send('room.leave', {});
    await table.clients[0].waitForRoomState((r) => r.status === 'finished');
    await sleep(100);
    expect(() => server.runtime.rooms.getCompletedDealProof(matchId, table.host.user.id)).toThrow(
      /unavailable/i,
    );
    const forfeitVerifyRes = await apiCall(server, 'GET', `/matches/${matchId}/verify`, {
      token: table.host.token,
    });
    expect(forfeitVerifyRes.status).toBe(409);

    for (const client of table.clients) client.close();
  }, 60_000);

  it('verifies the committed deck order and commitment after a completed match without leaking seeds in HTTP responses', async () => {
    const table = await buildTable();
    await startMatch(table);
    const room = server.runtime.rooms.getRoom(table.code)!;
    const matchId = room.gameId!;
    const initialHakem = room.game!.hakem;
    const initialDealOrder = [...room.game!.hands[initialHakem], ...room.game!.undealt].map((c) => c.id);

    await playFullMatch(table);
    await sleep(150);

    // Server-side cryptographic proof recomputes the exact initial deck order and commitment
    const proof = server.runtime.rooms.getCompletedDealProof(matchId, table.host.user.id);
    expect(proof.deck.map((c) => c.id)).toEqual(initialDealOrder);
    const check = verifyDealCommitment(proof);
    expect(check.valid).toBe(true);

    // Tampered proofs (swapped cards, wrong seed, wrong commitment, wrong context) must fail verification
    const swappedDeck = proof.deck.slice();
    [swappedDeck[0], swappedDeck[1]] = [swappedDeck[1]!, swappedDeck[0]!];
    expect(verifyDealCommitment({ ...proof, deck: swappedDeck }).valid).toBe(false);
    expect(verifyDealCommitment({ ...proof, shuffleSeedHex: '0'.repeat(64) }).valid).toBe(false);
    expect(verifyDealCommitment({ ...proof, commitment: 'f'.repeat(64) }).valid).toBe(false);
    expect(
      verifyDealCommitment({
        ...proof,
        context: { ...proof.context, roundNumber: 99 },
      }).valid,
    ).toBe(false);

    // Verify per-round commitment proof for Round 2 as well
    const round2Proof = server.runtime.rooms.getCompletedDealProof(matchId, table.host.user.id, 2);
    expect(round2Proof.context.roundNumber).toBe(2);
    expect(verifyDealCommitment(round2Proof).valid).toBe(true);

    // HTTP verification endpoint succeeds for participants and does not expose raw seeds
    const verifyRes = await apiCall<{
      verification: {
        matchId: string;
        roomCode: string;
        game: string;
        dealCommitment: string;
        verified: boolean;
        canonicalCardCount: number;
        roundCommitments?: { roundNumber: number; dealCommitment: string; verified: boolean }[];
      };
    }>(server, 'GET', `/matches/${matchId}/verify`, {
      token: table.host.token,
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verification.matchId).toBe(matchId);
    expect(verifyRes.body.verification.dealCommitment).toBe(proof.commitment);
    expect(verifyRes.body.verification.verified).toBe(true);
    expect(verifyRes.body.verification.canonicalCardCount).toBe(52);
    expect(verifyRes.body.verification.roundCommitments?.length).toBeGreaterThanOrEqual(2);
    expect(verifyRes.body.verification.roundCommitments?.every((rc) => rc.verified)).toBe(true);
    expect(JSON.stringify(verifyRes.body)).not.toContain('shuffleSeedHex');
    expect(JSON.stringify(verifyRes.body)).not.toContain(proof.shuffleSeedHex);

    // Simulate server restart by clearing in-memory dealSecrets for this matchId
    (server.runtime.rooms as unknown as { dealSecrets: Map<string, unknown> }).dealSecrets.delete(
      matchId,
    );
    const postRestartRes = await apiCall<{
      verification: {
        matchId: string;
        dealCommitment: string;
        verified: boolean;
        canonicalCardCount: number;
      };
    }>(server, 'GET', `/matches/${matchId}/verify`, {
      token: table.host.token,
    });
    expect(postRestartRes.status).toBe(200);
    expect(postRestartRes.body.verification.verified).toBe(true);
    expect(postRestartRes.body.verification.canonicalCardCount).toBe(52);

    // Tampering with the persisted commitment in match_events must cause post-restart verification to fail
    await server.runtime.db.query(
      `UPDATE match_events
       SET payload = jsonb_set(payload, '{recomputedCommitment}', '"0000000000000000000000000000000000000000000000000000000000000000"')
       WHERE match_id = $1 AND type = 'match.completed'`,
      [matchId],
    );
    const tamperedDbRes = await apiCall<{
      verification: { verified: boolean };
    }>(server, 'GET', `/matches/${matchId}/verify`, {
      token: table.host.token,
    });
    expect(tamperedDbRes.status).toBe(200);
    expect(tamperedDbRes.body.verification.verified).toBe(false);

    for (const client of table.clients) client.close();
  }, 60_000);

  it('enforces a single active WebSocket per user, closes displaced socket with 4009, and preserves presence and requestId deduplication', async () => {
    const table = await buildTable();
    await startMatch(table);
    const hakemSeat = viewOf(table.clients[0]).hakem;
    const oldClient = table.clients[hakemSeat];
    const closePromise = new Promise<{ code: number; reason: string }>((resolve) => {
      oldClient.socket.once('close', (code: number, reason: Buffer) => {
        resolve({ code, reason: reason.toString('utf8') });
      });
    });

    const declareReqId = 'req-dup-across-socket-replacement-001';
    oldClient.send(
      'game.declareTrump',
      { suit: 'hearts', expectedVersion: viewOf(oldClient).version },
      declareReqId,
    );
    await waitForVersion(table, 2);

    // Open a second WebSocket connection for the same user (hakemSeat).
    const replacementClient = await TestClient.connect(server, table.users[hakemSeat].token);
    const closedInfo = await closePromise;
    expect(closedInfo.code).toBe(4009);
    expect(closedInfo.reason).toContain('Duplicate session');

    await sleep(100);
    // The old socket's close event must NOT mark the user disconnected since replacementClient is active.
    const room = server.runtime.rooms.getRoom(table.code)!;
    expect(room.seats[hakemSeat]!.connected).toBe(true);

    // Re-sending the same requestId on the replacement socket must be deduplicated per user (not re-applied).
    replacementClient.latestRoomState = null;
    replacementClient.send(
      'game.declareTrump',
      { suit: 'spades', expectedVersion: 2 },
      declareReqId,
    );
    const dupState = await replacementClient.waitForRoomState((_room, view) => view !== null);
    expect(dupState.view!.trumpSuit).toBe('hearts');
    expect(dupState.view!.version).toBe(2);

    replacementClient.close();
    for (const client of table.clients) {
      if (client !== oldClient) client.close();
    }
  }, 60_000);

  it('keeps in-memory room state consistent when startMatch or finalization DB transactions fail, and succeeds on retry', async () => {
    const table = await buildTable();
    for (let i = 0; i < 4; i += 1) {
      table.clients[i].send('room.ready', { ready: true });
    }
    await table.clients[0].waitForRoomState((room) => room.seats.every((s) => s?.ready === true));

    const originalTx = server.runtime.db.tx.bind(server.runtime.db);

    // 1. Fault-inject a DB transaction failure during startMatch
    let failNextTx = true;
    server.runtime.db.tx = (async (fn) => {
      if (failNextTx) {
        failNextTx = false;
        throw new Error('SIMULATED_START_MATCH_DB_TX_FAILURE');
      }
      return originalTx(fn);
    }) as typeof server.runtime.db.tx;

    await expect(server.runtime.rooms.startMatch(table.host.user.id)).rejects.toThrow(
      'SIMULATED_START_MATCH_DB_TX_FAILURE',
    );

    const roomBeforeRetry = server.runtime.rooms.getRoom(table.code)!;
    expect(roomBeforeRetry.status).toBe('ready');
    expect(roomBeforeRetry.game).toBeNull();
    expect(roomBeforeRetry.gameId).toBeNull();
    const ghostMatches = await server.runtime.db.many(
      'SELECT id FROM matches WHERE room_code = $1',
      [table.code],
    );
    expect(ghostMatches).toHaveLength(0);

    // 2. Retry startMatch once DB recovers -> succeeds cleanly!
    const startedRoom = await server.runtime.rooms.startMatch(table.host.user.id);
    expect(startedRoom.status).toBe('playing');
    expect(startedRoom.game).not.toBeNull();
    expect(startedRoom.gameId).toBeTruthy();
    const matchId = startedRoom.gameId!;

    // 2b. Fault-inject a DB write failure during nextRound -> roundNumber and dealSecrets must not advance!
    startedRoom.game = {
      ...startedRoom.game!,
      version: startedRoom.game!.version + 1,
      phase: 'roundOver',
      turn: null,
      scores: [1, 0],
      roundHistory: [
        {
          roundNumber: 1,
          hakem: startedRoom.game!.hakem,
          trumpSuit: 'spades',
          tricksByTeam: [7, 6],
          tricksByPlayer: [4, 2, 3, 4],
          winningTeam: 0,
          pointsAwarded: 1,
          sweep: false,
          scoresAfter: [1, 0],
        },
      ],
    };
    const originalQuery = server.runtime.db.query.bind(server.runtime.db);
    let failNextRoundEvent = true;
    server.runtime.db.query = (async (sql: string, params?: readonly unknown[]) => {
      if (failNextRoundEvent && sql.includes('INSERT INTO match_events')) {
        failNextRoundEvent = false;
        throw new Error('SIMULATED_NEXT_ROUND_EVENT_DB_FAILURE');
      }
      return originalQuery(sql, params);
    }) as typeof server.runtime.db.query;

    await expect(
      server.runtime.rooms.nextRound(table.host.user.id, startedRoom.game!.version),
    ).rejects.toThrow('SIMULATED_NEXT_ROUND_EVENT_DB_FAILURE');
    expect(startedRoom.game!.phase).toBe('roundOver');
    expect(startedRoom.game!.roundNumber).toBe(1);

    // Retry nextRound once DB query recovers -> advances cleanly to Round 2!
    server.runtime.db.query = originalQuery;
    await server.runtime.rooms.nextRound(table.host.user.id, startedRoom.game!.version);
    expect(startedRoom.game!.roundNumber).toBe(2);

    // 3. Fault-inject a DB transaction failure during match finalization
    startedRoom.game = {
      ...startedRoom.game!,
      version: startedRoom.game!.version + 1,
      phase: 'matchOver',
      turn: null,
      scores: [7, 2],
      result: {
        winnerTeam: 0,
        scores: [7, 2],
        roundsPlayed: 2,
        completedAtVersion: startedRoom.game!.version + 1,
      },
    };
    failNextTx = true;
    await expect(server.runtime.rooms.retryFinalizeMatch(table.code)).rejects.toThrow(
      'SIMULATED_START_MATCH_DB_TX_FAILURE',
    );

    // Because the DB transaction failed, resultSaved must still be false and status still playing!
    expect(startedRoom.resultSaved).toBe(false);
    expect(startedRoom.status).toBe('playing');
    const unfinalizedRow = await server.runtime.db.one<{ ended_at: string | null }>(
      'SELECT ended_at FROM matches WHERE id = $1',
      [matchId],
    );
    expect(unfinalizedRow?.ended_at).toBeNull();

    // 4. Retry finalization once DB recovers -> writes final match record and is idempotent on duplicate calls!
    server.runtime.db.tx = originalTx;
    const [firstRetry, secondRetry] = await Promise.all([
      server.runtime.rooms.retryFinalizeMatch(table.code),
      server.runtime.rooms.retryFinalizeMatch(table.code),
    ]);
    expect(firstRetry).toBe(true);
    expect(secondRetry).toBe(false);
    expect(startedRoom.resultSaved).toBe(true);
    expect(startedRoom.status).toBe('finished');

    const finalizedRow = await server.runtime.db.one<{
      winner_team: number;
      score_team0: number;
      score_team1: number;
      ended_at: string | null;
    }>('SELECT winner_team, score_team0, score_team1, ended_at FROM matches WHERE id = $1', [
      matchId,
    ]);
    expect(finalizedRow?.winner_team).toBe(0);
    expect(finalizedRow?.score_team0).toBe(7);
    expect(finalizedRow?.score_team1).toBe(2);
    expect(finalizedRow?.ended_at).toBeTruthy();

    for (const client of table.clients) client.close();
  }, 60_000);
});
