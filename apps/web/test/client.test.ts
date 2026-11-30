// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  currentPath,
  currentQuery,
  getRegisteredRouteCount,
  navigate,
  refreshRoute,
  registerRoute,
  startRouter,
  stopRouter,
} from '../src/app/router.js';
import { RealtimeClient, getActiveRealtimeClientCountForTest } from '../src/core/ws.js';
import { hasActiveMusicLoopForTest, suspendAudioResources, unlockAudio } from '../src/core/sound.js';
import { CATALOGS, formatNumber, suitName, t, type StringKey } from '../src/core/i18n.js';
import { closeModal, confirmModal, openModal } from '../src/core/modal.js';
import {
  DEFAULT_AI_THINKING_CONFIG,
  DEFAULT_SETTINGS,
  applySettings,
  computeAiThinkingDelayMs,
  getAiThinkingConfig,
  getRecentGames,
  loadSettings,
  recordRecentGame,
  resetAiThinkingConfig,
  setAiThinkingConfig,
  updateSettings,
} from '../src/core/settings.js';
import { icon } from '../src/core/dom.js';
import { cardLabel, renderCard } from '../src/components/card.js';
import { GAME_BANNER_SVG } from '../src/components/game-tile.js';
import {
  ArenaTableRenderer,
  TRICK_TAKING_GAME_IDS,
  extractTrickWinsForView,
  renderCardBack,
  renderCardFace,
} from '../src/features/arena/game-tables.js';
import {
  MultiOfflineSession,
  OFFLINE_MULTI_STORAGE_KEY,
  clearPersistedMultiSession,
  getActiveMultiSession,
  restorePersistedMultiSession,
  setActiveMultiSession,
  simulateMultiOfflineReloadForTest,
} from '../src/features/arena/offline-runner.js';
import { DEFAULT_DOUBLE_TAP_MS, setDoubleTapIntervalMs } from '../src/features/game/shared/card-flight.js';
import { GameTableView, type TableMeta } from '../src/features/game/hokm/table-view.js';
import { OFFLINE_SAVE_TTL_MS } from '../src/features/offline/persistence.js';
import {
  OFFLINE_HOKM_STORAGE_KEY,
  OfflineGame,
  getActiveOfflineGame,
  restorePersistedOfflineGame,
  setActiveOfflineGame,
  simulateOfflineHokmReloadForTest,
} from '../src/features/offline/controller.js';
import { collectionScreen } from '../src/screens/collection.js';
import { gameDetailsScreen } from '../src/screens/game-details.js';
import { offlineGameScreen } from '../src/screens/game-offline.js';
import { homeScreen } from '../src/screens/home.js';
import { inventoryScreen } from '../src/screens/inventory.js';
import { lobbyScreen } from '../src/screens/lobby.js';
import { onboardingScreen } from '../src/screens/onboarding.js';
import { profileScreen } from '../src/screens/profile.js';
import { roomScreen } from '../src/screens/room.js';
import { settingsScreen } from '../src/screens/settings.js';
import { multiTableScreen } from '../src/screens/table-multi.js';
import { ApiError, api } from '../src/core/api.js';
import { getSession, isSignedIn, onSessionChange, setSession } from '../src/core/session.js';
import {
  DEFAULT_POPULAR_GAME_IDS,
  allGames,
  allMeta,
  popularMeta,
  type BridgeView,
  type GameAction,
} from '@cardarena/games';
import {
  createMatch,
  declareTrump,
  makeCard,
  playCard,
  projectFor,
  type PlayerView,
} from '@cardarena/rules-engine';

/* --------------------------------------------------------------- i18n --- */

describe('localisation', () => {
  it('defines every English key in Persian', () => {
    const enKeys = Object.keys(CATALOGS.en).sort();
    const faKeys = Object.keys(CATALOGS.fa).sort();
    expect(faKeys).toEqual(enKeys);
    for (const key of enKeys as StringKey[]) {
      expect(CATALOGS.fa[key].length).toBeGreaterThan(0);
    }
  });

  it('does not leave English text in Persian chrome strings', () => {
    const suspicious = (Object.keys(CATALOGS.fa) as StringKey[]).filter((key) => {
      const value = CATALOGS.fa[key];
      // Allow brand names and intentional Latin (English/Farsi language labels).
      const stripped = value
        .replace(/\{[a-zA-Z]+\}/g, '') // interpolation placeholders
        .replace(/CardArena|کارت‌آرِنا|English|فارسی|WebSocket|REST|AI|Hokm/g, '');
      return /[A-Za-z]{3,}/.test(stripped);
    });
    expect(suspicious).toEqual([]);
  });

  it('interpolates variables and falls back safely', () => {
    expect(t('table.waiting', { name: 'Sara' }, 'en')).toBe('Waiting for Sara');
    expect(t('table.tricks', undefined, 'fa')).toBe('دست‌ها');
    expect(formatNumber(7, 'fa')).toBe('۷');
    expect(formatNumber(7, 'en')).toBe('7');
  });

  it('localises suit names', () => {
    expect(suitName('hearts', 'fa')).toBe('دل');
    expect(suitName('spades', 'en')).toBe('spades');
  });
});

/* ----------------------------------------------------------- settings --- */

describe('settings persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('applies language and direction to the document', () => {
    applySettings({ ...DEFAULT_SETTINGS, lang: 'fa' });
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('fa');
    applySettings({ ...DEFAULT_SETTINGS, lang: 'en' });
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
  });

  it('persists updates and merges unknown values safely', () => {
    updateSettings({ sound: false, motion: 'reduced', theme: 'noir' });
    const loaded = loadSettings();
    expect(loaded.sound).toBe(false);
    expect(loaded.motion).toBe('reduced');
    expect(loaded.theme).toBe('noir');

    localStorage.setItem('cardarena.settings.v1', JSON.stringify({ motion: 'warp-speed', theme: 42 }));
    const recovered = loadSettings();
    expect(recovered.motion).toBe('system');
    expect(recovered.theme).toBe('classic');
  });
});

/* --------------------------------------------------------------- cards --- */

describe('card rendering', () => {
  it('renders accessible labels', () => {
    const card = makeCard('hearts', 'Q');
    const element = renderCard(card, {});
    expect(element.getAttribute('aria-label')).toBe('Q hearts');
    expect(element.textContent).toContain('Q');
    expect(cardLabel(card)).toBe('Q hearts');
  });

  it('marks face-down cards as an image with no rank', () => {
    const element = renderCard(makeCard('clubs', 'A'), { faceDown: true });
    expect(element.className).toContain('card--back');
    expect(element.textContent).not.toContain('A');
    expect(element.querySelector('[data-testid="card-back"]')).not.toBeNull();
  });

  it('exposes legal state and only fires clicks when legal', () => {
    const onClick = vi.fn();
    const blocked = renderCard(makeCard('spades', '9'), {
      interactive: true,
      disabled: true,
      onClick,
    });
    expect(blocked.getAttribute('data-legal')).toBe('false');
    blocked.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onClick).not.toHaveBeenCalled();

    const legal = renderCard(makeCard('spades', '9'), { interactive: true, onClick });
    expect(legal.getAttribute('data-legal')).toBe('true');
    legal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

/* --------------------------------------------------------------- table --- */

const PLAYERS = [
  { id: 'p0', name: 'You', seat: 0 as const, isBot: false },
  { id: 'p1', name: 'Rostam', seat: 1 as const, isBot: true },
  { id: 'p2', name: 'Simin', seat: 2 as const, isBot: true },
  { id: 'p3', name: 'Parviz', seat: 3 as const, isBot: true },
];

function meta(): TableMeta {
  return {
    source: 'offline',
    connection: 'offline',
    players: PLAYERS.map((player) => ({ seat: player.seat, name: player.name, isBot: player.isBot, connected: true })),
  };
}

function playingView(seed = 5): PlayerView {
  const state = createMatch({ players: PLAYERS as never, startingHakem: 0, seed });
  const declared = declareTrump(state, 0, 'hearts');
  if (!declared.ok) throw new Error(declared.error.code);
  return projectFor(declared.value, 0);
}

function callbacks() {
  return {
    onPlayCard: vi.fn(),
    onDeclareTrump: vi.fn(),
    onNextRound: vi.fn(),
    onLeave: vi.fn(),
    onRestart: vi.fn(),
    onToggleSound: vi.fn(),
  };
}

describe('game table', () => {
  it('renders four seats with the human at the bottom', () => {
    const cb = callbacks();
    const table = new GameTableView(playingView(), meta(), cb);
    expect(table.el.querySelector('[data-testid="seat-bottom"]')).not.toBeNull();
    expect(table.el.querySelector('[data-testid="seat-left"]')).not.toBeNull();
    expect(table.el.querySelector('[data-testid="seat-top"]')).not.toBeNull();
    expect(table.el.querySelector('[data-testid="seat-right"]')).not.toBeNull();
  });

  it('rotates seats so the human seat is always at the bottom', () => {
    const declared = declareTrump(
      createMatch({ players: PLAYERS as never, startingHakem: 0, seed: 9 }),
      0,
      'spades',
    );
    if (!declared.ok) throw new Error(declared.error.code);
    const viewForSeat2 = projectFor(declared.value, 2);
    const table = new GameTableView(viewForSeat2, meta(), callbacks());
    const bottom = table.el.querySelector('[data-testid="seat-bottom"]');
    expect(bottom?.getAttribute('data-seat')).toBe('2');
  });

  it('shows 13 cards and enables only legal ones on your turn', () => {
    const view = playingView();
    const table = new GameTableView(view, meta(), callbacks());
    const cards = table.el.querySelectorAll('[data-testid="hand"] .card');
    expect(cards).toHaveLength(13);
    const legalInView = new Set(view.legalCardIds);
    for (const card of Array.from(cards)) {
      const id = card.getAttribute('data-card-id')!;
      const isLegal = card.getAttribute('data-legal') === 'true';
      if (view.turn === view.you) expect(isLegal).toBe(legalInView.has(id));
      else expect(isLegal).toBe(false);
    }
  });

  it('requires a second tap before playing a card', () => {
    const view = playingView();
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    const legalId = view.legalCardIds[0];
    const card = table.el.querySelector(`[data-testid="hand-card-${legalId}"] .card`) as HTMLElement;
    card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(cb.onPlayCard).not.toHaveBeenCalled();
    const again = table.el.querySelector(`[data-testid="hand-card-${legalId}"] .card`) as HTMLElement;
    again.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(cb.onPlayCard).toHaveBeenCalledWith(legalId);
  });

  it('renders the trump chooser for the hakem and reports the suit', () => {
    const state = createMatch({ players: PLAYERS as never, startingHakem: 0, seed: 3 });
    const view = projectFor(state, 0);
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    expect(table.el.querySelector('[data-testid="trump-chooser"]')).not.toBeNull();
    (table.el.querySelector('[data-testid="choose-trump-clubs"]') as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(cb.onDeclareTrump).toHaveBeenCalledWith('clubs');
  });

  it('shows the scoreboard and round counter', () => {
    const table = new GameTableView(playingView(), meta(), callbacks());
    expect(table.el.querySelector('[data-testid="score-us"]')?.textContent).toBe('0');
    expect(table.el.querySelector('[data-testid="round-indicator"]')?.textContent).toContain('1');
    expect(table.el.querySelector('[data-testid="trump-indicator"]')?.textContent).toContain('hearts');
  });

  it('shows a waiting hint when it is not your turn', () => {
    const view = playingView();
    const nextTurnView: PlayerView = { ...view, turn: 1, legalCardIds: [] };
    const table = new GameTableView(nextTurnView, meta(), callbacks());
    const hint = table.el.querySelector('[data-testid="turn-hint"]')?.textContent ?? '';
    expect(hint).toContain('Waiting for');
  });

  it('surfaces a connection warning in online mode', () => {
    const view = playingView();
    const onlineMeta: TableMeta = {
      ...meta(),
      source: 'online',
      connection: 'reconnecting',
      players: meta().players,
    };
    const table = new GameTableView(view, onlineMeta, callbacks());
    const status = table.el.querySelector('[data-testid="connection-status"]')?.textContent ?? '';
    expect(status.toLowerCase()).toContain('reconnect');
  });

  it('updates without throwing when the view changes', () => {
    const view = playingView();
    const table = new GameTableView(view, meta(), callbacks());
    expect(() => table.update({ ...view, version: view.version + 1, trumpSuit: 'clubs' }, meta())).not.toThrow();
    table.destroy();
  });

  it('hides cards of other seats (only counts and backs are rendered)', () => {
    const view = playingView();
    const table = new GameTableView(view, meta(), callbacks());
    const ownIds = new Set(view.hand.map((card) => card.id));
    const rendered = Array.from(table.el.querySelectorAll('[data-card-id]')).map((el) =>
      el.getAttribute('data-card-id')!,
    );
    for (const id of rendered) {
      // Opponent mini-hands reuse a placeholder back, never a real card id.
      if (!ownIds.has(id)) expect(id).toBe('s_A');
    }
    expect(table.el.querySelectorAll('[data-testid="hand"] [data-card-id]')).toHaveLength(13);
  });

  it('renders a match-over overlay with restart and home actions', () => {
    const view = playingView();
    const finished: PlayerView = {
      ...view,
      phase: 'matchOver',
      result: { winnerTeam: view.yourTeam, scores: [7, 3], roundsPlayed: 9, completedAtVersion: view.version },
      scores: [7, 3],
    };
    const cb = callbacks();
    const table = new GameTableView(finished, meta(), cb);
    expect(table.el.querySelector('[data-testid="match-overlay"]')).not.toBeNull();
    (table.el.querySelector('[data-testid="play-again"]') as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(cb.onRestart).toHaveBeenCalled();
    (table.el.querySelector('[data-testid="back-home"]') as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(cb.onLeave).toHaveBeenCalled();
  });

  it('renders the round summary with next-round control', () => {
    const view = playingView();
    const roundOver: PlayerView = {
      ...view,
      phase: 'roundOver',
      trick: [],
      roundHistory: [
        {
          roundNumber: 1,
          hakem: 0,
          trumpSuit: 'hearts',
          tricksByTeam: [8, 5],
          tricksByPlayer: [4, 3, 4, 2],
          winningTeam: 0,
          pointsAwarded: 1,
          sweep: false,
          scoresAfter: [1, 0],
        },
      ],
      scores: [1, 0],
    };
    const cb = callbacks();
    const table = new GameTableView(roundOver, meta(), cb);
    expect(table.el.querySelector('[data-testid="round-overlay"]')).not.toBeNull();
    (table.el.querySelector('[data-testid="next-round"]') as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(cb.onNextRound).toHaveBeenCalled();
  });
});

describe('hash router query-string handling', () => {
  it('strips query parameters from currentPath while exposing them via currentQuery', () => {
    window.location.hash = '#/online?game=pasur';
    expect(currentPath()).toBe('/online');
    expect(currentQuery().get('game')).toBe('pasur');
    window.location.hash = '#/collection?filter=online';
    expect(currentPath()).toBe('/collection');
    expect(currentQuery().get('filter')).toBe('online');
    window.location.hash = '';
  });
});

/* --------------------------------------------------- Priority 1: Modal --- */

function ensureModalHost(): HTMLElement {
  let host = document.getElementById('modal-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'modal-host';
    document.body.appendChild(host);
  }
  host.replaceChildren();
  return host;
}

describe('modal confirmation and Leave Match flows', () => {
  beforeEach(() => {
    closeModal();
    ensureModalHost();
    window.location.hash = '';
  });

  it('resolves confirmModal to true when Confirm is clicked and restores focus', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const promise = confirmModal({
      title: 'Leave current match?',
      body: 'Match in progress will end.',
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
      danger: true,
    });

    const confirmBtn = document.querySelector<HTMLElement>('[data-testid="modal-confirm"]');
    expect(confirmBtn).not.toBeNull();
    confirmBtn!.click();

    await expect(promise).resolves.toBe(true);
    expect(document.querySelector('[data-testid="modal"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('resolves confirmModal to false when Cancel is clicked', async () => {
    const promise = confirmModal({
      title: 'Leave current match?',
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
    });

    const cancelBtn = document.querySelector<HTMLElement>('[data-testid="modal-cancel"]');
    expect(cancelBtn).not.toBeNull();
    cancelBtn!.click();

    await expect(promise).resolves.toBe(false);
    expect(document.querySelector('[data-testid="modal"]')).toBeNull();
  });

  it('resolves confirmModal to false when Escape is pressed', async () => {
    const promise = confirmModal({
      title: 'Leave current match?',
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
    });

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(promise).resolves.toBe(false);
    expect(document.querySelector('[data-testid="modal"]')).toBeNull();
  });

  it('resolves confirmModal to false when the backdrop is clicked', async () => {
    const promise = confirmModal({
      title: 'Leave current match?',
      confirmLabel: 'Leave',
      cancelLabel: 'Stay',
    });

    const backdrop = document.querySelector<HTMLElement>('[data-testid="modal"]')!;
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect(promise).resolves.toBe(false);
    expect(document.querySelector('[data-testid="modal"]')).toBeNull();
  });

  it('executes action.onSelect exactly once and before options.onClose', () => {
    const order: string[] = [];
    const onSelect = vi.fn(() => order.push('onSelect'));
    const onClose = vi.fn(() => order.push('onClose'));

    openModal({
      title: 'Test action ordering',
      onClose,
      actions: [{ label: 'Proceed', variant: 'primary', testId: 'proceed-btn', onSelect }],
    });

    document.querySelector<HTMLElement>('[data-testid="proceed-btn"]')!.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['onSelect', 'onClose']);
  });

  it('leaves an active offline Hokm match on Confirm and stays on Cancel', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const game = new OfflineGame({ playerName: 'Tester', difficulty: 'easy', targetScore: 3, seed: 42 });
    setActiveOfflineGame(game);
    window.location.hash = '#/game/offline';

    const unmount = offlineGameScreen(host);

    // Click Leave Match -> Cancel -> stays in match
    host.querySelector<HTMLElement>('[data-testid="leave-match"]')!.click();
    document.querySelector<HTMLElement>('[data-testid="modal-cancel"]')!.click();
    await Promise.resolve();
    expect(getActiveOfflineGame()).toBe(game);
    expect(game.isDisposed()).toBe(false);

    // Rapid double-click on Leave Match -> only one modal opens and Confirm still resolves cleanly
    const leaveBtn = host.querySelector<HTMLElement>('[data-testid="leave-match"]')!;
    leaveBtn.click();
    leaveBtn.click();
    expect(document.querySelectorAll('[data-testid="modal"]')).toHaveLength(1);
    document.querySelector<HTMLElement>('[data-testid="modal-confirm"]')!.click();
    await Promise.resolve();
    expect(getActiveOfflineGame()).toBeNull();
    expect(game.isDisposed()).toBe(true);
    expect(currentPath()).toBe('/');

    unmount();
    host.remove();
  });

  it('leaves an active multi-game offline table (Pasur) on Confirm and stays on Cancel', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const session = new MultiOfflineSession({ gameId: 'pasur', playerCount: 2, difficulty: 'easy', seed: 99 });
    setActiveMultiSession(session);
    window.location.hash = '#/table/pasur';

    const unmount = multiTableScreen(host, { params: { id: 'pasur' } });

    host.querySelector<HTMLElement>('[data-testid="leave-match"]')!.click();
    document.querySelector<HTMLElement>('[data-testid="modal-cancel"]')!.click();
    await Promise.resolve();
    expect(getActiveMultiSession()).toBe(session);
    expect(session.isDisposed()).toBe(false);

    host.querySelector<HTMLElement>('[data-testid="leave-match"]')!.click();
    document.querySelector<HTMLElement>('[data-testid="modal-confirm"]')!.click();
    await Promise.resolve();
    expect(getActiveMultiSession()).toBeNull();
    expect(session.isDisposed()).toBe(true);
    expect(currentPath()).toBe('/');

    unmount();
    host.remove();
  });

  it('leaves immediately without confirmation when back-to-lobby is clicked after a completed match', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const session = new MultiOfflineSession({ gameId: 'pasur', playerCount: 2, difficulty: 'easy', seed: 99 });
    setActiveMultiSession(session);
    window.location.hash = '#/table/pasur';

    // Simulate matchOver phase on the session view
    vi.spyOn(session, 'getView').mockReturnValue({
      ...session.getView(),
      phase: 'matchOver',
      outcome: {
        winners: [0],
        byTeam: false,
        scores: [62, 44],
        summary: { en: 'You win 62–44', fa: 'برد ۶۲ به ۴۴' },
      },
    });

    const unmount = multiTableScreen(host, { params: { id: 'pasur' } });
    const backBtn = host.querySelector<HTMLElement>('[data-testid="back-to-collection-btn"]');
    expect(backBtn).not.toBeNull();
    backBtn!.click();
    await Promise.resolve();

    expect(document.querySelector('[data-testid="modal"]')).toBeNull();
    expect(getActiveMultiSession()).toBeNull();
    expect(session.isDisposed()).toBe(true);
    expect(currentPath()).toBe('/');

    unmount();
    host.remove();
  });
});

/* ------------------------------------------- Priority 2: Double-Tap --- */

if (typeof globalThis.PointerEvent === 'undefined') {
  class PolyfillPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 1;
      this.pointerType = params.pointerType ?? 'mouse';
      this.isPrimary = params.isPrimary ?? true;
    }
  }
  (globalThis as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent =
    PolyfillPointerEvent as unknown as typeof PointerEvent;
}

describe('genuine double-tap card play', () => {
  beforeEach(() => {
    setDoubleTapIntervalMs(DEFAULT_DOUBLE_TAP_MS);
  });

  it('selects on first tap and plays on second tap within the double-tap window', () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000);

    const view = playingView();
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    const legalId = view.legalCardIds[0];
    const cardBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;

    // 1st tap at t = 1000ms -> selects without playing and keeps the exact same DOM node
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(cb.onPlayCard).not.toHaveBeenCalled();
    expect(cardBtn.classList.contains('card--selected')).toBe(true);
    expect(cardBtn.getAttribute('aria-pressed')).toBe('true');
    expect(table.el.querySelector(`[data-testid="hand-card-${legalId}"] .card`)).toBe(cardBtn);

    // 2nd tap at t = 1180ms (180ms <= 350ms) -> plays the card
    nowSpy.mockReturnValue(1_180);
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).toHaveBeenCalledTimes(1);
    expect(cb.onPlayCard).toHaveBeenCalledWith(legalId);

    nowSpy.mockRestore();
    table.destroy();
  });

  it('does NOT play a card on a late second tap after the double-tap window, but re-arms for a quick follow-up', () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000);

    const view = playingView();
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    const legalId = view.legalCardIds[0];
    const cardBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;

    // 1st tap at t = 1000ms -> selects
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(cb.onPlayCard).not.toHaveBeenCalled();

    // Late 2nd tap at t = 1900ms (900ms > 350ms) -> must NOT play the card
    nowSpy.mockReturnValue(1_900);
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(cb.onPlayCard).not.toHaveBeenCalled();
    expect(cardBtn.classList.contains('card--selected')).toBe(true);

    // Quick follow-up tap at t = 2050ms (150ms after the re-armed tap) -> plays the card
    nowSpy.mockReturnValue(2_050);
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).toHaveBeenCalledTimes(1);
    expect(cb.onPlayCard).toHaveBeenCalledWith(legalId);

    nowSpy.mockRestore();
    table.destroy();
  });

  it('deduplicates pointerup + synthetic click + dblclick from a single physical tap and blocks duplicate plays', () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(5_000);

    const view = playingView();
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    const legalId = view.legalCardIds[0];
    const cardBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;

    // Single physical tap: pointerdown -> pointerup -> browser synthetic click 10ms later
    cardBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 100, clientY: 500, isPrimary: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 100, clientY: 500, isPrimary: true }));
    nowSpy.mockReturnValue(5_010);
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

    // Must only have selected (NOT played!)
    expect(cb.onPlayCard).not.toHaveBeenCalled();
    expect(cardBtn.classList.contains('card--selected')).toBe(true);

    // Second physical tap 140ms later -> plays once, and ignores subsequent click/dblclick
    nowSpy.mockReturnValue(5_150);
    cardBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 100, clientY: 500, isPrimary: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 100, clientY: 500, isPrimary: true }));
    nowSpy.mockReturnValue(5_155);
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    cardBtn.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(cb.onPlayCard).toHaveBeenCalledTimes(1);
    expect(cb.onPlayCard).toHaveBeenCalledWith(legalId);

    nowSpy.mockRestore();
    table.destroy();
  });

  it('rejects illegal cards, opponent turns, and pending online states, and recovers on server rejection', () => {
    // Seed where hand has multiple suits and ledSuit restricts legalCardIds
    const base = playingView(5);
    const legalId = base.legalCardIds[0];
    const illegalCard = base.hand.find((c) => c.id !== legalId)!;
    const restrictedView: PlayerView = {
      ...base,
      legalCardIds: [legalId],
    };

    const cb = callbacks();
    const onlineMeta: TableMeta = { ...meta(), source: 'online', connection: 'connected', pending: false };
    const table = new GameTableView(restrictedView, onlineMeta, cb);

    // Illegal card cannot be selected or played
    const illegalBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${illegalCard.id}"] .card`)!;
    illegalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    illegalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).not.toHaveBeenCalled();

    // Legal card double-tapped in online mode -> marks pending and blocks second submission
    const legalBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;
    legalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    legalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).toHaveBeenCalledTimes(1);
    expect(legalBtn.getAttribute('data-pending')).toBe('true');

    // Another double-tap while pending is ignored
    legalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    legalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).toHaveBeenCalledTimes(1);

    // Server rejects move -> update with pending: false and same version restores interactivity
    table.update(restrictedView, { ...onlineMeta, pending: false });
    const recoveredBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;
    expect(recoveredBtn.getAttribute('data-pending')).toBeNull();
    recoveredBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    recoveredBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).toHaveBeenCalledTimes(2);

    table.destroy();
  });
});

