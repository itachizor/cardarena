import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import { AppError } from './errors.js';

export interface StatsSummary {
  matches: number;
  wins: number;
  roundsPlayed: number;
  onlineMatches: number;
}

export interface MatchParticipantSummary {
  seat: number;
  userId: string;
  displayName: string;
  team: number;
  score: number | null;
  won: boolean;
  forfeited: boolean;
}

export interface MatchHistoryEntry {
  id: string;
  game: string;
  playedAt: string;
  status?: 'completed' | 'void' | 'abandoned';
  voidReason?: string | null;
  forfeited?: boolean;
  winnerTeam: number;
  yourTeam: number;
  yourSeat?: number;
  yourScore?: number | null;
  seatScores?: (number | null)[];
  participants?: MatchParticipantSummary[];
  won?: boolean;
  scores: [number, number];
  rounds: number;
  opponents: string[];
}

export interface LeaderboardEntry {
  userId: string;
  displayName: string;
  avatarId: string | null;
  frameId: string | null;
  wins: number;
  matches: number;
  winRate: number;
}

export interface FriendEntry {
  userId: string;
  username: string;
  displayName: string;
  avatarId: string | null;
  frameId: string | null;
  addedAt: string;
}

export interface RoomInvitationEntry {
  id: string;
  fromUserId: string;
  fromDisplayName: string;
  roomCode: string;
  game: string;
  createdAt: string;
}

export async function statsForUser(db: Db, userId: string): Promise<StatsSummary> {
  const row = await db.one<{ matches: number; wins: number; rounds_played: number }>(
    `SELECT COUNT(*)::int AS matches,
            COALESCE(SUM(mp.won), 0)::int AS wins,
            COALESCE(SUM(m.rounds), 0)::int AS rounds_played
     FROM match_participants mp
     JOIN matches m ON m.id = mp.match_id
     WHERE mp.user_id = $1
       AND m.ended_at IS NOT NULL
       AND m.status = 'completed'`,
    [userId],
  );
  const matches = Number(row?.matches) || 0;
  return {
    matches,
    wins: Number(row?.wins) || 0,
    roundsPlayed: Number(row?.rounds_played) || 0,
    onlineMatches: matches,
  };
}

export async function historyForUser(
  db: Db,
  userId: string,
  limit: number,
): Promise<MatchHistoryEntry[]> {
  const rows = await db.many<{
    id: string;
    game: string;
    room_code: string | null;
    status: string;
    void_reason: string | null;
    winner_team: number | null;
    score_team0: number;
    score_team1: number;
    rounds: number;
    ended_at: string;
    seat: number;
    team: number;
    score: number | null;
    won: number;
    forfeited: boolean;
  }>(
    `SELECT m.id, m.game, m.room_code, m.status, m.void_reason, m.winner_team,
            m.score_team0, m.score_team1, m.rounds,
            m.ended_at, mp.seat, mp.team, mp.score, mp.won, mp.forfeited
     FROM match_participants mp
     JOIN matches m ON m.id = mp.match_id
     WHERE mp.user_id = $1 AND m.ended_at IS NOT NULL
     ORDER BY m.ended_at DESC
     LIMIT $2`,
    [userId, limit],
  );

  if (rows.length === 0) return [];

  const matchIds = rows.map((row) => row.id);
  const participantRows = await db.many<{
    match_id: string;
    seat: number;
    user_id: string;
    name: string;
    team: number;
    score: number | null;
    won: number;
    forfeited: boolean;
  }>(
    `SELECT mp.match_id,
            mp.seat,
            mp.user_id,
            u.display_name AS name,
            mp.team,
            mp.score,
            mp.won,
            mp.forfeited
     FROM match_participants mp
     JOIN users u ON u.id = mp.user_id
     WHERE mp.match_id = ANY($1::text[])
     ORDER BY mp.match_id, mp.seat`,
    [matchIds],
  );
  const opponentsByMatch = new Map<string, string[]>();
  const participantsByMatch = new Map<string, MatchParticipantSummary[]>();
  for (const p of participantRows) {
    if (p.user_id !== userId) {
      const oppList = opponentsByMatch.get(p.match_id) ?? [];
      oppList.push(p.name);
      opponentsByMatch.set(p.match_id, oppList);
    }
    const pList = participantsByMatch.get(p.match_id) ?? [];
    pList.push({
      seat: Number(p.seat),
      userId: p.user_id,
      displayName: p.name,
      team: Number(p.team),
      score: p.score !== null && p.score !== undefined ? Number(p.score) : null,
      won: Number(p.won) === 1,
      forfeited: Boolean(p.forfeited),
    });
    participantsByMatch.set(p.match_id, pList);
  }

  return rows.map((row) => {
    const status = (row.status ?? 'completed') as 'completed' | 'void' | 'abandoned';
    const won = status === 'completed' && Number(row.won) === 1;
    const effectiveWinnerTeam =
      status !== 'completed' || row.winner_team === null
        ? -1
        : won
          ? Number(row.team)
          : 1 - Number(row.team);
    const participants = participantsByMatch.get(row.id) ?? [];
    const yourScore = row.score !== null && row.score !== undefined ? Number(row.score) : null;
    return {
      id: row.id,
      game: row.game,
      playedAt: row.ended_at,
      status,
      voidReason: row.void_reason ?? null,
      forfeited: Boolean(row.forfeited),
      winnerTeam: effectiveWinnerTeam,
      yourTeam: Number(row.team),
      yourSeat: Number(row.seat),
      yourScore,
      seatScores: participants.map((p) => p.score),
      participants,
      won,
      scores: [Number(row.score_team0), Number(row.score_team1)],
      rounds: Number(row.rounds),
      opponents: opponentsByMatch.get(row.id) ?? [],
    };
  });
}

