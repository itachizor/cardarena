/**
 * REST client for the CardArena server.
 *
 * All requests are same-origin (`/api/...`); Vite proxies them to the backend in
 * development and the server serves the built client in production. Tokens are
 * Bearer tokens issued by /api/auth/*. See docs/security.md for the tradeoffs.
 */
import { getToken, setSession, type Session, type SessionUser } from './session.js';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface PublicConfig {
  version: string;
  paymentsEnabled: boolean;
  matchmakingEnabled: boolean;
  adsEnabled: boolean;
  storeProvider: string | null;
  wsPath: string;
  enabledGames: string[];
}

export interface StatsSummary {
  matches: number;
  wins: number;
  roundsPlayed: number;
  onlineMatches: number;
}

export interface MatchHistoryEntry {
  id: string;
  game: string;
  playedAt: string;
  winnerTeam: number;
  yourTeam: number;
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

export type AdminUserStatus = 'active' | 'suspended';
export interface AdminUserSummary {
  id: string;
  username: string;
  displayName: string;
  role: 'player' | 'admin';
  status: AdminUserStatus;
  createdAt: string;
  lastSeenAt: string | null;
  matchCount: number;
}

export interface AdminUserPage {
  users: AdminUserSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface ProfileResponse {
  user: SessionUser;
  stats: StatsSummary;
  /** Equipped cosmetics, resolved server-side; null if nothing is equipped. */
  cosmetics?: {
    cardBack: CosmeticItem | null;
    tableTheme: CosmeticItem | null;
    avatar: CosmeticItem | null;
    profileFrame: CosmeticItem | null;
    effect: CosmeticItem | null;
  };
}

export type CosmeticCategory = 'cardBack' | 'tableTheme' | 'avatar' | 'profileFrame' | 'effect';

export interface CosmeticItem {
  id: string;
  sku: string;
  category: CosmeticCategory;
  name: { en: string; fa: string };
  description?: { en: string; fa: string } | null;
  priceCoins: number;
  enabled: boolean;
  owned?: boolean;
  equipped?: boolean;
}

export interface PurchaseRecord {
  id: string;
  itemId: string;
  provider: string;
  status: string;
  createdAt: string;
}

export interface RoomSeat {
  seat: number;
  userId: string;
  displayName: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
}

export interface RoomSummary {
  code: string;
  status: 'waiting' | 'ready' | 'playing' | 'finished' | 'closed';
  hostUserId: string;
  seats: (RoomSeat | null)[];
  createdAt: string;
  gameVersion: number;
  gameId: string | null;
  gameType?: string;
  minPlayers?: number;
  maxPlayers?: number;
}

export const DEFAULT_LOGOUT_TIMEOUT_MS = 4_000;

export interface LogoutResult {
  remoteRevoked: boolean;
  error?: ApiError;
}

export interface LogoutOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  throwOnError?: boolean;
}

let inflightLogout: Promise<LogoutResult> | null = null;

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth !== false) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  let controller: AbortController | null = null;
  let onExternalAbort: (() => void) | null = null;

  if ((options.timeoutMs !== undefined && options.timeoutMs > 0) || options.signal) {
    controller = new AbortController();
    if (options.signal) {
      if (options.signal.aborted) {
        controller.abort(options.signal.reason);
      } else {
        onExternalAbort = () => controller!.abort(options.signal!.reason);
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller?.abort(new Error('Request timed out'));
      }, options.timeoutMs);
    }
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'same-origin',
      signal: controller ? controller.signal : options.signal,
    });
  } catch (error) {
    if (timedOut) {
      throw new ApiError('TIMEOUT', 'Request timed out', 0);
    }
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('NETWORK', 'Network request failed', 0);
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (onExternalAbort && options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json') ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const code = (payload as { error?: { code?: string; message?: string; details?: unknown } })?.error?.code ?? 'UNKNOWN';
    const message =
      (payload as { error?: { message?: string } })?.error?.message ?? `Request failed with ${response.status}`;
    const details = (payload as { error?: { details?: unknown } })?.error?.details;
    if (response.status === 401 && options.auth !== false) {
      setSession(null);
    }
    throw new ApiError(code, message, response.status, details);
  }
  return payload as T;
}