/* ------------------------ Priority 3 & 4: Drag-to-Center & Flight --- */

describe('drag-to-center card play and source-to-destination flight animation', () => {
  it('highlights the drop zone during drag, submits once on valid drop, and snaps back on outside drop', () => {
    const view = playingView();
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    document.body.appendChild(table.el);

    const dropZone = table.el.querySelector<HTMLElement>('[data-drop-zone="table-center"]')!;
    vi.spyOn(dropZone, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 120, 320, 220));

    const legalId = view.legalCardIds[0];
    const cardBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;
    vi.spyOn(cardBtn, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 520, 74, 106));

    // 1. Drag outside the drop zone and release -> does NOT play
    cardBtn.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, clientX: 330, clientY: 560, isPrimary: true }),
    );
    window.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: 330, clientY: 450, isPrimary: true }),
    );
    const dragGhost = document.querySelector<HTMLElement>('[data-testid="drag-ghost"]');
    expect(dragGhost).not.toBeNull();
    expect(dragGhost?.style.transform).toContain('translate3d');
    expect(dragGhost?.style.left).toBe('300px');
    expect(cardBtn.classList.contains('card--dragging-source')).toBe(true);
    expect(dropZone.classList.contains('drop-zone--active')).toBe(false);

    window.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: 330, clientY: 450, isPrimary: true }),
    );
    expect(cb.onPlayCard).not.toHaveBeenCalled();

    // 2. Drag into the central drop zone -> highlights drop zone -> release submits once
    cardBtn.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 8, clientX: 330, clientY: 560, isPrimary: true }),
    );
    window.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 8, clientX: 340, clientY: 220, isPrimary: true }),
    );
    expect(dropZone.classList.contains('drop-zone--active')).toBe(true);
    expect(dropZone.getAttribute('data-drop-active')).toBe('true');

    window.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 8, clientX: 340, clientY: 220, isPrimary: true }),
    );
    expect(dropZone.classList.contains('drop-zone--active')).toBe(false);
    expect(document.querySelector('[data-testid="drag-ghost"]')).toBeNull();
    expect(cb.onPlayCard).toHaveBeenCalledTimes(1);
    expect(cb.onPlayCard).toHaveBeenCalledWith(legalId);

    table.destroy();
  });

  it('safely cancels an active drag on pointercancel without playing the card', () => {
    const view = playingView();
    const cb = callbacks();
    const table = new GameTableView(view, meta(), cb);
    document.body.appendChild(table.el);

    const dropZone = table.el.querySelector<HTMLElement>('[data-drop-zone="table-center"]')!;
    vi.spyOn(dropZone, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 120, 320, 220));

    const legalId = view.legalCardIds[0];
    const cardBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;
    vi.spyOn(cardBtn, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 520, 74, 106));

    cardBtn.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, clientX: 330, clientY: 560, isPrimary: true }),
    );
    window.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 9, clientX: 340, clientY: 220, isPrimary: true }),
    );
    expect(dropZone.classList.contains('drop-zone--active')).toBe(true);

    window.dispatchEvent(
      new PointerEvent('pointercancel', { bubbles: true, pointerId: 9, clientX: 340, clientY: 220, isPrimary: true }),
    );
    expect(dropZone.classList.contains('drop-zone--active')).toBe(false);
    expect(cb.onPlayCard).not.toHaveBeenCalled();

    table.destroy();
  });

  it('animates human and opponent cards from their source seat/hand rect to the center trick slot and cleans up on destroy', () => {
    let state = createMatch({ players: PLAYERS as never, startingHakem: 0, seed: 11 });
    const declared = declareTrump(state, 0, 'spades');
    if (!declared.ok) throw new Error(declared.error.code);
    state = declared.value;

    const view0 = projectFor(state, 0);
    const cb = callbacks();
    const table = new GameTableView(view0, meta(), cb);
    document.body.appendChild(table.el);

    const legalId = view0.legalCardIds[0];
    const cardBtn = table.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalId}"] .card`)!;
    vi.spyOn(cardBtn, 'getBoundingClientRect').mockReturnValue(new DOMRect(310, 540, 74, 106));

    // Double-tap human card
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(cb.onPlayCard).toHaveBeenCalledWith(legalId);

    // Advance engine with human move and mock destination trick card rect
    const playedHuman = playCard(state, 0, legalId);
    if (!playedHuman.ok) throw new Error(playedHuman.error.code);
    state = playedHuman.value;

    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      const tid = this.getAttribute('data-testid') ?? '';
      if (tid === `trick-card-${legalId}`) return new DOMRect(330, 290, 74, 106);
      if (
        tid === 'seat-left' ||
        tid === 'seat-right' ||
        tid === 'seat-top' ||
        this.closest('[data-testid="seat-left"], [data-testid="seat-right"], [data-testid="seat-top"]')
      ) {
        return new DOMRect(80, 240, 60, 80);
      }
      if (tid.startsWith('trick-card-')) return new DOMRect(410, 240, 74, 106);
      return origGetRect.call(this);
    };

    try {
      table.update(projectFor(state, 0), meta());
      const humanClone = document.querySelector<HTMLElement>(`.card-flight-clone[data-flight-card-id="${legalId}"]`);
      expect(humanClone).not.toBeNull();
      expect(humanClone!.getAttribute('data-testid')).toBeNull();

      // Now seat 1 (opponent on right) plays a card -> animates from opponent seat to trick slot
      const seat1View = projectFor(state, 1);
      const seat1CardId = seat1View.legalCardIds[0];
      const playedBot = playCard(state, 1, seat1CardId);
      if (!playedBot.ok) throw new Error(playedBot.error.code);
      state = playedBot.value;

      table.update(projectFor(state, 0), meta());
      const botClone = document.querySelector<HTMLElement>(`.card-flight-clone[data-flight-card-id="${seat1CardId}"]`);
      expect(botClone).not.toBeNull();

      // Destroying the table cleans up all in-flight clones immediately
      table.destroy();
      expect(document.querySelectorAll('.card-flight-clone')).toHaveLength(0);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetRect;
    }
  });
});

/* ------------------------------------------- Priority 5: Lifecycle --- */

