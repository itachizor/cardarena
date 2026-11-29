// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { registerRoute, setNotFound, startRouter, stopRouter } from '../src/app/router.js';
import { ApiError, api, type RoomSummary } from '../src/core/api.js';
import { setSession } from '../src/core/session.js';
import { RealtimeClient } from '../src/core/ws.js';
import { roomScreen } from '../src/screens/room.js';

const user = { id: 'u1', username: 'userone', displayName: 'User One', createdAt: '2026-01-01' };
const room: RoomSummary = {
  code: 'ABCDEF', status: 'waiting', gameType: 'hokm', gameId: null, hostUserId: user.id,
  seats: [null, null, null, null], gameVersion: 1, createdAt: user.createdAt,
};

afterEach(() => {
  stopRouter();
  vi.restoreAllMocks();
  setSession(null);
  document.body.replaceChildren();
  history.replaceState(null, '', '#/');
});

it('displays the not-found screen for an invalid encoded route parameter', () => {
  document.body.innerHTML = '<div id="app"></div>';
  history.replaceState(null, '', '#/games/%');
  const gameScreen = vi.fn();
  registerRoute('/games/:id', gameScreen);
  setNotFound((host) => { host.textContent = 'Not found'; });
  startRouter();
  expect(gameScreen).not.toHaveBeenCalled();
  expect(document.getElementById('app')?.textContent).toBe('Not found');
});

it('shows an error when realtime fails before the first game snapshot', async () => {
  setSession({ token: 'mock', user });
  vi.spyOn(api, 'room').mockResolvedValue({ room: { ...room, status: 'playing' } });
  vi.spyOn(RealtimeClient.prototype, 'connect').mockImplementation(function (this: RealtimeClient) {
    const client = this as unknown as { handlers: { onFatal: (message: string) => void } };
    client.handlers.onFatal('Connection lost');
  });
  const host = document.createElement('div');
  const cleanup = roomScreen(host, { params: { code: room.code } });
  try {
    await vi.waitFor(() => expect(host.textContent).toContain('Connection lost'));
    expect(host.querySelectorAll('.skeleton')).toHaveLength(0);
    expect(host.querySelector('[data-testid="room-error-back"]')).not.toBeNull();
  } finally {
    cleanup();
  }
});

it('keeps the room open when leave fails and exits after a confirmed retry', async () => {
  history.replaceState(null, '', '#/room/ABCDEF');
  setSession({ token: 'mock', user });
  vi.spyOn(api, 'room').mockResolvedValue({ room });
  vi.spyOn(RealtimeClient.prototype, 'connect').mockImplementation(() => undefined);
  const leave = vi.spyOn(api, 'leaveRoom')
    .mockRejectedValueOnce(new ApiError('NETWORK', 'Connection lost', 0))
    .mockRejectedValueOnce(new ApiError('NOT_IN_ROOM', 'Seat already removed', 403));
  const host = document.createElement('div');
  const modalHost = document.createElement('div');
  modalHost.id = 'modal-host';
  document.body.append(host, modalHost);
  const cleanup = roomScreen(host, { params: { code: room.code } });
  const leaveButton = () => host.querySelector<HTMLButtonElement>('[data-testid="leave-room"]');
  const confirm = () => document.querySelector<HTMLButtonElement>('[data-testid="modal-confirm"]')!.click();
  try {
    await vi.waitFor(() => expect(leaveButton()).not.toBeNull());
    leaveButton()!.click();
    confirm();
    await vi.waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    expect(location.hash).toBe('#/room/ABCDEF');
    leaveButton()!.click();
    confirm();
    await vi.waitFor(() => expect(location.hash).toBe('#/online'));
    expect(leave).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
  }
});
