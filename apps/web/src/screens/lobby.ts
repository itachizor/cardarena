import { onlineGames, tryGetGame } from '@cardarena/games';
import { navigate } from '../app/router.js';
import { pageHeader, shell } from '../components/shell.js';
import { api, ApiError } from '../core/api.js';
import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang, t, type StringKey } from '../core/i18n.js';
import { getSession, isSignedIn } from '../core/session.js';
import { authScreen } from '../features/auth/auth-screen.js';

const ERROR_KEYS: Record<string, StringKey> = {
  ROOM_NOT_FOUND: 'lobby.error.ROOM_NOT_FOUND',
  ROOM_FULL: 'lobby.error.ROOM_FULL',
  ALREADY_STARTED: 'lobby.error.ALREADY_STARTED',
  NOT_AUTHENTICATED: 'lobby.error.NOT_AUTHENTICATED',
  RATE_LIMITED: 'lobby.error.RATE_LIMITED',
  NETWORK: 'lobby.error.NETWORK',
};

export function lobbyScreen(host: HTMLElement): () => void {
  if (!isSignedIn()) {
    authScreen(host);
    return () => undefined;
  }
  const session = getSession()!;
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  const hashQuery = window.location.hash.includes('?') ? window.location.hash.split('?')[1] : '';
  const initialGame = new URLSearchParams(hashQuery).get('game') ?? 'hokm';
  const gameCount = h('span', { class: 'badge badge--ok' });
  const gameNotice = h('div', { class: 'muted small', attrs: { role: 'status' } });

  let busy = false;
  let disposed = false;
  const errorBox = h('p', { class: 'form-error', attrs: { role: 'alert', 'data-testid': 'lobby-error' } });
  errorBox.hidden = true;

  const gameSelect = h(
    'select',
    {
      class: 'select',
      attrs: { 'aria-label': tr('Select game for private room', 'انتخاب بازی برای اتاق خصوصی'), 'data-testid': 'room-game-select' },
    },
  );
  gameSelect.disabled = true;

  function showAvailableGames(enabledGames: string[]): void {
    const enabled = new Set(enabledGames);
    const games = onlineGames().filter((game) => enabled.has(game.meta.id));
    gameSelect.replaceChildren(...games.map((g) =>
      h('option', {
        attrs: { value: g.meta.id },
        text: `${lang === 'fa' ? g.meta.name.fa : g.meta.name.en} (${g.meta.minPlayers === g.meta.maxPlayers ? `${n(g.meta.maxPlayers)}${tr('P', ' نفر')}` : `${n(g.meta.minPlayers)}–${n(g.meta.maxPlayers)}${tr('P', ' نفر')}`})`,
      }),
    ));
    if (games.some((game) => game.meta.id === initialGame)) gameSelect.value = initialGame;
    gameCount.textContent = tr(`${games.length} online games`, `${n(games.length)} بازی آنلاین`);
    gameNotice.hidden = games.length > 0;
    gameNotice.textContent = tr('No online games are enabled.', 'هیچ بازی آنلاینی فعال نیست.');
    gameSelect.disabled = games.length === 0;
    createButton.disabled = gameSelect.disabled;
  }

  const createButton = h(
    'button',
    {
      class: 'btn btn--primary',
      attrs: { type: 'button', disabled: true, 'data-testid': 'create-room' },
      on: {
        click: async () => {
          if (busy || disposed || gameSelect.disabled) return;
          busy = true;
          errorBox.hidden = true;
          try {
            const { room } = await api.createRoom(gameSelect.value);
            if (!disposed) navigate(`/room/${room.code}`);
          } catch (error) {
            if (disposed) return;
            const code = error instanceof ApiError ? error.code : 'NETWORK';
            if (code === 'GAME_DISABLED') {
              errorBox.textContent = tr('This game is no longer enabled.', 'این بازی دیگر فعال نیست.');
              void loadAvailableGames();
            } else {
              errorBox.textContent = t(ERROR_KEYS[code] ?? 'common.error.body');
            }
            errorBox.hidden = false;
          } finally {
            busy = false;
          }
        },
      },
    },
    [icon('plus', 16), t('lobby.create')],
  );

  const codeInput = h('input', {
    class: 'input input--code',
    attrs: {
      type: 'text',
      inputmode: 'text',
      maxlength: '6',
      placeholder: 'ABC123',
      'aria-label': t('lobby.join.placeholder'),
      'data-testid': 'join-code-input',
      autocomplete: 'off',
      spellcheck: 'false',
    },
  });
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  });

  const joinForm = h(
    'form',
    {
      class: 'stack',
      attrs: { 'data-testid': 'join-room-form' },
      on: {
        submit: async (event) => {
          event.preventDefault();
          if (busy || disposed) return;
          const code = codeInput.value.trim().toUpperCase();
          if (code.length !== 6) {
            errorBox.textContent = t('lobby.error.ROOM_NOT_FOUND');
            errorBox.hidden = false;
            return;
          }
          busy = true;
          errorBox.hidden = true;
          try {
            const { room } = await api.joinRoom(code);
            if (!disposed) navigate(`/room/${room.code}`);
          } catch (error) {
            if (disposed) return;
            const errCode = error instanceof ApiError ? error.code : 'NETWORK';
            errorBox.textContent = t(ERROR_KEYS[errCode] ?? 'common.error.body');
            errorBox.hidden = false;
          } finally {
            busy = false;
          }
        },
      },
    },
    codeInput,
    h('button', {
      class: 'btn btn--ghost',
      attrs: { type: 'submit', 'data-testid': 'join-room-submit' },
      text: t('lobby.join.cta'),
    }),
  );

  const roomsHost = h('div', { class: 'stack', attrs: { 'data-testid': 'active-rooms' } }, [
    h('div', { class: 'skeleton', style: { height: '64px' } }),
  ]);

  const content = h('div', { class: 'stack' }, [
    pageHeader(t('lobby.title'), t('lobby.subtitle')),
    h('div', { class: 'session-strip' }, [
      h('div', { class: 'session-strip__avatar', text: session.user.displayName.slice(0, 1).toUpperCase() }),
      h('div', { class: 'session-strip__text' }, [
        h('b', { text: session.user.displayName }),
        h('span', { text: `@${session.user.username}` }),
      ]),
      h('div', { class: 'topbar__spacer' }),
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, [
        h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'lobby-friends-btn' },
            on: { click: () => navigate('/friends') },
          },
          [tr('Friends & Invites', 'دوستان و دعوت‌ها')],
        ),
        h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'lobby-leaderboard-btn' },
            on: { click: () => navigate('/leaderboard') },
          },
          [tr('Leaderboard', 'برترین‌ها')],
        ),
        h(
          'a',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { href: '#/profile' },
            on: {
              click: (event) => {
                event.preventDefault();
                navigate('/profile');
              },
            },
            text: t('profile.title'),
          },
        ),
      ]),
    ]),
    errorBox,
    h('div', { class: 'lobby-grid' }, [
      h('div', { class: 'stack' }, [
        h('section', { class: 'panel panel--pad stack' }, [
          h('div', { class: 'row row--between' }, [
            h('div', { class: 'stack', style: { gap: '2px' } }, [
              h('h2', { class: 'settings-row__title', text: t('lobby.create') }),
              h('p', { class: 'muted small', text: t('lobby.create.body') }),
            ]),
            gameCount,
          ]),
          h('div', { class: 'field' }, [
            h('label', { text: tr('Game for this room', 'بازی این اتاق') }),
            gameSelect,
            gameNotice,
          ]),
          createButton,
        ]),
        h('section', { class: 'panel panel--pad stack' }, [
          h('h2', { class: 'settings-row__title', text: t('lobby.join') }),
          h('p', { class: 'muted small', text: t('home.join.body') }),
          joinForm,
        ]),
        h('section', { class: 'panel panel--pad stack' }, [
          h('div', { class: 'row row--between' }, [
            h('h2', { class: 'settings-row__title', text: t('lobby.rooms') }),
            h('span', { class: 'badge', text: t('common.online') }),
          ]),
          roomsHost,
        ]),
      ]),
      h('div', { class: 'stack' }, [
        h('section', { class: 'panel panel--pad stack' }, [
          h('div', { class: 'row row--between' }, [
            h('h2', { class: 'settings-row__title', text: t('lobby.matchmaking') }),
            h('span', { class: 'badge badge--warn', text: t('lobby.disabled') }),
          ]),
          h('p', { class: 'muted small', text: t('lobby.matchmaking.body') }),
        ]),
        h('section', { class: 'panel panel--pad stack' }, [
          h('h2', { class: 'settings-row__title', text: t('settings.about') }),
          h('p', { class: 'muted small', text: t('settings.about.body') }),
          h('div', { class: 'row' }, [
            h('span', { class: 'badge badge--ok', text: `${t('common.online')}: WebSocket` }),
            h('span', { class: 'badge', text: 'REST: /api' }),
          ]),
        ]),
      ]),
    ]),
  ]);

  async function loadAvailableGames(): Promise<void> {
    gameSelect.disabled = true;
    createButton.disabled = true;
    gameNotice.hidden = false;
    gameNotice.textContent = tr('Loading available games…', 'در حال بارگذاری بازی‌های در دسترس…');
    try {
      const { enabledGames } = await api.config();
      if (!disposed) showAvailableGames(enabledGames);
    } catch {
      if (disposed) return;
      gameSelect.replaceChildren();
      gameCount.textContent = '';
      gameNotice.hidden = false;
      gameNotice.replaceChildren(
        h('span', { text: t('lobby.error.NETWORK') }),
        h('button', {
          class: 'btn btn--ghost btn--sm',
          attrs: { type: 'button' },
          on: { click: () => void loadAvailableGames() },
          text: t('common.retry'),
        }),
      );
    }
  }

  host.replaceChildren(shell({ content, active: 'online' }));
  void loadAvailableGames();

  void (async () => {
    try {
      const { rooms } = await api.myRooms();
      if (disposed) return;
      roomsHost.replaceChildren(
        ...(rooms.length === 0
          ? [h('p', { class: 'muted small', text: t('lobby.none') })]
          : rooms.map((room) => {
              const gameMeta = tryGetGame(room.gameType ?? 'hokm')?.meta;
              const gameLabel = gameMeta
                ? lang === 'fa'
                  ? gameMeta.name.fa
                  : gameMeta.name.en
                : (room.gameType ?? 'hokm').toUpperCase();
              return h('div', { class: 'seat-row' }, [
                h('div', { class: 'seat-row__avatar', text: n(room.seats.filter(Boolean).length) }),
                h('div', { class: 'seat-row__info' }, [
                  h('span', {
                    class: 'seat-row__name',
                    text: `${gameLabel} · ${t('room.code')}: ${room.code}`,
                  }),
                  h('span', {
                    class: 'seat-row__meta',
                    text: `${room.status === 'playing' ? t('room.status.playing') : t('room.status.waiting')} · ${n(
                      room.seats.filter(Boolean).length,
                    )}/${n(room.maxPlayers ?? 4)}`,
                  }),
                ]),
                h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--sm',
                    attrs: { type: 'button' },
                    on: { click: () => navigate(`/room/${room.code}`) },
                    text: room.status === 'playing' ? t('lobby.reconnect') : t('room.title'),
                  },
                ),
              ]);
            })),
      );
    } catch (error) {
      if (disposed) return;
      const code = error instanceof ApiError ? error.code : 'NETWORK';
      roomsHost.replaceChildren(
        h('div', { class: 'notice notice--warn' }, [
          h('span', { text: t(ERROR_KEYS[code] ?? 'lobby.error.NETWORK') }),
          h('button', {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button' },
            on: { click: () => navigate('/online') },
            text: t('common.retry'),
          }),
        ]),
      );
    }
  })();

  return () => {
    disposed = true;
  };
}