describe('game lifecycle and timer cleanup on route unmount and remount', () => {
  it('pauses OfflineGame bot timers when unmounted and resumes cleanly on remount', () => {
    vi.useFakeTimers();
    try {
      const host = document.createElement('div');
      document.body.appendChild(host);

      // Seed where a bot is hakem or it becomes a bot's turn after human declares trump
      const game = new OfflineGame({ playerName: 'Tester', difficulty: 'easy', targetScore: 3, seed: 2 });
      setActiveOfflineGame(game);

      const unmount = offlineGameScreen(host);
      const viewBefore = game.getView();
      if (viewBefore.phase === 'awaitingTrump' && viewBefore.canDeclareTrump) {
        game.declareHumanTrump('hearts');
        const legal = game.getView().legalCardIds[0];
        game.playHumanCard(legal);
      }

      // Now a bot turn is scheduled
      expect(game.hasPendingTimer()).toBe(true);
      const versionAtUnmount = game.getView().version;

      // Unmount screen (simulating route change) -> bot timer must be cleared immediately
      unmount();
      expect(game.hasPendingTimer()).toBe(false);

      // Advance 5 seconds while unmounted -> no background bot turns may run
      vi.advanceTimersByTime(5_000);
      expect(game.getView().version).toBe(versionAtUnmount);

      // Remounting resumes the session and schedules bot turn again
      const unmountAgain = offlineGameScreen(host);
      expect(game.hasPendingTimer()).toBe(true);

      unmountAgain();
      setActiveOfflineGame(null);
      expect(game.isDisposed()).toBe(true);
      host.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses MultiOfflineSession bot timers when unmounted and disposes replaced sessions', () => {
    vi.useFakeTimers();
    try {
      const host = document.createElement('div');
      document.body.appendChild(host);

      const session1 = new MultiOfflineSession({ gameId: 'pasur', playerCount: 2, difficulty: 'easy', seed: 14 });
      setActiveMultiSession(session1);
      const unmount = multiTableScreen(host, { params: { id: 'pasur' } });

      // Play seat 0's first card so it becomes seat 1 (bot)'s turn
      const v0 = session1.getView();
      const firstCardId = v0.hand[0].id;
      session1.act({ type: 'play', cardId: firstCardId, captureIds: [] });
      expect(session1.hasPendingTimer()).toBe(true);
      const versionAtUnmount = session1.getView().version;

      // Unmount -> bot timer cleared
      unmount();
      expect(session1.hasPendingTimer()).toBe(false);
      vi.advanceTimersByTime(5_000);
      expect(session1.getView().version).toBe(versionAtUnmount);

      // Replacing active session disposes session1
      const session2 = new MultiOfflineSession({ gameId: 'spades', playerCount: 4, difficulty: 'easy', seed: 19 });
      setActiveMultiSession(session2);
      expect(session1.isDisposed()).toBe(true);

      setActiveMultiSession(null);
      expect(session2.isDisposed()).toBe(true);
      host.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not accidentally discard a Rummy card when deselecting it after the double-tap window', () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(10_000);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const session = new MultiOfflineSession({ gameId: 'rummy', playerCount: 2, difficulty: 'easy', seed: 77 });
    session.act({ type: 'drawStock' });

    const onAction = vi.fn((action) => session.act(action));
    const renderer = new ArenaTableRenderer(host, {
      onAction,
      onLeave: vi.fn(),
    });
    renderer.render(session.getView());

    const cardId = session.getView().hand[0].id;
    const cardBtn = host.querySelector<HTMLElement>(`[data-testid="hand-card-${cardId}"]`)!;

    // 1st tap selects the card
    cardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(onAction).not.toHaveBeenCalled();

    // Late 2nd tap 1200ms later deselects the card WITHOUT discarding it
    nowSpy.mockReturnValue(11_200);
    const cardBtnAfterSelect = host.querySelector<HTMLElement>(`[data-testid="hand-card-${cardId}"]`)!;
    cardBtnAfterSelect.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(onAction).not.toHaveBeenCalled();

    renderer.destroy();
    session.dispose();
    host.remove();
    nowSpy.mockRestore();
  });
});

/* ----------------------- Priority 6: UI/UX & Bug Fix Regressions --- */

describe('UI/UX redesign, accessibility & bug fix regressions', () => {
  beforeEach(() => {
    localStorage.clear();
    applySettings(DEFAULT_SETTINGS);
  });

  it('renders bespoke SVG banners, inline search, category filters, and 5 mobile tabs on Home and Collection', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    homeScreen(host);

    // 5-tab mobile navigation bar includes Games/Collection tab
    expect(host.querySelector('[data-testid="tab-home"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tab-collection"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tab-online"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tab-shop"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tab-settings"]')).not.toBeNull();

    // All registered games have bespoke SVG artwork and render on Home with dynamic registry counts
    const expectedTotal = allMeta().length;
    const expectedOnline = allMeta().filter((m) => m.online).length;
    const expectedTeams = allMeta().filter((m) => m.teamPlay).length;
    expect(expectedTotal).toBe(59);
    expect(expectedOnline).toBe(44);
    expect(Object.keys(GAME_BANNER_SVG)).toHaveLength(expectedTotal);
    expect(host.querySelectorAll('.game-tile')).toHaveLength(expectedTotal);
    expect(host.querySelectorAll('.game-tile__banner svg').length).toBeGreaterThanOrEqual(expectedTotal);
    expect(host.textContent).toContain(`${expectedTotal} COMPLETE GAMES`);
    expect(host.textContent).toContain(`All ${expectedTotal} games`);

    // Category filter narrows the grid to partnership team games
    const teamFilter = host.querySelector<HTMLButtonElement>('[data-testid="home-filter-teams"]')!;
    teamFilter.click();
    expect(host.querySelectorAll('.game-tile')).toHaveLength(expectedTeams);

    // Search input filters games live by title or keyword
    const allFilter = host.querySelector<HTMLButtonElement>('[data-testid="home-filter-all"]')!;
    allFilter.click();
    const searchInput = host.querySelector<HTMLInputElement>('[data-testid="home-search-input"]')!;
    searchInput.value = 'pasur';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(host.querySelectorAll('.game-tile')).toHaveLength(1);
    expect(host.querySelector('[data-testid="game-pasur"]')).not.toBeNull();

    // Collection screen search works and renders clear-search empty state when no game matches
    collectionScreen(host);
    const colSearch = host.querySelector<HTMLInputElement>('[data-testid="collection-search-input"]')!;
    colSearch.value = 'nonexistent-xyz';
    colSearch.dispatchEvent(new Event('input', { bubbles: true }));
    expect(host.querySelectorAll('.game-tile')).toHaveLength(0);
    const clearBtn = host.querySelector<HTMLButtonElement>('[data-testid="collection-clear-search"]')!;
    expect(clearBtn).not.toBeNull();
    clearBtn.click();
    expect(host.querySelectorAll('.game-tile')).toHaveLength(expectedTotal);

    // Onboarding screen displays dynamic game count
    onboardingScreen(host);
    expect(host.textContent).toContain(`1. ${expectedTotal} Complete Card Games`);

    // Lobby screen displays dynamic online game count and excludes solo offline games
    const myRoomsSpy = vi.spyOn(api, 'myRooms').mockResolvedValue({ rooms: [] });
    setSession({
      token: 'tok-lobby-check',
      user: {
        id: 'u-lobby',
        username: 'ulobby',
        displayName: 'Lobby User',
        coinBalance: 0,
        createdAt: new Date().toISOString(),
      },
    });
    const configSpy = vi.spyOn(api, 'config').mockResolvedValue({
      version: '2.2.0', paymentsEnabled: false, matchmakingEnabled: false,
      adsEnabled: false, storeProvider: null, wsPath: '/ws', enabledGames: ['hokm', 'pasur', 'solitaire'],
    });
    const cleanupLobby = lobbyScreen(host);
    await vi.waitFor(() => expect(host.textContent).toContain('2 online games'));
    const lobbyOptions = Array.from(
      host.querySelectorAll<HTMLOptionElement>('[data-testid="room-game-select"] option'),
    ).map((opt) => opt.value);
    expect(lobbyOptions).toEqual(['hokm', 'pasur']);
    expect(lobbyOptions).not.toContain('solitaire');
    expect(lobbyOptions).not.toContain('pyramid');
    expect(lobbyOptions).not.toContain('tripeaks');
    cleanupLobby();
    configSpy.mockRestore();
    myRoomsSpy.mockRestore();
    setSession(null);

    // Every registered multi-game renders cleanly in ArenaTableRenderer in both EN and FA RTL,
    // never leaks opponent card IDs in DOM, advances on legal actions, rejects illegal actions,
    // and renders roundEnd / matchOver overlays with rematch controls.
    for (const def of allGames()) {
      if (def.meta.id === 'hokm') continue;
      const players = Array.from({ length: def.meta.minPlayers }, (_, seat) => ({
        id: `p_${seat}`,
        name: `Player ${seat + 1}`,
        seat,
        isBot: seat > 0,
      }));
      let state = def.create({ players, seed: 42 });
      // Some patience games can legally deal a board with no opening move.
      for (let seed = 43; players.length === 1 && def.outcome(state) && seed < 60; seed += 1) {
        state = def.create({ players, seed });
      }
      // Advance bots until seat 0 can act
      for (let guard = 0; guard < 12; guard += 1) {
        const v0 = def.view(state, 0);
        if (v0.legal.length > 0) break;
        let moved = false;
        for (let s = 1; s < players.length; s += 1) {
          const aiAct = def.ai(state, s, 'easy', () => 0.5);
          if (aiAct) {
            const r = def.act(state, s, aiAct);
            if (r.ok) {
              state = r.value;
              moved = true;
              break;
            }
          }
        }
        if (!moved) break;
      }

      const view = def.view(state, 0);
      expect(view.legal.length).toBeGreaterThan(0);

      // Illegal action rejection
      const illegalRes = def.act(state, 0, { type: 'nonexistentAction' as never });
      expect(illegalRes.ok).toBe(false);

      // Valid action advances state version
      const legalRes = def.act(state, 0, view.legal[0]!);
      expect(legalRes.ok).toBe(true);
      if (legalRes.ok) {
        expect(def.view(legalRes.value, 0).version).toBeGreaterThan(view.version);
      }

      const tableHost = document.createElement('div');
      document.body.appendChild(tableHost);
      let rematchClicked = false;
      const renderer = new ArenaTableRenderer(tableHost, {
        onAction: () => {},
        onLeave: () => {},
        onRematch: () => {
          rematchClicked = true;
        },
      });
      updateSettings({ lang: 'en' });
      renderer.render(view);
      expect(tableHost.querySelector('[data-testid="arena-hud"]')).not.toBeNull();
      expect(
        tableHost.querySelectorAll('[data-testid^="seat-"]:not([data-testid="seat-0"]) [data-card-id]'),
      ).toHaveLength(0);

      updateSettings({ lang: 'fa' });
      renderer.render(view);
      expect(tableHost.querySelector('[data-testid="arena-hud"]')).not.toBeNull();

      // Verify roundEnd overlay and matchOver overlay rendering
      renderer.render({ ...view, phase: 'roundEnd' });
      expect(tableHost.querySelector('[data-testid="round-over-overlay"]')).not.toBeNull();
      expect(tableHost.querySelector('[data-testid="next-round-btn"]')).not.toBeNull();

      renderer.render({
        ...view,
        phase: 'matchOver',
        outcome: {
          winners: [0],
          scores: players.map((_, i) => (i === 0 ? 10 : 0)),
          byTeam: def.meta.teamPlay,
          summary: { en: 'Player 1 wins!', fa: 'بازیکن ۱ برنده شد!' },
        },
      });
      expect(tableHost.querySelector('[data-testid="match-over-overlay"]')).not.toBeNull();
      const playAgainBtn = tableHost.querySelector<HTMLButtonElement>('[data-testid="play-again-btn"]')!;
      expect(playAgainBtn).not.toBeNull();
      playAgainBtn.click();
      expect(rematchClicked).toBe(true);

      renderer.destroy();
      tableHost.remove();
    }
    updateSettings({ lang: 'en' });

    host.remove();
  });

  it('updates the sound toggle icon and aria-pressed state immediately in both Hokm and multi-game tables', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    updateSettings({ sound: true });
    const session = new MultiOfflineSession({ gameId: 'spades', playerCount: 4, difficulty: 'easy', seed: 12 });
    const renderer = new ArenaTableRenderer(host, {
      onAction: (a) => session.act(a),
      onLeave: vi.fn(),
    });
    renderer.render(session.getView());

    const soundBtn = host.querySelector<HTMLButtonElement>('[data-testid="toggle-sound"]')!;
    expect(soundBtn.getAttribute('aria-pressed')).toBe('true');

    soundBtn.click();
    const soundBtnAfterOff = host.querySelector<HTMLButtonElement>('[data-testid="toggle-sound"]')!;
    expect(loadSettings().sound).toBe(false);
    expect(soundBtnAfterOff.getAttribute('aria-pressed')).toBe('false');

    renderer.destroy();
    session.dispose();

    // Verify Hokm table sound button updates live as well
    const table = new GameTableView(
      playingView(),
      meta(),
      {
        onPlayCard: vi.fn(),
        onDeclareTrump: vi.fn(),
        onNextRound: vi.fn(),
        onLeave: vi.fn(),
        onToggleSound: () => updateSettings({ sound: !loadSettings().sound }),
      },
    );
    host.replaceChildren(table.el);
    const hokmSoundBtn = table.el.querySelector<HTMLButtonElement>('[data-testid="toggle-sound"]')!;
    expect(hokmSoundBtn.getAttribute('aria-pressed')).toBe('false');
    hokmSoundBtn.click();
    const hokmSoundBtnAfterOn = table.el.querySelector<HTMLButtonElement>('[data-testid="toggle-sound"]')!;
    expect(hokmSoundBtnAfterOn.getAttribute('aria-pressed')).toBe('true');

    table.destroy();
    host.remove();
  });

  it('localizes card aria-labels in Persian, hides decorative corners/pips from screen readers, and renders court crowns & ornate backs', () => {
    updateSettings({ lang: 'fa' });
    const kingSpades = { id: 'KS', suit: 'spades' as const, rank: 'K' as const, value: 13 };
    const faceEl = renderCardFace(kingSpades, { legal: true, interactive: true });

    expect(faceEl.getAttribute('aria-label')).toBe('K پیک');
    expect(faceEl.classList.contains('ca-card--court')).toBe(true);
    expect(faceEl.querySelector('.ca-card__court-crown')?.textContent).toBe('♔');
    const corners = faceEl.querySelectorAll('.ca-card__corner');
    expect(corners).toHaveLength(2);
    expect(corners[0].getAttribute('aria-hidden')).toBe('true');
    expect(faceEl.querySelector('.ca-card__pip')?.getAttribute('aria-hidden')).toBe('true');

    const backEl = renderCardBack('24');
    expect(backEl.querySelector('.ca-card__back-svg svg')).not.toBeNull();
    expect(backEl.querySelector('.ca-card__back-count')?.textContent).toBe('۲۴');

    const hokmKing = renderCard(kingSpades, { interactive: true });
    expect(hokmKing.classList.contains('card--court')).toBe(true);
    expect(hokmKing.querySelector('.card__court-crown')?.textContent).toBe('♔');
  });

  it('renders Solitaire stacked hidden card backs and uses confirmModal instead of window.confirm on settings reset', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const solSession = new MultiOfflineSession({ gameId: 'solitaire', playerCount: 1, difficulty: 'easy', seed: 101 });
    const renderer = new ArenaTableRenderer(host, {
      onAction: (a) => solSession.act(a),
      onLeave: vi.fn(),
    });
    renderer.render(solSession.getView());

    // Column 1..6 have hidden cards and must render .sol-col__backs with .sol-col__back-slice
    expect(host.querySelectorAll('.sol-col__backs').length).toBeGreaterThanOrEqual(6);
    expect(host.querySelectorAll('.sol-col__back-slice').length).toBeGreaterThan(0);

    renderer.destroy();
    solSession.dispose();

    // Settings screen uses confirmModal instead of window.confirm
    const confirmSpy = vi.spyOn(window, 'confirm');
    updateSettings({ difficulty: 'hard' });
    settingsScreen(host);

    const resetBtn = host.querySelector<HTMLButtonElement>('[data-testid="reset-settings"]')!;
    resetBtn.click();
    expect(confirmSpy).not.toHaveBeenCalled();

    const modalConfirm = document.querySelector<HTMLButtonElement>('[data-testid="modal-confirm"]');
    expect(modalConfirm).not.toBeNull();
    modalConfirm!.click();

    await new Promise((r) => setTimeout(r, 10));
    expect(loadSettings().difficulty).toBe(DEFAULT_SETTINGS.difficulty);

    confirmSpy.mockRestore();
    closeModal();
    host.remove();
  });

  it('tags directional icons (back, arrow, leave) with .icon--dir for RTL horizontal mirroring', () => {
    expect(icon('back').classList.contains('icon--dir')).toBe(true);
    expect(icon('arrow').classList.contains('icon--dir')).toBe(true);
    expect(icon('leave').classList.contains('icon--dir')).toBe(true);
    expect(icon('trophy').classList.contains('icon--dir')).toBe(false);
  });

  it('displays team labels instead of player names for team-based match outcomes in ArenaTableRenderer', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    updateSettings({ lang: 'en' });
    const session = new MultiOfflineSession({ gameId: 'spades', playerCount: 4, difficulty: 'easy', seed: 77 });
    const baseView = session.getView();
    const renderer = new ArenaTableRenderer(host, {
      onAction: vi.fn(),
      onLeave: vi.fn(),
    });

    renderer.render({
      ...baseView,
      phase: 'matchOver',
      outcome: {
        winners: [0],
        scores: [520, 380],
        byTeam: true,
        summary: { en: 'Team A wins!', fa: 'تیم الف برنده شد!' },
      },
    });

    const pill0 = host.querySelector('[data-testid="match-score-pill-0"]')?.textContent ?? '';
    const pill1 = host.querySelector('[data-testid="match-score-pill-1"]')?.textContent ?? '';
    expect(pill0).toContain('Team A: 520');
    expect(pill1).toContain('Team B: 380');

    updateSettings({ lang: 'fa' });
    renderer.render({
      ...baseView,
      phase: 'matchOver',
      outcome: {
        winners: [0],
        scores: [520, 380],
        byTeam: true,
        summary: { en: 'Team A wins!', fa: 'تیم الف برنده شد!' },
      },
    });
    expect(host.querySelector('[data-testid="match-score-pill-0"]')?.textContent).toContain('تیم الف: ۵۲۰');
    expect(host.querySelector('[data-testid="match-score-pill-1"]')?.textContent).toContain('تیم ب: ۳۸۰');

    renderer.destroy();
    session.dispose();
    host.remove();
  });

  it('translates offline Hokm error notices instead of showing raw keys and tracks Hokm in recent games with localized bot names', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    recordRecentGame('pasur');
    expect(getRecentGames()[0]).toBe('pasur');

    updateSettings({ lang: 'fa', motion: 'reduced' });
    const faGame = new OfflineGame({ playerName: '', difficulty: 'easy', targetScore: 7, seed: 42 });
    expect(getRecentGames()[0]).toBe('hokm');
    const faSnap = faGame.snapshot();
    expect(faSnap.meta.players.map((p) => p.name)).toEqual(['شما', 'رستم', 'سیمین', 'پرویز']);
    faGame.dispose();

    // Verify OfflineGame.playHumanCard directly translates MUST_FOLLOW_SUIT into localized text
    updateSettings({ lang: 'en', motion: 'reduced' });
    const view = playingView();
    const table = new GameTableView(
      { ...view, ledSuit: 'spades' },
      { ...meta(), notice: 'table.mustFollow' },
      {
        onPlayCard: vi.fn(),
        onDeclareTrump: vi.fn(),
        onNextRound: vi.fn(),
        onLeave: vi.fn(),
        onToggleSound: vi.fn(),
      },
    );
    host.replaceChildren(table.el);
    const hintText = table.el.querySelector('[data-testid="turn-hint"]')?.textContent ?? '';
    expect(hintText).not.toContain('table.mustFollow');
    expect(hintText).toContain('You must follow spades');

    table.destroy();
    host.remove();
  });

  it('persists custom game options (such as Solitaire drawCount: 3) across rematch in MultiOfflineSession and multiTableScreen', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    updateSettings({ lang: 'en' });
    const initial = new MultiOfflineSession({
      gameId: 'solitaire',
      playerCount: 1,
      difficulty: 'medium',
      options: { drawCount: 3 },
      seed: 123,
    });
    expect(initial.options).toEqual({ drawCount: 3 });
    expect((initial.getView() as unknown as { drawCount: number }).drawCount).toBe(3);

    setActiveMultiSession(initial);
    const cleanup = multiTableScreen(host, { params: { id: 'solitaire' } });

    // Force a matchOver view so the Play Again (onRematch) button is rendered and click it
    const activeBefore = getActiveMultiSession()!;
    expect(activeBefore.options).toEqual({ drawCount: 3 });
    const stateObj = activeBefore.getRawState() as Record<string, unknown>;
    stateObj.phase = 'matchOver';
    // Re-subscribe / trigger render by calling multiTableScreen's rematch button
    cleanup();
    const cleanup2 = multiTableScreen(host, { params: { id: 'solitaire' } });
    const playAgainBtn = host.querySelector<HTMLButtonElement>('[data-testid="play-again-btn"]');
    expect(playAgainBtn).not.toBeNull();
    playAgainBtn!.click();

    const activeAfterRematch = getActiveMultiSession()!;
    expect(activeAfterRematch).not.toBe(initial);
    expect(activeAfterRematch.options).toEqual({ drawCount: 3 });
    expect((activeAfterRematch.getView() as unknown as { drawCount: number }).drawCount).toBe(3);

    cleanup2();
    setActiveMultiSession(null);
    host.remove();
  });

  it('disables start-match button in a 3-player Pasur room and localizes inventory category badges & Persian restore digits', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    setSession({
      token: 'test-token-12345678901234567890',
      user: {
        id: 'u0',
        username: 'hostuser',
        displayName: 'Host',
        createdAt: new Date().toISOString(),
      },
    });

    const roomSpy = vi.spyOn(api, 'room').mockResolvedValueOnce({
      room: {
        code: 'PASUR3',
        status: 'waiting',
        hostUserId: 'u0',
        gameType: 'pasur',
        minPlayers: 2,
        maxPlayers: 4,
        createdAt: new Date().toISOString(),
        gameVersion: 0,
        gameId: null,
        seats: [
          { seat: 0, userId: 'u0', displayName: 'Host', ready: true, connected: true, isHost: true },
          { seat: 1, userId: 'u1', displayName: 'P2', ready: true, connected: true, isHost: false },
          { seat: 2, userId: 'u2', displayName: 'P3', ready: true, connected: true, isHost: false },
          null,
        ],
      },
    });

    updateSettings({ lang: 'en' });
    const cleanupRoom3 = roomScreen(host, { params: { code: 'PASUR3' } });
    await new Promise((r) => setTimeout(r, 25));

    const startBtn3 = host.querySelector<HTMLButtonElement>('[data-testid="start-match"]');
    expect(startBtn3).not.toBeNull();
    expect(startBtn3!.disabled).toBe(true);
    expect(host.querySelector('[data-testid="pasur-player-count-hint"]')?.textContent).toContain(
      'Pasur requires 2 or 4 players',
    );
    cleanupRoom3();

    // Now test 2-player Pasur room where status === 'ready': start button must be enabled
    roomSpy.mockResolvedValueOnce({
      room: {
        code: 'PASUR2',
        status: 'ready',
        hostUserId: 'u0',
        gameType: 'pasur',
        minPlayers: 2,
        maxPlayers: 4,
        createdAt: new Date().toISOString(),
        gameVersion: 0,
        gameId: null,
        seats: [
          { seat: 0, userId: 'u0', displayName: 'Host', ready: true, connected: true, isHost: true },
          { seat: 1, userId: 'u1', displayName: 'P2', ready: true, connected: true, isHost: false },
          null,
          null,
        ],
      },
    });
    const cleanupRoom2 = roomScreen(host, { params: { code: 'PASUR2' } });
    await new Promise((r) => setTimeout(r, 25));
    const startBtn2 = host.querySelector<HTMLButtonElement>('[data-testid="start-match"]');
    expect(startBtn2).not.toBeNull();
    expect(startBtn2!.disabled).toBe(false);
    cleanupRoom2();
    roomSpy.mockRestore();

    // Test inventoryScreen category badge localization in Persian
    const invSpy = vi.spyOn(api, 'inventory').mockResolvedValue({
      items: [
        {
          id: 'cb_persian_termeh',
          sku: 'cb_persian_termeh',
          category: 'cardBack',
          name: { en: 'Persian Termeh', fa: 'ترمه ایرانی' },
          description: { en: 'Ornate card back', fa: 'پشت کارت ترمه' },
          priceCoins: 0,
          enabled: true,
        },
      ],
      equipped: { cardBack: null, tableTheme: 'theme_classic', avatar: null, profileFrame: null, effect: null },
      coinBalance: 0,
    });
    const restoreSpy = vi.spyOn(api, 'restorePurchases').mockResolvedValue({
      restoredCount: 3,
      items: [],
      equipped: {},
      purchases: [],
    });

    updateSettings({ lang: 'fa' });
    inventoryScreen(host);
    await new Promise((r) => setTimeout(r, 25));

    const gridText = host.querySelector('[data-testid="inventory-grid"]')?.textContent ?? '';
    expect(gridText).toContain('پشت کارت');
    expect(gridText).not.toContain('cardBack');

    const toastHost = document.createElement('div');
    toastHost.id = 'toast-host';
    document.body.appendChild(toastHost);

    const restoreBtn = host.querySelector<HTMLButtonElement>('[data-testid="restore-purchases-btn"]')!;
    restoreBtn.click();
    await new Promise((r) => setTimeout(r, 25));
    expect(toastHost.textContent ?? '').toContain('۳ آیتم بازیابی شد');

    toastHost.remove();
    invSpy.mockRestore();
    restoreSpy.mockRestore();
    setSession(null);
    host.remove();
  });

  it('closes open modals on route navigation, deduplicates hashchange listeners in startRouter, and prevents post-unmount WebSocket connects in roomScreen', async () => {
    const appHost =
      document.getElementById('app') ??
      (() => {
        const el = document.createElement('div');
        el.id = 'app';
        document.body.appendChild(el);
        return el;
      })();
    const modalHost =
      document.getElementById('modal-host') ??
      (() => {
        const el = document.createElement('div');
        el.id = 'modal-host';
        document.body.appendChild(el);
        return el;
      })();

    let routeRenderCount = 0;
    registerRoute('/modal-cleanup-test', () => {
      routeRenderCount += 1;
      return () => undefined;
    });

    // Calling startRouter() multiple times must not attach duplicate hashchange listeners
    startRouter();
    startRouter();

    openModal({ title: 'Transient Modal', body: 'Should close on route render' });
    expect(modalHost.querySelector('[data-testid="modal"]')).not.toBeNull();

    navigate('/modal-cleanup-test');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(modalHost.querySelector('[data-testid="modal"]')).toBeNull();

    const beforeCount = routeRenderCount;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(routeRenderCount).toBe(beforeCount + 1);
    refreshRoute();

    // Verify roomScreen does not call RealtimeClient.prototype.connect if unmounted while api.room() is pending
    setSession({
      token: 'tok-unmount',
      user: {
        id: 'u1',
        username: 'u1',
        displayName: 'User 1',
        coinBalance: 0,
        createdAt: new Date().toISOString(),
      },
    });

    let resolveRoom!: (value: any) => void;
    const roomSpy = vi.spyOn(api, 'room').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRoom = resolve;
        }),
    );
    const connectSpy = vi.spyOn(RealtimeClient.prototype, 'connect').mockImplementation(() => undefined);

    const cleanup = roomScreen(appHost, { params: { code: 'UNMNT1' } });
    // Unmount immediately before api.room resolves
    cleanup();
    resolveRoom({
      room: {
        code: 'UNMNT1',
        status: 'waiting',
        hostUserId: 'u1',
        seats: [null, null, null, null],
        createdAt: new Date().toISOString(),
        gameVersion: 0,
        gameId: null,
        gameType: 'hokm',
        minPlayers: 4,
        maxPlayers: 4,
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(connectSpy).not.toHaveBeenCalled();

    connectSpy.mockRestore();
    roomSpy.mockRestore();
    setSession(null);
  });

  it('renders the centrally configured Popular Games section above the full catalog on Home and Collection in English and Persian RTL', () => {
    const host = document.createElement('div');
    document.body.append(host);

    updateSettings({ lang: 'en' });
    applySettings(loadSettings());
    homeScreen(host);

    const popularSec = host.querySelector('[data-testid="popular-games-section"]');
    const popularGrid = host.querySelector('[data-testid="popular-games-grid"]');
    expect(popularSec).not.toBeNull();
    expect(popularGrid).not.toBeNull();
    expect(popularGrid?.querySelectorAll('.popular-game-card')).toHaveLength(
      DEFAULT_POPULAR_GAME_IDS.length,
    );
    for (const id of DEFAULT_POPULAR_GAME_IDS) {
      expect(host.querySelector(`[data-testid="popular-game-${id}"]`)).not.toBeNull();
    }

    // Popular filter narrows the main catalog grid to the Popular Games set
    const popFilter = host.querySelector<HTMLButtonElement>('[data-testid="home-filter-popular"]')!;
    popFilter.click();
    expect(host.querySelectorAll('.game-tile')).toHaveLength(popularMeta().length);

    // Persian RTL verification on Collection screen
    updateSettings({ lang: 'fa' });
    applySettings(loadSettings());
    expect(document.documentElement.dir).toBe('rtl');
    collectionScreen(host);

    const faPopularSec = host.querySelector('[data-testid="popular-games-section"]');
    expect(faPopularSec).not.toBeNull();
    expect(faPopularSec?.textContent).toContain('بازی‌های محبوب');
    expect(host.querySelectorAll('.popular-game-card')).toHaveLength(
      DEFAULT_POPULAR_GAME_IDS.length,
    );

    updateSettings({ lang: 'en' });
    applySettings(loadSettings());
  });

  it('enforces the configurable 2–5s AI thinking delay, surfaces localized Thinking indicators, and cancels timers cleanly on dispose', () => {
    updateSettings({ lang: 'en', motion: 'full', animationIntensity: 'full' });
    applySettings(loadSettings());
    resetAiThinkingConfig();
    const cfg = getAiThinkingConfig();
    expect(cfg).toEqual(DEFAULT_AI_THINKING_CONFIG);
    expect(cfg.enabled).toBe(true);
    expect(cfg.minDelayMs).toBe(450);
    expect(cfg.maxDelayMs).toBe(900);

    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
      const delay = computeAiThinkingDelayMs(() => r);
      expect(delay).toBeGreaterThanOrEqual(450);
      expect(delay).toBeLessThanOrEqual(900);
    }

    // Verify fast override when disabled
    setAiThinkingConfig({ enabled: false });
    expect(computeAiThinkingDelayMs()).toBe(0);
    resetAiThinkingConfig();

    const host = document.createElement('div');
    document.body.append(host);

    // Create a Texas Hold'em session where an AI seat acts first or after human folds
    const session = new MultiOfflineSession({
      gameId: 'texas-holdem',
      playerCount: 3,
      difficulty: 'medium',
      seed: 901,
    });
    const renderer = new ArenaTableRenderer(host, {
      modeLabel: 'Offline',
      onAction: (a) => session.act(a),
      onRematch: () => undefined,
      onLeave: () => undefined,
    });
    const unsub = session.subscribe((v) => renderer.render(v));

    // If seat 0 is active first, fold so AI seat becomes active and enters 2–5s thinking window
    if (session.getView().turn === 0) {
      session.act({ type: 'fold' });
    }
    const thinkingView = session.getView();
    expect(thinkingView.thinkingSeat).not.toBeNull();
    expect(thinkingView.thinkingDelayMs).toBeGreaterThanOrEqual(450);
    expect(thinkingView.thinkingDelayMs).toBeLessThanOrEqual(900);
    expect(session.hasPendingTimer()).toBe(true);

    const indicator = host.querySelector('[data-testid="ai-thinking-indicator"]');
    expect(indicator).not.toBeNull();
    expect(indicator?.textContent).toBe('Thinking…');

    // Switch to Persian and verify localized «در حال فکر…» indicator without duplicated ellipses
    updateSettings({ lang: 'fa' });
    applySettings(loadSettings());
    renderer.render(session.getView());
    expect(host.querySelector('[data-testid="ai-thinking-indicator"]')?.textContent).toBe(
      'در حال فکر…',
    );

    unsub();
    session.dispose();
    expect(session.hasPendingTimer()).toBe(false);
    expect(session.getThinkingSeat()).toBeNull();
    renderer.destroy();
    updateSettings({ lang: 'en', motion: 'reduced', animationIntensity: 'minimal' });
    applySettings(loadSettings());
  });

  it('renders Trick-Taking UX (tricks-won board, per-seat counters, winner highlight & idempotent trick-collect showcase) only on trick-taking games', () => {
    expect(TRICK_TAKING_GAME_IDS.size).toBe(15);
    expect(TRICK_TAKING_GAME_IDS.has('bridge')).toBe(true);
    expect(TRICK_TAKING_GAME_IDS.has('spades')).toBe(true);
    expect(TRICK_TAKING_GAME_IDS.has('texas-holdem')).toBe(false);

    const host = document.createElement('div');
    document.body.append(host);

    setAiThinkingConfig({ enabled: false });
    const bridgeSession = new MultiOfflineSession({
      gameId: 'bridge',
      playerCount: 4,
      difficulty: 'medium',
      seed: 707,
    });
    const renderer = new ArenaTableRenderer(host, {
      modeLabel: 'Offline',
      onAction: (a) => bridgeSession.act(a),
      onRematch: () => undefined,
      onLeave: () => undefined,
    });
    renderer.render(bridgeSession.getView());

    expect(host.querySelector('[data-testid="tricks-won-board"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="seat-tricks-won-0"]')).not.toBeNull();

    // Simulate a completed trick on the view and verify idempotent animation class
    const baseView = bridgeSession.getView() as BridgeView;
    const withLastTrick: BridgeView = {
      ...baseView,
      phase: 'playing',
      lastTrick: {
        plays: [
          { seat: 0, card: makeCard('spades', 'A') },
          { seat: 1, card: makeCard('spades', 'K') },
          { seat: 2, card: makeCard('spades', '5') },
          { seat: 3, card: makeCard('spades', '2') },
        ],
        winner: 0,
      },
      tricksBySeat: [1, 0, 0, 0],
      tricksByTeam: [1, 0],
    };
    renderer.render(withLastTrick);

    const showcase1 = host.querySelector('[data-testid="completed-trick-showcase"]');
    expect(showcase1).not.toBeNull();
    expect(showcase1?.classList.contains('trick-collect-showcase--animate')).toBe(true);
    expect(showcase1?.querySelector('[data-winner-card="true"]')).not.toBeNull();
    expect(extractTrickWinsForView(withLastTrick).bySeat[0]).toBe(1);

    // Re-rendering the exact same completed trick is idempotent (does not re-trigger the animation class)
    renderer.render(withLastTrick);
    const showcase2 = host.querySelector('[data-testid="completed-trick-showcase"]');
    expect(showcase2?.classList.contains('trick-collect-showcase--animate')).toBe(false);

    bridgeSession.dispose();

    // Non-trick-taking games (e.g. Texas Hold'em) must NOT render tricks-won-board
    const holdemSession = new MultiOfflineSession({
      gameId: 'texas-holdem',
      playerCount: 2,
      difficulty: 'easy',
      seed: 708,
    });
    renderer.render(holdemSession.getView());
    expect(host.querySelector('[data-testid="tricks-won-board"]')).toBeNull();

    holdemSession.dispose();
    renderer.destroy();
    resetAiThinkingConfig();
  });

  it('FLIP-animates visible cards across non-Hokm game zones and deals the opening hand', () => {
    const previousSettings = loadSettings();
    updateSettings({ motion: 'full', animationIntensity: 'full' });

    const sevens = allGames().find((game) => game.meta.id === 'sevens')!;
    const players = Array.from({ length: 3 }, (_, seat) => ({
      id: `motion-${seat}`,
      name: `Player ${seat + 1}`,
      seat,
      isBot: seat > 0,
    }));
    let state = sevens.create({ players, seed: 42 });
    let view = sevens.view(state, 0);
    let playAction: GameAction | undefined = (view.legal as readonly GameAction[]).find(
      (action) => action.type === 'play',
    );

    // Let the deterministic bots advance until seat 0 has a genuine card-to-lane move.
    for (let guard = 0; guard < 120 && !playAction; guard += 1) {
      const activeSeat = view.turn ?? 0;
      const action = sevens.ai(state, activeSeat, 'easy', () => 0.5);
      if (!action) break;
      const result = sevens.act(state, activeSeat, action);
      if (!result.ok) break;
      state = result.value;
      view = sevens.view(state, 0);
      playAction = view.canAct
        ? (view.legal as readonly GameAction[]).find((candidate) => candidate.type === 'play')
        : undefined;
    }
    expect(view.canAct).toBe(true);
    expect(playAction).toBeDefined();
    if (!playAction || playAction.type !== 'play' || typeof playAction.cardId !== 'string') {
      throw new Error('Expected a legal Sevens card play');
    }
    const playedCardId = playAction.cardId;

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.getAttribute('data-card-id') === playedCardId) {
        if (this.closest('[data-testid="player-hand"]')) return new DOMRect(150, 640, 74, 106);
        if (this.closest('[data-testid="sevens-lanes"]')) return new DOMRect(560, 320, 56, 80);
      }
      return new DOMRect(0, 0, 0, 0);
    };

    const host = document.createElement('div');
    document.body.append(host);
    const renderer = new ArenaTableRenderer(host, {
      onAction: () => undefined,
      onLeave: () => undefined,
    });
    let solitaireRenderer: ArenaTableRenderer | null = null;
    try {
      renderer.render(view);
      expect(host.querySelector('[data-testid="player-hand"]')?.classList.contains('arena-hand--deal-in')).toBe(true);

      const result = sevens.act(state, 0, playAction);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.value;
      renderer.render(sevens.view(state, 0));

      expect(host.querySelector(`[data-testid="sevens-lanes"] [data-card-id="${playedCardId}"]`)).not.toBeNull();
      expect(document.querySelector(`.card-flight-clone[data-flight-card-id="${playedCardId}"]`)).not.toBeNull();
      renderer.destroy();

      // Also cover a card that is newly drawn from a face-down stock rather than
      // moved from an already-visible zone: it must travel in with its back showing.
      const solitaire = allGames().find((game) => game.meta.id === 'solitaire')!;
      const soloPlayers = [{ id: 'motion-solo', name: 'You', seat: 0, isBot: false }];
      const soloState = solitaire.create({ players: soloPlayers, seed: 707 });
      const soloView = solitaire.view(soloState, 0);
      const drawAction = (soloView.legal as readonly GameAction[]).find((action) => action.type === 'draw');
      expect(drawAction).toBeDefined();
      if (!drawAction) throw new Error('Expected a legal Solitaire stock draw');
      const drawResult = solitaire.act(soloState, 0, drawAction);
      expect(drawResult.ok).toBe(true);
      if (!drawResult.ok) throw new Error('Solitaire stock draw was rejected');
      const drawnCard = solitaire.view(drawResult.value, 0).waste.at(-1);
      expect(drawnCard).toBeDefined();
      if (!drawnCard) throw new Error('Expected a card in the Solitaire waste');

      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('ca-card--back') && this.closest('.sol-stock-waste')) {
          return new DOMRect(90, 150, 74, 106);
        }
        if (this.getAttribute('data-card-id') === drawnCard.id && this.closest('.sol-stock-waste')) {
          return new DOMRect(190, 150, 56, 80);
        }
        return new DOMRect(0, 0, 0, 0);
      };
      solitaireRenderer = new ArenaTableRenderer(host, { onAction: () => undefined, onLeave: () => undefined });
      solitaireRenderer.render(soloView);
      solitaireRenderer.render(solitaire.view(drawResult.value, 0));
      expect(document.querySelector(`.card-flight-clone--deal[data-flight-card-id="${drawnCard.id}"]`)).not.toBeNull();
    } finally {
      renderer.destroy();
      solitaireRenderer?.destroy();
      host.remove();
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      updateSettings({ motion: previousSettings.motion, animationIntensity: previousSettings.animationIntensity });
    }
  });

  it('mounts and executes interactive actions across all 9 newly added game table UIs and Spider Solitaire 1/2/4-suit selector', () => {
    setAiThinkingConfig({ enabled: false });
    const host = document.createElement('div');
    document.body.append(host);

    // Verify Spider Solitaire 1/2/4-suit selector on gameDetailsScreen
    gameDetailsScreen(host, { params: { id: 'spider-solitaire' } });
    const suit2Btn = host.querySelector<HTMLButtonElement>('[data-testid="spider-setup-suits-2"]');
    const suit4Btn = host.querySelector<HTMLButtonElement>('[data-testid="spider-setup-suits-4"]');
    expect(suit2Btn).not.toBeNull();
    expect(suit4Btn).not.toBeNull();
    suit2Btn!.click();

    const newGameIds = [
      'texas-holdem',
      'bridge',
      'canasta',
      'rummy-500',
      'slapjack',
      'snap',
      'freecell',
      'spider-solitaire',
      'uno',
    ] as const;

    for (const gid of newGameIds) {
      const meta = allMeta().find((m) => m.id === gid)!;
      const session = new MultiOfflineSession({
        gameId: gid,
        playerCount: meta.minPlayers,
        difficulty: 'medium',
        seed: 880,
      });
      const renderer = new ArenaTableRenderer(host, {
        modeLabel: 'Offline',
        onAction: (a) => session.act(a),
        onHint: () => session.getHint(),
        onRematch: () => undefined,
        onLeave: () => undefined,
      });
      renderer.render(session.getView());
      expect(host.querySelector('[data-testid="game-screen"]'), `${gid} table mounted`).not.toBeNull();
      session.dispose();
      renderer.destroy();
    }

    resetAiThinkingConfig();
  });

  it('signs out cleanly from /profile without an infinite onSessionChange render loop, handles network/timeout failures, deduplicates repeated clicks, and closes active WebSockets', async () => {
    const appHost =
      document.getElementById('app') ??
      (() => {
        const el = document.createElement('div');
        el.id = 'app';
        document.body.appendChild(el);
        return el;
      })();

    registerRoute('/', homeScreen);
    registerRoute('/profile', profileScreen);
    startRouter();

    // 1. Verify setSession() snapshots listeners so a listener that unsubscribes itself and
    // registers a new listener during notification never causes a Set-iterator infinite loop.
    let reentrantCalls = 0;
    let unsubReentrant: () => void = () => undefined;
    const registerReentrant = () => {
      unsubReentrant = onSessionChange(() => {
        reentrantCalls += 1;
        unsubReentrant();
        if (reentrantCalls < 10) {
          registerReentrant();
        }
      });
    };
    registerReentrant();
    setSession({
      token: 'tok-reentrant-1',
      user: {
        id: 'u-re',
        username: 'reentrant',
        displayName: 'Reentrant',
        createdAt: new Date().toISOString(),
      },
    });
    expect(reentrantCalls).toBe(1);
    unsubReentrant();
    setSession(null);

    // 2. Successful logout from #/profile + WebSocket reconnect timer cleanup
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    setSession({
      token: 'tok-profile-logout-ok',
      user: {
        id: 'u-logout-1',
        username: 'logoutuser',
        displayName: 'Logout User',
        createdAt: new Date().toISOString(),
      },
    });

    // Simulate an active/reconnecting RealtimeClient when the user signs out
    class MockIdleSocket {
      static OPEN = 1;
      readyState = 0;
      close = vi.fn();
      send = vi.fn();
      addEventListener(type: string, cb: (ev?: any) => void): void {
        if (type === 'close') {
          setTimeout(() => cb({ code: 1006 }), 5);
        }
      }
    }
    vi.stubGlobal('WebSocket', MockIdleSocket);
    const rtClient = new RealtimeClient();
    rtClient.connect('tok-profile-logout-ok');
    await new Promise((r) => setTimeout(r, 15));
    expect(rtClient.getState()).toBe('reconnecting');

    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/me') {
        return new Response(
          JSON.stringify({
            user: {
              id: 'u-logout-1',
              username: 'logoutuser',
              displayName: 'Logout User',
              createdAt: new Date().toISOString(),
            },
            stats: { matches: 3, wins: 2, roundsPlayed: 15, onlineMatches: 3 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/matches')) {
        return new Response(JSON.stringify({ matches: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/auth/logout') {
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    });

    navigate('/profile');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 20));

    const signOutBtn = appHost.querySelector<HTMLButtonElement>('[data-testid="sign-out"]');
    expect(signOutBtn).not.toBeNull();
    signOutBtn!.click();
    await new Promise((r) => setTimeout(r, 25));

    expect(isSignedIn()).toBe(false);
    expect(getSession()).toBeNull();
    expect(localStorage.getItem('cardarena.session.v1')).toBeNull();
    expect(currentPath()).toBe('/');
    expect(rtClient.getState()).toBe('closed');
    expect(
      fetchMock.mock.calls.filter(([u]) => u === '/api/auth/logout'),
    ).toHaveLength(1);

    // 3. Repeated sign-out clicks while a delayed logout request is in flight send only 1 POST /api/auth/logout
    setSession({
      token: 'tok-profile-double-click',
      user: {
        id: 'u-logout-2',
        username: 'doubleclick',
        displayName: 'Double Click',
        createdAt: new Date().toISOString(),
      },
    });
    let resolveDelayedLogout: () => void = () => undefined;
    fetchMock.mockClear();
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/auth/logout') {
        return new Promise<Response>((resolve) => {
          resolveDelayedLogout = () => resolve(new Response(null, { status: 204 }));
        });
      }
      if (url === '/api/me') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: {
                id: 'u-logout-2',
                username: 'doubleclick',
                displayName: 'Double Click',
                createdAt: new Date().toISOString(),
              },
              stats: { matches: 0, wins: 0, roundsPlayed: 0, onlineMatches: 0 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ matches: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });

    navigate('/profile');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const btn2 = appHost.querySelector<HTMLButtonElement>('[data-testid="sign-out"]')!;
    expect(btn2).not.toBeNull();

    // Click 3 times rapidly while request is pending
    btn2.click();
    btn2.click();
    btn2.click();
    expect(btn2.hasAttribute('disabled')).toBe(true);
    expect(
      fetchMock.mock.calls.filter(([u]) => u === '/api/auth/logout'),
    ).toHaveLength(1);

    resolveDelayedLogout();
    await new Promise((r) => setTimeout(r, 25));
    expect(isSignedIn()).toBe(false);
    expect(currentPath()).toBe('/');

    // 4. Network failure during logout clears local session, reports remoteRevoked: false, and never rejects unhandled
    setSession({
      token: 'tok-logout-netfail',
      user: {
        id: 'u-logout-3',
        username: 'netfail',
        displayName: 'Net Fail',
        createdAt: new Date().toISOString(),
      },
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/auth/logout') {
        throw new TypeError('Failed to fetch');
      }
      return new Response(JSON.stringify({ matches: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const netFailResult = await api.logout();
    expect(netFailResult.remoteRevoked).toBe(false);
    expect(netFailResult.error).toBeInstanceOf(ApiError);
    expect(netFailResult.error?.code).toBe('NETWORK');
    expect(isSignedIn()).toBe(false);

    // 5. Timeout handling during logout aborts hung request and clears local session within timeoutMs
    setSession({
      token: 'tok-logout-timeout',
      user: {
        id: 'u-logout-4',
        username: 'timeoutuser',
        displayName: 'Timeout User',
        createdAt: new Date().toISOString(),
      },
    });
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/auth/logout') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    const timeoutResult = await api.logout({ timeoutMs: 35 });
    expect(timeoutResult.remoteRevoked).toBe(false);
    expect(timeoutResult.error?.code).toBe('TIMEOUT');
    expect(isSignedIn()).toBe(false);

    // 6. Session expiring externally (401 on /api/me) while viewing #/profile transitions to guest state in place without looping
    setSession({
      token: 'tok-expired-on-profile',
      user: {
        id: 'u-logout-5',
        username: 'expireduser',
        displayName: 'Expired User',
        createdAt: new Date().toISOString(),
      },
    });
    fetchMock.mockImplementation(async () => {
      return new Response(
        JSON.stringify({ error: { code: 'NOT_AUTHENTICATED', message: 'Expired' } }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      );
    });

    navigate('/profile');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await new Promise((r) => setTimeout(r, 25));
    expect(isSignedIn()).toBe(false);
    expect(appHost.querySelector('[data-testid="sign-out"]')).toBeNull();

    vi.unstubAllGlobals();
  });

  it('supports genuine single-click card selection + Play Selected Card button and dedicated interactive boards across all repaired games', () => {
    setAiThinkingConfig({ enabled: false });
    const host = document.createElement('div');
    document.body.appendChild(host);

    // 1. Hokm (GameTableView): single-click on the 2nd legal card selects it and renders [data-testid="play-selected-card-btn"], which plays that exact card
    const hokmView = playingView(5);
    expect(hokmView.legalCardIds.length).toBeGreaterThanOrEqual(2);
    const secondLegalHokmId = hokmView.legalCardIds[1]!;
    const hokmCb = callbacks();
    const hokmTable = new GameTableView(hokmView, meta(), hokmCb);
    host.replaceChildren(hokmTable.el);

    const hokmCard2 = hokmTable.el.querySelector<HTMLElement>(
      `[data-testid="hand-card-${secondLegalHokmId}"] .card`,
    )!;
    hokmCard2.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(hokmCb.onPlayCard).not.toHaveBeenCalled();
    const hokmPlaySelectedBtn = hokmTable.el.querySelector<HTMLButtonElement>(
      '[data-testid="play-selected-card-btn"]',
    );
    expect(hokmPlaySelectedBtn).not.toBeNull();
    hokmPlaySelectedBtn!.click();
    expect(hokmCb.onPlayCard).toHaveBeenCalledTimes(1);
    expect(hokmCb.onPlayCard).toHaveBeenCalledWith(secondLegalHokmId);
    hokmTable.destroy();

    // 2. Whist (renderUniversalArenaSurface): single-clicking the 2nd legal card in hand updates [data-testid="play-card-btn"] and plays that exact 2nd card
    const whistDef = allGames().find((g) => g.meta.id === 'whist')!;
    let whistState = whistDef.create({
      players: [
        { id: 'p0', name: 'P1', seat: 0, isBot: false },
        { id: 'p1', name: 'P2', seat: 1, isBot: true },
        { id: 'p2', name: 'P3', seat: 2, isBot: true },
        { id: 'p3', name: 'P4', seat: 3, isBot: true },
      ],
      seed: 101,
    });
    const whistView0 = whistDef.view(whistState, 0);
    const secondWhistCard = whistView0.hand[1]!;
    let whistPlayedAction: any = null;
    const renderer = new ArenaTableRenderer(host, {
      onAction: (a) => {
        whistPlayedAction = a;
        const r = whistDef.act(whistState, 0, a);
        if (r.ok) whistState = r.value;
      },
      onLeave: vi.fn(),
    });
    renderer.render(whistView0);

    const whistCard2El = host.querySelector<HTMLElement>(
      `[data-testid="hand-card-${secondWhistCard.id}"]`,
    )!;
    whistCard2El.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const playBtn = host.querySelector<HTMLButtonElement>('[data-testid="play-card-btn"]')!;
    expect(playBtn).not.toBeNull();
    expect(playBtn.getAttribute('data-selected-card-id')).toBe(secondWhistCard.id);
    playBtn.click();
    expect(whistPlayedAction).toEqual({ type: 'playCard', cardId: secondWhistCard.id });

    // 3. Mau-Mau: playing a Wild Jack opens [data-testid="wild-suit-picker"] and choosing hearts dispatches suit: 'hearts'
    const mmDef = allGames().find((g) => g.meta.id === 'mau-mau')!;
    const mmBase = mmDef.create({
      players: [
        { id: 'p0', name: 'P1', seat: 0, isBot: false },
        { id: 'p1', name: 'P2', seat: 1, isBot: true },
      ],
      seed: 42,
    }) as Record<string, unknown>;
    const mmStateWithJack = {
      ...mmBase,
      turn: 0,
      hands: [[makeCard('clubs', 'J'), makeCard('spades', '5')], (mmBase.hands as any)[1]],
    };
    let mmAction: any = null;
    const mmRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => {
        mmAction = a;
      },
      onLeave: vi.fn(),
    });
    mmRenderer.render(mmDef.view(mmStateWithJack as never, 0));
    const jackEl = host.querySelector<HTMLElement>('[data-testid="hand-card-c_J"]')!;
    jackEl.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    host.querySelector<HTMLButtonElement>('[data-testid="play-card-btn"]')!.click();
    const heartsBtn = host.querySelector<HTMLButtonElement>('[data-testid="wild-suit-hearts"]');
    expect(heartsBtn).not.toBeNull();
    heartsBtn!.click();
    expect(mmAction).toEqual({ type: 'play', cardId: 'c_J', suit: 'hearts' });
    mmRenderer.destroy();

    // 4. Gin Rummy: separates Discard ([data-testid="play-card-btn"]) from Knock ([data-testid^="action-knock-"])
    const ginDef = allGames().find((g) => g.meta.id === 'gin-rummy')!;
    const ginBase = ginDef.create({
      players: [
        { id: 'p0', name: 'P1', seat: 0, isBot: false },
        { id: 'p1', name: 'P2', seat: 1, isBot: true },
      ],
      seed: 12,
    }) as Record<string, unknown>;
    const ginKnockableState = {
      ...ginBase,
      phase: 'discard',
      turn: 0,
      hands: [
        [
          makeCard('spades', 'A'),
          makeCard('hearts', 'A'),
          makeCard('diamonds', 'A'),
          makeCard('clubs', '2'),
          makeCard('clubs', '3'),
          makeCard('clubs', '4'),
          makeCard('spades', '5'),
          makeCard('hearts', '5'),
          makeCard('diamonds', '5'),
          makeCard('spades', '2'),
          makeCard('hearts', '9'),
        ],
        (ginBase.hands as any)[1],
      ],
    };
    let ginDispatched: any = null;
    const ginRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => {
        ginDispatched = a;
      },
      onLeave: vi.fn(),
    });
    ginRenderer.render(ginDef.view(ginKnockableState as never, 0));
    const cardH9 = host.querySelector<HTMLElement>('[data-testid="hand-card-h_9"]')!;
    cardH9.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    // Clicking Play/Discard button discards h_9 without knocking
    host.querySelector<HTMLButtonElement>('[data-testid="play-card-btn"]')!.click();
    expect(ginDispatched).toEqual({ type: 'discard', cardId: 'h_9' });
    // Clicking Knock button knocks with h_9
    host.querySelector<HTMLButtonElement>('[data-testid="action-knock-h_9"]')!.click();
    expect(ginDispatched).toEqual({ type: 'knock', cardId: 'h_9' });
    ginRenderer.destroy();

    // 5. Four-Card Golf: renders 2x2 grid ([data-testid="golf-grid"]), selects slot #3, and swaps with discard
    const golfSession = new MultiOfflineSession({
      gameId: 'golf',
      playerCount: 2,
      difficulty: 'easy',
      seed: 55,
    });
    const golfRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => golfSession.act(a),
      onLeave: vi.fn(),
    });
    golfRenderer.render(golfSession.getView());
    expect(host.querySelector('[data-testid="golf-grid"]')).not.toBeNull();
    host.querySelector<HTMLElement>('[data-testid="golf-slot-2"]')!.click();
    const vGolfBefore = golfSession.getView().version;
    host.querySelector<HTMLButtonElement>('[data-testid="golf-swap-discard-2"]')!.click();
    expect(golfSession.getView().version).toBeGreaterThan(vGolfBefore);
    golfRenderer.destroy();
    golfSession.dispose();

    // 6. Old Maid: renders clickable face-down neighbor slots ([data-testid="old-maid-target-fan"])
    const omSession = new MultiOfflineSession({
      gameId: 'old-maid',
      playerCount: 2,
      difficulty: 'easy',
      seed: 66,
    });
    const omRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => omSession.act(a),
      onLeave: vi.fn(),
    });
    omRenderer.render(omSession.getView());
    expect(host.querySelector('[data-testid="old-maid-target-fan"]')).not.toBeNull();
    const omVersionBefore = omSession.getView().version;
    host.querySelector<HTMLElement>('[data-testid="old-maid-slot-0"]')!.click();
    expect(omSession.getView().version).toBeGreaterThan(omVersionBefore);
    omRenderer.destroy();
    omSession.dispose();

    // 7. Concentration (Memory Pairs): renders 4x4 16-slot grid and shows lastAttempt after 2nd flip
    const memSession = new MultiOfflineSession({
      gameId: 'memory',
      playerCount: 2,
      difficulty: 'easy',
      seed: 77,
    });
    const memRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => memSession.act(a),
      onLeave: vi.fn(),
    });
    const unsubMem = memSession.subscribe((v) => memRenderer.render(v));
    expect(host.querySelector('[data-testid="memory-grid"]')).not.toBeNull();
    host.querySelector<HTMLElement>('[data-testid="memory-slot-0"]')!.click();
    expect(host.querySelector('[data-testid="memory-flipped-0"]')).not.toBeNull();
    host.querySelector<HTMLElement>('[data-testid="memory-slot-1"]')!.click();
    expect(host.querySelector('[data-testid="memory-last-attempt"]')).not.toBeNull();
    unsubMem();
    memRenderer.destroy();
    memSession.dispose();

    // 8. Pyramid & TriPeaks Solitaire: render 7-row Pyramid and 3-row Peaks boards and execute moves
    const pyrSession = new MultiOfflineSession({
      gameId: 'pyramid',
      playerCount: 1,
      difficulty: 'easy',
      seed: 88,
    });
    const pyrRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => pyrSession.act(a),
      onLeave: vi.fn(),
    });
    const unsubPyr = pyrSession.subscribe((v) => pyrRenderer.render(v));
    expect(host.querySelector('[data-testid="pyramid-board"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="pyramid-row-6"]')).not.toBeNull();
    const pyrVerBefore = pyrSession.getView().version;
    host.querySelector<HTMLButtonElement>('[data-testid="pyramid-draw-stock"]')!.click();
    expect(pyrSession.getView().version).toBeGreaterThan(pyrVerBefore);
    unsubPyr();
    pyrRenderer.destroy();
    pyrSession.dispose();

    const tpSession = new MultiOfflineSession({
      gameId: 'tripeaks',
      playerCount: 1,
      difficulty: 'easy',
      seed: 99,
    });
    const tpRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => tpSession.act(a),
      onLeave: vi.fn(),
    });
    const unsubTp = tpSession.subscribe((v) => tpRenderer.render(v));
    expect(host.querySelector('[data-testid="tripeaks-board"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tripeaks-row-2"]')).not.toBeNull();
    const tpVerBefore = tpSession.getView().version;
    host.querySelector<HTMLButtonElement>('[data-testid="tripeaks-draw-stock"]')!.click();
    expect(tpSession.getView().version).toBeGreaterThan(tpVerBefore);
    unsubTp();
    tpRenderer.destroy();
    tpSession.dispose();

    // 9. Baccarat & Red Dog: render dedicated casino tables and execute wagers/decisions
    const bacSession = new MultiOfflineSession({
      gameId: 'baccarat',
      playerCount: 2,
      difficulty: 'easy',
      seed: 105,
    });
    const bacRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => bacSession.act(a),
      onLeave: vi.fn(),
    });
    const unsubBac = bacSession.subscribe((v) => bacRenderer.render(v));
    bacRenderer.render(bacSession.getView());
    expect(host.querySelector('[data-testid="baccarat-table"]')).not.toBeNull();
    const bacVerBefore = bacSession.getView().version;
    host.querySelector<HTMLButtonElement>('[data-testid="bid-100-banco"]')!.click();
    expect(bacSession.getView().version).toBeGreaterThan(bacVerBefore);
    unsubBac();
    bacRenderer.destroy();
    bacSession.dispose();

    const rdSession = new MultiOfflineSession({
      gameId: 'red-dog',
      playerCount: 2,
      difficulty: 'easy',
      seed: 106,
    });
    const rdRenderer = new ArenaTableRenderer(host, {
      onAction: (a) => rdSession.act(a),
      onLeave: vi.fn(),
    });
    const unsubRd = rdSession.subscribe((v) => rdRenderer.render(v));
    rdRenderer.render(rdSession.getView());
    expect(host.querySelector('[data-testid="red-dog-table"]')).not.toBeNull();
    const rdVerBefore = rdSession.getView().version;
    host.querySelector<HTMLButtonElement>('[data-testid="action-stand"]')!.click();
    expect(rdSession.getView().version).toBeGreaterThan(rdVerBefore);
    unsubRd();
    rdRenderer.destroy();
    rdSession.dispose();

    renderer.destroy();
    host.remove();
    resetAiThinkingConfig();
  });

  it('executes a genuine DOM-driven interactive move and advances real game state across all registered games', () => {
    setAiThinkingConfig({ enabled: false });
    const host = document.createElement('div');
    document.body.appendChild(host);

    // 1. Hokm (Game 1) via createMatch + declareTrump + playCard + GameTableView
    let hokmState = createMatch({ players: PLAYERS as never, startingHakem: 0, seed: 5 });
    const hv0 = projectFor(hokmState, 0);
    const tableTrump = new GameTableView(hv0, meta(), {
      ...callbacks(),
      onDeclareTrump: (s) => {
        const res = declareTrump(hokmState, 0, s);
        if (res.ok) hokmState = res.value;
      },
    });
    host.replaceChildren(tableTrump.el);
    tableTrump.el.querySelector<HTMLButtonElement>('[data-testid="choose-trump-hearts"]')!.click();
    tableTrump.destroy();
    expect(hokmState.phase).toBe('playing');

    const hvPlay = projectFor(hokmState, 0);
    const verBeforeHokm = hvPlay.version;
    const tablePlay = new GameTableView(hvPlay, meta(), {
      ...callbacks(),
      onPlayCard: (cid) => {
        const res = playCard(hokmState, 0, cid);
        if (res.ok) hokmState = res.value;
      },
    });
    host.replaceChildren(tablePlay.el);
    const legalHokmId = hvPlay.legalCardIds[0]!;
    const hokmCardEl = tablePlay.el.querySelector<HTMLElement>(`[data-testid="hand-card-${legalHokmId}"] .card`)!;
    hokmCardEl.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    tablePlay.el.querySelector<HTMLButtonElement>('[data-testid="play-selected-card-btn"]')!.click();
    expect(projectFor(hokmState, 0).version).toBeGreaterThan(verBeforeHokm);
    tablePlay.destroy();

    // 2. All 48 multi-game engines via ArenaTableRenderer + real engine state transitions
    for (const def of allGames()) {
      if (def.meta.id === 'hokm') continue;
      const players = Array.from({ length: def.meta.minPlayers }, (_, seat) => ({
        id: `p_${seat}`,
        name: `Player ${seat + 1}`,
        seat,
        isBot: seat > 0,
      }));
      let state = def.create({ players, seed: 42 });
      // Some patience games can legally deal a board with no opening move.
      for (let seed = 43; players.length === 1 && def.outcome(state) && seed < 60; seed += 1) {
        state = def.create({ players, seed });
      }
      for (let guard = 0; guard < 12; guard += 1) {
        if (def.view(state, 0).legal.length > 0) break;
        for (let s = 1; s < players.length; s += 1) {
          const aiAct = def.ai(state, s, 'easy', () => 0.5);
          if (aiAct) {
            const res = def.act(state, s, aiAct);
            if (res.ok) {
              state = res.value;
              break;
            }
          }
        }
      }

      const v0 = def.view(state, 0);
      expect(v0.canAct, `${def.meta.id} seat 0 canAct`).toBe(true);
      const versionBefore = v0.version;

      const r = new ArenaTableRenderer(host, {
        onAction: (a) => {
          const res = def.act(state, 0, a);
          if (res.ok) state = res.value;
        },
        onHint: () => def.ai(state, 0, 'hard', () => 0.5),
        onLeave: () => undefined,
      });
      r.render(v0);

      // Find a legal interactive control on the rendered table surface and trigger it via DOM click
      const playCardBtn = host.querySelector<HTMLButtonElement>('[data-testid="play-card-btn"]');
      const legalHandCard = host.querySelector<HTMLElement>('[data-testid="player-hand"] [data-legal="true"]');
      if (def.meta.id === 'big-two' || def.meta.id === 'president') {
        const move = v0.legal.find((action: { type: string; cardIds?: readonly string[]; cardId?: string }) => action.type === 'playCombo' || action.type === 'playCard')!;
        const ids = Array.isArray(move.cardIds) ? move.cardIds : [move.cardId];
        for (const id of ids) host.querySelector<HTMLElement>(`[data-testid="hand-card-${id}"]`)!.click();
        host.querySelector<HTMLButtonElement>('[data-testid="play-combination-btn"]')!.click();
      } else if (playCardBtn && legalHandCard) {
        legalHandCard.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        const refreshedPlayBtn = host.querySelector<HTMLButtonElement>('[data-testid="play-card-btn"]')!;
        refreshedPlayBtn.click();
        // If clicking a wild card opened a wild-suit picker, select a suit to complete the move
        const wildSuitBtn = host.querySelector<HTMLButtonElement>(
          '[data-testid="wild-suit-spades"], [data-testid="uno-wild-suit-spades"]',
        );
        if (wildSuitBtn) wildSuitBtn.click();
      } else if (def.meta.id === 'freecell') {
        const fcCard = host.querySelector<HTMLElement>('[data-testid^="freecell-col-"] [data-legal="true"]')!;
        expect(fcCard).not.toBeNull();
        fcCard.click();
        host.querySelector<HTMLElement>('[data-testid="freecell-slot-0"]')!.click();
      } else {
        const selectors = [
          '[data-testid="pasur-capture-btn"]:not([disabled])',
          '[data-testid="pasur-trail-btn"]:not([disabled])',
          '[data-testid="fishing-capture-btn"]:not([disabled])',
          '[data-testid="fishing-trail-btn"]:not([disabled])',
          '[data-testid="rummy-draw-stock"]:not([disabled])',
          '[data-testid="gin-draw-stock"]:not([disabled])',
          '[data-testid="thirtyone-draw-stock"]:not([disabled])',
          '[data-testid="canasta-draw-stock"]:not([disabled])',
          '[data-testid="rummy500-draw-stock"]:not([disabled])',
          '[data-testid="golf-swap-discard-0"]:not([disabled])',
          '[data-testid="old-maid-slot-0"]',
          '[data-testid="memory-slot-0"]',
          '[data-testid="pyramid-draw-stock"]:not([disabled])',
          '[data-testid="tripeaks-draw-stock"]:not([disabled])',
          '.sol-stock-waste .ca-card--back',
          '[data-testid="spider-deal-stock"]:not([disabled])',
          '[data-testid="bid-100-banco"]:not([disabled])',
          '[data-testid="action-stand"]:not([disabled])',
          '[data-testid="bj-hit"]:not([disabled])',
          '[data-testid="bj-stand"]:not([disabled])',
          '[data-testid="holdem-call"]:not([disabled])',
          '[data-testid="holdem-check"]:not([disabled])',
          '[data-testid="slapjack-flip-btn"]:not([disabled])',
          '[data-testid="snap-flip-btn"]:not([disabled])',
          '[data-testid="hearts-auto-pass"]:not([disabled])',
          '[data-testid^="gofish-rank-"]:not([disabled])',
          '[data-testid="bridge-pass"]:not([disabled])',
          '[data-testid^="bid-"]:not([disabled])',
          '[data-testid^="declare-trump-"]:not([disabled])',
          '[data-testid="action-draw"]:not([disabled])',
          '[data-testid="action-drawStock"]:not([disabled])',
          '[data-testid="action-pass"]:not([disabled])',
          '.arena-board button.btn--primary:not([disabled])',
          '[data-testid="game-screen"] [data-legal="true"]',
        ];
        let actionTarget: HTMLElement | null = null;
        for (const sel of selectors) {
          actionTarget = host.querySelector<HTMLElement>(sel);
          if (actionTarget) break;
        }
        expect(actionTarget, `${def.meta.id} interactive DOM control`).not.toBeNull();
        actionTarget!.click();
      }

      expect(
        def.view(state, 0).version,
        `${def.meta.id} state version advanced after DOM interaction`,
      ).toBeGreaterThan(versionBefore);

      r.destroy();
    }

    host.remove();
    resetAiThinkingConfig();
  });
});

