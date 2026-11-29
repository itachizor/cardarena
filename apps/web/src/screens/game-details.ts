import { tryGetGame } from '@cardarena/games';
import { navigate } from '../app/router.js';
import { GAME_BANNER_SVG } from '../components/game-tile.js';
import { backButton, pageHeader, shell } from '../components/shell.js';
import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang } from '../core/i18n.js';
import {
  getSettings,
  loadOfflineStats,
  updateSettings,
  type Difficulty,
} from '../core/settings.js';
import { playCue, unlockAudio } from '../core/sound.js';
import { MultiOfflineSession, setActiveMultiSession } from '../features/arena/offline-runner.js';
import { OfflineGame, setActiveOfflineGame } from '../features/offline/controller.js';

export function gameDetailsScreen(host: HTMLElement, ctx: { params: Record<string, string> }): void {
  const gameId = ctx.params.id ?? 'hokm';
  const def = tryGetGame(gameId);
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  if (!def) {
    host.replaceChildren(
      shell({
        content: h('div', { class: 'panel panel--pad stack' }, [
          h('h1', { class: 'screen-title', text: tr('Game not found', 'بازی یافت نشد') }),
          backButton(),
        ]),
        active: 'home',
      }),
    );
    return;
  }

  const meta = def.meta;
  const settings = getSettings();
  let difficulty: Difficulty = settings.difficulty;
  let playerCount = meta.maxPlayers;
  let drawCount: 1 | 3 = 1;
  let spiderSuitCount: 1 | 2 | 4 = 1;

  const stats = loadOfflineStats();
  const gameStats = stats.byGame?.[meta.id] ?? { matches: 0, wins: 0 };

  function startMatch(): void {
    unlockAudio();
    playCue('deal');
    updateSettings({ difficulty });
    if (meta.id === 'hokm') {
      setActiveMultiSession(null);
      const playerName = settings.playerName.trim() || tr('Player', 'بازیکن');
      const game = new OfflineGame({ playerName, difficulty, targetScore: 7 });
      setActiveOfflineGame(game);
      navigate('/game/offline');
      return;
    }
    setActiveOfflineGame(null);
    const session = new MultiOfflineSession({
      gameId: meta.id,
      playerCount,
      difficulty,
      options:
        meta.id === 'solitaire'
          ? { drawCount }
          : meta.id === 'spider-solitaire'
            ? { suitCount: spiderSuitCount }
            : undefined,
    });
    setActiveMultiSession(session);
    navigate(`/table/${meta.id}`);
  }

  function render(): void {
    const allowedCounts: number[] = [];
    for (let c = meta.minPlayers; c <= meta.maxPlayers; c += 1) {
      if (meta.id === 'pasur' && c === 3) continue;
      allowedCounts.push(c);
    }

    const rulesList = lang === 'fa' ? meta.rules.fa : meta.rules.en;

    const setupPanel = h('section', { class: 'panel panel--pad stack', attrs: { 'data-testid': 'game-setup-panel' } }, [
      h('div', {
        class: `game-tile__banner game-tile__banner--${meta.id}`,
        style: { borderRadius: 'var(--r-md)', height: '104px' },
        attrs: { 'aria-hidden': 'true' },
        html: `<div class="game-tile__art">${GAME_BANNER_SVG[meta.id] ?? ''}</div>`,
      }),
      h('h2', { class: 'section-title', text: tr('Configure & Launch Table', 'تنظیمات و شروع میز') }),
      allowedCounts.length > 1
        ? h('div', { class: 'field' }, [
            h('label', { text: tr('Players at table', 'تعداد بازیکنان') }),
            h(
              'div',
              { class: 'row', style: { gap: '8px' } },
              allowedCounts.map((count) =>
                h(
                  'button',
                  {
                    class: `btn btn--sm ${playerCount === count ? 'btn--primary' : 'btn--ghost'}`,
                    attrs: { type: 'button', 'data-testid': `player-count-${count}` },
                    on: {
                      click: () => {
                        playerCount = count;
                        render();
                      },
                    },
                  },
                  [tr(`${n(count)} players`, `${n(count)} نفر`)],
                ),
              ),
            ),
          ])
        : null,
      meta.maxPlayers > 1
        ? h('div', { class: 'field' }, [
            h('label', { text: tr('AI opponent strength', 'سطح هوش مصنوعی') }),
            h(
              'div',
              { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
              (['easy', 'medium', 'hard'] as Difficulty[]).map((level) =>
                h(
                  'button',
                  {
                    class: `btn btn--sm ${difficulty === level ? 'btn--primary' : 'btn--ghost'}`,
                    attrs: { type: 'button', 'data-testid': `setup-diff-${level}` },
                    on: {
                      click: () => {
                        difficulty = level;
                        render();
                      },
                    },
                  },
                  [
                    level === 'easy'
                      ? tr('Relaxed', 'آسان')
                      : level === 'medium'
                        ? tr('Balanced', 'متعادل')
                        : tr('Sharp', 'حرفه‌ای'),
                  ],
                ),
              ),
            ),
          ])
        : null,
      meta.id === 'solitaire'
        ? h('div', { class: 'field' }, [
            h('label', { text: tr('Stock draw mode', 'حالت ورق‌زدن دسته') }),
            h('div', { class: 'row', style: { gap: '8px' } }, [
              h(
                'button',
                {
                  class: `btn btn--sm ${drawCount === 1 ? 'btn--primary' : 'btn--ghost'}`,
                  attrs: { type: 'button', 'data-testid': 'solitaire-setup-draw-1' },
                  on: {
                    click: () => {
                      drawCount = 1;
                      render();
                    },
                  },
                },
                [tr('Draw 1 card', 'ورق ۱ کارتی')],
              ),
              h(
                'button',
                {
                  class: `btn btn--sm ${drawCount === 3 ? 'btn--primary' : 'btn--ghost'}`,
                  attrs: { type: 'button', 'data-testid': 'solitaire-setup-draw-3' },
                  on: {
                    click: () => {
                      drawCount = 3;
                      render();
                    },
                  },
                },
                [tr('Draw 3 cards', 'ورق ۳ کارتی')],
              ),
            ]),
          ])
        : null,
      meta.id === 'spider-solitaire'
        ? h('div', { class: 'field' }, [
            h('label', { text: tr('Spider Solitaire Suit Difficulty', 'درجه سختی (تعداد خال‌ها)') }),
            h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, [
              h(
                'button',
                {
                  class: `btn btn--sm ${spiderSuitCount === 1 ? 'btn--primary' : 'btn--ghost'}`,
                  attrs: { type: 'button', 'data-testid': 'spider-setup-suits-1' },
                  on: {
                    click: () => {
                      spiderSuitCount = 1;
                      render();
                    },
                  },
                },
                [tr('1 Suit (Beginner)', '۱ خال (مبتدی)')],
              ),
              h(
                'button',
                {
                  class: `btn btn--sm ${spiderSuitCount === 2 ? 'btn--primary' : 'btn--ghost'}`,
                  attrs: { type: 'button', 'data-testid': 'spider-setup-suits-2' },
                  on: {
                    click: () => {
                      spiderSuitCount = 2;
                      render();
                    },
                  },
                },
                [tr('2 Suits (Intermediate)', '۲ خال (متوسط)')],
              ),
              h(
                'button',
                {
                  class: `btn btn--sm ${spiderSuitCount === 4 ? 'btn--primary' : 'btn--ghost'}`,
                  attrs: { type: 'button', 'data-testid': 'spider-setup-suits-4' },
                  on: {
                    click: () => {
                      spiderSuitCount = 4;
                      render();
                    },
                  },
                },
                [tr('4 Suits (Expert)', '۴ خال (حرفه‌ای)')],
              ),
            ]),
          ])
        : null,
      h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '8px' } }, [
        h(
          'button',
          {
            class: 'btn btn--primary',
            attrs: { type: 'button', 'data-testid': 'launch-game-btn' },
            on: { click: () => startMatch() },
          },
          [icon('bot', 16), tr(`Start ${meta.name.en} table`, `شروع میز ${meta.name.fa}`)],
        ),
        meta.online
          ? h(
              'button',
              {
                class: 'btn btn--ghost',
                attrs: { type: 'button', 'data-testid': 'launch-online-room-btn' },
                on: { click: () => navigate(`/online?game=${meta.id}`) },
              },
              [icon('users', 16), tr('Host or join online room', 'ساخت یا ورود به اتاق آنلاین')],
            )
          : h('span', {
              class: 'badge',
              text: tr('Single-player offline game', 'بازی تک‌نفره آفلاین'),
            }),
      ]),
    ]);

    const rulesPanel = h('section', { class: 'panel panel--pad stack', attrs: { 'data-testid': 'game-rules-panel' } }, [
      h('h2', { class: 'section-title', text: tr('Rules & How to Win', 'قوانین و نحوه برد') }),
      h('p', { class: 'muted', text: lang === 'fa' ? meta.description.fa : meta.description.en }),
      h(
        'ul',
        { class: 'rules-list' },
        rulesList.map((item) => h('li', { text: item })),
      ),
      h('div', { class: 'stat-row' }, [
        h('div', { class: 'stat-tile' }, [
          h('div', { class: 'stat-tile__value', text: n(gameStats.matches) }),
          h('div', { class: 'stat-tile__label', text: tr('Matches played', 'بازی‌های انجام‌شده') }),
        ]),
        h('div', { class: 'stat-tile' }, [
          h('div', { class: 'stat-tile__value', text: n(gameStats.wins) }),
          h('div', { class: 'stat-tile__label', text: tr('Wins', 'بردها') }),
        ]),
      ]),
    ]);

    const content = h('div', { class: 'stack' }, [
      pageHeader(
        lang === 'fa' ? meta.name.fa : meta.name.en,
        lang === 'fa' ? meta.tagline.fa : meta.tagline.en,
        backButton(),
      ),
      h('div', { class: 'lobby-grid' }, [setupPanel, rulesPanel]),
    ]);

    host.replaceChildren(shell({ content, active: 'home' }));
  }

  render();
}
