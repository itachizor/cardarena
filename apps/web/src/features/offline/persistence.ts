import { getSession, onSessionChange, type Session } from '../../core/session.js';

/** Offline saves expire 24 hours after their most recent successful update. */
export const OFFLINE_SAVE_TTL_MS = 24 * 60 * 60 * 1000;

export const OFFLINE_HOKM_STORAGE_KEY = 'cardarena.offlineHokm.v1';
export const OFFLINE_MULTI_STORAGE_KEY = 'cardarena.offlineMultiSessions.v1';

export type OfflineSaveUserId = string | null;

export interface OfflineSaveIdentity {
  readonly userId: OfflineSaveUserId;
  /** Invalidates an active in-memory game's writes after any account switch. */
  readonly generation: number;
}

function userIdFor(session: Session | null): OfflineSaveUserId {
  const id = session?.user?.id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

let currentUserId = userIdFor(getSession());
let identityGeneration = 0;

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readOfflineStorage(key: string): string | null {
  try {
    return getStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeOfflineStorage(key: string, value: string): boolean {
  try {
    const store = getStorage();
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeOfflineStorage(key: string): void {
  try {
    getStorage()?.removeItem(key);
  } catch {
    // Storage can be unavailable in private/restricted browsing contexts.
  }
}

export function getOfflineSaveUserId(): OfflineSaveUserId {
  return currentUserId;
}

export function captureOfflineSaveIdentity(userId = currentUserId): OfflineSaveIdentity {
  return { userId, generation: identityGeneration };
}

export function canWriteOfflineSave(identity: OfflineSaveIdentity): boolean {
  return identity.generation === identityGeneration && identity.userId === currentUserId;
}

export function isFreshOfflineSaveTimestamp(value: unknown, now = Date.now()): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= now &&
    now - value <= OFFLINE_SAVE_TTL_MS
  );
}

onSessionChange((session) => {
  const nextUserId = userIdFor(session);
  if (nextUserId === currentUserId) return;

  currentUserId = nextUserId;
  identityGeneration += 1;
  removeOfflineStorage(OFFLINE_HOKM_STORAGE_KEY);
  removeOfflineStorage(OFFLINE_MULTI_STORAGE_KEY);
});