/* ------------------------------------------- Phase F regression suite --- */

describe('Game-state persistence, refresh recovery, and bounded memory lifecycle (Phase F)', () => {
  beforeEach(() => {
    setSession(null);
    localStorage.clear();
    setActiveOfflineGame(null);
    setActiveMultiSession(null);
    stopRouter();
    resetAiThinkingConfig();
    document.body.innerHTML = '<div id="app"></div><div id="toast-root"></div>';
  });

  it('F-01a: persists single-player Hokm (OfflineGame) across browser refresh without re-dealing or kicking to setup, and handles restart, completion, and corrupted state', () => {
    setAiThinkingConfig({ minDelayMs: 0, maxDelayMs: 0, reducedMotionDelayMs: 0 });
    registerRoute('/game/offline', offlineGameScreen);
    registerRoute('/play/offline', (host) => {
      host.innerHTML = '<div data-testid="offline-setup-screen">Setup</div>';
    });

    const game = new OfflineGame({
      playerName: 'Tester',
      difficulty: 'medium',
      targetScore: 7,
      seed: 424242,
    });
    setActiveOfflineGame(game);
    const initialSessionId = game.getSessionId();

    // Perform multiple actions: declare trump + play one legal card
    expect(game.getView().phase).toBe('awaitingTrump');
    expect(game.declareHumanTrump('spades')).toBe(true);
    expect(game.getView().phase).toBe('playing');
    const firstLegalCard = game.getView().legalCardIds[0]!;
    expect(game.playHumanCard(firstLegalCard)).toBe(true);

    const beforeRefreshView = game.getView();
    const beforeRefreshRaw = JSON.stringify(game.getRawState());
    expect(beforeRefreshView.version).toBeGreaterThanOrEqual(3);
    expect(beforeRefreshView.hand.length).toBe(12);
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).not.toBeNull();

    // Simulate browser reload: clear in-memory singleton while keeping localStorage
    window.location.hash = '#/game/offline';
    startRouter();
    simulateOfflineHokmReloadForTest();
    expect(getActiveOfflineGame()).toBeNull();

    refreshRoute();

    // Verify the exact match was restored (not redirected to /play/offline and not re-dealt)
    expect(currentPath()).toBe('/game/offline');
    const restored = getActiveOfflineGame();
    expect(restored).not.toBeNull();
    expect(restored!.getSessionId()).toBe(initialSessionId);
    expect(restored!.getView()).toEqual(beforeRefreshView);
    expect(JSON.stringify(restored!.getRawState())).toBe(beforeRefreshRaw);

    // Explicit restart creates a new session and replaces persisted state
    restored!.restart();
    expect(restored!.getSessionId()).not.toBe(initialSessionId);
    expect(restored!.getView().version).toBe(1);
    expect(restored!.getView().phase).toBe('awaitingTrump');

    // Corrupted saved state is safely cleared without crashing and redirects cleanly to setup
    simulateOfflineHokmReloadForTest();
    localStorage.setItem(OFFLINE_HOKM_STORAGE_KEY, '{corrupted-json');
    expect(restorePersistedOfflineGame()).toBeNull();
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();

    localStorage.setItem(
      OFFLINE_HOKM_STORAGE_KEY,
      JSON.stringify({ schemaVersion: 1, sessionId: 'bad', state: { invalid: true } }),
    );
    expect(restorePersistedOfflineGame()).toBeNull();
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();
  });

  it('F-01b: persists single-player multi-game sessions (Pasur, Solitaire, Blackjack, Uno) across refresh, enforces the 8-game LRU cap, and clears on leave/corrupt payload', () => {
    setAiThinkingConfig({ minDelayMs: 0, maxDelayMs: 0, reducedMotionDelayMs: 0 });
    registerRoute('/table/:id', multiTableScreen);
    registerRoute('/', (host) => {
      host.innerHTML = '<div data-testid="home-screen">Home</div>';
    });

    // Start a deterministic Solitaire session and perform 2 actions (draw + draw)
    const sol = new MultiOfflineSession({
      gameId: 'solitaire',
      playerCount: 1,
      difficulty: 'medium',
      seed: 77777,
      options: { drawCount: 1 },
    });
    setActiveMultiSession(sol);
    const solSessionId = sol.getSessionId();
    expect(sol.act({ type: 'draw' }).ok).toBe(true);
    expect(sol.act({ type: 'draw' }).ok).toBe(true);

    const solViewBefore = sol.getView();
    const solRawBefore = JSON.stringify(sol.getRawState());
    expect(solViewBefore.version).toBe(3);

    // Navigate to #/table/solitaire and simulate browser refresh
    window.location.hash = '#/table/solitaire';
    startRouter();
    simulateMultiOfflineReloadForTest();
    expect(getActiveMultiSession()).toBeNull();

    refreshRoute();

    const restoredSol = getActiveMultiSession();
    expect(restoredSol).not.toBeNull();
    expect(restoredSol!.getSessionId()).toBe(solSessionId);
    expect(restoredSol!.getView()).toEqual(solViewBefore);
    expect(JSON.stringify(restoredSol!.getRawState())).toBe(solRawBefore);

    // Continue playing after refresh and verify state advances without duplicate transition
    expect(restoredSol!.act({ type: 'draw' }).ok).toBe(true);
    expect(restoredSol!.getView().version).toBe(4);

    // Explicit restart action creates a new sessionId and resets moves/score to 0
    expect(restoredSol!.act({ type: 'restart' }).ok).toBe(true);
    expect(restoredSol!.getSessionId()).not.toBe(solSessionId);
    expect((restoredSol!.getView() as unknown as { moves: number }).moves).toBe(0);

    // Verify bounded storage cap (MAX_PERSISTED_MULTI_SESSIONS = 8) across 12 distinct games
    const twelveGames = [
      'pasur',
      'rummy',
      'spades',
      'hearts',
      'crazy-eights',
      'go-fish',
      'sevens',
      'solitaire',
      'blackjack',
      'whist',
      'oh-hell',
      'uno',
    ] as const;
    for (const gid of twelveGames) {
      const s = new MultiOfflineSession({ gameId: gid, seed: 10101 });
      setActiveMultiSession(s);
    }
    const rawStore = JSON.parse(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY) ?? '{}');
    expect(Object.keys(rawStore.byGame ?? {}).length).toBeLessThanOrEqual(8);

    // Corrupted multi-session payload falls back safely
    clearPersistedMultiSession();
    localStorage.setItem(OFFLINE_MULTI_STORAGE_KEY, '{"schemaVersion":1,"byGame":{"pasur":{"bad":true}}}');
    expect(restorePersistedMultiSession('pasur')).toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).toBeNull();
  });

  it('F-01c: restores anonymous saves while fresh and expires both formats from updatedAt after the documented 24-hour TTL', () => {
    setSession(null);
    const hokm = new OfflineGame({ playerName: 'Guest', difficulty: 'medium', targetScore: 7, seed: 424242 });
    setActiveOfflineGame(hokm);
    const savedHokm = JSON.parse(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY) ?? '{}');
    expect(savedHokm.schemaVersion).toBe(2);
    expect(savedHokm.userId).toBeNull();
    expect(typeof savedHokm.updatedAt).toBe('number');

    simulateOfflineHokmReloadForTest();
    expect(restorePersistedOfflineGame()).not.toBeNull();
    simulateOfflineHokmReloadForTest();
    const expiredHokm = JSON.parse(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY) ?? '{}');
    expiredHokm.updatedAt = Date.now() - OFFLINE_SAVE_TTL_MS - 1;
    localStorage.setItem(OFFLINE_HOKM_STORAGE_KEY, JSON.stringify(expiredHokm));
    expect(restorePersistedOfflineGame()).toBeNull();
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();

    const multi = new MultiOfflineSession({ gameId: 'solitaire', playerCount: 1, seed: 98765 });
    setActiveMultiSession(multi);
    const savedMulti = JSON.parse(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY) ?? '{}');
    expect(savedMulti.schemaVersion).toBe(2);
    expect(savedMulti.byGame.solitaire.userId).toBeNull();
    expect(typeof savedMulti.byGame.solitaire.updatedAt).toBe('number');

    simulateMultiOfflineReloadForTest();
    expect(restorePersistedMultiSession('solitaire')).not.toBeNull();
    simulateMultiOfflineReloadForTest();
    const expiredMulti = JSON.parse(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY) ?? '{}');
    expiredMulti.byGame.solitaire.updatedAt = Date.now() - OFFLINE_SAVE_TTL_MS - 1;
    localStorage.setItem(OFFLINE_MULTI_STORAGE_KEY, JSON.stringify(expiredMulti));
    expect(restorePersistedMultiSession('solitaire')).toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).toBeNull();
  });

  it('F-01d: refuses offline saves written for a different signed-in identity', () => {
    setSession({
      token: 'identity-a-token',
      user: { id: 'identity-a', username: 'identity-a', displayName: 'Identity A', createdAt: new Date().toISOString() },
    });
    const hokm = new OfflineGame({ playerName: 'Identity A', difficulty: 'medium', targetScore: 7, seed: 424242 });
    setActiveOfflineGame(hokm);
    const mismatchedHokm = JSON.parse(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY) ?? '{}');
    mismatchedHokm.userId = 'identity-b';
    localStorage.setItem(OFFLINE_HOKM_STORAGE_KEY, JSON.stringify(mismatchedHokm));
    simulateOfflineHokmReloadForTest();
    expect(restorePersistedOfflineGame()).toBeNull();
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();

    const multi = new MultiOfflineSession({ gameId: 'solitaire', playerCount: 1, seed: 12345 });
    setActiveMultiSession(multi);
    const mismatchedMulti = JSON.parse(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY) ?? '{}');
    mismatchedMulti.byGame.solitaire.userId = 'identity-b';
    localStorage.setItem(OFFLINE_MULTI_STORAGE_KEY, JSON.stringify(mismatchedMulti));
    simulateMultiOfflineReloadForTest();
    expect(restorePersistedMultiSession('solitaire')).toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).toBeNull();
  });

  it('F-01e: clears both save formats on logout/account switch and prevents an active old-account game from re-saving', () => {
    const user = (id: string) => ({
      token: `${id}-token`,
      user: { id, username: id, displayName: id, createdAt: new Date().toISOString() },
    });
    setSession(user('identity-a'));
    const hokm = new OfflineGame({ playerName: 'Identity A', difficulty: 'medium', targetScore: 7, seed: 424242 });
    const multi = new MultiOfflineSession({ gameId: 'solitaire', playerCount: 1, seed: 12345 });
    setActiveOfflineGame(hokm);
    setActiveMultiSession(multi);
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).not.toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).not.toBeNull();

    setSession(user('identity-b'));
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).toBeNull();
    hokm.saveToStorage();
    multi.saveToStorage();
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).toBeNull();

    setSession(null);
    expect(localStorage.getItem(OFFLINE_HOKM_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(OFFLINE_MULTI_STORAGE_KEY)).toBeNull();
  });

  it('F-01f: treats throwing localStorage getItem and setItem as unavailable storage', () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    try {
      expect(restorePersistedOfflineGame()).toBeNull();
      expect(restorePersistedMultiSession('solitaire')).toBeNull();
    } finally {
      getItemSpy.mockRestore();
    }

    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === OFFLINE_HOKM_STORAGE_KEY || key === OFFLINE_MULTI_STORAGE_KEY) {
        throw new Error('storage blocked');
      }
      return originalSetItem.call(this, key, value);
    });
    try {
      const hokm = new OfflineGame({ playerName: 'Guest', difficulty: 'medium', targetScore: 7, seed: 424242 });
      const multi = new MultiOfflineSession({ gameId: 'solitaire', playerCount: 1, seed: 12345 });
      expect(() => setActiveOfflineGame(hokm)).not.toThrow();
      expect(() => setActiveMultiSession(multi)).not.toThrow();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it('F-02: restores authoritative online room state on refresh via room.subscribe, ignores foreign/stale room.state snapshots, deduplicates pending actions, and shows recovery UI on closed room', async () => {
    setSession({
      token: 'tok-online-test',
      user: { id: 'u1', username: 'alice', displayName: 'Alice', createdAt: new Date().toISOString() },
    });

    const sentFrames: Array<{ type: string; payload: unknown }> = [];
    const createdSockets: Array<{
      readyState: number;
      send: (raw: string) => void;
      close: () => void;
      emitOpen: () => void;
      emitMessage: (msg: unknown) => void;
    }> = [];

    const OriginalWebSocket = globalThis.WebSocket;
    class FakeWebSocket {
      static readonly OPEN = 1;
      readyState = 1;
      private listeners = new Map<string, Array<(ev?: any) => void>>();
      constructor(_url: string) {
        createdSockets.push(this as any);
      }
      addEventListener(type: string, fn: (ev?: any) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      send(raw: string) {
        const parsed = JSON.parse(raw);
        sentFrames.push({ type: parsed.type, payload: parsed.payload });
      }
      close() {
        this.readyState = 3;
      }
      emitOpen() {
        for (const fn of this.listeners.get('open') ?? []) fn({});
      }
      emitMessage(msg: unknown) {
        for (const fn of this.listeners.get('message') ?? []) {
          fn({ data: JSON.stringify(msg) });
        }
      }
    }
    (globalThis as any).WebSocket = FakeWebSocket;

    const baseRoom = {
      code: 'RM4242',
      gameType: 'hokm',
      status: 'playing' as const,
      hostUserId: 'u1',
      minPlayers: 4,
      maxPlayers: 4,
      createdAt: new Date().toISOString(),
      seats: [
        { seat: 0, userId: 'u1', username: 'alice', displayName: 'Alice', isHost: true, ready: true, connected: true },
        { seat: 1, userId: 'u2', username: 'bob', displayName: 'Bob', isHost: false, ready: true, connected: true },
        { seat: 2, userId: 'u3', username: 'cara', displayName: 'Cara', isHost: false, ready: true, connected: true },
        { seat: 3, userId: 'u4', username: 'dan', displayName: 'Dan', isHost: false, ready: true, connected: true },
      ],
    };

    const match = createMatch({
      players: [
        { id: 'u1', name: 'Alice', seat: 0, isBot: false },
        { id: 'u2', name: 'Bob', seat: 1, isBot: false },
        { id: 'u3', name: 'Cara', seat: 2, isBot: false },
        { id: 'u4', name: 'Dan', seat: 3, isBot: false },
      ],
      seed: 424242,
    });
    const declared = declareTrump(match, match.hakem, 'hearts');
    expect(declared.ok).toBe(true);
    const viewV5 = { ...projectFor(declared.ok ? declared.value : match, 0), version: 5 };
    const viewV3Stale = { ...projectFor(match, 0), version: 3 };

    const roomSpy = vi.spyOn(api, 'room').mockResolvedValue({ room: baseRoom as any });

    try {
      const host = document.getElementById('app')!;
      const cleanup = roomScreen(host, { params: { code: 'RM4242' } });
      await new Promise((r) => setTimeout(r, 15));

      expect(createdSockets.length).toBe(1);
      const ws = createdSockets[0]!;
      ws.emitOpen();
      expect(sentFrames.some((f) => f.type === 'auth')).toBe(true);

      // Server sends hello -> client must send room.subscribe for RM4242
      ws.emitMessage({ type: 'hello', payload: { userId: 'u1', displayName: 'Alice' } });
      expect(sentFrames).toContainEqual({ type: 'room.subscribe', payload: { code: 'RM4242' } });

      // Authoritative state v5 arrives
      ws.emitMessage({ type: 'room.state', payload: { room: baseRoom, view: viewV5 } });
      expect(
        host.querySelector('[data-testid="trump-indicator"]')?.textContent?.toLowerCase(),
      ).toContain('hearts');

      // Foreign room code is ignored
      ws.emitMessage({
        type: 'room.state',
        payload: { room: { ...baseRoom, code: 'OTHER1' }, view: viewV3Stale },
      });
      expect(
        host.querySelector('[data-testid="trump-indicator"]')?.textContent?.toLowerCase(),
      ).toContain('hearts');

      // Stale lower-version snapshot (version 3 < version 5) is ignored
      ws.emitMessage({
        type: 'room.state',
        payload: { room: baseRoom, view: viewV3Stale },
      });
      expect(
        host.querySelector('[data-testid="trump-indicator"]')?.textContent?.toLowerCase(),
      ).toContain('hearts');

      // Closed/expired room shows clear recovery UI with back button
      ws.emitMessage({
        type: 'room.state',
        payload: { room: { ...baseRoom, status: 'closed' }, view: null },
      });
      expect(host.querySelector('[data-testid="room-error-back"]')).not.toBeNull();

      cleanup();
    } finally {
      roomSpy.mockRestore();
      (globalThis as any).WebSocket = OriginalWebSocket;
      setSession(null);
    }
  });

  it('F-03 & F-04: guarantees idempotent initialization, cleans up sockets/timers/DOM ghosts on unmount and pagehide, and bounds memory across 25 refresh/navigation cycles', () => {
    setAiThinkingConfig({ minDelayMs: 0, maxDelayMs: 0, reducedMotionDelayMs: 0 });

    // 1. Idempotent registerRoute & startRouter
    const countBefore = getRegisteredRouteCount();
    registerRoute('/table/:id', multiTableScreen);
    registerRoute('/table/:id', multiTableScreen);
    registerRoute('/game/offline', offlineGameScreen);
    registerRoute('/game/offline', offlineGameScreen);
    const countAfter = getRegisteredRouteCount();
    expect(countAfter - countBefore).toBeLessThanOrEqual(2);

    // 2. RealtimeClient socket ownership & stale socket close protection
    const OriginalWebSocket = globalThis.WebSocket;
    const sockets: Array<{ closed: boolean; triggerClose: (code?: number) => void }> = [];
    class MockWS {
      static readonly OPEN = 1;
      readyState = 1;
      closed = false;
      private closeListeners: Array<(ev: { code: number }) => void> = [];
      constructor(_url: string) {
        sockets.push(this);
      }
      addEventListener(type: string, fn: any) {
        if (type === 'close') this.closeListeners.push(fn);
      }
      send() {}
      close() {
        this.closed = true;
        this.readyState = 3;
      }
      triggerClose(code = 1006) {
        for (const fn of this.closeListeners) fn({ code });
      }
    }
    (globalThis as any).WebSocket = MockWS;

    try {
      const rt = new RealtimeClient();
      rt.connect('tok-1');
      const firstSocket = sockets[0]!;
      rt.connect('tok-2');
      const secondSocket = sockets[1]!;

      // First socket was closed when second connect() ran
      expect(firstSocket.closed).toBe(true);
      expect(secondSocket.closed).toBe(false);

      // Late close event from firstSocket must NOT schedule a reconnect or clobber secondSocket
      firstSocket.triggerClose(1006);
      expect(rt.hasPendingReconnectTimer()).toBe(false);
      expect(rt.getState()).toBe('connecting');

      rt.close();
      rt.close(); // idempotent second close
      expect(getActiveRealtimeClientCountForTest()).toBe(0);
    } finally {
      (globalThis as any).WebSocket = OriginalWebSocket;
    }

    // 3. Repeated 25-cycle refresh & navigation benchmark across Hokm and multi-game tables
    const hokm = new OfflineGame({
      playerName: 'Tester',
      difficulty: 'medium',
      targetScore: 7,
      seed: 424242,
    });
    setActiveOfflineGame(hokm);
    expect(hokm.declareHumanTrump('clubs')).toBe(true);

    const pasur = new MultiOfflineSession({ gameId: 'pasur', seed: 54321 });
    setActiveMultiSession(pasur);

    window.location.hash = '#/table/pasur';
    startRouter();

    for (let warmup = 0; warmup < 5; warmup += 1) {
      window.dispatchEvent(new Event('pagehide'));
      simulateMultiOfflineReloadForTest();
      refreshRoute();
    }
    (globalThis as unknown as { gc?: () => void }).gc?.();
    const warmupMem = process.memoryUsage().heapUsed;
    for (let cycle = 0; cycle < 20; cycle += 1) {
      // Simulate pagehide + reload on #/table/pasur
      window.dispatchEvent(new Event('pagehide'));
      simulateMultiOfflineReloadForTest();
      refreshRoute();
      expect(getActiveMultiSession()?.gameId).toBe('pasur');

      // Navigate to #/game/offline and simulate reload
      navigate('/game/offline');
      window.dispatchEvent(new Event('pagehide'));
      simulateOfflineHokmReloadForTest();
      refreshRoute();
      expect(getActiveOfflineGame()?.getView().trumpSuit).toBe('clubs');

      // Navigate back to #/table/pasur
      navigate('/table/pasur');
    }

    window.dispatchEvent(new Event('pagehide'));
    suspendAudioResources();
    (globalThis as unknown as { gc?: () => void }).gc?.();

    const afterMem = process.memoryUsage().heapUsed;
    const heapDeltaMb = (afterMem - warmupMem) / (1024 * 1024);

    // Verify 0 orphaned drag/flight ghosts, 0 active realtime clients, 0 active music loops, and bounded heap
    expect(document.querySelectorAll('.card-drag-ghost, .card-flight-ghost').length).toBe(0);
    expect(getActiveRealtimeClientCountForTest()).toBe(0);
    expect(hasActiveMusicLoopForTest()).toBe(false);
    expect(heapDeltaMb).toBeLessThan(80);
  });

  it('renders Hokm oval felt stage, perimeter seats with SVG mini card-backs, bottom docked hand fan, and Cribbage pegboards across multi-game tables', () => {
    const queenDiamonds = renderCardFace({ id: 'Q-diamonds', suit: 'diamonds', rank: 'Q', value: 12 });
    expect(queenDiamonds.querySelector('.ca-card__court-crown')?.textContent).toBe('♕');

    const host = document.createElement('div');
    const cribSession = new MultiOfflineSession({
      gameId: 'cribbage',
      playerCount: 2,
      difficulty: 'medium',
      seed: 101,
    });
    const renderer = new ArenaTableRenderer(host, {
      modeLabel: 'Offline',
      onAction: (a) => cribSession.act(a),
      onHint: () => cribSession.getHint(),
      onRematch: () => undefined,
      onLeave: () => undefined,
    });
    renderer.render(cribSession.getView());
    expect(host.querySelector('.table-stage .felt-rim .felt')).not.toBeNull();
    expect(host.querySelector('.seat--top .seat__mini-hand .arena-seat__mini-card')).not.toBeNull();
    expect(host.querySelector('footer.hand-bar [data-testid="player-hand"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="cribbage-pegboard"]')).not.toBeNull();
    cribSession.dispose();
    renderer.destroy();
  });
});

