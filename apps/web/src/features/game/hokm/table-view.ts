import { preserveTableFocus } from '../shared/table-focus.js';
import { h, icon } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { CATALOGS, suitName, t, type StringKey } from '../../../core/i18n.js';
import { getSettings } from '../../../core/settings.js';
import { renderCard, suitBadge, SUIT_SYMBOLS } from '../../../components/card.js';
import { SUITS, type Card, type PlayerIndex, type PlayerView, type Suit } from '@cardarena/rules-engine';
import {
  CardFlightAnimator,
  DoubleTapTracker,
  attachCardDragAndTap,
} from '../shared/card-flight.js';

export interface SeatMeta {
  seat: PlayerIndex;
  name: string;
  isBot: boolean;
  isHost?: boolean;
  connected: boolean;
  ready?: boolean;
}

export interface TableMeta {
  source: 'offline' | 'online';
  connection: 'connected' | 'reconnecting' | 'offline';
  roomCode?: string;
  players: SeatMeta[];
  hostSeat?: PlayerIndex;
  pending?: boolean;
  /** Online room state, if applicable. */
  roomStatus?: 'waiting' | 'ready' | 'playing';
  canStartNextRound?: boolean;
  notice?: string | null;
  thinkingSeat?: PlayerIndex | null;
  thinkingDelayMs?: number | null;
}

export interface TableCallbacks {
  onPlayCard: (cardId: string) => void;
  onDeclareTrump: (suit: Suit) => void;
  onNextRound: () => void;
  onLeave: () => void;
  onRestart?: () => void;
  onToggleSound: () => void;
}

const REL_CLASS = ['bottom', 'left', 'top', 'right'] as const;
type RelClass = (typeof REL_CLASS)[number];

function relOf(seat: PlayerIndex, you: PlayerIndex): RelClass {
  return REL_CLASS[(seat - you + 4) % 4];
}

export class GameTableView {
  readonly el: HTMLElement;
  private view: PlayerView;
  private meta: TableMeta;
  private selected: string | null = null;
  private lastVersion = -1;
  private resizeObserver: ResizeObserver | null = null;
  private fitFrame: number | null = null;
  /** Deal animation runs once per round, not on every re-render. */
  private animatedRoundKey: string | null = null;
  private readonly tapTracker = new DoubleTapTracker();
  private readonly flight = new CardFlightAnimator();
  private readonly cardCleanups: Array<() => void> = [];
  private renderedTrickCardIds: Set<string> | null = null;
  private lastAnimatedCompletedTrickKey: string | null = null;
  private wasPending = false;
  private pendingCardId: string | null = null;

  constructor(view: PlayerView, meta: TableMeta, private readonly cb: TableCallbacks) {
    this.view = view;
    this.meta = meta;
    this.wasPending = Boolean(meta.pending);
    this.el = h('div', { class: 'game-screen', attrs: { 'data-testid': 'game-screen' } });
    this.render();
  }