interface LeaderboardCacheEntry {
  entries: LeaderboardEntry[];
  expiresAt: number;
}

const LEADERBOARD_CACHE_MAX_KEYS = 100;
const DEFAULT_LEADERBOARD_TTL_MS = 45_000;
const leaderboardCache = new Map<string, LeaderboardCacheEntry>();

export function invalidateLeaderboardCache(): void {
  leaderboardCache.clear();
}

export async function leaderboard(
  db: Db,
  game?: string,
  limit = 25,
  options: { bypassCache?: boolean; ttlMs?: number } = {},
): Promise<LeaderboardEntry[]> {
  const filterGame = game && game !== 'all' ? game : null;
  const cacheKey = `${filterGame ?? 'all'}:${limit}`;
  const now = Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_LEADERBOARD_TTL_MS;

  if (!options.bypassCache && ttlMs > 0) {
    const cached = leaderboardCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.entries.map((entry) => ({ ...entry }));
    }
  }

  const rows = await db.many<{
    userId: string;
    displayName: string;
    avatarId: string | null;
    frameId: string | null;
    wins: number;
    matches: number;
  }>(
    `WITH agg AS (
       SELECT mp.user_id,
              SUM(mp.won)::int AS wins,
              COUNT(*)::int AS matches
       FROM matches m
       JOIN match_participants mp ON mp.match_id = m.id
       WHERE m.status = 'completed'
         AND m.ended_at IS NOT NULL
         AND ($1::text IS NULL OR m.game = $1)
       GROUP BY mp.user_id
     )
     SELECT u.id AS "userId",
            u.display_name AS "displayName",
            u.avatar_id AS "avatarId",
            u.frame_id AS "frameId",
            COALESCE(agg.wins, 0)::int AS wins,
            COALESCE(agg.matches, 0)::int AS matches
     FROM users u
     LEFT JOIN agg ON agg.user_id = u.id
     WHERE u.deleted_at IS NULL
     ORDER BY COALESCE(agg.wins, 0) DESC,
              COALESCE(agg.matches, 0) DESC,
              u.created_at ASC
     LIMIT $2`,
    [filterGame, limit],
  );

  const result = rows.map((r) => {
    const wins = Number(r.wins) || 0;
    const matches = Number(r.matches) || 0;
    return {
      userId: r.userId,
      displayName: r.displayName,
      avatarId: r.avatarId,
      frameId: r.frameId,
      wins,
      matches,
      winRate: matches > 0 ? Math.round((wins / matches) * 100) : 0,
    };
  });

  if (ttlMs > 0) {
    if (leaderboardCache.size >= LEADERBOARD_CACHE_MAX_KEYS) {
      const oldestKey = leaderboardCache.keys().next().value;
      if (oldestKey !== undefined) leaderboardCache.delete(oldestKey);
    }
    leaderboardCache.set(cacheKey, {
      entries: result.map((entry) => ({ ...entry })),
      expiresAt: now + ttlMs,
    });
  }

  return result;
}

export async function friendsForUser(db: Db, userId: string): Promise<FriendEntry[]> {
  return db.many<FriendEntry>(
    `SELECT u.id AS "userId",
            u.username,
            u.display_name AS "displayName",
            u.avatar_id AS "avatarId",
            u.frame_id AS "frameId",
            f.created_at AS "addedAt"
     FROM friendships f
     JOIN users u ON u.id = f.friend_id
     WHERE f.user_id = $1
     ORDER BY LOWER(u.display_name) ASC`,
    [userId],
  );
}