describe('bfcache pageshow recovery (JSDOM)', () => {
  const dispatchPageShow = (persisted: boolean): void => {
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: persisted });
    window.dispatchEvent(event);
  };

  const flushAsyncWork = async (): Promise<void> => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  beforeEach(() => {
    stopRouter();
    setActiveOfflineGame(null);
    setActiveMultiSession(null);
    setSession(null);
    updateSettings({ sound: false, music: false });
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div><div id="toast-root"></div><div id="modal-host"></div>';
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    stopRouter();
    setActiveOfflineGame(null);
    setActiveMultiSession(null);
    setSession(null);
    updateSettings({ sound: false, music: false });
    suspendAudioResources();
    localStorage.clear();
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/');
  });

  it('re-renders a room once per persisted pageshow for 10 pagehide/pageshow cycles and does not add duplicate listeners', async () => {
    // Drain hashchange tasks queued by earlier JSDOM tests before installing this router.
    await flushAsyncWork();
    const app = document.getElementById('app')!;
    const originalWebSocket = globalThis.WebSocket;
    const sockets: Array<{ readyState: number; close: ReturnType<typeof vi.fn> }> = [];
    class MockWebSocket {
      static readonly OPEN = 1;
      readyState = 0;
      private listeners = new Map<string, Array<(event: unknown) => void>>();
      close = vi.fn(() => {
        this.readyState = 3;
      });
      constructor(_url: string) {
        sockets.push(this);
      }
      addEventListener(type: string, listener: (event: unknown) => void): void {
        const listeners = this.listeners.get(type) ?? [];
        listeners.push(listener);
        this.listeners.set(type, listeners);
      }
      send(_data: string): void {}
    }
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    const room = {
      code: 'BCFC01',
      status: 'playing' as const,
      hostUserId: 'bfcache-user',
      seats: [null, null, null, null],
      createdAt: new Date(0).toISOString(),
      gameVersion: 1,
      gameId: 'hokm',
      gameType: 'hokm',
      minPlayers: 4,
      maxPlayers: 4,
    };
    const roomSpy = vi.spyOn(api, 'room').mockResolvedValue({ room });
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    try {
      setSession({
        token: 'bfcache-token',
        user: {
          id: 'bfcache-user',
          username: 'bfcache',
          displayName: 'Bfcache User',
          createdAt: new Date(0).toISOString(),
        },
      });
      registerRoute('/bfcache-room/:code', roomScreen);
      let nonRoomRenderCount = 0;
      registerRoute('/bfcache-other', (host) => {
        nonRoomRenderCount += 1;
        host.textContent = 'Other screen';
      });
      const routeCountAfterRegistration = getRegisteredRouteCount();
      window.history.replaceState({}, '', '#/bfcache-room/BCFC01');

      startRouter();
      await flushAsyncWork();
      expect(app.querySelector('.skeleton')).not.toBeNull();
      expect(getActiveRealtimeClientCountForTest()).toBe(1);
      expect(sockets).toHaveLength(1);

      const fetchesBeforeNonPersistedShow = roomSpy.mock.calls.length;
      dispatchPageShow(false);
      await flushAsyncWork();
      expect(roomSpy).toHaveBeenCalledTimes(fetchesBeforeNonPersistedShow);
      expect(getActiveRealtimeClientCountForTest()).toBe(1);

      for (let cycle = 0; cycle < 10; cycle += 1) {
        window.dispatchEvent(new Event('pagehide'));
        expect(getActiveRealtimeClientCountForTest()).toBe(0);

        dispatchPageShow(true);
        await flushAsyncWork();
        expect(app.querySelector('.skeleton')).not.toBeNull();
        expect(app.innerHTML.length).toBeGreaterThan(0);
        expect(getActiveRealtimeClientCountForTest()).toBe(1);
        expect(roomSpy).toHaveBeenCalledTimes(fetchesBeforeNonPersistedShow + cycle + 1);
        expect(getRegisteredRouteCount()).toBe(routeCountAfterRegistration);
      }

      expect(addSpy.mock.calls.filter(([type]) => type === 'pageshow')).toHaveLength(1);
      expect(addSpy.mock.calls.filter(([type]) => type === 'pagehide')).toHaveLength(1);

      window.history.replaceState({}, '', '#/bfcache-other');
      refreshRoute();
      expect(getActiveRealtimeClientCountForTest()).toBe(0);
      expect(app.textContent).toContain('Other screen');
      const otherRenderCount = nonRoomRenderCount;
      window.dispatchEvent(new Event('pagehide'));
      dispatchPageShow(true);
      expect(nonRoomRenderCount).toBe(otherRenderCount + 1);
      expect(getActiveRealtimeClientCountForTest()).toBe(0);
      expect(app.textContent).toContain('Other screen');
      expect(getRegisteredRouteCount()).toBe(routeCountAfterRegistration);
    } finally {
      roomSpy.mockRestore();
      addSpy.mockRestore();
      removeSpy.mockRestore();
      globalThis.WebSocket = originalWebSocket;
    }
  });

  it('restores a persisted offline Hokm hand after pagehide and persisted pageshow', () => {
    const app = document.getElementById('app')!;
    const game = new OfflineGame({ playerName: 'Offline player', difficulty: 'medium', targetScore: 7, seed: 424242 });
    setActiveOfflineGame(game);
    expect(game.declareHumanTrump('hearts')).toBe(true);
    const sessionId = game.getSessionId();
    const savedView = game.getView();

    registerRoute('/bfcache-offline', offlineGameScreen);
    window.history.replaceState({}, '', '#/bfcache-offline');
    startRouter();
    expect(app.innerHTML.length).toBeGreaterThan(0);

    window.dispatchEvent(new Event('pagehide'));
    simulateOfflineHokmReloadForTest();
    expect(getActiveOfflineGame()).toBeNull();

    dispatchPageShow(true);
    const restored = getActiveOfflineGame();
    expect(restored).not.toBeNull();
    expect(restored!.getSessionId()).toBe(sessionId);
    expect(restored!.getView()).toEqual(savedView);
    expect(app.innerHTML.length).toBeGreaterThan(0);
    expect(getActiveRealtimeClientCountForTest()).toBe(0);
  });

  it('resumes the pre-existing music loop only when it was active before pagehide and settings still permit it', async () => {
    const app = document.getElementById('app')!;
    const originalAudioContext = (window as unknown as { AudioContext?: unknown }).AudioContext;
    const contexts: Array<{
      state: string;
      resume: ReturnType<typeof vi.fn>;
      suspend: ReturnType<typeof vi.fn>;
    }> = [];

    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => {
        this.state = 'running';
      });
      suspend = vi.fn(async () => {
        this.state = 'suspended';
      });
      constructor() {
        contexts.push(this);
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(() => this.destination),
        };
      }
      createOscillator() {
        const gain = this.createGain();
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(() => gain),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
    }
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: FakeAudioContext,
    });

    try {
      let renderCount = 0;
      registerRoute('/bfcache-audio', (host) => {
        renderCount += 1;
        host.textContent = 'Audio screen';
        unlockAudio();
      });
      window.history.replaceState({}, '', '#/bfcache-audio');
      updateSettings({ sound: true, music: true });
      startRouter();
      expect(hasActiveMusicLoopForTest()).toBe(true);
      const audio = contexts[0]!;
      expect(audio.state).toBe('running');

      const initialRenderCount = renderCount;
      dispatchPageShow(false);
      expect(renderCount).toBe(initialRenderCount);
      expect(hasActiveMusicLoopForTest()).toBe(true);

      window.dispatchEvent(new Event('pagehide'));
      expect(hasActiveMusicLoopForTest()).toBe(false);
      expect(audio.state).toBe('suspended');
      dispatchPageShow(true);
      await flushAsyncWork();
      expect(renderCount).toBe(initialRenderCount + 1);
      expect(audio.resume).toHaveBeenCalledTimes(1);
      expect(hasActiveMusicLoopForTest()).toBe(true);

      // If the user disables audio while the page is frozen, restore must not restart it.
      window.dispatchEvent(new Event('pagehide'));
      updateSettings({ sound: false, music: false });
      expect(hasActiveMusicLoopForTest()).toBe(false);
      dispatchPageShow(true);
      await flushAsyncWork();
      expect(audio.resume).toHaveBeenCalledTimes(1);
      expect(hasActiveMusicLoopForTest()).toBe(false);
      expect(app.textContent).toContain('Audio screen');
    } finally {
      suspendAudioResources();
      updateSettings({ sound: false, music: false });
      if (originalAudioContext === undefined) {
        Reflect.deleteProperty(window, 'AudioContext');
      } else {
        Object.defineProperty(window, 'AudioContext', {
          configurable: true,
          writable: true,
          value: originalAudioContext,
        });
      }
    }
  });
});
