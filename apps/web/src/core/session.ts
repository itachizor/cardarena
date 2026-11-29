export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
  avatarId?: string | null;
  frameId?: string | null;
  coinBalance?: number;
  /** Optional for persisted sessions created before role-aware auth was introduced. */
  role?: 'player' | 'admin';
  status?: 'active' | 'suspended';
}

export interface Session {
  token: string;
  user: SessionUser;
}

const KEY = 'cardarena.session.v1';
type Listener = (session: Session | null) => void;
const listeners = new Set<Listener>();

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

let current: Session | null = (() => {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (!parsed?.token || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
})();

export function getSession(): Session | null {
  return current;
}

export function getToken(): string | null {
  return current?.token ?? null;
}

export function setSession(session: Session | null): void {
  const unchanged =
    current === session ||
    (current !== null &&
      session !== null &&
      current.token === session.token &&
      JSON.stringify(current.user) === JSON.stringify(session.user));
  current = session;
  try {
    if (session) storage()?.setItem(KEY, JSON.stringify(session));
    else storage()?.removeItem(KEY);
  } catch {
    // Keep the in-memory identity authoritative when browser storage is blocked.
  }
  if (unchanged) return;
  const snapshot = [...listeners];
  for (const listener of snapshot) {
    if (!listeners.has(listener)) continue;
    try {
      listener(current);
    } catch (error) {
      console.error('session listener failed', error);
    }
  }
}

export function updateSessionUser(user: SessionUser): void {
  if (!current) return;
  setSession({ ...current, user });
}

export function onSessionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isSignedIn(): boolean {
  return current !== null;
}