export async function addFriendByUsername(
  db: Db,
  userId: string,
  usernameRaw: string,
): Promise<FriendEntry> {
  const username = usernameRaw.trim().toLowerCase();
  if (!username || !/^[a-z0-9_]{3,24}$/.test(username)) {
    throw AppError.badRequest('VALIDATION', 'Enter a valid username (3–24 letters, digits, or underscores)');
  }
  const target = await db.one<Omit<FriendEntry, 'addedAt'>>(
    `SELECT id AS "userId",
            username,
            display_name AS "displayName",
            avatar_id AS "avatarId",
            frame_id AS "frameId"
     FROM users
     WHERE LOWER(username) = LOWER($1) AND deleted_at IS NULL`,
    [username],
  );
  if (!target) throw AppError.notFound('No player found with that username');
  if (target.userId === userId) throw AppError.badRequest('VALIDATION', 'You cannot add yourself');
  const now = new Date().toISOString();
  await db.tx(async (tx) => {
    await tx.query(
      `INSERT INTO friendships (user_id, friend_id, created_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, friend_id) DO NOTHING`,
      [userId, target.userId, now],
    );
    // Make friendships symmetric so both players see each other.
    await tx.query(
      `INSERT INTO friendships (user_id, friend_id, created_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, friend_id) DO NOTHING`,
      [target.userId, userId, now],
    );
  });
  return { ...target, addedAt: now };
}

export async function removeFriend(db: Db, userId: string, friendId: string): Promise<void> {
  await db.query(
    'DELETE FROM friendships WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)',
    [userId, friendId],
  );
}

export async function sendRoomInvitation(
  db: Db,
  fromUserId: string,
  toUserId: string,
  roomCode: string,
  game: string,
  options: { ttlMinutes?: number; maxPendingPerUser?: number } = {},
): Promise<RoomInvitationEntry> {
  const code = roomCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    throw AppError.badRequest('VALIDATION', 'Room code must be 6 alphanumeric characters');
  }
  if (fromUserId === toUserId) {
    throw AppError.badRequest('VALIDATION', 'You cannot invite yourself');
  }
  const ttlMinutes = Math.max(1, options.ttlMinutes ?? 10);
  const maxPendingPerUser = Math.max(1, options.maxPendingPerUser ?? 20);

  const [sender, recipient, friendship] = await Promise.all([
    db.one<{ display_name: string }>('SELECT display_name FROM users WHERE id = $1', [fromUserId]),
    db.one<{ id: string }>('SELECT id FROM users WHERE id = $1', [toUserId]),
    db.one<{ user_id: string }>(
      'SELECT user_id FROM friendships WHERE user_id = $1 AND friend_id = $2',
      [fromUserId, toUserId],
    ),
  ]);
  if (!recipient) throw AppError.notFound('Recipient player not found');
  if (!friendship) {
    throw AppError.forbidden('You can only invite players on your friends list');
  }

  // Clean up expired or non-joinable room invitations for this recipient before checking duplicate/cap.
  await db.query(
    `DELETE FROM room_invitations ri
     WHERE ri.to_user_id = $1
       AND (
         ri.created_at < NOW() - ($2 * INTERVAL '1 minute')
         OR NOT EXISTS (
           SELECT 1 FROM rooms r
           WHERE r.code = ri.room_code AND r.status IN ('waiting', 'ready')
         )
       )`,
    [toUserId, ttlMinutes],
  );

  const duplicate = await db.one<{ id: string }>(
    `SELECT id FROM room_invitations
     WHERE from_user_id = $1
       AND to_user_id = $2
       AND room_code = $3
       AND created_at >= NOW() - ($4 * INTERVAL '1 minute')`,
    [fromUserId, toUserId, code, ttlMinutes],
  );
  if (duplicate) {
    throw AppError.conflict(
      'DUPLICATE_INVITE',
      'An active invitation for this room was already sent to that player',
    );
  }

  const activeCountRow = await db.one<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM room_invitations WHERE to_user_id = $1',
    [toUserId],
  );
  if ((Number(activeCountRow?.count) || 0) >= maxPendingPerUser) {
    throw AppError.tooMany('Recipient has too many pending invitations');
  }

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  await db.query(
    `INSERT INTO room_invitations (id, from_user_id, to_user_id, room_code, game, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, fromUserId, toUserId, code, game, createdAt],
  );
  return {
    id,
    fromUserId,
    fromDisplayName: sender?.display_name ?? 'Player',
    roomCode: code,
    game,
    createdAt,
  };
}

export async function invitationsForUser(
  db: Db,
  userId: string,
  ttlMinutes = 10,
): Promise<RoomInvitationEntry[]> {
  const effectiveTtl = Math.max(1, ttlMinutes);
  return db.many<RoomInvitationEntry>(
    `SELECT ri.id,
            ri.from_user_id AS "fromUserId",
            u.display_name AS "fromDisplayName",
            ri.room_code AS "roomCode",
            ri.game,
            ri.created_at AS "createdAt"
     FROM room_invitations ri
     JOIN users u ON u.id = ri.from_user_id
     JOIN rooms r ON r.code = ri.room_code
     WHERE ri.to_user_id = $1
       AND ri.created_at >= NOW() - ($2 * INTERVAL '1 minute')
       AND r.status IN ('waiting', 'ready')
     ORDER BY ri.created_at DESC
     LIMIT 20`,
    [userId, effectiveTtl],
  );
}
