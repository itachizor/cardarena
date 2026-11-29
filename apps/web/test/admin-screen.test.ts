// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type AdminUserPage, type AdminUserSummary, type ProfileResponse } from '../src/core/api.js';
import { setSession } from '../src/core/session.js';
import { adminUsersScreen } from '../src/features/admin/admin-users-screen.js';

const baseUser: AdminUserSummary = {
  id: 'player-1',
  username: 'player_one',
  displayName: 'Player One',
  role: 'player',
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: null,
  matchCount: 3,
};

const adminProfile: ProfileResponse = {
  user: {
    id: 'admin-1',
    username: 'owner',
    displayName: 'Owner',
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'admin',
    status: 'active',
  },
  stats: { matches: 0, wins: 0, roundsPlayed: 0, onlineMatches: 0 },
};

const activePage: AdminUserPage = { users: [baseUser], total: 1, limit: 25, offset: 0 };
let cleanup: (() => void) | null = null;
let host: HTMLElement | null = null;
const restorers: Array<() => void> = [];

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  host?.remove();
  host = null;
  for (const restore of restorers.splice(0)) restore();
  setSession(null);
  localStorage.clear();
});

describe('admin user screen', () => {
  it('loads the protected account list and submits a reasoned suspension', async () => {
    setSession({
      token: 'valid-test-session-token-0001',
      user: { ...adminProfile.user, role: 'player' },
    });
    let page = activePage;
    const meSpy = vi.spyOn(api, 'me').mockResolvedValue(adminProfile);
    const listSpy = vi.spyOn(api, 'adminUsers').mockImplementation(async () => page);
    const statusSpy = vi.spyOn(api, 'setAdminUserStatus').mockImplementation(async (userId, status, reason) => {
      expect(userId).toBe('player-1');
      expect(status).toBe('suspended');
      expect(reason).toBe('Confirmed abuse');
      page = { ...activePage, users: [{ ...baseUser, status: 'suspended' }] };
      return { user: page.users[0]! };
    });
    restorers.push(() => meSpy.mockRestore(), () => listSpy.mockRestore(), () => statusSpy.mockRestore());

    host = document.createElement('div');
    document.body.append(host);
    cleanup = adminUsersScreen(host);
    await flushUi();

    expect(host.querySelector('[data-testid="nav-admin"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="admin-user-player-1"]')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-testid="admin-toggle-player-1"]')!.click();
    const reason = host.querySelector<HTMLTextAreaElement>('[data-testid="admin-reason-player-1"]')!;
    reason.value = 'Confirmed abuse';
    host.querySelector<HTMLButtonElement>('[data-testid="admin-confirm-player-1"]')!.click();
    await flushUi();

    expect(host.textContent).toContain('Suspended');
  });

  it('does not request the admin list when the authenticated account is a player', async () => {
    const playerProfile: ProfileResponse = {
      ...adminProfile,
      user: { ...adminProfile.user, role: 'player' },
    };
    setSession({ token: 'valid-test-session-token-0002', user: playerProfile.user });
    const meSpy = vi.spyOn(api, 'me').mockResolvedValue(playerProfile);
    const list = vi.spyOn(api, 'adminUsers').mockResolvedValue(activePage);
    restorers.push(() => meSpy.mockRestore(), () => list.mockRestore());

    host = document.createElement('div');
    document.body.append(host);
    cleanup = adminUsersScreen(host);
    await flushUi();

    expect(host.textContent).toContain('Administrator access is required');
    expect(list).not.toHaveBeenCalled();
  });
});
