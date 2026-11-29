import { h, icon } from '../core/dom.js';
import { getActiveLang, t, type StringKey } from '../core/i18n.js';
import { n } from '../core/format.js';
import { api, ApiError, type RoomSummary } from '../core/api.js';
import { getSession, getToken, isSignedIn } from '../core/session.js';
import { getSettings, updateSettings } from '../core/settings.js';
import { RealtimeClient, type ConnectionState } from '../core/ws.js';
import { shell } from '../components/shell.js';
import { GameTableView, type SeatMeta, type TableMeta } from '../features/game/hokm/table-view.js';
import { ArenaTableRenderer } from '../features/arena/game-tables.js';
import { tryGetGame, type BaseView } from '@cardarena/games';
import { confirmModal } from '../core/modal.js';
import { toast } from '../core/toast.js';
import { playCue, unlockAudio } from '../core/sound.js';
import { navigate } from '../app/router.js';
import type { PlayerView, Suit } from '@cardarena/rules-engine';

const ERROR_KEYS: Record<string, StringKey> = {
  ROOM_NOT_FOUND: 'lobby.error.ROOM_NOT_FOUND',
  ROOM_FULL: 'lobby.error.ROOM_FULL',
  ALREADY_STARTED: 'lobby.error.ALREADY_STARTED',
  NOT_IN_ROOM: 'lobby.error.NOT_AUTHENTICATED',
  NOT_AUTHENTICATED: 'lobby.error.NOT_AUTHENTICATED',
  RATE_LIMITED: 'lobby.error.RATE_LIMITED',
  NETWORK: 'lobby.error.NETWORK',
  STALE_STATE: 'common.error.body',
  ILLEGAL_MOVE: 'common.error.body',
  INVALID_STATE: 'common.error.body',
  FORBIDDEN: 'common.error.body',
};