export const api = {
  config: () => request<PublicConfig>('/config', { auth: false }),

  register: async (input: { username: string; password: string; displayName: string }) => {
    const session = await request<Session>('/auth/register', { body: input, auth: false });
    setSession(session);
    return session;
  },

  login: async (input: { username: string; password: string }) => {
    const session = await request<Session>('/auth/login', { body: input, auth: false });
    setSession(session);
    return session;
  },

  logout: async (options: LogoutOptions = {}): Promise<LogoutResult> => {
    if (inflightLogout) {
      const shared = await inflightLogout;
      if (options.throwOnError && shared.error) throw shared.error;
      return shared;
    }
    const token = getToken();
    const run = (async (): Promise<LogoutResult> => {
      if (!token) {
        setSession(null);
        return { remoteRevoked: false };
      }
      try {
        await request<void>('/auth/logout', {
          method: 'POST',
          timeoutMs: options.timeoutMs ?? DEFAULT_LOGOUT_TIMEOUT_MS,
          signal: options.signal,
        });
        return { remoteRevoked: true };
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          // Session is already expired or revoked on the server.
          return { remoteRevoked: true };
        }
        const apiError =
          error instanceof ApiError
            ? error
            : new ApiError(
                (error as Error)?.name === 'AbortError' ? 'ABORTED' : 'NETWORK',
                (error as Error)?.message || 'Logout request failed',
                0,
              );
        return { remoteRevoked: false, error: apiError };
      } finally {
        setSession(null);
      }
    })();

    inflightLogout = run;
    try {
      const result = await run;
      if (options.throwOnError && result.error) throw result.error;
      return result;
    } finally {
      if (inflightLogout === run) {
        inflightLogout = null;
      }
    }
  },

  me: () => request<ProfileResponse>('/me'),

  updateProfile: (input: { displayName: string }) =>
    request<{ user: SessionUser }>('/me', { method: 'PATCH', body: input }),

  adminUsers: (options: { query?: string; status?: 'all' | AdminUserStatus; limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams();
    if (options.query) params.set('q', options.query);
    if (options.status) params.set('status', options.status);
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.offset !== undefined) params.set('offset', String(options.offset));
    return request<AdminUserPage>(`/admin/users?${params.toString()}`);
  },

  setAdminUserStatus: (userId: string, status: AdminUserStatus, reason: string) =>
    request<{ user: AdminUserSummary }>(`/admin/users/${encodeURIComponent(userId)}/status`, {
      method: 'PATCH',
      body: { status, reason },
    }),

  matchHistory: (limit = 20) => request<{ matches: MatchHistoryEntry[] }>(`/matches?limit=${limit}`),

  leaderboard: (game?: string) =>
    request<{ entries: LeaderboardEntry[] }>(
      `/leaderboard${game && game !== 'all' ? `?game=${encodeURIComponent(game)}` : ''}`,
      { auth: false },
    ),

  friends: () => request<{ friends: FriendEntry[]; invitations: RoomInvitationEntry[] }>('/friends'),

  addFriend: (username: string) => request<{ friend: FriendEntry }>('/friends', { body: { username } }),

  removeFriend: (friendId: string) =>
    request<void>(`/friends/${encodeURIComponent(friendId)}`, { method: 'DELETE' }),

  inviteFriend: (toUserId: string, roomCode: string, game = 'hokm') =>
    request<{ invitation: RoomInvitationEntry }>('/friends/invite', {
      body: { toUserId, roomCode, game },
    }),

  createRoom: (gameType = 'hokm') =>
    request<{ room: RoomSummary }>('/rooms', { body: { visibility: 'private', gameType } }),

  joinRoom: (code: string) => request<{ room: RoomSummary }>('/rooms/join', { body: { code } }),

  myRooms: () => request<{ rooms: RoomSummary[] }>('/rooms/mine'),

  room: (code: string) => request<{ room: RoomSummary }>(`/rooms/${encodeURIComponent(code)}`),

  leaveRoom: (code: string) =>
    request<void>(`/rooms/${encodeURIComponent(code)}/leave`, { method: 'POST' }),

  setReady: (code: string, ready: boolean) =>
    request<{ room: RoomSummary }>(`/rooms/${encodeURIComponent(code)}/ready`, {
      method: 'POST',
      body: { ready },
    }),

  catalog: () => request<{ items: CosmeticItem[] }>('/shop/catalog'),

  inventory: () =>
    request<{ items: CosmeticItem[]; equipped: Record<string, string | null>; coinBalance: number }>(
      '/shop/inventory',
    ),

  claim: (itemId: string) =>
    request<{ itemId: string; alreadyOwned: boolean }>('/shop/claim', { body: { itemId } }),

  equip: (itemId: string) =>
    request<{ equipped: Record<string, string | null> }>('/shop/equip', { body: { itemId } }),

  restorePurchases: () =>
    request<{
      restoredCount: number;
      items: CosmeticItem[];
      equipped: Record<string, string | null>;
      purchases: PurchaseRecord[];
    }>('/shop/restore', { body: {} }),

  purchases: () => request<{ purchases: PurchaseRecord[] }>('/shop/purchases'),

  /** Present so the client has a real, typed boundary; the server refuses until configured. */
  purchase: (itemId: string, receipt: unknown) =>
    request<{ purchase: PurchaseRecord }>('/shop/purchase', { body: { itemId, receipt } }),
};

export function displayNameInitial(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || '?';
}
