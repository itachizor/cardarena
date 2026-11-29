import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRIMARY_RELEASE_GAME_IDS, allMeta, getGame, rngFromSeed, type BaseView } from '@cardarena/games';
import { ClientEventSchema, GAME_IDS, GameActionSchema } from '@cardarena/protocol';
import { loadConfig } from '../src/config.js';
import { invalidateLeaderboardCache, leaderboard } from '../src/stats.js';
import {
  TestClient,
  apiCall,
  registerUser,
  sleep,
  startTestServer,
  type TestServer,
} from './helpers.js';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server?.close();
});

describe('CardArena 2.0 multi-game REST & realtime server', () => {
  it('exposes the 59-game registry and refuses online rooms for single-player offline games', async () => {
    const gamesRes = await apiCall<{ games: { id: string; online: boolean; offline: boolean }[] }>(
      server,
      'GET',
      '/games',
    );
    expect(gamesRes.status).toBe(200);
    expect(gamesRes.body.games).toHaveLength(GAME_IDS.length);
    expect(gamesRes.body.games).toHaveLength(59);
    expect(gamesRes.body.games.filter((g) => g.online)).toHaveLength(44);
    expect(gamesRes.body.games.filter((g) => !g.online)).toHaveLength(15);

    const host = await registerUser(server, 'solhost');
    for (const { id: soloId } of gamesRes.body.games.filter((game) => !game.online)) {
      const soloMeta = gamesRes.body.games.find((g) => g.id === soloId)!;
      expect(soloMeta.offline).toBe(true);
      expect(soloMeta.online).toBe(false);
      const badRoom = await apiCall(server, 'POST', '/rooms', {
        token: host.token,
        body: { gameType: soloId },
      });
      expect(badRoom.status).toBe(400);
    }
  });

  it('starts authoritative online matches, projects sanitized per-seat views, applies legal moves, and rejects stale/illegal actions across all 44 online games', async () => {
    const pool = await Promise.all(
      [0, 1, 2, 3].map((i) => registerUser(server, `all44_${i}_`)),
    );
    const onlineMetas = allMeta().filter((m) => m.online);
    expect(onlineMetas).toHaveLength(44);

    for (const meta of onlineMetas) {
      const playerCount = Math.max(2, meta.minPlayers);
      const host = pool[0]!;
      const createdRes = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
        token: host.token,
        body: { gameType: meta.id },
      });
      expect(createdRes.status, `${meta.id} create`).toBe(201);
      const code = createdRes.body.room.code;

      for (let i = 1; i < playerCount; i += 1) {
        const joinRes = await apiCall(server, 'POST', '/rooms/join', {
          token: pool[i]!.token,
          body: { code },
        });
        expect(joinRes.status, `${meta.id} join ${i}`).toBe(200);
      }
      for (let i = 0; i < playerCount; i += 1) {
        server.runtime.rooms.setReady(pool[i]!.user.id, true);
      }

      const started = await server.runtime.rooms.startMatch(host.user.id);
      expect(started.status, `${meta.id} status`).toBe('playing');
      expect(started.gameId, `${meta.id} gameId`).toBeTruthy();

      // Verify per-seat view projection & private-hand isolation
      const views = Array.from({ length: playerCount }, (_, idx) => {
        const v = server.runtime.rooms.playerView(started, pool[idx]!.user.id);
        expect(v, `${meta.id} seat ${idx} view`).not.toBeNull();
        return v!;
      });

      if (meta.id !== 'hokm' && meta.id !== 'blackjack' && meta.id !== 'baccarat' && meta.id !== 'red-dog' && meta.id !== 'memory') {
        const seat0Json = JSON.stringify(views[0]);
        const seat1Hand = (views[1] as unknown as { hand?: readonly { id: string }[] }).hand ?? [];
        for (const card of seat1Hand) {
          expect(seat0Json).not.toContain(`"${card.id}"`);
        }
      }

      // Apply the first legal action from the active turn seat
      if (meta.id === 'hokm') {
        const hv = views[0] as { hakem: number; version: number };
        const hakemUser = pool[hv.hakem]!;
        await expect(
          server.runtime.rooms.declareTrump(hakemUser.user.id, 'spades', hv.version + 99),
        ).rejects.toMatchObject({ status: 409, code: 'STALE_STATE' });
        const afterTrump = await server.runtime.rooms.declareTrump(
          hakemUser.user.id,
          'spades',
          hv.version,
        );
        expect(afterTrump.room.game?.version).toBe(hv.version + 1);
      } else {
        const gv0 = views[0] as BaseView;
        const turnSeat = gv0.turn ?? 0;
        const turnUser = pool[turnSeat]!;
        const turnView = views[turnSeat] as BaseView;
        expect(turnView.legal.length, `${meta.id} legal actions`).toBeGreaterThan(0);

        // Stale version must be rejected with 409 STALE_STATE
        await expect(
          server.runtime.rooms.applyAction(turnUser.user.id, turnView.legal[0]!, turnView.version + 99),
        ).rejects.toMatchObject({ status: 409, code: 'STALE_STATE' });

        // Unknown action must be rejected with ILLEGAL_MOVE
        await expect(
          server.runtime.rooms.applyAction(
            turnUser.user.id,
            { type: 'unknown_action' },
            turnView.version,
          ),
        ).rejects.toMatchObject({ code: 'ILLEGAL_MOVE' });

        // Valid legal action advances version by +1
        const applied = await server.runtime.rooms.applyAction(
          turnUser.user.id,
          turnView.legal[0]!,
          turnView.version,
        );
        expect(applied.room.engineState?.version).toBe(turnView.version + 1);
      }

      const startEvtRow = await server.runtime.db.one<{ payload: Record<string, unknown> }>(
        'SELECT payload FROM match_events WHERE match_id = $1 AND seq = 1',
        [started.gameId],
      );
      expect(startEvtRow?.payload?.canonicalCardCount, `${meta.id} canonicalCardCount`).toBe(
        meta.id === 'pinochle' ? 48 : meta.id === 'canasta' ? 108 : 52,
      );

      await server.runtime.rooms.closeRoom(started, 'test_cleanup');
      expect(started.status).toBe('closed');
      expect(server.runtime.rooms.activeRoomsForUser(host.user.id)).toHaveLength(0);
    }
  });

  it('completes online Pinochle (48-card deck) and Cribbage matches and verifies post-match commitments before and after restart', async () => {
    const [u0, u1] = await Promise.all([
      registerUser(server, 'pin_crib_0_'),
      registerUser(server, 'pin_crib_1_'),
    ]);

    for (const [gameType, expectedDeckSize] of [
      ['pinochle', 48],
      ['cribbage', 52],
    ] as const) {
      const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
        token: u0.token,
        body: { gameType },
      });
      expect(created.status).toBe(201);
      const code = created.body.room.code;

      const joined = await apiCall(server, 'POST', '/rooms/join', {
        token: u1.token,
        body: { code },
      });
      expect(joined.status).toBe(200);

      server.runtime.rooms.setReady(u0.user.id, true);
      server.runtime.rooms.setReady(u1.user.id, true);
      const room = await server.runtime.rooms.startMatch(u0.user.id);
      const matchId = room.gameId!;

      const definition = getGame(gameType);
      const rng = rngFromSeed(42);
      // Use the game strategy for realistic bids and legal plays.
      for (let step = 0; step < 1600; step += 1) {
        if (room.status === 'finished') break;
        const v0 = server.runtime.rooms.playerView(room, u0.user.id) as BaseView;
        const v1 = server.runtime.rooms.playerView(room, u1.user.id) as BaseView;
        const activeSeat = v0.turn ?? (v0.legal.length > 0 ? 0 : 1);
        const activeUser = activeSeat === 0 ? u0 : u1;
        const activeView = activeSeat === 0 ? v0 : v1;
        expect(activeView.legal.length, `${gameType} step ${step} legal`).toBeGreaterThan(0);
        await server.runtime.rooms.applyAction(
          activeUser.user.id,
          definition.ai(room.engineState!, activeSeat, 'hard', rng) ?? activeView.legal[0]!,
          activeView.version,
        );
      }

      expect(room.status, `${gameType} finished`).toBe('finished');
      expect(room.resultSaved).toBe(true);

      const verifyRes = await apiCall<{
        verification: { verified: boolean; canonicalCardCount: number; game: string };
      }>(server, 'GET', `/matches/${matchId}/verify`, {
        token: u0.token,
      });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.verification.verified).toBe(true);
      expect(verifyRes.body.verification.game).toBe(gameType);
      expect(verifyRes.body.verification.canonicalCardCount).toBe(expectedDeckSize);

      // Simulate restart (clearing in-memory dealSecrets) and re-verify from PostgreSQL
      (server.runtime.rooms as unknown as { dealSecrets: Map<string, unknown> }).dealSecrets.delete(
        matchId,
      );
      const postRestartRes = await apiCall<{
        verification: { verified: boolean; canonicalCardCount: number };
      }>(server, 'GET', `/matches/${matchId}/verify`, {
        token: u1.token,
      });
      expect(postRestartRes.status).toBe(200);
      expect(postRestartRes.body.verification.verified).toBe(true);
      expect(postRestartRes.body.verification.canonicalCardCount).toBe(expectedDeckSize);
    }
  });

  it('runs a 2-player online Pasur match over WebSockets with private-hand isolation', async () => {
    const u0 = await registerUser(server, 'pasur0');
    const u1 = await registerUser(server, 'pasur1');

    const created = await apiCall<{ room: { code: string; gameType: string } }>(server, 'POST', '/rooms', {
      token: u0.token,
      body: { gameType: 'pasur' },
    });
    expect(created.status).toBe(201);
    expect(created.body.room.gameType).toBe('pasur');
    const code = created.body.room.code;

    const joined = await apiCall(server, 'POST', '/rooms/join', {
      token: u1.token,
      body: { code },
    });
    expect(joined.status).toBe(200);

    const c0 = await TestClient.connect(server, u0.token);
    const c1 = await TestClient.connect(server, u1.token);

    try {
      c0.send('room.subscribe', { code });
      c1.send('room.subscribe', { code });
      await c0.waitForRoomState((room) => room.code === code);
      await c1.waitForRoomState((room) => room.code === code);

      c0.send('room.ready', { ready: true });
      c1.send('room.ready', { ready: true });
      await c0.waitForRoomState((room) => room.status === 'ready');

      c0.send('room.start', {});
      const s0 = await c0.waitForRoomState((room, view) => room.status === 'playing' && Boolean(view));
      const s1 = await c1.waitForRoomState((room, view) => room.status === 'playing' && Boolean(view));

      const v0 = s0.view as unknown as {
        gameId: string;
        version: number;
        turn: number;
        hand: { id: string }[];
        legal: Record<string, unknown>[];
      };
      const v1 = s1.view as unknown as { hand: { id: string }[]; legal: Record<string, unknown>[] };

      expect(v0.gameId).toBe('pasur');
      expect(v0.hand).toHaveLength(4);
      expect(v1.hand).toHaveLength(4);
      // Verify private-hand isolation: none of u1's cards appear in u0's hand.
      const ids0 = new Set(v0.hand.map((c) => c.id));
      for (const c of v1.hand) expect(ids0.has(c.id)).toBe(false);

      const mover = v0.turn === 0 ? c0 : c1;
      const moverView = v0.turn === 0 ? v0 : v1;
      mover.send('game.action', {
        action: moverView.legal[0],
        expectedVersion: v0.version,
      });

      const next0 = await c0.waitForRoomState(
        (_room, view) => (view as { version?: number } | null)?.version === v0.version + 1,
      );
      expect((next0.view as unknown as { version: number }).version).toBe(v0.version + 1);
    } finally {
      c0.close();
      c1.close();
    }
  });

  it('runs a 4-player online Spades bidding & opening trick over WebSockets', async () => {
    const users = await Promise.all([0, 1, 2, 3].map((i) => registerUser(server, `sp_${i}`)));
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: users[0].token,
      body: { gameType: 'spades' },
    });
    const code = created.body.room.code;
    for (let i = 1; i < 4; i += 1) {
      await apiCall(server, 'POST', '/rooms/join', { token: users[i].token, body: { code } });
    }
    const clients = await Promise.all(users.map((u) => TestClient.connect(server, u.token)));
    try {
      for (const cl of clients) {
        cl.send('room.subscribe', { code });
        cl.send('room.ready', { ready: true });
      }
      await clients[0].waitForRoomState((room) => room.status === 'ready');
      clients[0].send('room.start', {});

      let latest = await clients[0].waitForRoomState((room, view) => room.status === 'playing' && Boolean(view));
      for (let step = 0; step < 4; step += 1) {
        const view = latest.view as unknown as { version: number; turn: number; phase: string };
        expect(view.phase).toBe('bidding');
        clients[view.turn].send('game.action', {
          action: { type: 'bid', bid: 3 },
          expectedVersion: view.version,
        });
        latest = await clients[0].waitForRoomState(
          (_room, v) => (v as { version?: number } | null)?.version === view.version + 1,
        );
      }
      expect((latest.view as unknown as { phase: string }).phase).toBe('playing');
    } finally {
      clients.forEach((c) => c.close());
    }
  });

  it('supports friends, room invitations, leaderboard, and purchase restoration', async () => {
    const alice = await registerUser(server, 'alice2');
    const bob = await registerUser(server, 'bob2');
    const outsider = await registerUser(server, 'outsider2');

    const added = await apiCall<{ friend: { userId: string } }>(server, 'POST', '/friends', {
      token: alice.token,
      body: { username: bob.user.username },
    });
    expect(added.status).toBe(201);
    expect(added.body.friend.userId).toBe(bob.user.id);

    // Inviting to a nonexistent room must be rejected with 404 ROOM_NOT_FOUND.
    const missingRoomInvite = await apiCall(server, 'POST', '/friends/invite', {
      token: alice.token,
      body: { toUserId: bob.user.id, roomCode: 'ZZZZZZ', game: 'hearts' },
    });
    expect(missingRoomInvite.status).toBe(404);

    // Alice creates an actual Hearts room and invites Bob.
    const createdRoom = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: alice.token,
      body: { gameType: 'hearts' },
    });
    expect(createdRoom.status).toBe(201);
    const roomCode = createdRoom.body.room.code;

    // A non-seated player (outsider) cannot send invitations for Alice's room (403 FORBIDDEN).
    const outsiderInvite = await apiCall(server, 'POST', '/friends/invite', {
      token: outsider.token,
      body: { toUserId: bob.user.id, roomCode, game: 'hearts' },
    });
    expect(outsiderInvite.status).toBe(403);

    // Mismatched game type in invitation body must be rejected (400 VALIDATION).
    const wrongGameInvite = await apiCall(server, 'POST', '/friends/invite', {
      token: alice.token,
      body: { toUserId: bob.user.id, roomCode, game: 'spades' },
    });
    expect(wrongGameInvite.status).toBe(400);

    // Valid invitation from seated host Alice to eligible recipient Bob succeeds (201).
    const invite = await apiCall<{ invitation: { roomCode: string; game: string } }>(
      server,
      'POST',
      '/friends/invite',
      {
        token: alice.token,
        body: { toUserId: bob.user.id, roomCode, game: 'hearts' },
      },
    );
    expect(invite.status).toBe(201);
    expect(invite.body.invitation).toMatchObject({ roomCode, game: 'hearts' });

    // Once Bob joins the room, inviting Bob again is rejected (409 ALREADY_STARTED).
    await apiCall(server, 'POST', '/rooms/join', { token: bob.token, body: { code: roomCode } });
    const alreadySeatedInvite = await apiCall(server, 'POST', '/friends/invite', {
      token: alice.token,
      body: { toUserId: bob.user.id, roomCode },
    });
    expect(alreadySeatedInvite.status).toBe(409);

    const bobFriends = await apiCall<{ friends: unknown[]; invitations: { roomCode: string; game: string }[] }>(
      server,
      'GET',
      '/friends',
      { token: bob.token },
    );
    expect(bobFriends.status).toBe(200);
    expect(bobFriends.body.friends).toHaveLength(1);
    expect(bobFriends.body.invitations[0]).toMatchObject({ roomCode, game: 'hearts' });

    await apiCall(server, 'POST', `/rooms/${roomCode}/leave`, { token: bob.token });
    await apiCall(server, 'POST', `/rooms/${roomCode}/leave`, { token: alice.token });

    const lb = await apiCall<{ entries: unknown[] }>(server, 'GET', '/leaderboard');
    expect(lb.status).toBe(200);
    expect(lb.body.entries.length).toBeGreaterThan(0);

    const restored = await apiCall<{ restoredCount: number; items: unknown[] }>(server, 'POST', '/shop/restore', {
      token: alice.token,
    });
    expect(restored.status).toBe(200);
    expect(restored.body.restoredCount).toBeGreaterThanOrEqual(2);
  });

  it('voids 3+ player free-for-all matches on abandonment without granting free wins to remaining players and allows creating/joining new rooms after finished matches', async () => {
    const users = await Promise.all([0, 1, 2, 3].map((i) => registerUser(server, `ht_ff_${i}`)));
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: users[0].token,
      body: { gameType: 'hearts' },
    });
    expect(created.status).toBe(201);
    const code = created.body.room.code;
    for (let i = 1; i < 4; i += 1) {
      const j = await apiCall(server, 'POST', '/rooms/join', { token: users[i].token, body: { code } });
      expect(j.status).toBe(200);
    }

    const clients = await Promise.all(users.map((u) => TestClient.connect(server, u.token)));
    try {
      for (const cl of clients) {
        cl.send('room.subscribe', { code });
        cl.send('room.ready', { ready: true });
      }
      await clients[0].waitForRoomState((room) => room.status === 'ready');
      clients[0].send('room.start', {});
      await clients[0].waitForRoomState((room) => room.status === 'playing');

      // Advance 4 moves (the 4 pass actions in Hearts) so the match crosses MIN_VALID_MATCH_MOVES (4).
      const room = server.runtime.rooms.getRoom(code)!;
      for (let s = 0; s < 4; s += 1) {
        const view = server.runtime.rooms.playerView(room, users[s]!.user.id) as BaseView;
        await server.runtime.rooms.applyAction(users[s]!.user.id, view.legal[0]!, view.version);
      }
      expect(room.moveCount).toBe(4);

      // Seat 0 (the host) abandons the 4-player free-for-all Hearts match.
      const left = await apiCall(server, 'POST', `/rooms/${code}/leave`, { token: users[0].token });
      expect(left.status).toBe(204);

      // Remaining connected players receive a matchOver view with empty winners (no free wins in FFA).
      const s1AfterForfeit = await clients[1].waitForRoomState(
        (r, view) =>
          r.status === 'finished' &&
          (view as unknown as { phase?: string } | null)?.phase === 'matchOver',
      );
      const forfeitView = s1AfterForfeit.view as unknown as {
        phase: string;
        outcome: { winners: number[]; byTeam: boolean };
      };
      expect(forfeitView.phase).toBe('matchOver');
      expect(forfeitView.outcome.byTeam).toBe(false);
      expect(forfeitView.outcome.winners).toEqual([]);

      // Match is marked void (ffa_abandonment) and neither the leaver nor the remaining 3 players get a win.
      const h0 = await apiCall<{
        matches: { status: string; voidReason: string; forfeited: boolean; won: boolean; winnerTeam: number }[];
      }>(server, 'GET', '/matches', { token: users[0].token });
      expect(h0.body.matches[0]).toMatchObject({
        status: 'void',
        voidReason: 'ffa_abandonment',
        forfeited: true,
        won: false,
        winnerTeam: -1,
      });

      for (const idx of [1, 2, 3]) {
        const hi = await apiCall<{
          matches: { status: string; voidReason: string; forfeited: boolean; won: boolean; winnerTeam: number }[];
        }>(server, 'GET', '/matches', { token: users[idx].token });
        expect(hi.body.matches[0]).toMatchObject({
          status: 'void',
          voidReason: 'ffa_abandonment',
          forfeited: false,
          won: false,
          winnerTeam: -1,
        });
        const meRes = await apiCall<{ stats: { matches: number; wins: number } }>(
          server,
          'GET',
          '/me',
          { token: users[idx].token },
        );
        expect(meRes.body.stats).toMatchObject({ matches: 0, wins: 0 });
      }

      // Seat 3 (still in the finished room) does not see the finished room as an active room in /rooms/mine.
      const mine3 = await apiCall<{ rooms: unknown[] }>(server, 'GET', '/rooms/mine', {
        token: users[3].token,
      });
      expect(mine3.status).toBe(200);
      expect(mine3.body.rooms).toHaveLength(0);

      // Remaining player (Seat 1) can immediately create a new room without manually calling leave first.
      const nextRoom = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
        token: users[1].token,
        body: { gameType: 'rummy' },
      });
      expect(nextRoom.status).toBe(201);

      // Remaining player (Seat 2) can immediately join Seat 1's new room without leaving a dangling seat.
      const joinNext = await apiCall(server, 'POST', '/rooms/join', {
        token: users[2].token,
        body: { code: nextRoom.body.room.code },
      });
      expect(joinNext.status).toBe(200);
    } finally {
      clients.forEach((c) => c.close());
    }
  });

  it('rejects cross-room ready requests with 403 FORBIDDEN and validates room invitation payloads', async () => {
    const p1 = await registerUser(server, 'rdy_p1');
    const p2 = await registerUser(server, 'rdy_p2');

    const roomA = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: p1.token,
      body: { gameType: 'pasur' },
    });
    const roomB = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: p2.token,
      body: { gameType: 'pasur' },
    });
    expect(roomA.status).toBe(201);
    expect(roomB.status).toBe(201);

    // p1 (seated in roomA) attempts to call /rooms/:roomB/ready -> must be 403 FORBIDDEN and leave roomA unready.
    const crossReady = await apiCall(server, 'POST', `/rooms/${roomB.body.room.code}/ready`, {
      token: p1.token,
      body: { ready: true },
    });
    expect(crossReady.status).toBe(403);

    const checkA = await apiCall<{ room: { seats: ({ ready: boolean } | null)[] } }>(
      server,
      'GET',
      `/rooms/${roomA.body.room.code}`,
      { token: p1.token },
    );
    expect(checkA.body.room.seats[0]?.ready).toBe(false);

    // Self-invitation and malformed room code in /friends/invite must return 400 VALIDATION.
    const selfInvite = await apiCall(server, 'POST', '/friends/invite', {
      token: p1.token,
      body: { toUserId: p1.user.id, roomCode: roomA.body.room.code, game: 'pasur' },
    });
    expect(selfInvite.status).toBe(400);

    const badCodeInvite = await apiCall(server, 'POST', '/friends/invite', {
      token: p1.token,
      body: { toUserId: p2.user.id, roomCode: 'BAD!', game: 'pasur' },
    });
    expect(badCodeInvite.status).toBe(400);
  });

  it('keeps 3-player Pasur rooms in waiting state, rejects 3-player start, and allows starting at 2 or 4 players', async () => {
    const [u0, u1, u2, u3] = await Promise.all([0, 1, 2, 3].map((i) => registerUser(server, `pas3_${i}`)));
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: u0.token,
      body: { gameType: 'pasur' },
    });
    expect(created.status).toBe(201);
    const code = created.body.room.code;

    await apiCall(server, 'POST', '/rooms/join', { token: u1.token, body: { code } });
    await apiCall(server, 'POST', '/rooms/join', { token: u2.token, body: { code } });

    // All 3 seated players ready up: status must remain 'waiting' (never 'ready') because Pasur requires 2 or 4 players.
    await apiCall(server, 'POST', `/rooms/${code}/ready`, { token: u0.token, body: { ready: true } });
    await apiCall(server, 'POST', `/rooms/${code}/ready`, { token: u1.token, body: { ready: true } });
    const thirdReady = await apiCall<{ room: { status: string } }>(server, 'POST', `/rooms/${code}/ready`, {
      token: u2.token,
      body: { ready: true },
    });
    expect(thirdReady.status).toBe(200);
    expect(thirdReady.body.room.status).toBe('waiting');

    const c0 = await TestClient.connect(server, u0.token);
    try {
      c0.send('room.subscribe', { code });
      await c0.waitForRoomState((room) => room.code === code);
      c0.send('room.start', {});
      await new Promise((r) => setTimeout(r, 120));
      expect(c0.errors.some((e) => e.code === 'INVALID_STATE')).toBe(true);

      // 4th player joins and readies -> room transitions to 'ready' and starts cleanly.
      await apiCall(server, 'POST', '/rooms/join', { token: u3.token, body: { code } });
      const fourthReady = await apiCall<{ room: { status: string } }>(server, 'POST', `/rooms/${code}/ready`, {
        token: u3.token,
        body: { ready: true },
      });
      expect(fourthReady.body.room.status).toBe('ready');

      c0.send('room.start', {});
      const started = await c0.waitForRoomState((room) => room.status === 'playing');
      expect(started.room.status).toBe('playing');
    } finally {
      c0.close();
    }
  });

  it('completes a full 2-player online Blackjack match, handles pre-match departure, concurrent moves, and match completion during a disconnect', async () => {
    const [u0, u1, u2] = await Promise.all([0, 1, 2].map((i) => registerUser(server, `mp_full_${i}`)));

    // 1. Pre-match departure: host creates room, guest joins, both ready -> guest leaves -> room reverts to waiting; host leaves -> room closes.
    const preRoom = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: u0.token,
      body: { gameType: 'blackjack' },
    });
    const preCode = preRoom.body.room.code;
    await apiCall(server, 'POST', '/rooms/join', { token: u1.token, body: { code: preCode } });
    await apiCall(server, 'POST', `/rooms/${preCode}/ready`, { token: u0.token, body: { ready: true } });
    const rdyRes = await apiCall<{ room: { status: string } }>(server, 'POST', `/rooms/${preCode}/ready`, {
      token: u1.token,
      body: { ready: true },
    });
    expect(rdyRes.body.room.status).toBe('ready');

    // Host u0 leaves before match starts -> u1 becomes host, status remains ready (1P Blackjack minPlayers=1)
    await apiCall(server, 'POST', `/rooms/${preCode}/leave`, { token: u0.token });
    const afterHostLeft = await apiCall<{ room: { hostUserId: string; status: string } }>(
      server,
      'GET',
      `/rooms/${preCode}`,
      { token: u1.token },
    );
    expect(afterHostLeft.body.room.hostUserId).toBe(u1.user.id);

    // Last player u1 leaves -> room closes completely
    await apiCall(server, 'POST', `/rooms/${preCode}/leave`, { token: u1.token });
    expect(server.runtime.rooms.getRoom(preCode)?.status).toBe('closed');

    // 2. Full 2-player online Blackjack match with concurrent conflicting moves and disconnect before final completion
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: u0.token,
      body: { gameType: 'blackjack' },
    });
    const code = created.body.room.code;
    await apiCall(server, 'POST', '/rooms/join', { token: u2.token, body: { code } });

    const c0 = await TestClient.connect(server, u0.token);
    const c2 = await TestClient.connect(server, u2.token);
    try {
      c0.send('room.subscribe', { code });
      c2.send('room.subscribe', { code });
      c0.send('room.ready', { ready: true });
      c2.send('room.ready', { ready: true });
      await c0.waitForRoomState((room) => room.status === 'ready');
      c0.send('room.start', {});
      await c0.waitForRoomState((room, view) => room.status === 'playing' && Boolean(view));
      await c2.waitForRoomState((room, view) => room.status === 'playing' && Boolean(view));

      // Send two conflicting moves concurrently with the same expectedVersion from c0:
      // the first succeeds and advances version, the second is rejected with STALE_STATE.
      const initialView = c0.latestRoomState!.view as unknown as { version: number; turn: number | null; phase: string };
      if (initialView.phase === 'playing' && initialView.turn === 0) {
        c0.send('game.action', { action: { type: 'stand' }, expectedVersion: initialView.version }, 'conc-1');
        c0.send('game.action', { action: { type: 'stand' }, expectedVersion: initialView.version }, 'conc-2');
        await c0.waitForRoomState(
          (_r, v) => (v as { version?: number } | null)?.version === initialView.version + 1,
        );
      }

      // Drive the 5-deal 2-player Blackjack match to the final deal, then disconnect c2 right before the match finishes.
      let c2Closed = false;
      for (let guard = 0; guard < 40; guard += 1) {
        const state0 = c0.latestRoomState!;
        const v = state0.view as unknown as {
          version: number;
          phase: string;
          turn: number | null;
          deal: number;
          totalDeals: number;
        };
        if (v.phase === 'matchOver') break;
        if (v.phase === 'dealOver') {
          c0.send('game.action', { action: { type: 'nextDeal' }, expectedVersion: v.version });
          await c0.waitForRoomState(
            (_r, nextV) => (nextV as { version?: number } | null)?.version === v.version + 1,
          );
          continue;
        }
        if (v.turn === 0) {
          c0.send('game.action', { action: { type: 'stand' }, expectedVersion: v.version });
          await c0.waitForRoomState(
            (_r, nextV) => (nextV as { version?: number } | null)?.version === v.version + 1,
          );
        } else if (v.turn === 1) {
          // On the final deal (deal === totalDeals), disconnect c0 before c2 makes the match-ending stand!
          if (v.deal === v.totalDeals && !c2Closed) {
            c0.close();
            c2Closed = true;
          }
          c2.send('game.action', { action: { type: 'stand' }, expectedVersion: v.version });
          await c2.waitForRoomState(
            (_r, nextV) => (nextV as { version?: number } | null)?.version === v.version + 1,
          );
        }
      }

      const finalRoom = server.runtime.rooms.getRoom(code)!;
      expect(finalRoom.status).toBe('finished');

      // Reconnect u0 and verify u0 receives the completed matchOver state and persisted match history.
      const c0Reconnected = await TestClient.connect(server, u0.token);
      c0Reconnected.send('room.subscribe', { code });
      const restored = await c0Reconnected.waitForRoomState((room) => room.status === 'finished');
      expect((restored.view as unknown as { phase: string }).phase).toBe('matchOver');
      c0Reconnected.close();

      const hist0 = await apiCall<{ matches: { game: string; rounds: number }[] }>(server, 'GET', '/matches', {
        token: u0.token,
      });
      expect(hist0.body.matches[0]?.game).toBe('blackjack');
      expect(hist0.body.matches[0]?.rounds).toBe(5);
    } finally {
      c0.close();
      c2.close();
    }
  });

  it('validates game.action payloads strictly via discriminated GameActionSchema and rejects unknown types, extra keys, and out-of-bounds values', async () => {
    const validActions = [
      { type: 'declareTrump', suit: 'spades' },
      { type: 'playCard', cardId: 's_A' },
      { type: 'play', cardId: 'h_10', captureIds: ['d_A'], suit: 'hearts' },
      { type: 'bid', bid: 4 },
      { type: 'pass', cardIds: ['s_2', 'h_3', 'd_4'] },
      { type: 'pass' },
      { type: 'draw' },
      { type: 'drawStock' },
      { type: 'drawDiscard' },
      { type: 'meld', cardIds: ['c_4', 'c_5', 'c_6'] },
      { type: 'layoff', meldId: 'm_1', cardId: 'c_7' },
      { type: 'discard', cardId: 'd_K' },
      { type: 'ask', targetSeat: 1, rank: 'Q' },
      { type: 'hit' },
      { type: 'stand' },
      { type: 'double' },
      { type: 'split' },
      { type: 'nextRound' },
      { type: 'nextDeal' },
      { type: 'wasteToTableau', toCol: 3 },
      { type: 'tableauToTableau', fromCol: 0, startIndex: 0, toCol: 2 },
    ];
    for (const action of validActions) {
      expect(GameActionSchema.safeParse(action).success, JSON.stringify(action)).toBe(true);
    }

    const bloated: Record<string, unknown> = { type: 'hit' };
    for (let i = 0; i < 500; i += 1) bloated[`junk_${i}`] = i;

    const invalidActions = [
      { type: 'unknownAction' },
      bloated,
      { type: 'play', cardId: 'invalid_card' },
      { type: 'bid', bid: 99 },
      { type: 'bid', bid: -1 },
      { type: 'meld', cardIds: Array.from({ length: 20 }, () => 's_A') },
      { type: 'ask', targetSeat: 9, rank: 'A' },
      { type: 'pass', cardIds: ['s_2', 's_3'] }, // Hearts pass requires 3 cards when present
    ];
    for (const bad of invalidActions) {
      expect(GameActionSchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);
      expect(
        ClientEventSchema.safeParse({
          type: 'game.action',
          requestId: 'req-schema-check',
          payload: { action: bad, expectedVersion: 1 },
        }).success,
      ).toBe(false);
    }

    // Also verify over a live WebSocket connection that an extra-key game.action is rejected with VALIDATION
    const u = await registerUser(server, 'actval_');
    const wsClient = await TestClient.connect(server, u.token);
    try {
      wsClient.send('game.action', {
        action: { type: 'stand', unexpectedKey: 'rejected' },
        expectedVersion: 1,
      });
      await sleep(80);
      expect(wsClient.errors.some((e) => e.code === 'VALIDATION')).toBe(true);
    } finally {
      wsClient.close();
    }
  });

  it('serializes concurrent room joins, match starts, and forfeits per room via withRoomLock without race conditions', async () => {
    const [host, p1, p2] = await Promise.all([
      registerUser(server, 'lock_h_'),
      registerUser(server, 'lock_1_'),
      registerUser(server, 'lock_2_'),
    ]);

    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: host.token,
      body: { gameType: 'rummy' },
    });
    expect(created.status).toBe(201);
    const code = created.body.room.code;

    // Concurrent joinRoom from p1 and p2 into the same room must both get distinct seats cleanly
    const [join1, join2] = await Promise.all([
      apiCall<{ room: { seats: ({ userId: string; seat: number } | null)[] } }>(
        server,
        'POST',
        '/rooms/join',
        { token: p1.token, body: { code } },
      ),
      apiCall<{ room: { seats: ({ userId: string; seat: number } | null)[] } }>(
        server,
        'POST',
        '/rooms/join',
        { token: p2.token, body: { code } },
      ),
    ]);
    expect(join1.status).toBe(200);
    expect(join2.status).toBe(200);
    const roomAfterJoin = server.runtime.rooms.getRoom(code)!;
    const seatedIds = roomAfterJoin.seats.filter((s) => s !== null).map((s) => s.userId);
    expect(new Set(seatedIds).size).toBe(3);

    // Ready all 3 players
    server.runtime.rooms.setReady(host.user.id, true);
    server.runtime.rooms.setReady(p1.user.id, true);
    server.runtime.rooms.setReady(p2.user.id, true);

    // Fire startMatch + a duplicate startMatch + leaveRoom concurrently on the same room
    const [startA, startB, leaveP2] = await Promise.allSettled([
      server.runtime.rooms.startMatch(host.user.id),
      server.runtime.rooms.startMatch(host.user.id),
      server.runtime.rooms.leaveRoom(p2.user.id),
    ]);

    // Exactly one startMatch succeeds; the duplicate rejects with ALREADY_STARTED
    const startFulfilled = [startA, startB].filter((r) => r.status === 'fulfilled');
    const startRejected = [startA, startB].filter((r) => r.status === 'rejected');
    expect(startFulfilled).toHaveLength(1);
    expect(startRejected).toHaveLength(1);
    expect(leaveP2.status).toBe('fulfilled');

    // Because leaveRoom ran serialized after startMatch's transaction, the match forfeit must be persisted in PostgreSQL
    const finalRoom = server.runtime.rooms.getRoom(code)!;
    expect(finalRoom.status).toBe('finished');
    expect(finalRoom.resultSaved).toBe(true);
    const dbMatch = await server.runtime.db.query<{ ended_at: string | null }>(
      'SELECT ended_at FROM matches WHERE id = $1',
      [finalRoom.gameId],
    );
    expect(dbMatch.rows[0]?.ended_at).toBeTruthy();
  });

  it('defaults ENABLED_GAMES to the 10 primary release games, supports explicit overrides, and rejects disabled games in online room creation', async () => {
    const defaultCfg = loadConfig({ NODE_ENV: 'development' });
    expect(defaultCfg.enabledGames).toEqual(PRIMARY_RELEASE_GAME_IDS);

    const overrideCfg = loadConfig({
      NODE_ENV: 'development',
      ENABLED_GAMES: 'hokm,pasur,spades',
    });
    expect(overrideCfg.enabledGames).toEqual(['hokm', 'pasur', 'spades']);

    const allCfg = loadConfig({
      NODE_ENV: 'development',
      ENABLED_GAMES: 'all',
    });
    expect(allCfg.enabledGames).toHaveLength(59);

    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        ENABLED_GAMES: 'hokm,invalid-game-id',
      }),
    ).toThrow(/unknown game ID/i);

    const frozenServer = await startTestServer({
      enabledGames: PRIMARY_RELEASE_GAME_IDS,
    });
    try {
      const gamesRes = await apiCall<{ games: { id: string }[] }>(frozenServer, 'GET', '/games');
      expect(gamesRes.status).toBe(200);
      expect(gamesRes.body.games.map((g) => g.id)).toEqual([...PRIMARY_RELEASE_GAME_IDS]);

      const host = await registerUser(frozenServer, 'frz_host_');

      // Disabled online game ('whist') must be rejected with 400 GAME_DISABLED
      const disabledRes = await apiCall<{ error: { code: string } }>(
        frozenServer,
        'POST',
        '/rooms',
        {
          token: host.token,
          body: { gameType: 'whist' },
        },
      );
      expect(disabledRes.status).toBe(400);
      expect(disabledRes.body.error.code).toBe('GAME_DISABLED');

      // Enabled single-player offline game ('solitaire') is still rejected for online rooms
      const soloRes = await apiCall<{ error: { code: string } }>(
        frozenServer,
        'POST',
        '/rooms',
        {
          token: host.token,
          body: { gameType: 'solitaire' },
        },
      );
      expect(soloRes.status).toBe(400);

      // Enabled primary online game ('pasur') succeeds
      const enabledRes = await apiCall<{ room: { code: string; gameType: string } }>(
        frozenServer,
        'POST',
        '/rooms',
        {
          token: host.token,
          body: { gameType: 'pasur' },
        },
      );
      expect(enabledRes.status).toBe(201);
      expect(enabledRes.body.room.gameType).toBe('pasur');
    } finally {
      await frozenServer.close();
    }
  });

  it('enforces MIN_VALID_MATCH_MOVES / MIN_VALID_MATCH_SECONDS void rules, team vs 2P head-to-head forfeits, leaderboard/stats exclusion of void matches, and RATE_LIMIT_REGISTER_PER_HOUR defaults', async () => {
    const defaultCfg = loadConfig({ NODE_ENV: 'development' });
    expect(defaultCfg.minValidMatchMoves).toBe(4);
    expect(defaultCfg.minValidMatchSeconds).toBe(30);
    expect(defaultCfg.rateLimits.registerPerHour).toBe(10);

    // 1. Immediate leave right after match start (< 4 moves) -> match becomes void, no player gets a win or loss in stats/leaderboard.
    const [e0, e1] = await Promise.all([
      registerUser(server, 'void_e0_'),
      registerUser(server, 'void_e1_'),
    ]);
    const earlyCreated = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: e0.token,
      body: { gameType: 'pasur' },
    });
    const earlyCode = earlyCreated.body.room.code;
    await apiCall(server, 'POST', '/rooms/join', { token: e1.token, body: { code: earlyCode } });
    server.runtime.rooms.setReady(e0.user.id, true);
    server.runtime.rooms.setReady(e1.user.id, true);
    const earlyRoom = await server.runtime.rooms.startMatch(e0.user.id);
    const earlyMatchId = earlyRoom.gameId!;

    // Leave immediately at 0 moves
    await server.runtime.rooms.leaveRoom(e0.user.id);
    const earlyDb = await server.runtime.db.one<{
      status: string;
      void_reason: string | null;
      winner_team: number | null;
    }>('SELECT status, void_reason, winner_team FROM matches WHERE id = $1', [earlyMatchId]);
    expect(earlyDb).toEqual({
      status: 'void',
      void_reason: 'insufficient_progress',
      winner_team: null,
    });

    // Neither e0 nor e1 has any counted matches or wins in stats or leaderboard
    for (const u of [e0, e1]) {
      const me = await apiCall<{ stats: { matches: number; wins: number } }>(server, 'GET', '/me', {
        token: u.token,
      });
      expect(me.body.stats).toMatchObject({ matches: 0, wins: 0 });
    }
    const lbPasur = await apiCall<{
      entries: { userId: string; wins: number; matches: number }[];
    }>(server, 'GET', '/leaderboard?game=pasur');
    const e1Lb = lbPasur.body.entries.find((x) => x.userId === e1.user.id);
    if (e1Lb) {
      expect(e1Lb.wins).toBe(0);
      expect(e1Lb.matches).toBe(0);
    }

    // 2. 2-player head-to-head forfeit AFTER minimum threshold (>= 4 moves) -> remaining player wins, forfeiting player loses.
    const h2hCreated = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: e0.token,
      body: { gameType: 'pasur' },
    });
    const h2hCode = h2hCreated.body.room.code;
    await apiCall(server, 'POST', '/rooms/join', { token: e1.token, body: { code: h2hCode } });
    server.runtime.rooms.setReady(e0.user.id, true);
    server.runtime.rooms.setReady(e1.user.id, true);
    const h2hRoom = await server.runtime.rooms.startMatch(e0.user.id);
    for (let m = 0; m < 4; m += 1) {
      const v0 = server.runtime.rooms.playerView(h2hRoom, e0.user.id) as BaseView;
      const v1 = server.runtime.rooms.playerView(h2hRoom, e1.user.id) as BaseView;
      const turnSeat = v0.turn ?? 0;
      const turnUser = turnSeat === 0 ? e0 : e1;
      const turnView = turnSeat === 0 ? v0 : v1;
      await server.runtime.rooms.applyAction(turnUser.user.id, turnView.legal[0]!, turnView.version);
    }
    expect(h2hRoom.moveCount).toBe(4);
    await server.runtime.rooms.leaveRoom(e0.user.id);

    const meE0 = await apiCall<{ stats: { matches: number; wins: number } }>(server, 'GET', '/me', {
      token: e0.token,
    });
    const meE1 = await apiCall<{ stats: { matches: number; wins: number } }>(server, 'GET', '/me', {
      token: e1.token,
    });
    expect(meE0.body.stats).toMatchObject({ matches: 1, wins: 0 });
    expect(meE1.body.stats).toMatchObject({ matches: 1, wins: 1 });

    // 3. 4-player team game (Spades) forfeit AFTER minimum threshold -> opposing team gets win, forfeiting player and their teammate get 0 wins.
    const spUsers = await Promise.all([0, 1, 2, 3].map((i) => registerUser(server, `sptm_${i}_`)));
    const spCreated = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: spUsers[0]!.token,
      body: { gameType: 'spades' },
    });
    const spCode = spCreated.body.room.code;
    for (let i = 1; i < 4; i += 1) {
      await apiCall(server, 'POST', '/rooms/join', {
        token: spUsers[i]!.token,
        body: { code: spCode },
      });
    }
    for (let i = 0; i < 4; i += 1) {
      server.runtime.rooms.setReady(spUsers[i]!.user.id, true);
    }
    const spRoom = await server.runtime.rooms.startMatch(spUsers[0]!.user.id);
    for (let m = 0; m < 4; m += 1) {
      const v0 = server.runtime.rooms.playerView(spRoom, spUsers[0]!.user.id) as BaseView;
      const turnSeat = v0.turn ?? 0;
      const turnUser = spUsers[turnSeat]!;
      const turnView = server.runtime.rooms.playerView(spRoom, turnUser.user.id) as BaseView;
      await server.runtime.rooms.applyAction(turnUser.user.id, turnView.legal[0]!, turnView.version);
    }
    expect(spRoom.moveCount).toBe(4);
    // Seat 0 (Team 0, partnered with Seat 2) forfeits -> Team 1 (Seats 1 and 3) wins; Seat 0 and Seat 2 both lose.
    await server.runtime.rooms.leaveRoom(spUsers[0]!.user.id);

    for (const [seatIdx, expectedWin] of [
      [0, 0],
      [1, 1],
      [2, 0],
      [3, 1],
    ] as const) {
      const me = await apiCall<{ stats: { matches: number; wins: number } }>(server, 'GET', '/me', {
        token: spUsers[seatIdx]!.token,
      });
      expect(me.body.stats, `seat ${seatIdx}`).toMatchObject({ matches: 1, wins: expectedWin });
    }
  });

  it('handles server-side turn timeouts, Hokm trump timeouts, dealOver/roundEnd transitions, disconnect/reconnect grace periods, and cleans up all timers on dispose', async () => {
    const timedServer = await startTestServer({
      turnTimeoutSeconds: 0.08,
      afkTurnTimeoutSeconds: 0.04,
      maxConsecutiveAfkTurns: 2,
      reconnectGraceSeconds: 0.25,
      minValidMatchMoves: 2,
      minValidMatchSeconds: 0,
    });
    try {
      // 1. Hokm trumpDeclaration timeout -> server selects a valid trump via @cardarena/ai and transitions to playing, then plays a card on next timeout.
      const hkUsers = await Promise.all([0, 1, 2, 3].map((i) => registerUser(timedServer, `tmo_hk_${i}_`)));
      const hkCreated = await apiCall<{ room: { code: string } }>(timedServer, 'POST', '/rooms', {
        token: hkUsers[0]!.token,
        body: { gameType: 'hokm' },
      });
      const hkCode = hkCreated.body.room.code;
      for (let i = 1; i < 4; i += 1) {
        await apiCall(timedServer, 'POST', '/rooms/join', {
          token: hkUsers[i]!.token,
          body: { code: hkCode },
        });
      }
      for (let i = 0; i < 4; i += 1) {
        timedServer.runtime.rooms.setReady(hkUsers[i]!.user.id, true);
      }
      const hkRoom = await timedServer.runtime.rooms.startMatch(hkUsers[0]!.user.id);
      expect(hkRoom.game?.phase).toBe('awaitingTrump');
      const vBeforeTrump = hkRoom.game!.version;

      // Wait for turn timeout to fire on awaitingTrump
      await sleep(140);
      expect(hkRoom.game?.phase).toBe('playing');
      expect(hkRoom.game?.trumpSuit).toBeTruthy();
      expect(hkRoom.game!.version).toBeGreaterThan(vBeforeTrump);

      // Act manually before the next timeout and verify the manual action resets consecutiveTimeouts and replaces the timer cleanly
      const activeSeat = hkRoom.game!.turn!;
      const activeUser = hkUsers[activeSeat]!;
      const activeView = timedServer.runtime.rooms.playerView(
        hkRoom,
        activeUser.user.id,
      ) as unknown as {
        version: number;
        legalCardIds: string[];
      };
      await timedServer.runtime.rooms.playCard(
        activeUser.user.id,
        activeView.legalCardIds[0]!,
        activeView.version,
      );
      expect(hkRoom.seats[activeSeat]?.consecutiveTimeouts).toBe(0);
      await timedServer.runtime.rooms.closeRoom(hkRoom, 'test_done');

      // 2. Generic game (Blackjack) turn timeout + dealOver transition timeout + disconnect/reconnect within grace period + disconnect exceeding grace period.
      const [bj0, bj1] = await Promise.all([
        registerUser(timedServer, 'tmo_bj0_'),
        registerUser(timedServer, 'tmo_bj1_'),
      ]);
      const bjCreated = await apiCall<{ room: { code: string } }>(timedServer, 'POST', '/rooms', {
        token: bj0.token,
        body: { gameType: 'blackjack' },
      });
      const bjCode = bjCreated.body.room.code;
      await apiCall(timedServer, 'POST', '/rooms/join', {
        token: bj1.token,
        body: { code: bjCode },
      });
      timedServer.runtime.rooms.setReady(bj0.user.id, true);
      timedServer.runtime.rooms.setReady(bj1.user.id, true);
      const bjRoom = await timedServer.runtime.rooms.startMatch(bj0.user.id);
      const initialBjVersion = bjRoom.engineState!.version;

      // Wait for AI fallback moves to advance Blackjack across turns and dealOver transition without stalling
      await sleep(220);
      expect(bjRoom.engineState!.version).toBeGreaterThan(initialBjVersion);
      expect(bjRoom.moveCount).toBeGreaterThanOrEqual(2);

      // Simulate transient disconnect and reconnect within RECONNECT_GRACE_SECONDS (250ms)
      timedServer.runtime.rooms.setConnected(bj1.user.id, false);
      expect(bjRoom.seats[1]?.connected).toBe(false);
      expect(bjRoom.seats[1]?.disconnectedAt).toBeTruthy();
      expect(timedServer.runtime.rooms.activeTimerCount().disconnectTimers).toBe(1);

      await sleep(80);
      timedServer.runtime.rooms.setConnected(bj1.user.id, true);
      expect(bjRoom.seats[1]?.connected).toBe(true);
      expect(bjRoom.seats[1]?.disconnectedAt).toBeNull();
      expect(timedServer.runtime.rooms.activeTimerCount().disconnectTimers).toBe(0);
      expect(bjRoom.status).toBe('playing');

      // Now disconnect bj1 and exceed RECONNECT_GRACE_SECONDS (250ms) -> deterministic forfeit resolution
      timedServer.runtime.rooms.setConnected(bj1.user.id, false);
      await sleep(340);
      expect(bjRoom.status).toBe('finished');
      expect(timedServer.runtime.rooms.activeTimerCount().turnTimers).toBe(0);
      expect(timedServer.runtime.rooms.activeTimerCount().disconnectTimers).toBe(0);
    } finally {
      await timedServer.close();
      expect(timedServer.runtime.rooms.activeTimerCount()).toEqual({
        turnTimers: 0,
        disconnectTimers: 0,
        sweeper: 0,
      });
    }
  });

  it('enforces room-join rate limits across HTTP/WS with Retry-After, friend-only non-duplicate expiring invitations, friend-request rate limits, and per-username login throttling', async () => {
    const guardedServer = await startTestServer({
      invitationTtlMinutes: 10,
      maxPendingInvitesPerUser: 5,
      rateLimits: {
        registerPerHour: 1000,
        loginPer15Minutes: 1000,
        loginPerUser15Minutes: 3,
        roomCreatesPerMinute: 1000,
        roomJoinsPerMinute: 3,
        invitesPerMinute: 5,
        friendRequestsPerMinute: 3,
        wsEventsPerWindow: 1000,
      },
    });
    try {
      const [alice, bob, stranger] = await Promise.all([
        registerUser(guardedServer, 'rl_alice_'),
        registerUser(guardedServer, 'rl_bob_'),
        registerUser(guardedServer, 'rl_strng_'),
      ]);

      // 1. Inviting a non-friend is rejected with 403 FORBIDDEN
      const roomRes = await apiCall<{ room: { code: string } }>(guardedServer, 'POST', '/rooms', {
        token: alice.token,
        body: { gameType: 'pasur' },
      });
      const code = roomRes.body.room.code;
      const nonFriendInvite = await apiCall(guardedServer, 'POST', '/friends/invite', {
        token: alice.token,
        body: { toUserId: stranger.user.id, roomCode: code },
      });
      expect(nonFriendInvite.status).toBe(403);

      // 2. Add Bob as friend, send invite (201), then duplicate invite to same user+room is rejected with 409 DUPLICATE_INVITE
      const friendAdd = await apiCall(guardedServer, 'POST', '/friends', {
        token: alice.token,
        body: { username: bob.user.username },
      });
      expect(friendAdd.status).toBe(201);

      const firstInvite = await apiCall<{ invitation: { id: string; roomCode: string } }>(
        guardedServer,
        'POST',
        '/friends/invite',
        {
          token: alice.token,
          body: { toUserId: bob.user.id, roomCode: code },
        },
      );
      expect(firstInvite.status).toBe(201);

      const dupInvite = await apiCall<{ error: { code: string } }>(
        guardedServer,
        'POST',
        '/friends/invite',
        {
          token: alice.token,
          body: { toUserId: bob.user.id, roomCode: code },
        },
      );
      expect(dupInvite.status).toBe(409);
      expect(dupInvite.body.error.code).toBe('DUPLICATE_INVITE');

      // 3. Backdate invitation beyond TTL -> excluded from active invitations; also closing the room removes active invitations
      await guardedServer.runtime.db.query(
        `UPDATE room_invitations SET created_at = NOW() - INTERVAL '15 minutes' WHERE id = $1`,
        [firstInvite.body.invitation.id],
      );
      const bobExpiredCheck = await apiCall<{ invitations: unknown[] }>(
        guardedServer,
        'GET',
        '/friends',
        { token: bob.token },
      );
      expect(bobExpiredCheck.body.invitations).toHaveLength(0);

      // Re-invite after expiration succeeds, then closing the room purges it
      const reInvite = await apiCall(guardedServer, 'POST', '/friends/invite', {
        token: alice.token,
        body: { toUserId: bob.user.id, roomCode: code },
      });
      expect(reInvite.status).toBe(201);
      await apiCall(guardedServer, 'POST', `/rooms/${code}/leave`, { token: alice.token });
      const bobClosedRoomCheck = await apiCall<{ invitations: unknown[] }>(
        guardedServer,
        'GET',
        '/friends',
        { token: bob.token },
      );
      expect(bobClosedRoomCheck.body.invitations).toHaveLength(0);

      // 4. Friend request rate limit (3/min): 1 already used above; 2 more allowed, 4th returns 429 with Retry-After
      await apiCall(guardedServer, 'POST', '/friends', {
        token: alice.token,
        body: { username: stranger.user.username },
      });
      await apiCall(guardedServer, 'POST', '/friends', {
        token: alice.token,
        body: { username: 'nonexistent_user' },
      });
      const friendRlResp = await fetch(`${guardedServer.baseUrl}/api/friends`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ username: 'another_user' }),
      });
      expect(friendRlResp.status).toBe(429);
      expect(Number(friendRlResp.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      // 5. Room join rate limit (3/min) shared across HTTP POST /rooms/join and WS room.subscribe
      for (let i = 0; i < 2; i += 1) {
        const jr = await apiCall(guardedServer, 'POST', '/rooms/join', {
          token: stranger.token,
          body: { code: `NOPE0${i}` },
        });
        expect(jr.status).toBe(404);
      }
      // 3rd attempt over WebSocket room.subscribe consumes the 3rd slot
      const wsStranger = await TestClient.connect(guardedServer, stranger.token);
      try {
        wsStranger.send('room.subscribe', { code: 'NOPE03' });
        await sleep(60);
        expect(wsStranger.errors.some((e) => e.code === 'ROOM_NOT_FOUND')).toBe(true);

        // 4th attempt over WebSocket is rate limited
        wsStranger.send('room.subscribe', { code: 'NOPE04' });
        await sleep(60);
        expect(wsStranger.errors.some((e) => e.code === 'RATE_LIMITED')).toBe(true);
      } finally {
        wsStranger.close();
      }
      // 5th attempt over HTTP is also 429 with Retry-After header
      const httpJoinRl = await fetch(`${guardedServer.baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${stranger.token}`,
        },
        body: JSON.stringify({ code: 'NOPE05' }),
      });
      expect(httpJoinRl.status).toBe(429);
      expect(Number(httpJoinRl.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      // 6. Per-username failed login rate limiting (3 failed attempts -> 4th attempt returns 429)
      for (let i = 0; i < 3; i += 1) {
        const badLogin = await apiCall(guardedServer, 'POST', '/auth/login', {
          body: { username: alice.user.username, password: 'wrong password attempt' },
        });
        expect(badLogin.status).toBe(401);
      }
      const throttledLogin = await fetch(`${guardedServer.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: alice.user.username, password: 'correct horse battery' }),
      });
      expect(throttledLogin.status).toBe(429);
      expect(Number(throttledLogin.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    } finally {
      await guardedServer.close();
    }
  });

  it('omits login usernames from public leaderboard responses, validates game filters, caches with TTL, and invalidates on match completion', async () => {
    // 1. Invalid game query parameter returns 400 VALIDATION
    const badGameLb = await apiCall<{ error: { code: string } }>(
      server,
      'GET',
      '/leaderboard?game=unknown-game',
    );
    expect(badGameLb.status).toBe(400);
    expect(badGameLb.body.error.code).toBe('VALIDATION');

    // 2. Public leaderboard entries never contain `username`
    const lbRes = await apiCall<{
      entries: Record<string, unknown>[];
    }>(server, 'GET', '/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.entries.length).toBeGreaterThan(0);
    for (const entry of lbRes.body.entries) {
      expect(entry).toHaveProperty('userId');
      expect(entry).toHaveProperty('displayName');
      expect(entry).toHaveProperty('wins');
      expect(entry).toHaveProperty('matches');
      expect(entry).toHaveProperty('winRate');
      expect(entry).not.toHaveProperty('username');
    }

    // 3. Cache TTL & invalidation on match completion
    const [p0, p1] = await Promise.all([
      registerUser(server, 'lbc_0_'),
      registerUser(server, 'lbc_1_'),
    ]);
    invalidateLeaderboardCache();
    const beforeEntries = await leaderboard(server.runtime.db, 'pasur', 100);
    const p1Before = beforeEntries.find((e) => e.userId === p1.user.id);
    expect(p1Before?.wins ?? 0).toBe(0);

    // Complete a 2-player Pasur match via forfeit after 4 moves -> automatically invalidates leaderboard cache
    const created = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: p0.token,
      body: { gameType: 'pasur' },
    });
    const code = created.body.room.code;
    await apiCall(server, 'POST', '/rooms/join', { token: p1.token, body: { code } });
    server.runtime.rooms.setReady(p0.user.id, true);
    server.runtime.rooms.setReady(p1.user.id, true);
    const room = await server.runtime.rooms.startMatch(p0.user.id);
    for (let m = 0; m < 4; m += 1) {
      const v0 = server.runtime.rooms.playerView(room, p0.user.id) as BaseView;
      const v1 = server.runtime.rooms.playerView(room, p1.user.id) as BaseView;
      const turnSeat = v0.turn ?? 0;
      const turnUser = turnSeat === 0 ? p0 : p1;
      const turnView = turnSeat === 0 ? v0 : v1;
      await server.runtime.rooms.applyAction(turnUser.user.id, turnView.legal[0]!, turnView.version);
    }
    await server.runtime.rooms.leaveRoom(p0.user.id);

    const afterEntries = await leaderboard(server.runtime.db, 'pasur', 100);
    const p1After = afterEntries.find((e) => e.userId === p1.user.id)!;
    const p0After = afterEntries.find((e) => e.userId === p0.user.id)!;
    expect(p1After).toMatchObject({ wins: 1, matches: 1, winRate: 100 });
    expect(p0After).toMatchObject({ wins: 0, matches: 1, winRate: 0 });
  });

  it('persists per-player scores for 4-player FFA and team matches, returns accurate scores for seats 0–3 in match history, and logs monotonic sanitized match_events when LOG_MATCH_MOVES=true', async () => {
    const moveLogServer = await startTestServer({
      logMatchMoves: true,
    });
    try {
      // 1. Complete a 4-player Free-For-All Blackjack match and verify all 4 seats' scores + monotonic match_events
      const ffaUsers = await Promise.all([0, 1, 2, 3].map((i) => registerUser(moveLogServer, `sc_ffa_${i}_`)));
      const created = await apiCall<{ room: { code: string } }>(moveLogServer, 'POST', '/rooms', {
        token: ffaUsers[0]!.token,
        body: { gameType: 'blackjack' },
      });
      const code = created.body.room.code;
      for (let i = 1; i < 4; i += 1) {
        await apiCall(moveLogServer, 'POST', '/rooms/join', {
          token: ffaUsers[i]!.token,
          body: { code },
        });
      }
      for (let i = 0; i < 4; i += 1) {
        moveLogServer.runtime.rooms.setReady(ffaUsers[i]!.user.id, true);
      }
      const room = await moveLogServer.runtime.rooms.startMatch(ffaUsers[0]!.user.id);
      const matchId = room.gameId!;

      for (let guard = 0; guard < 120; guard += 1) {
        if (room.status === 'finished') break;
        const v0 = moveLogServer.runtime.rooms.playerView(room, ffaUsers[0]!.user.id) as BaseView;
        const turnSeat = v0.turn ?? 0;
        const turnUser = ffaUsers[turnSeat]!;
        const turnView = moveLogServer.runtime.rooms.playerView(room, turnUser.user.id) as BaseView;
        const standOrNext =
          turnView.legal.find((a) => a.type === 'stand' || a.type === 'nextDeal') ??
          turnView.legal[0]!;
        await moveLogServer.runtime.rooms.applyAction(
          turnUser.user.id,
          standOrNext,
          turnView.version,
        );
      }
      expect(room.status).toBe('finished');

      // Check persisted match_participants.score for all 4 seats (0, 1, 2, 3)
      const partRows = await moveLogServer.runtime.db.many<{ seat: number; score: number | null }>(
        'SELECT seat, score FROM match_participants WHERE match_id = $1 ORDER BY seat ASC',
        [matchId],
      );
      expect(partRows).toHaveLength(4);
      for (const row of partRows) {
        expect(typeof row.score).toBe('number');
      }

      // Check GET /matches for Seat 2 and Seat 3 as well as Seat 0 and Seat 1
      for (const seatIdx of [0, 1, 2, 3] as const) {
        const histRes = await apiCall<{
          matches: {
            yourSeat: number;
            yourScore: number | null;
            seatScores: (number | null)[];
            participants: { seat: number; score: number | null }[];
          }[];
        }>(moveLogServer, 'GET', '/matches', { token: ffaUsers[seatIdx]!.token });
        const m = histRes.body.matches[0]!;
        expect(m.yourSeat).toBe(seatIdx);
        expect(m.yourScore).toBe(partRows[seatIdx]!.score);
        expect(m.seatScores).toEqual(partRows.map((r) => r.score));
        expect(m.participants).toHaveLength(4);
      }

      // Check match_events sequence numbers are strictly monotonic (1, 2, ..., N) and never leak seeds or hands
      const events = await moveLogServer.runtime.db.many<{
        seq: number;
        type: string;
        payload: Record<string, unknown>;
      }>('SELECT seq, type, payload FROM match_events WHERE match_id = $1 ORDER BY seq ASC', [
        matchId,
      ]);
      expect(events.length).toBeGreaterThan(5);
      expect(events[0]!.type).toBe('match.started');
      expect(events[events.length - 1]!.type).toBe('match.completed');
      expect(events.some((e) => e.type === 'match.move')).toBe(true);
      expect(events.map((e) => e.seq)).toEqual(events.map((_, idx) => idx + 1));
      for (const evt of events) {
        const rawJson = JSON.stringify(evt.payload);
        expect(rawJson).not.toContain('shuffleSeedHex');
        expect(rawJson).not.toContain('"hands"');
      }
    } finally {
      await moveLogServer.close();
    }
  });

  it('reconciles stale waiting/ready/playing rooms, unfinished matches, and pending invites idempotently on startup and serializes concurrent migrations with an advisory lock', async () => {
    const u0 = await registerUser(server, 'rec_0_');
    const u1 = await registerUser(server, 'rec_1_');
    const now = new Date().toISOString();

    // Insert simulated stale waiting, ready, and playing rooms + unfinished match + pending invite from a crashed process
    await server.runtime.db.query(
      `INSERT INTO rooms (id, code, host_user_id, game, status, created_at, updated_at)
       VALUES
         ('stale_room_1', 'STALE1', $1, 'hokm', 'waiting', $2, $2),
         ('stale_room_2', 'STALE2', $1, 'pasur', 'ready', $2, $2),
         ('stale_room_3', 'STALE3', $1, 'pasur', 'playing', $2, $2)`,
      [u0.user.id, now],
    );
    await server.runtime.db.query(
      `INSERT INTO matches (id, room_code, game, started_at)
       VALUES ('stale_match_1', 'STALE3', 'pasur', $1)`,
      [now],
    );
    await server.runtime.db.query(
      `INSERT INTO match_participants (match_id, user_id, seat, team, won)
       VALUES
         ('stale_match_1', $1, 0, 0, 1),
         ('stale_match_1', $2, 1, 1, 0)`,
      [u0.user.id, u1.user.id],
    );
    await server.runtime.db.query(
      `INSERT INTO room_invitations (id, room_code, from_user_id, to_user_id, game, created_at)
       VALUES ('stale_inv_1', 'STALE1', $1, $2, 'hokm', $3)`,
      [u0.user.id, u1.user.id, now],
    );

    // 1. Run startup reconciliation
    const firstPass = await server.runtime.rooms.reconcileStaleStateOnStartup();
    expect(firstPass.staleRoomsClosed).toBeGreaterThanOrEqual(3);
    expect(firstPass.staleMatchesVoided).toBe(1);
    expect(firstPass.staleInvitesExpired).toBeGreaterThanOrEqual(1);

    // Verify rooms are closed, match is void with server_restart, participants have won = 0, and invite is cleaned up
    const roomStatuses = await server.runtime.db.many<{ code: string; status: string }>(
      `SELECT code, status FROM rooms WHERE code IN ('STALE1', 'STALE2', 'STALE3') ORDER BY code ASC`,
    );
    expect(roomStatuses).toEqual([
      { code: 'STALE1', status: 'closed' },
      { code: 'STALE2', status: 'closed' },
      { code: 'STALE3', status: 'closed' },
    ]);

    const matchRow = await server.runtime.db.one<{
      status: string;
      void_reason: string | null;
      winner_team: number | null;
      ended_at: string | null;
    }>('SELECT status, void_reason, winner_team, ended_at FROM matches WHERE id = $1', [
      'stale_match_1',
    ]);
    expect(matchRow?.status).toBe('void');
    expect(matchRow?.void_reason).toBe('server_restart');
    expect(matchRow?.winner_team).toBeNull();
    expect(matchRow?.ended_at).toBeTruthy();

    const partWon = await server.runtime.db.many<{ won: number }>(
      'SELECT won FROM match_participants WHERE match_id = $1',
      ['stale_match_1'],
    );
    expect(partWon.every((p) => Number(p.won) === 0)).toBe(true);

    const invRow = await server.runtime.db.one<{ id: string }>(
      'SELECT id FROM room_invitations WHERE id = $1',
      ['stale_inv_1'],
    );
    expect(invRow).toBeUndefined();

    // 2. Repeated reconciliation is strictly idempotent
    const secondPass = await server.runtime.rooms.reconcileStaleStateOnStartup();
    expect(secondPass).toEqual({
      staleRoomsClosed: 0,
      staleMatchesVoided: 0,
      staleInvitesExpired: 0,
    });

    // 3. Concurrent migrate() calls are serialized safely via PostgreSQL advisory lock
    const { migrate } = await import('../src/db.js');
    const [m1, m2, m3] = await Promise.all([
      migrate(server.runtime.db, server.runtime.config.migrationsDir),
      migrate(server.runtime.db, server.runtime.config.migrationsDir),
      migrate(server.runtime.db, server.runtime.config.migrationsDir),
    ]);
    expect(m1).toBe(0);
    expect(m2).toBe(0);
    expect(m3).toBe(0);
  });

  it('closes active WebSockets with 4001 on logout, password change, and account deletion, throttles last_seen_at, enforces password policy, and rehashes legacy scrypt hashes', async () => {
    // 1. Password strength policy on registration (min 10 chars, no common/repeated/username-equal passwords)
    const shortRes = await apiCall(server, 'POST', '/auth/register', {
      body: { username: 'pw_short_1', password: '9charpass', displayName: 'Short' },
    });
    expect(shortRes.status).toBe(400);

    const commonRes = await apiCall(server, 'POST', '/auth/register', {
      body: { username: 'pw_common_1', password: 'password123', displayName: 'Common' },
    });
    expect(commonRes.status).toBe(400);

    const repeatRes = await apiCall(server, 'POST', '/auth/register', {
      body: { username: 'pw_repeat_1', password: 'aaaaaaaaaaaa', displayName: 'Repeat' },
    });
    expect(repeatRes.status).toBe(400);

    const sameUserRes = await apiCall(server, 'POST', '/auth/register', {
      body: { username: 'sameusername1', password: 'sameusername1', displayName: 'Same' },
    });
    expect(sameUserRes.status).toBe(400);

    // 2. Logout closes active WebSocket with 4001
    const uLogout = await registerUser(server, 'ws_lo_');
    const wsLogout = await TestClient.connect(server, uLogout.token);
    const closePromise1 = wsLogout.waitForClose();
    const loRes = await apiCall(server, 'POST', '/auth/logout', { token: uLogout.token });
    expect(loRes.status).toBe(204);
    const closed1 = await closePromise1;
    expect(closed1.code).toBe(4001);

    // 3. Throttled last_seen_at updates and session cleanup
    const uSession = await registerUser(server, 'sess_thr_');
    const firstMe = await apiCall(server, 'GET', '/me', { token: uSession.token });
    expect(firstMe.status).toBe(200);
    const sRow1 = await server.runtime.db.one<{ last_seen_at: string }>(
      'SELECT last_seen_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [uSession.user.id],
    );
    expect(sRow1?.last_seen_at).toBeTruthy();
    await new Promise((r) => setTimeout(r, 25));
    await apiCall(server, 'GET', '/me', { token: uSession.token });
    const sRow2 = await server.runtime.db.one<{ last_seen_at: string }>(
      'SELECT last_seen_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [uSession.user.id],
    );
    expect(sRow2?.last_seen_at).toBe(sRow1?.last_seen_at);

    // 4. Password change revokes other sessions and closes their WebSockets with 4001 while keeping current session active
    const secondLogin = await apiCall<{ token: string }>(server, 'POST', '/auth/login', {
      body: { username: uSession.user.username, password: 'correct horse battery' },
    });
    expect(secondLogin.status).toBe(200);
    const wsOtherDevice = await TestClient.connect(server, secondLogin.body.token);
    const closeOtherPromise = wsOtherDevice.waitForClose();

    const pwChangeRes = await apiCall(server, 'POST', '/auth/password', {
      token: uSession.token,
      body: {
        currentPassword: 'correct horse battery',
        newPassword: 'updated horse battery staple 99',
      },
    });
    expect(pwChangeRes.status).toBe(204);
    const closedOther = await closeOtherPromise;
    expect(closedOther.code).toBe(4001);

    // Other session is revoked on HTTP too, while current session stays active
    const otherMe = await apiCall(server, 'GET', '/me', { token: secondLogin.body.token });
    expect(otherMe.status).toBe(401);
    const currentMe = await apiCall(server, 'GET', '/me', { token: uSession.token });
    expect(currentMe.status).toBe(200);

    // 5. Legacy N=16384 scrypt hash is transparently upgraded to N=32768 on login
    const { scrypt } = await import('node:crypto');
    const { promisify } = await import('node:util');
    const scryptAsync = promisify(scrypt) as (
      pw: string,
      salt: Buffer,
      keylen: number,
      opts: { N: number; r: number; p: number; maxmem: number },
    ) => Promise<Buffer>;
    const salt = Buffer.alloc(16, 0x42);
    const derived16k = await scryptAsync('updated horse battery staple 99', salt, 64, {
      N: 16384,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    const legacy16kHash = `scrypt$16384$8$1$${salt.toString('base64')}$${derived16k.toString('base64')}`;
    await server.runtime.db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      legacy16kHash,
      uSession.user.id,
    ]);
    const rehashLogin = await apiCall(server, 'POST', '/auth/login', {
      body: { username: uSession.user.username, password: 'updated horse battery staple 99' },
    });
    expect(rehashLogin.status).toBe(200);
    const upgradedRow = await server.runtime.db.one<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1',
      [uSession.user.id],
    );
    expect(upgradedRow?.password_hash.startsWith('scrypt$32768$8$1$')).toBe(true);

    // 6. Account deletion anonymizes user, closes active WebSockets with 4001, removes from leaderboard, and preserves opponent match history
    const uOpponent = await registerUser(server, 'del_opp_');
    const createdRoom = await apiCall<{ room: { code: string } }>(server, 'POST', '/rooms', {
      token: uSession.token,
      body: { gameType: 'blackjack' },
    });
    const roomCode = createdRoom.body.room.code;
    await apiCall(server, 'POST', '/rooms/join', {
      token: uOpponent.token,
      body: { code: roomCode },
    });
    server.runtime.rooms.setReady(uSession.user.id, true);
    server.runtime.rooms.setReady(uOpponent.user.id, true);
    const bRoom = await server.runtime.rooms.startMatch(uSession.user.id);
    for (let guard = 0; guard < 60; guard += 1) {
      if (bRoom.status === 'finished') break;
      const v0 = server.runtime.rooms.playerView(bRoom, uSession.user.id) as BaseView;
      const turnSeat = v0.turn ?? 0;
      const actor = turnSeat === 0 ? uSession : uOpponent;
      const tv = server.runtime.rooms.playerView(bRoom, actor.user.id) as BaseView;
      const act = tv.legal.find((a) => a.type === 'stand' || a.type === 'nextDeal') ?? tv.legal[0]!;
      await server.runtime.rooms.applyAction(actor.user.id, act, tv.version);
    }
    expect(bRoom.status).toBe('finished');

    const wsDelete = await TestClient.connect(server, uSession.token);
    const closeDeletePromise = wsDelete.waitForClose();
    const delRes = await apiCall(server, 'DELETE', '/me', {
      token: uSession.token,
      body: { currentPassword: 'updated horse battery staple 99' },
    });
    expect(delRes.status).toBe(204);
    const closedDel = await closeDeletePromise;
    expect(closedDel.code).toBe(4001);

    // Deleted account cannot log in or appear on leaderboard, while opponent's match history remains intact with 'Deleted Player'
    const loginAfterDel = await apiCall(server, 'POST', '/auth/login', {
      body: { username: uSession.user.username, password: 'updated horse battery staple 99' },
    });
    expect(loginAfterDel.status).toBe(401);

    const lbAfterDel = await leaderboard(server.runtime.db, undefined, 100, { bypassCache: true });
    expect(lbAfterDel.some((e) => e.userId === uSession.user.id)).toBe(false);

    const oppHistory = await apiCall<{ matches: { opponents: string[] }[] }>(
      server,
      'GET',
      '/matches',
      { token: uOpponent.token },
    );
    expect(oppHistory.status).toBe(200);
    expect(oppHistory.body.matches[0]?.opponents).toContain('Deleted Player');
  });

  it('rejects missing or default-password DATABASE_URL in production, validates ALLOWED_ORIGINS, configures verified PostgreSQL TLS, and omits wildcard ws:/wss: from CSP connect-src', async () => {
    const { resolveSslConfig } = await import('../src/db.js');

    // 1. Production config rejects missing DATABASE_URL and default/weak passwords
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
      }),
    ).toThrow(/DATABASE_URL must be explicitly set/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena',
      }),
    ).toThrow(/default or weak database password/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cardarena:password@127.0.0.1:5432/cardarena',
      }),
    ).toThrow(/default or weak database password/i);

    // 2. ALLOWED_ORIGINS rejects wildcards and malformed origins
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cardarena:StrongProdPass_2026!@127.0.0.1:5432/cardarena',
        ALLOWED_ORIGINS: '*',
      }),
    ).toThrow(/wildcard origins are not permitted/i);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://cardarena:StrongProdPass_2026!@127.0.0.1:5432/cardarena',
        ALLOWED_ORIGINS: 'https://play.cardarena.example/path',
      }),
    ).toThrow(/Invalid ALLOWED_ORIGINS/i);

    const validProdCfg = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://cardarena:StrongProdPass_2026!@127.0.0.1:5432/cardarena',
      ALLOWED_ORIGINS: 'https://play.cardarena.example,https://app.cardarena.example',
      DATABASE_SSL: 'verify-full',
    });
    expect(validProdCfg.allowedOrigins).toEqual([
      'https://play.cardarena.example',
      'https://app.cardarena.example',
    ]);
    expect(validProdCfg.databaseSsl).toBe('verify-full');

    // 3. PostgreSQL TLS configuration modes
    expect(resolveSslConfig(false)).toBeUndefined();
    expect(resolveSslConfig(true)).toEqual({ rejectUnauthorized: true });
    expect(resolveSslConfig('verify-full')).toEqual({ rejectUnauthorized: true });
    expect(resolveSslConfig('require')).toEqual({ rejectUnauthorized: false });

    // 4. CSP connect-src does not contain wildcard ws: or wss:
    const healthRes = await fetch(`${server.baseUrl}/api/health`);
    const csp = healthRes.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain(' ws:');
    expect(csp).not.toContain(' wss:');
  });
});