export function roomScreen(host: HTMLElement, ctx: { params: Record<string, string> }): () => void {
  if (!isSignedIn()) {
    navigate('/online', { replace: true });
    return () => undefined;
  }
  const code = (ctx.params.code ?? '').toUpperCase();
  const me = getSession()!.user;

  let room: RoomSummary | null = null;
  let view: PlayerView | null = null;
  let connection: ConnectionState = 'connecting';
  let pending = false;
  let pendingTimer: number | null = null;
  let fatal: string | null = null;
  let disposed = false;
  let table: GameTableView | null = null;
  let multiRenderer: ArenaTableRenderer | null = null;
  let lastView: PlayerView | null = null;

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const client = new RealtimeClient({
    onHello: () => {
      if (disposed) return;
      client.send('room.subscribe', { code });
    },
    onRoomState: ({ room: nextRoom, view: nextView }) => {
      if (disposed) return;
      if (!nextRoom || nextRoom.code.toUpperCase() !== code) return;
      if (nextRoom.status === 'closed') {
        room = null;
        view = null;
        pending = false;
        clearPendingTimer();
        fatal = t('lobby.error.ROOM_NOT_FOUND');
        renderError();
        return;
      }
      if (
        view &&
        nextView &&
        (view as unknown as { gameId?: string }).gameId ===
          (nextView as unknown as { gameId?: string }).gameId &&
        typeof view.version === 'number' &&
        typeof nextView.version === 'number' &&
        nextView.version < view.version
      ) {
        return;
      }
      room = nextRoom;
      view = nextView;
      pending = false;
      clearPendingTimer();
      fatal = null;
      handleAudioCues(lastView, nextView);
      lastView = nextView;
      render();
    },
    onServerError: ({ code: errorCode, message }) => {
      if (disposed) return;
      pending = false;
      clearPendingTimer();
      if (errorCode === 'ROOM_NOT_FOUND') {
        room = null;
        view = null;
        fatal = t('lobby.error.ROOM_NOT_FOUND');
        renderError();
        return;
      }
      const key = ERROR_KEYS[errorCode];
      toast(key ? t(key) : message, 'danger');
      if (errorCode === 'NOT_AUTHENTICATED' || errorCode === 'FORBIDDEN') {
        navigate('/online', { replace: true });
      }
      render();
    },
    onConnectionState: (state) => {
      if (disposed) return;
      connection = state;
      render();
    },
    onFatal: (reason) => {
      if (disposed) return;
      fatal = reason;
      connection = 'closed';
      render();
    },
  });

  function handleAudioCues(previous: any, next: any): void {
    if (!next || !previous) return;
    if (next.gameId && next.gameId !== 'hokm') {
      playCue('play');
      return;
    }
    if (next.trumpSuit && !previous.trumpSuit) playCue('trump');
    else if (next.trick.length > previous.trick.length) playCue('play');
    else if (next.completedTrickCount > previous.completedTrickCount) playCue('deal');
    if (next.phase === 'matchOver' && previous.phase !== 'matchOver') {
      playCue(next.result?.winnerTeam === next.yourTeam ? 'win' : 'lose');
    }
  }

  function seatMetaFromRoom(): SeatMeta[] {
    const seats: SeatMeta[] = [];
    for (let seat = 0; seat < 4; seat += 1) {
      const roomSeat = room?.seats[seat] ?? null;
      if (!roomSeat) continue;
      seats.push({
        seat: seat as 0 | 1 | 2 | 3,
        name: roomSeat.displayName,
        isBot: false,
        isHost: roomSeat.isHost,
        connected: roomSeat.connected,
        ready: roomSeat.ready,
      });
    }
    return seats;
  }

  function tableMeta(): TableMeta {
    return {
      source: 'online',
      connection: connection === 'open' ? 'connected' : connection === 'closed' ? 'offline' : 'reconnecting',
      roomCode: code,
      players: seatMetaFromRoom(),
      hostSeat: room?.seats.find((seat) => seat?.isHost)?.seat as 0 | 1 | 2 | 3 | undefined,
      pending,
      canStartNextRound: true,
      notice: fatal,
    };
  }

  let leaving = false;

  async function leaveRoom(): Promise<void> {
    if (leaving || disposed) return;
    leaving = true;
    try {
      const isMatchFinished =
        room?.status === 'finished' || (view as unknown as { phase?: string } | null)?.phase === 'matchOver';
      if (!isMatchFinished) {
        const confirmed = await confirmModal({
          title: t('table.leaveConfirm.title'),
          body: t('table.leaveConfirm.body'),
          confirmLabel: t('table.leaveConfirm.leave'),
          cancelLabel: t('table.leaveConfirm.stay'),
          danger: true,
        });
        if (!confirmed || disposed) return;
      }
      try {
        await api.leaveRoom(code);
      } catch (err) {
        const code = err instanceof ApiError ? err.code : 'NETWORK';
        // A previous attempt may have removed the seat before its response was lost.
        if (code !== 'NOT_FOUND' && code !== 'NOT_IN_ROOM') {
          if (!disposed) toast(t(ERROR_KEYS[code] ?? 'common.error.body'), 'danger');
          return;
        }
      }
      clearPendingTimer();
      client.close();
      if (!disposed) navigate('/online');
    } finally {
      leaving = false;
    }
  }

  function sendAction(
    type: 'game.playCard' | 'game.declareTrump' | 'game.nextRound' | 'game.action' | 'room.ready' | 'room.start',
    payload: Record<string, unknown>,
  ): void {
    if (disposed || pending) return;
    pending = true;
    clearPendingTimer();
    render();
    client.send(type, payload);
    // Safety net: never leave the table locked if a response is lost.
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      if (!disposed && pending) {
        pending = false;
        render();
      }
    }, 6000);
  }

  function renderTable(): void {
    if (!view) return;
    if (room?.gameType && room.gameType !== 'hokm') {
      if (!multiRenderer) {
        multiRenderer = new ArenaTableRenderer(host, {
          modeLabel: `Online · ${code}`,
          connectionState: () =>
            connection === 'open' ? 'connected' : connection === 'closed' ? 'offline' : 'reconnecting',
          isPending: () => pending,
          onAction: (action) =>
            sendAction('game.action', { action, expectedVersion: (view as unknown as BaseView).version }),
          onLeave: () => void leaveRoom(),
        });
      }
      multiRenderer.render(view as unknown as BaseView);
      return;
    }
    if (!table) {
      table = new GameTableView(view, tableMeta(), {
        onPlayCard: (cardId) => sendAction('game.playCard', { cardId, expectedVersion: view!.version }),
        onDeclareTrump: (suit: Suit) =>
          sendAction('game.declareTrump', { suit, expectedVersion: view!.version }),
        onNextRound: () => sendAction('game.nextRound', { expectedVersion: view!.version }),
        onLeave: () => void leaveRoom(),
        onToggleSound: () => {
          const next = !getSettings().sound;
          updateSettings({ sound: next });
          toast(next ? t('table.soundOn') : t('table.soundOff'), 'info');
        },
      });
    } else {
      table.update(view, tableMeta());
    }
    if (host.firstElementChild !== table.el) {
      host.replaceChildren(table.el);
    }
  }

  /* ------------------------------------------------------------------------
   Waiting room. Built once and patched in place: rebuilding the whole DOM on
   every room.state push dropped clicks that landed mid-render.
   --------------------------------------------------------------------- */
  let waitingBuilt = false;
  let seatListHost: HTMLElement | null = null;
  let statusHost: HTMLElement | null = null;
  let connectionHost: HTMLElement | null = null;
  let gameBadgeHost: HTMLElement | null = null;
  let readyHost: HTMLElement | null = null;
  let startHost: HTMLElement | null = null;
  let capacityHost: HTMLElement | null = null;

  function seatRowsHost(): HTMLElement {
    if (!room) return h('div');
    const maxP = room.maxPlayers ?? 4;
    const seatsSlice = room.seats.slice(0, maxP);
    return h(
      'div',
      { class: 'seat-list', attrs: { 'data-testid': 'room-seats' } },
      seatsSlice.map((seat, index) => {
        if (!seat) {
          return h('div', { class: 'seat-row seat-row--empty', attrs: { 'data-testid': `room-seat-${index}` } }, [
            h('div', { class: 'seat-row__avatar', html: iconMarkup('user') }),
            h('div', { class: 'seat-row__info' }, [
              h('span', { class: 'seat-row__name', text: t('table.seat.empty') }),
              h('span', { class: 'seat-row__meta', text: `${n(index + 1)}` }),
            ]),
            h('span', { class: 'badge', text: '—' }),
          ]);
        }
        const isYou = seat.userId === me.id;
        return h(
          'div',
          { class: `seat-row${isYou ? ' seat-row--you' : ''}`, attrs: { 'data-testid': `room-seat-${index}` } },
          [
            h('div', { class: `seat-row__avatar${isYou ? ' seat-row__avatar--you' : ''}` }, [
              h('span', { text: seat.displayName.slice(0, 1).toUpperCase() }),
            ]),
            h('div', { class: 'seat-row__info' }, [
              h('span', {
                class: 'seat-row__name',
                text: `${seat.displayName}${isYou ? ` (${t('room.you')})` : ''}`,
              }),
              h('span', {
                class: 'seat-row__meta',
                text: [seat.isHost ? t('room.host') : null, seat.connected ? null : t('table.seat.disconnected')]
                  .filter(Boolean)
                  .join(' · '),
              }),
            ]),
            seat.isHost ? h('span', { class: 'badge', html: iconMarkup('crown') }) : null,
            h('span', {
              class: `badge ${seat.ready ? 'badge--ok' : ''}`,
              attrs: { 'data-testid': `seat-ready-${index}`, 'data-ready': String(seat.ready) },
              text: seat.ready ? t('room.ready') : t('room.notReady'),
            }),
          ],
        );
      }),
    );
  }

  function connectionBadge(): HTMLElement {
    if (connection === 'open') return h('span', { class: 'badge badge--ok', text: t('table.connection.live') });
    if (connection === 'closed') return h('span', { class: 'badge badge--danger', text: t('table.connection.offline') });
    return h('span', { class: 'badge badge--warn', text: t('table.connection.reconnecting') });
  }

  function buildWaitingRoom(): void {
    if (!room) return;
    table?.destroy();
    table = null;
    multiRenderer?.destroy();
    multiRenderer = null;
    if (waitingBuilt) {
      updateWaitingRoom();
      return;
    }

    seatListHost = h('div', { class: 'stack' });
    statusHost = h('span', { class: 'row' });
    connectionHost = h('span', { class: 'row' });
    gameBadgeHost = h('span', { class: 'row' });
    readyHost = h('div');
    startHost = h('div', { class: 'stack' });
    capacityHost = h('div');

    const content = h('div', { class: 'stack' }, [
      h('div', { class: 'screen-head' }, [
        h('div', { class: 'screen-head__text' }, [
          h('p', { class: 'eyebrow', text: t('room.title') }),
          h('h1', { class: 'screen-title', text: `${t('room.code')}: ${code}` }),
          h('p', { class: 'screen-sub', text: t('room.share') }),
        ]),
        h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '6px' } }, [
          gameBadgeHost,
          connectionHost,
          statusHost,
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'copy-code' },
              on: {
                click: async () => {
                  try {
                    await navigator.clipboard.writeText(code);
                    toast(t('room.copied'), 'ok');
                  } catch {
                    toast(code, 'info');
                  }
                },
              },
            },
            [icon('copy', 16), h('span', { text: t('room.copy') })],
          ),
        ]),
      ]),
      h('div', { class: 'lobby-grid' }, [
        h('section', { class: 'panel panel--pad stack' }, [
          h('div', { class: 'room-code' }, [h('span', { text: code }), h('small', { text: t('room.code') })]),
          seatListHost,
          h(
            'div',
            { class: 'row', style: { 'justify-content': 'space-between', 'margin-top': 'var(--sp-2)' } },
            [
              readyHost,
              h(
                'button',
                {
                  class: 'btn btn--danger btn--sm',
                  attrs: { type: 'button', 'data-testid': 'leave-room' },
                  on: { click: () => void leaveRoom() },
                },
                [icon('leave', 16), t('room.leave')],
              ),
            ],
          ),
        ]),
        h('section', { class: 'panel panel--pad stack' }, [
          h('h2', { class: 'settings-row__title', text: t('room.start') }),
          h('p', { class: 'muted small', text: t('room.startHint') }),
          capacityHost,
          startHost,
        ]),
      ]),
    ]);

    host.replaceChildren(shell({ content, active: 'online' }));
    waitingBuilt = true;
    updateWaitingRoom();
  }

  function updateWaitingRoom(): void {
    if (!room || !waitingBuilt) return;
    const mySeat = room.seats.find((seat) => seat?.userId === me.id);
    const isHost = room.hostUserId === me.id;
    const filled = room.seats.filter(Boolean).length;
    const minP = room.minPlayers ?? 4;
    const maxP = room.maxPlayers ?? 4;
    const occupied = room.seats.filter((s): s is NonNullable<typeof s> => s !== null);
    const validPlayerCount =
      occupied.length >= minP &&
      occupied.length <= maxP &&
      !(room.gameType === 'pasur' && occupied.length === 3);
    const allReady =
      room.status === 'ready' && validPlayerCount && occupied.every((seat) => seat.ready);
    const statusLabel =
      room.status === 'playing'
        ? t('room.status.playing')
        : room.status === 'ready'
          ? t('room.status.ready')
          : t('room.status.waiting');

    const gameDef = tryGetGame(room.gameType ?? 'hokm');
    const lang = getActiveLang();
    const pSuffix = lang === 'fa' ? ' نفر' : 'P';
    const gameLabel = gameDef
      ? `${lang === 'fa' ? gameDef.meta.name.fa : gameDef.meta.name.en} (${minP === maxP ? `${n(maxP)}${pSuffix}` : `${n(minP)}–${n(maxP)}${pSuffix}`})`
      : (room.gameType ?? 'hokm').toUpperCase();

    seatListHost?.replaceChildren(seatRowsHost());
    gameBadgeHost?.replaceChildren(
      h('span', { class: 'badge badge--ok', attrs: { 'data-testid': 'room-game-badge' }, text: gameLabel }),
    );
    statusHost?.replaceChildren(h('span', { class: 'badge', text: statusLabel }));
    connectionHost?.replaceChildren(connectionBadge());
    capacityHost?.replaceChildren(
      h('div', { class: 'stat-tile' }, [
        h('div', { class: 'stat-tile__value', text: `${n(filled)}/${n(maxP)}` }),
        h('div', { class: 'stat-tile__label', text: t('room.seats') }),
      ]),
    );

    if (readyHost) {
      const ready = Boolean(mySeat?.ready);
      readyHost.replaceChildren(
        h(
          'button',
          {
            class: `btn ${ready ? 'btn--ghost' : 'btn--primary'}`,
            attrs: {
              type: 'button',
              'data-testid': 'ready-toggle',
              'aria-pressed': String(ready),
              disabled: pending,
            },
            on: { click: () => sendAction('room.ready', { ready: !ready }) },
          },
          [icon('check', 16), ready ? t('room.unreadyCta') : t('room.readyCta')],
        ),
      );
    }

    if (startHost) {
      startHost.replaceChildren(
        isHost
          ? h(
              'button',
              {
                class: 'btn btn--primary',
                attrs: { type: 'button', 'data-testid': 'start-match', disabled: !allReady || pending },
                on: { click: () => sendAction('room.start', {}) },
              },
              [icon('sparkle', 16), t('room.start')],
            )
          : h('p', { class: 'muted small', text: t('room.waitingHost') }),
      );
      if (room.gameType === 'pasur' && occupied.length === 3) {
        startHost.appendChild(
          h('p', {
            class: 'form-hint',
            attrs: { 'data-testid': 'pasur-player-count-hint' },
            text:
              lang === 'fa'
                ? 'پاسور ۲ یا ۴ بازیکن نیاز دارد (منتظر بازیکن چهارم).'
                : 'Pasur requires 2 or 4 players (waiting for a 4th player).',
          }),
        );
      }
      if (!isHost) startHost.appendChild(h('p', { class: 'form-hint', text: t('room.hostOnly') }));
    }
  }

  function renderError(): void {
    host.replaceChildren(
      shell({
        content: h('div', { class: 'narrow panel panel--pad stack', style: { 'text-align': 'center' } }, [
          h('h1', { class: 'screen-title', text: t('common.error') }),
          h('p', { class: 'muted', text: fatal ?? t('common.error.body') }),
          h('div', { class: 'row', style: { 'justify-content': 'center' } }, [
            h('button', {
              class: 'btn btn--ghost',
              attrs: { type: 'button' },
              on: { click: () => navigate(`/room/${code}`) },
              text: t('common.retry'),
            }),
            h('button', {
              class: 'btn btn--primary',
              attrs: { type: 'button', 'data-testid': 'room-error-back' },
              on: { click: () => navigate('/online') },
              text: t('nav.back'),
            }),
          ]),
        ]),
        active: 'online',
      }),
    );
  }

  function render(): void {
    if (disposed) return;
    if (fatal && !view) {
      renderError();
      return;
    }
    if (!room) return;
    if (room.status === 'playing' || room.status === 'finished') {
      waitingBuilt = false;
      if (view) renderTable();
      else {
        host.replaceChildren(
          shell({
            content: h('div', { class: 'stack' }, [
              h('div', { class: 'skeleton', style: { height: '48px', width: '60%' } }),
              h('div', { class: 'skeleton', style: { height: '260px' } }),
            ]),
            active: 'online',
          }),
        );
      }
      return;
    }
    buildWaitingRoom();
  }

  unlockAudio();
  host.replaceChildren(
    shell({
      content: h('div', { class: 'stack' }, [
        h('div', { class: 'skeleton', style: { height: '48px', width: '60%' } }),
        h('div', { class: 'skeleton', style: { height: '260px' } }),
      ]),
      active: 'online',
    }),
  );

  void (async () => {
    try {
      const { room: fetched } = await api.room(code);
      if (disposed) return;
      if (fetched.status === 'closed') {
        fatal = t('lobby.error.ROOM_NOT_FOUND');
        renderError();
        return;
      }
      if (!room) {
        room = fetched;
      }
      client.connect(getToken()!);
      render();
    } catch (error) {
      if (disposed) return;
      const errCode = error instanceof ApiError ? error.code : 'NETWORK';
      fatal = t(ERROR_KEYS[errCode] ?? 'common.error.body');
      renderError();
    }
  })();

  return () => {
    disposed = true;
    clearPendingTimer();
    client.close();
    table?.destroy();
    table = null;
    multiRenderer?.destroy();
    multiRenderer = null;
  };
}

function iconMarkup(name: string): string {
  return {
    user: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6"/></svg>',
    crown: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M3 18h18l-1.5-9-4.8 3.4L12 5l-2.7 7.4L4.5 9 3 18Z"/></svg>',
  }[name] ?? '';
}