  update(view: PlayerView, meta: TableMeta): void {
    const versionAdvanced = view.version !== this.lastVersion;

    this.view = view;
    this.meta = meta;
    this.wasPending = Boolean(meta.pending);

    if (versionAdvanced || !meta.pending) {
      this.tapTracker.clearCommitted();
      if (!meta.pending) {
        this.pendingCardId = null;
      }
      if (versionAdvanced) {
        this.tapTracker.setSelected(null);
      }
    }

    this.tapTracker.syncHand(view.hand.map((c) => c.id));
    this.selected = this.tapTracker.getSelected();
    this.render();
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.fitFrame !== null) {
      cancelAnimationFrame(this.fitFrame);
      this.fitFrame = null;
    }
    this.clearCardCleanups();
    this.flight.destroy();
    this.tapTracker.reset();
    this.renderedTrickCardIds?.clear();
    this.renderedTrickCardIds = null;
    this.el.replaceChildren();
    this.el.remove();
  }

  private clearCardCleanups(): void {
    for (const cleanup of this.cardCleanups.splice(0)) {
      cleanup();
    }
  }

  private render(): void {
    const { view } = this;
    const restoreFocus = preserveTableFocus(this.el);
    this.capturePreRenderFlightSources();
    this.clearCardCleanups();

    this.lastVersion = view.version;
    this.el.dataset.phase = view.phase;
    this.el.dataset.you = String(view.you);
    this.el.setAttribute('dir', document.documentElement.getAttribute('dir') ?? 'ltr');

    const header = this.renderHeader();
    const stage = this.renderStage();
    const hand = this.renderHand();

    this.el.replaceChildren(header, stage, hand);
    restoreFocus();
    this.layoutHand();
    this.runPostRenderFlights();
    this.attachObserver();
    if (this.fitFrame !== null) cancelAnimationFrame(this.fitFrame);
    this.fitFrame = requestAnimationFrame(() => {
      this.fitFrame = null;
      this.layoutHand();
    });
  }

  private capturePreRenderFlightSources(): void {
    if (this.renderedTrickCardIds === null) return;
    const activeTrick = this.getDisplayedTrickPlays();
    for (const play of activeTrick) {
      if (this.renderedTrickCardIds.has(play.card.id)) continue;
      if (this.flight.hasSourceRect(play.card.id)) continue;

      if (play.player === this.view.you) {
        const handCardEl =
          this.el.querySelector<HTMLElement>(`[data-testid="hand-card-${play.card.id}"] .card`) ??
          this.el.querySelector<HTMLElement>('[data-testid="seat-bottom"]');
        if (handCardEl) {
          this.flight.recordSourceRect(play.card.id, handCardEl.getBoundingClientRect());
        }
      } else {
        const rel = relOf(play.player, this.view.you);
        const seatEl =
          this.el.querySelector<HTMLElement>(`[data-testid="seat-${rel}"] .seat__mini-hand`) ??
          this.el.querySelector<HTMLElement>(`[data-testid="seat-${rel}"]`);
        if (seatEl) {
          this.flight.recordSourceRect(play.card.id, seatEl.getBoundingClientRect());
        }
      }
    }
  }

  private runPostRenderFlights(): void {
    const activeTrick = this.getDisplayedTrickPlays();
    if (this.renderedTrickCardIds === null) {
      this.renderedTrickCardIds = new Set(activeTrick.map((p) => p.card.id));
      return;
    }
    for (const play of activeTrick) {
      if (this.renderedTrickCardIds.has(play.card.id)) continue;
      const destEl = this.el.querySelector<HTMLElement>(`[data-testid="trick-card-${play.card.id}"]`);
      const rel = relOf(play.player, this.view.you);
      const fallbackSeatEl =
        this.el.querySelector<HTMLElement>(`[data-testid="seat-${rel}"] .seat__mini-hand`) ??
        this.el.querySelector<HTMLElement>(`[data-testid="seat-${rel}"]`);
      this.flight.flyToDestination(play.card.id, destEl, fallbackSeatEl);
    }
    this.renderedTrickCardIds = new Set(activeTrick.map((p) => p.card.id));
  }

  private getDisplayedTrickPlays() {
    const { view } = this;
    return view.trick.length > 0
      ? view.trick
      : view.lastTrick && view.phase !== 'awaitingTrump'
        ? view.lastTrick.plays
        : [];
  }

  /* ------------------------------------------------------------------ header */
  private renderHeader(): HTMLElement {
    const { view, meta } = this;
    const you = view.you;
    const usScore = view.scores[view.yourTeam];
    const themScore = view.scores[view.yourTeam === 0 ? 1 : 0];
    const trump = view.trumpSuit;

    const connectionBadge =
      meta.connection === 'connected'
        ? h('span', { class: 'badge badge--ok', attrs: { 'data-testid': 'connection-status' } }, [
            icon('wifi', 13),
            t('table.connection.live'),
          ])
        : meta.connection === 'reconnecting'
          ? h('span', { class: 'badge badge--warn', attrs: { 'data-testid': 'connection-status', role: 'alert' } }, [
              icon('wifi', 13),
              t('table.connection.reconnecting'),
            ])
          : h('span', { class: 'badge badge--info', attrs: { 'data-testid': 'connection-status' } }, [
              icon('offline', 13),
              t('table.offlineMode'),
            ]);

    const trumpChip = trump
      ? h('span', { class: 'trump-chip', attrs: { 'data-testid': 'trump-indicator' } }, [
          suitBadge(trump, 'sm'),
          `${t('table.trump')}: ${suitName(trump)}`,
        ])
      : h(
          'span',
          {
            class: `trump-chip${view.phase === 'awaitingTrump' ? ' trump-chip--pending' : ''}`,
            attrs: { 'data-testid': 'trump-indicator' },
          },
          [formatQuestionMark(), t('table.noTrump')],
        );

    const soundOn = getSettings().sound;
    const soundLabel = soundOn ? t('table.soundOn') : t('table.soundOff');

    return h('header', { class: 'game-header' }, [
      h(
        'button',
        {
          class: 'btn btn--ghost btn--sm',
          attrs: { type: 'button', 'data-testid': 'leave-match', 'aria-label': t('table.leave') },
          on: { click: () => this.cb.onLeave() },
        },
        [icon('back', 16), h('span', { class: 'hide-xs', text: t('table.leave') })],
      ),
      h('span', { class: 'round-chip', attrs: { 'data-testid': 'round-indicator' } }, [
        `${t('table.round')} `,
        h('b', { text: n(view.roundNumber) }),
        h('span', { class: 'round-chip__tricks' }, [
          h('span', { class: 'muted', text: ' · ' }),
          h('span', { text: `${n(view.completedTrickCount)}/${n(13)}` }),
        ]),
      ]),
      h('div', { class: 'game-header__spacer' }),
      h('div', { class: 'scoreboard', attrs: { 'data-testid': 'scoreboard', 'aria-label': t('table.score') } }, [
        h('span', { class: 'scoreboard__team scoreboard__team--us' }, [
          h('span', { text: t('table.us') }),
          h('span', { class: 'scoreboard__score', attrs: { 'data-testid': 'score-us' }, text: n(usScore) }),
        ]),
        h('span', { class: 'scoreboard__sep', text: '–' }),
        h('span', { class: 'scoreboard__team' }, [
          h('span', { text: t('table.them') }),
          h('span', { class: 'scoreboard__score', attrs: { 'data-testid': 'score-them' }, text: n(themScore) }),
        ]),
        h('span', { class: 'visually-hidden', text: `${n(view.tricksByTeam[you % 2])} ${t('table.tricks')}` }),
      ]),
      trumpChip,
      connectionBadge,
      h(
        'button',
        {
          class: 'btn btn--ghost btn--icon btn--sm',
          attrs: {
            type: 'button',
            'data-testid': 'toggle-sound',
            'aria-pressed': String(soundOn),
            'aria-label': soundLabel,
            title: soundLabel,
          },
          on: {
            click: () => {
              this.cb.onToggleSound();
              this.render();
            },
          },
        },
        [icon(soundOn ? 'sound' : 'mute', 16)],
      ),
    ]);
  }

  /* ------------------------------------------------------------------- stage */
  private renderStage(): HTMLElement {
    const { view } = this;
    const stage = h('section', { class: 'table-stage', attrs: { 'aria-label': t('app.name') } });

    const felt = h('div', { class: 'felt' });
    const rim = h('div', { class: 'felt-rim' }, [felt]);

    const center = h('div', {
      class: 'table-center',
      attrs: {
        'data-drop-zone': 'table-center',
        'data-testid': 'play-drop-zone',
      },
    });
    const trick = view.trick.length > 0 ? view.trick : view.lastTrick && view.phase !== 'awaitingTrump' ? view.lastTrick.plays : [];
    const isLast = view.trick.length === 0 && trick.length > 0;
    const winnerSeat = view.lastTrick?.winner ?? null;
    const winnerRel = winnerSeat !== null ? relOf(winnerSeat, view.you) : null;
    const completedTrickKey =
      isLast && view.lastTrick
        ? `${view.roundNumber}:${view.completedTrickCount}:${view.lastTrick.plays.map((p) => p.card.id).join(',')}`
        : null;
    const shouldAnimateCollect =
      completedTrickKey !== null && this.lastAnimatedCompletedTrickKey !== completedTrickKey;
    if (completedTrickKey !== null) {
      this.lastAnimatedCompletedTrickKey = completedTrickKey;
    }

    for (const play of trick) {
      const rel = relOf(play.player, view.you);
      const isWinnerCard = isLast && winnerSeat === play.player;
      const cardEl = renderCard(play.card, {
        size: 'md',
        from: rel,
        testId: `trick-card-${play.card.id}`,
      });
      if (isWinnerCard) cardEl.classList.add('card--won');
      const collectCls =
        isLast && winnerRel
          ? ` trick-slot--completed trick-slot--collect-${winnerRel}${shouldAnimateCollect ? ' trick-slot--collecting' : ''}`
          : '';
      center.appendChild(
        h(
          'div',
          {
            class: `trick-slot trick-slot--${rel}${collectCls}`,
            attrs: {
              'data-testid': `trick-slot-${rel}`,
              'data-played-by-seat': String(play.player),
              ...(isLast && winnerSeat !== null ? { 'data-winner-seat': String(winnerSeat) } : {}),
            },
          },
          [cardEl],
        ),
      );
    }

    if (isLast && winnerSeat !== null) {
      const winnerName = this.nameOf(winnerSeat);
      center.appendChild(
        h('div', {
          class: 'last-trick-label',
          attrs: {
            'data-testid': 'trick-winner',
            'data-winner-seat': String(winnerSeat),
            role: 'status',
          },
          text: t('table.trickWon', { name: winnerName }),
        }),
      );
    }

    const lang = getSettings().lang;
    const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
    const tricksWonBoard = h(
      'div',
      {
        class: 'tricks-won-board',
        attrs: { 'data-testid': 'tricks-won-board' },
      },
      [
        h('span', {
          class: 'tricks-won-board__team',
          attrs: { 'data-testid': 'team-tricks-won-0' },
          text: `${tr('Team A Tricks', 'دست‌های تیم الف')}: ${n(view.tricksByTeam[0])}`,
        }),
        h('span', { class: 'muted', text: '·' }),
        h('span', {
          class: 'tricks-won-board__team',
          attrs: { 'data-testid': 'team-tricks-won-1' },
          text: `${tr('Team B Tricks', 'دست‌های تیم ب')}: ${n(view.tricksByTeam[1])}`,
        }),
      ],
    );

    const seats = view.players.map((player) => this.renderSeat(player.seat));

    stage.append(
      rim,
      h('div', { class: 'table-watermark', attrs: { 'aria-hidden': 'true' }, text: 'CARD ARENA' }),
      tricksWonBoard,
      center,
      ...seats,
    );

    if (view.phase === 'awaitingTrump' && view.canDeclareTrump) {
      stage.appendChild(this.renderTrumpChooser());
    }

    if (view.phase === 'roundOver') {
      stage.appendChild(this.renderRoundOverlay());
    }

    if (view.phase === 'matchOver') {
      stage.appendChild(this.renderMatchOverlay());
    }

    return stage;
  }

  private nameOf(seat: PlayerIndex): string {
    const player = this.view.players.find((p) => p.seat === seat);
    if (!player) return '—';
    if (seat === this.view.you) return t('table.you');
    return player.name;
  }

  private renderSeat(seat: PlayerIndex): HTMLElement {
    const { view, meta } = this;
    const player = view.players.find((p) => p.seat === seat);
    const rel = relOf(seat, view.you);
    const isYou = seat === view.you;
    const isPartner = (seat + 4 - view.you) % 4 === 2;
    const isActive = view.turn === seat && (view.phase === 'playing' || view.phase === 'awaitingTrump');
    const isWinner = view.lastTrick?.winner === seat && view.trick.length === 0 && view.phase !== 'awaitingTrump';
    const seatMeta = meta.players.find((p) => p.seat === seat);
    const connected = seatMeta?.connected ?? true;
    const handCount = player?.handCount ?? 0;
    const name = player ? (isYou ? t('table.you') : player.name) : t('table.seat.empty');
    const initial = (player?.name ?? '?').trim().slice(0, 1).toUpperCase() || '?';

    const classes = [
      'seat',
      `seat--${rel}`,
      isYou ? 'seat--you' : '',
      isPartner ? 'seat--partner' : '',
      isActive ? 'seat--active' : '',
      isWinner ? 'seat--winner' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const avatar = h(
      'div',
      { class: `seat__avatar${isYou ? ' seat__avatar--you' : ''}`, attrs: { 'aria-hidden': 'true' } },
      isYou ? icon('user', 16) : h('span', { text: initial }),
    );
    if (view.hakem === seat) {
      avatar.appendChild(h('span', { class: 'seat__crown', html: iconMarkup('crown') }));
    }
    if (!connected) {
      avatar.style.opacity = '0.5';
    }

    let metaText: string;
    if (!connected && meta.source === 'online') metaText = t('table.seat.disconnected');
    else if (isActive) metaText = t('table.turn');
    else if (view.hakem === seat) metaText = t('table.hakem');
    else if (isPartner) metaText = t('table.partner');
    else if (seatMeta?.isBot) metaText = t('table.seat.bot');
    else metaText = t('table.cardsLeft', { count: n(handCount) });

    const isBotThinking = Boolean(
      seatMeta?.isBot &&
        (meta.thinkingSeat === seat || (isActive && meta.source === 'offline')),
    );
    const lang = getSettings().lang;
    const thinkingBadge = isBotThinking
      ? h(
          'span',
          {
            class: 'ai-thinking-badge',
            attrs: {
              'data-testid': 'ai-thinking-indicator',
              'data-thinking-seat': String(seat),
              role: 'status',
            },
          },
          [
            h('span', {
              text: lang === 'fa' ? 'در حال فکر…' : 'Thinking…',
            }),
            h('span', { class: 'ai-thinking-dots', attrs: { 'aria-hidden': 'true' } }, [
              h('span'),
              h('span'),
              h('span'),
            ]),
          ],
        )
      : null;

    const tricksWonCount = view.tricksByPlayer[seat] ?? 0;
    const tricksWonBadge = h(
      'span',
      {
        class: 'seat__tricks-won badge',
        attrs: {
          'data-testid': `seat-tricks-won-${seat}`,
          title: lang === 'fa' ? `دست‌های برده: ${n(tricksWonCount)}` : `Tricks won: ${n(tricksWonCount)}`,
        },
        text: `✦ ${n(tricksWonCount)}`,
      },
    );

    const countBadge =
      !isYou && handCount > 0
        ? h('span', {
            class: 'seat__count',
            attrs: { 'data-testid': `seat-count-${seat}`, 'aria-label': t('table.cardsLeft', { count: n(handCount) }) },
            text: n(handCount),
          })
        : null;

    const miniHand =
      !isYou && handCount > 0
        ? h(
            'div',
            { class: 'seat__mini-hand', attrs: { 'aria-hidden': 'true' } },
            Array.from({ length: Math.min(handCount, 7) }, () => renderCard({ id: 's_A', suit: 'spades', rank: 'A', value: 14 }, { faceDown: true, size: 'xs' })),
          )
        : null;

    return h('div', { class: classes, attrs: { 'data-testid': `seat-${rel}`, 'data-seat': String(seat) } }, [
      miniHand,
      h('div', { class: 'seat__plate' }, [
        avatar,
        h('div', { class: 'seat__info' }, [
          h('span', { class: 'seat__name', text: name }),
          h('span', { class: 'seat__meta' }, [
            isActive ? h('span', { class: 'seat__turn-dot', attrs: { 'aria-hidden': 'true' } }) : null,
            h('span', { text: metaText }),
          ]),
          thinkingBadge,
        ]),
        tricksWonBadge,
        countBadge,
      ]),
    ]);
  }

  /* -------------------------------------------------------------- trump UI */
  private renderTrumpChooser(): HTMLElement {
    const { view } = this;
    const counts = new Map<Suit, number>();
    for (const suit of SUITS) counts.set(suit, view.hand.filter((c) => c.suit === suit).length);
    const buttons = SUITS.map((suit) =>
      h(
        'button',
        {
          class: `trump-choice trump-choice--${suit}`,
          attrs: {
            type: 'button',
            'data-testid': `choose-trump-${suit}`,
            'aria-label': `${t('table.chooseTrump')}: ${suitName(suit)}`,
          },
          on: { click: () => this.cb.onDeclareTrump(suit) },
        },
        [
          h('span', { class: 'trump-choice__suit', text: SUIT_SYMBOLS[suit], attrs: { 'aria-hidden': 'true' } }),
          h('span', { text: suitName(suit) }),
          h('span', { class: 'trump-choice__count', text: t('table.cardsLeft', { count: n(counts.get(suit) ?? 0) }) }),
        ],
      ),
    );

    return h('div', { class: 'table-overlay', attrs: { 'data-testid': 'trump-chooser' } }, [
      h('div', { class: 'table-overlay__panel' }, [
        h('h2', { class: 'section-title', text: t('table.chooseTrump') }),
        h('p', {
          class: 'muted',
          // nameOf() maps the local seat to "You", which would read
          // "You, you are the hakem." Use the self-facing string instead.
          text: view.you === view.hakem ? t('table.chooseTrump.bodySelf') : t('table.chooseTrump.body', { name: this.nameOf(view.hakem) }),
        }),
        h('div', { class: 'trump-choices' }, buttons),
      ]),
    ]);
  }

  private renderRoundOverlay(): HTMLElement {
    const { view } = this;
    const last = view.roundHistory[view.roundHistory.length - 1];
    if (!last) return h('div');
    const teamName = last.winningTeam === 0 ? t('common.team.a') : t('common.team.b');
    const winningTricks = last.tricksByTeam[last.winningTeam];
    const isRoundOver = this.meta.source === 'offline' || this.meta.canStartNextRound !== false;
    return h('div', { class: 'table-overlay', attrs: { 'data-testid': 'round-overlay' } }, [
      h('div', { class: 'table-overlay__panel' }, [
        h('p', { class: 'eyebrow', text: t('table.roundEnd', { round: n(last.roundNumber) }) }),
        h('div', { class: 'round-summary__score', attrs: { 'data-testid': 'round-score' } }, [
          n(view.scores[0]),
          h('span', { class: 'muted', text: ' – ' }),
          n(view.scores[1]),
        ]),
        h('p', {
          class: 'muted',
          text: last.sweep
            ? t('table.sweep', { team: teamName })
            : t('table.roundEnd.body', { team: teamName, tricks: n(winningTricks), points: n(last.pointsAwarded) }),
        }),
        h('p', {
          class: 'muted small',
          text: `${t('table.tricks')}: ${n(last.tricksByTeam[0])} – ${n(last.tricksByTeam[1])}`,
        }),
        h('div', { class: 'row', style: { 'justify-content': 'center', 'margin-top': 'var(--sp-4)' } }, [
          h(
            'button',
            {
              class: 'btn btn--primary',
              attrs: { type: 'button', 'data-testid': 'next-round', disabled: !isRoundOver },
              on: { click: () => this.cb.onNextRound() },
            },
            [t('table.nextRound')],
          ),
        ]),
      ]),
    ]);
  }

  private renderMatchOverlay(): HTMLElement {
    const { view, meta } = this;
    const result = view.result;
    const won = result ? result.winnerTeam === view.yourTeam : false;
    return h('div', { class: 'table-overlay', attrs: { 'data-testid': 'match-overlay' } }, [
      h('div', { class: 'table-overlay__panel' }, [
        h('div', { class: 'action-card__icon', style: { margin: '0 auto var(--sp-2)' }, html: iconMarkup('trophy') }),
        h('h2', { class: 'section-title', text: won ? t('table.matchEnd.win') : t('table.matchEnd.lose') }),
        result
          ? h('div', { class: 'round-summary__score' }, [
              n(result.scores[0]),
              h('span', { class: 'muted', text: ' – ' }),
              n(result.scores[1]),
            ])
          : null,
        result
          ? h('p', {
              class: 'muted',
              text: t('table.matchEnd.body', {
                a: n(result.scores[0]),
                b: n(result.scores[1]),
                rounds: n(result.roundsPlayed),
              }),
            })
          : null,
        h('div', { class: 'row', style: { 'justify-content': 'center', 'margin-top': 'var(--sp-4)' } }, [
          meta.source === 'offline' && this.cb.onRestart
            ? h(
                'button',
                {
                  class: 'btn btn--primary',
                  attrs: { type: 'button', 'data-testid': 'play-again' },
                  on: { click: () => this.cb.onRestart?.() },
                },
                [t('table.matchEnd.again')],
              )
            : null,
          h(
            'button',
            {
              class: 'btn btn--ghost',
              attrs: { type: 'button', 'data-testid': 'back-home' },
              on: { click: () => this.cb.onLeave() },
            },
            [t('table.matchEnd.home')],
          ),
        ]),
      ]),
    ]);
  }

  /* -------------------------------------------------------------------- hand */
  private canPlayCardNow(cardId: string): boolean {
    const { view, meta } = this;
    if (meta.pending || this.pendingCardId !== null) return false;
    if (view.phase !== 'playing' || view.turn !== view.you) return false;
    return view.legalCardIds.includes(cardId);
  }

  private renderHand(): HTMLElement {
    const { view, meta } = this;
    const isYourTurn = view.turn === view.you && view.phase === 'playing';
    const legal = new Set(view.legalCardIds);
    const sorted = [...view.hand].sort((a, b) => {
      const order = SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
      return order !== 0 ? order : b.value - a.value;
    });

    const hint = this.renderHint(isYourTurn);

    const roundKey = `${view.roundNumber}:${view.trumpSuit ?? 'none'}`;
    const animate = this.animatedRoundKey !== roundKey;
    this.animatedRoundKey = roundKey;

    const cards = sorted.map((card, index) => {
      const canPlay = isYourTurn && legal.has(card.id) && !meta.pending && !this.pendingCardId;
      const isPendingCard = Boolean((meta.pending || this.pendingCardId) && this.pendingCardId === card.id);
      const cardEl = renderCard(card, {
        interactive: true,
        disabled: !canPlay,
        selected: this.selected === card.id,
        size: 'md',
      });
      if (isPendingCard) {
        cardEl.classList.add('card--pending');
        cardEl.setAttribute('data-pending', 'true');
      }

      cardEl.classList.add('sol-drag-source');
      attachCardDragAndTap({
        cardEl,
        cardId: card.id,
        canInteract: () => this.canPlayCardNow(card.id),
        canDrag: () => !this.meta.pending && this.pendingCardId === null,
        getDropZone: () => this.el.querySelector<HTMLElement>('[data-drop-zone="table-center"]'),
        onTapActivate: (source, sourceRect) => this.handleCardTap(card, source, sourceRect),
        onDragStart: () => {
          if (!this.canPlayCardNow(card.id)) return;
          this.tapTracker.setSelected(card.id);
          this.selected = card.id;
          this.updateSelectionDom();
        },
        onDragCommit: (releaseRect) => this.handleCardDragDrop(card, releaseRect),
        registerCleanup: (cleanup) => this.cardCleanups.push(cleanup),
      });

      return h(
        'div',
        {
          class: `hand__card-wrap${animate ? ' hand__deal' : ''}`,
          style: { '--i': String(index) },
          attrs: { 'data-testid': `hand-card-${card.id}` },
        },
        [cardEl],
      );
    });

    return h('footer', { class: 'hand-bar' }, [
      hint,
      h(
        'div',
        { class: 'hand', attrs: { 'data-testid': 'hand', 'aria-label': t('table.yourHand') } },
        cards.length > 0 ? cards : [h('div', { class: 'hand--empty', text: '' })],
      ),
    ]);
  }

  private updateSelectionDom(): void {
    const wraps = this.el.querySelectorAll<HTMLElement>('[data-testid^="hand-card-"]');
    for (const wrap of wraps) {
      const btn = wrap.querySelector<HTMLElement>('.card');
      if (!btn) continue;
      const cid = btn.getAttribute('data-card-id');
      const isSelected = Boolean(cid && cid === this.selected);
      btn.classList.toggle('card--selected', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      const isPending = Boolean(cid && cid === this.pendingCardId);
      btn.classList.toggle('card--pending', isPending);
      if (isPending) {
        btn.setAttribute('data-pending', 'true');
      } else {
        btn.removeAttribute('data-pending');
      }
      if (this.pendingCardId !== null) {
        btn.classList.add('card--blocked');
        btn.setAttribute('aria-disabled', 'true');
        btn.setAttribute('data-legal', 'false');
      }
    }

    const hintEl = this.el.querySelector<HTMLElement>('[data-testid="turn-hint"]');
    if (hintEl) {
      const isYourTurn = this.view.turn === this.view.you && this.view.phase === 'playing';
      const replacement = this.renderHint(isYourTurn);
      hintEl.replaceWith(replacement);
    }
  }

  private handleCardTap(card: Card, source: 'pointer' | 'click' | 'keyboard', sourceRect: DOMRect): void {
    const result = this.tapTracker.handleTap(card.id, {
      canPlay: this.canPlayCardNow(card.id),
      source,
    });
    this.selected = this.tapTracker.getSelected();

    if (result === 'selected' || result === 'rearmed') {
      this.updateSelectionDom();
      return;
    }

    if (result === 'played') {
      this.flight.recordSourceRect(card.id, sourceRect);
      if (this.meta.source === 'online') {
        this.pendingCardId = card.id;
      }
      this.updateSelectionDom();
      this.cb.onPlayCard(card.id);
    }
  }

  private handleCardDragDrop(card: Card, releaseRect: DOMRect): void {
    if (!this.canPlayCardNow(card.id)) return;
    if (!this.tapTracker.markPlayed(card.id)) return;
    this.selected = null;
    this.flight.recordSourceRect(card.id, releaseRect);
    if (this.meta.source === 'online') {
      this.pendingCardId = card.id;
    }
    this.updateSelectionDom();
    this.cb.onPlayCard(card.id);
  }

  private playSelectedCard(cardId: string): void {
    if (!this.canPlayCardNow(cardId)) return;
    if (!this.tapTracker.markPlayed(cardId)) return;
    const cardEl = this.el.querySelector<HTMLElement>(`[data-testid="hand-card-${cardId}"] .card`);
    if (cardEl) {
      this.flight.recordSourceRect(cardId, cardEl.getBoundingClientRect());
    }
    this.selected = null;
    if (this.meta.source === 'online') {
      this.pendingCardId = cardId;
    }
    this.updateSelectionDom();
    this.cb.onPlayCard(cardId);
  }

  private renderHint(isYourTurn: boolean): HTMLElement {
    const { view, meta } = this;
    let text = '';
    let extra = '';
    let cls = 'turn-hint';
    let selectedCard: Card | undefined;

    if (view.phase === 'awaitingTrump') {
      text = view.canDeclareTrump
        ? t('table.chooseTrump')
        : t('table.waiting', { name: this.nameOf(view.hakem) });
      cls += view.canDeclareTrump ? ' turn-hint--yours' : '';
    } else if (view.phase === 'playing') {
      if (isYourTurn) {
        text = t('table.yourTurn');
        cls += ' turn-hint--yours';
        if (view.ledSuit) {
          const canFollow = view.hand.some((c) => c.suit === view.ledSuit);
          extra = canFollow
            ? t('table.mustFollow', { suit: suitName(view.ledSuit) })
            : t('table.freePlay', { suit: suitName(view.ledSuit) });
        } else {
          extra = t('table.legalOnly');
        }
        if (this.selected) {
          const card = view.hand.find((c) => c.id === this.selected);
          if (card) {
            selectedCard = card;
            extra = `${card.rank} ${suitName(card.suit)} — ${t('table.selectAgain')}`;
          }
        }
      } else {
        text = t('table.waiting', { name: this.nameOf(view.turn ?? view.you) });
      }
    } else if (view.phase === 'roundOver') {
      text = t('table.roundEnd', { round: n(view.roundNumber) });
    } else {
      text = t('table.matchEnd.spectator');
    }

    if (meta.connection === 'reconnecting') {
      text = t('table.reconnecting');
      cls += ' turn-hint--warn';
    }
    if (meta.notice) {
      text =
        meta.notice in CATALOGS.en
          ? t(meta.notice as StringKey, {
              suit: view.ledSuit ? suitName(view.ledSuit) : '',
            })
          : meta.notice;
      cls += ' turn-hint--warn';
    }

    const canPlaySelected = Boolean(selectedCard && this.canPlayCardNow(selectedCard.id));

    return h('div', { class: cls, attrs: { 'aria-live': 'polite', tabindex: '-1', 'data-testid': 'turn-hint' } }, [
      h('span', { text }),
      extra ? h('span', { class: 'muted small', text: `· ${extra}` }) : null,
      canPlaySelected && selectedCard
        ? h('button', {
            class: 'btn btn--primary btn--sm',
            text: `${selectedCard.rank} ${suitName(selectedCard.suit)}`,
            attrs: { type: 'button', 'data-testid': 'play-selected-card-btn' },
            on: { click: () => this.playSelectedCard(selectedCard.id) },
          })
        : null,
    ]);
  }

  private attachObserver(): void {
    this.resizeObserver?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    const hand = this.el.querySelector<HTMLElement>('.hand');
    if (!hand) return;
    if (!this.resizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.layoutHand());
    }
    this.resizeObserver.observe(hand);
  }

  /** Prevents clipped cards on narrow screens by overlapping the fan. */
  private layoutHand(): void {
    const hand = this.el.querySelector<HTMLElement>('.hand');
    if (!hand) return;
    const wraps = hand.querySelectorAll<HTMLElement>('.hand__card-wrap');
    if (wraps.length <= 1) {
      hand.style.setProperty('--overlap', '0px');
      return;
    }
    const card = wraps[0].querySelector<HTMLElement>('.card');
    const cardWidth = card?.getBoundingClientRect().width ?? 74;
    const available = hand.clientWidth - 16;
    const needed = wraps.length * cardWidth;
    if (needed <= available) {
      hand.style.setProperty('--overlap', '0px');
      return;
    }
    const overlap = Math.min(cardWidth * 0.72, (needed - available) / (wraps.length - 1));
    hand.style.setProperty('--overlap', `${Math.round(overlap)}px`);
  }
}

function formatQuestionMark(): HTMLElement {
  return h('span', { attrs: { 'aria-hidden': 'true', style: 'font-size:1.1rem;line-height:1' }, text: '?' });
}

function iconMarkup(name: string): string {
  return (
    {
      crown: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18h18l-1.5-9-4.8 3.4L12 5l-2.7 7.4L4.5 9 3 18Z"/></svg>',
      trophy:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3M12 13v4M9 20h6"/></svg>',
    }[name] ?? ''
  );
}
