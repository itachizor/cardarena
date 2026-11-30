import { preserveTableFocus } from '../game/shared/table-focus.js';
/**
 * Shared arena table host: shell, seats, hand interactions, and card-flight state.
 *
 * Bespoke game surfaces live under `features/game/<id>/renderer.ts`; common and
 * generic surfaces live under `features/game/shared/`.
 *
 * Works identically for offline sessions (`MultiOfflineSession`) and online
 * multiplayer rooms (`onAction` dispatches `game.action` over the WebSocket).
 */
import { getGame, suitSymbol } from '@cardarena/games';
import type { BaseView, Card } from '@cardarena/games';
import { CARD_BACK_SVG } from '../../components/card.js';
import { h, icon } from '../../core/dom.js';
import { n } from '../../core/format.js';
import { getActiveLang, t } from '../../core/i18n.js';
import { openModal } from '../../core/modal.js';
import { getSettings, updateSettings } from '../../core/settings.js';
import { unlockAudio } from '../../core/sound.js';
import { toast } from '../../core/toast.js';
import { CardFlightAnimator, DoubleTapTracker, attachCardDragAndTap } from '../game/shared/card-flight.js';
import { loc, tr } from '../game/shared/i18n.js';
import { renderCardFace } from '../game/shared/card-renderer.js';
import { extractTrickWinsForView, TRICK_TAKING_GAME_IDS } from '../game/shared/tricks.js';
import { formatDigitsInText } from '../game/shared/text.js';
import { renderArenaGame } from '../game/shared/renderer-registry.js';
import type { ArenaTableCallbacks as ArenaTableCallbacksType, CardPlayHandler, GameRendererContext, RenderInteractiveHandCardOptions, TableUiMemory } from '../game/shared/renderer-context.js';

export { loc, tr } from '../game/shared/i18n.js';
export { renderCardBack, renderCardFace } from '../game/shared/card-renderer.js';
export { extractTrickWinsForView, TRICK_TAKING_GAME_IDS } from '../game/shared/tricks.js';
export type { CardRenderOptions } from '../game/shared/card-renderer.js';
export type { ArenaTableCallbacks } from '../game/shared/renderer-context.js';

interface CardFlightOrigin {
  readonly rect: DOMRect;
  readonly kind: 'stock' | 'seat' | 'other';
  readonly seat: number | null;
}

export class ArenaTableRenderer {
  private readonly ui: TableUiMemory = {
    selectedHandId: null,
    selectedHandIds: new Set(),
    selectedTableIds: new Set(),
    selectedTargetSeat: null,
    pendingWildCardId: null,
    solitaireSource: null,
    freecellSource: null,
    freecellHintVisible: false,
    spiderSource: null,
    lastRummyTap: null,
    selectedGolfSlot: 0,
  };
  private readonly tapTracker = new DoubleTapTracker();
  private readonly flight = new CardFlightAnimator();
  private readonly cardCleanups: Array<() => void> = [];
  private readonly cardPlayHandlers = new Map<string, CardPlayHandler>();
  private renderedCenterCards: Map<string, number> | null = null;
  private readonly preRenderCardRects = new Map<string, DOMRect>();
  private readonly preRenderSeatRects = new Map<number, DOMRect>();
  private readonly preRenderSeatHandRects = new Map<number, DOMRect>();
  private preRenderBacks: CardFlightOrigin[] = [];
  private preRenderDealRect: DOMRect | null = null;
  private hasRendered = false;
  private dealStartedAt: number | null = null;
  private dealTimer: number | null = null;
  private lastAnimatedTrickId: string | null = null;
  private lastVersion = -1;
  private resizeObserver: ResizeObserver | null = null;
  private fitFrame: number | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly callbacks: ArenaTableCallbacksType,
  ) {}

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.fitFrame !== null) {
      cancelAnimationFrame(this.fitFrame);
      this.fitFrame = null;
    }
    if (this.dealTimer !== null) {
      window.clearTimeout(this.dealTimer);
      this.dealTimer = null;
    }
    this.dealStartedAt = null;
    this.clearCardCleanups();
    this.cardPlayHandlers.clear();
    this.renderedCenterCards?.clear();
    this.renderedCenterCards = null;
    this.preRenderCardRects.clear();
    this.preRenderSeatRects.clear();
    this.preRenderSeatHandRects.clear();
    this.preRenderBacks = [];
    this.preRenderDealRect = null;
    this.ui.selectedHandId = null;
    this.ui.selectedHandIds.clear();
    this.ui.selectedTableIds.clear();
    this.flight.destroy();
    this.tapTracker.reset();
    this.host.replaceChildren();
  }

  private clearCardCleanups(): void {
    for (const cleanup of this.cardCleanups.splice(0)) {
      cleanup();
    }
  }

  private extractCenterCards(view: BaseView): Map<string, number> {
    const map = new Map<string, number>();
    const anyView = view as unknown as Record<string, unknown>;
    const trick = Array.isArray(anyView.trick)
      ? (anyView.trick as readonly { card?: Card; seat?: number }[])
      : [];
    for (const play of trick) {
      if (play?.card?.id) map.set(play.card.id, typeof play.seat === 'number' ? play.seat : -1);
    }
    // A completed trick is rendered in the centre until the next trick begins.
    if (trick.length === 0 && anyView.lastTrick && typeof anyView.lastTrick === 'object') {
      const last = anyView.lastTrick as { plays?: readonly { card?: Card; seat?: number }[] };
      for (const play of last.plays ?? []) {
        if (play?.card?.id) map.set(play.card.id, typeof play.seat === 'number' ? play.seat : -1);
      }
    }
    if (anyView.discardTop && typeof (anyView.discardTop as Card).id === 'string') {
      map.set((anyView.discardTop as Card).id, -1);
    }
    if (Array.isArray(anyView.table)) {
      for (const card of anyView.table as readonly Card[]) {
        if (card?.id) map.set(card.id, -1);
      }
    }
    return map;
  }

  private capturePreRenderFlights(): void {
    this.preRenderCardRects.clear();
    this.preRenderSeatRects.clear();
    this.preRenderSeatHandRects.clear();
    this.preRenderBacks = [];
    this.preRenderDealRect = null;

    for (const cardEl of this.host.querySelectorAll<HTMLElement>('[data-card-id]')) {
      const cardId = cardEl.getAttribute('data-card-id');
      if (!cardId || this.preRenderCardRects.has(cardId)) continue;
      this.preRenderCardRects.set(cardId, cardEl.getBoundingClientRect());
    }

    for (const seatEl of this.host.querySelectorAll<HTMLElement>('[data-testid^="seat-"][data-seat]')) {
      const seat = Number(seatEl.getAttribute('data-seat'));
      if (Number.isInteger(seat)) this.preRenderSeatRects.set(seat, seatEl.getBoundingClientRect());
      const fan = seatEl.querySelector<HTMLElement>('.seat__mini-hand');
      if (fan && Number.isInteger(seat)) this.preRenderSeatHandRects.set(seat, fan.getBoundingClientRect());
    }

    const seenSeatBacks = new Set<number>();
    for (const backEl of this.host.querySelectorAll<HTMLElement>('.ca-card--back, .card--back')) {
      const seatEl = backEl.closest<HTMLElement>('[data-testid^="seat-"][data-seat]');
      if (seatEl) {
        const seat = Number(seatEl.getAttribute('data-seat'));
        if (!Number.isInteger(seat) || seenSeatBacks.has(seat)) continue;
        seenSeatBacks.add(seat);
        const fan = seatEl.querySelector<HTMLElement>('.seat__mini-hand');
        this.preRenderBacks.push({
          rect: fan?.getBoundingClientRect() ?? backEl.getBoundingClientRect(),
          kind: 'seat',
          seat,
        });
        continue;
      }

      const stock = backEl.closest<HTMLElement>(
        '.sol-stock-waste, [data-testid*="stock"], [data-testid*="deck"], [data-testid*="talon"], .arena-pile, .arena-pool',
      );
      const cardRect = backEl.getBoundingClientRect();
      const stockRect = stock?.getBoundingClientRect();
      this.preRenderBacks.push({
        rect:
          cardRect.width > 0 && cardRect.height > 0
            ? cardRect
            : stockRect ?? cardRect,
        kind: stock ? 'stock' : 'other',
        seat: null,
      });
    }

    const stage = this.host.querySelector<HTMLElement>('.arena-table-stage');
    if (stage) {
      const rect = stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.preRenderDealRect = new DOMRect(
          rect.left + rect.width * 0.5 - 37,
          rect.top + rect.height * 0.2 - 53,
          74,
          106,
        );
      }
    }
  }

  private chooseFlightOrigin(destRect: DOMRect, seat: number | null): CardFlightOrigin | null {
    if (seat !== null && seat >= 0) {
      const rect = this.preRenderSeatHandRects.get(seat) ?? this.preRenderSeatRects.get(seat);
      if (rect && rect.width > 0 && rect.height > 0) return { rect, kind: 'seat', seat };
    }

    const distanceTo = (origin: CardFlightOrigin): number => {
      const dx = origin.rect.left + origin.rect.width / 2 - (destRect.left + destRect.width / 2);
      const dy = origin.rect.top + origin.rect.height / 2 - (destRect.top + destRect.height / 2);
      return Math.hypot(dx, dy);
    };
    const priorities: Record<CardFlightOrigin['kind'], number> = { stock: 0, seat: 1, other: 2 };
    const candidates = [...this.preRenderBacks].sort(
      (a, b) => priorities[a.kind] - priorities[b.kind] || distanceTo(a) - distanceTo(b),
    );
    const origin = candidates.find((candidate) => candidate.rect.width > 0 && candidate.rect.height > 0);
    if (origin) return origin;
    return this.preRenderDealRect
      ? { rect: this.preRenderDealRect, kind: 'other', seat: null }
      : null;
  }

  private runPostRenderFlights(view: BaseView, stateChanged: boolean): void {
    const nextCenter = this.extractCenterCards(view);
    if (this.renderedCenterCards === null) {
      this.renderedCenterCards = nextCenter;
      return;
    }
    this.renderedCenterCards = nextCenter;
    if (!stateChanged) return;

    let started = 0;
    let handFlights = 0;
    const seenCardIds = new Set<string>();
    for (const destEl of this.host.querySelectorAll<HTMLElement>('[data-card-id]')) {
      const cardId = destEl.getAttribute('data-card-id');
      if (!cardId || seenCardIds.has(cardId)) continue;
      seenCardIds.add(cardId);
      if (started >= 14) break;

      const wasVisible = this.preRenderCardRects.get(cardId);
      if (!this.flight.hasSourceRect(cardId) && wasVisible) {
        this.flight.recordSourceRect(cardId, wasVisible);
      }
      let flip = false;
      if (!this.flight.hasSourceRect(cardId)) {
        const origin = this.chooseFlightOrigin(destEl.getBoundingClientRect(), nextCenter.get(cardId) ?? null);
        if (origin) {
          this.flight.recordSourceRect(cardId, origin.rect);
          flip = true;
        }
      }
      if (!this.flight.hasSourceRect(cardId)) continue;

      const inHand = Boolean(destEl.closest('[data-testid="player-hand"], .arena-hand'));
      const delayMs = inHand ? Math.min(handFlights * 16, 128) : Math.min(started * 12, 96);
      const didStart = this.flight.flyToDestination(cardId, destEl, null, {
        durationMs: inHand ? 260 : 320,
        delayMs,
        flip,
      });
      if (didStart) {
        started += 1;
        if (inHand) handFlights += 1;
      }
    }
    // A rejected/offline action or an invisible card can leave a recorded source behind;
    // never let that stale rect animate a later, unrelated move.
    this.flight.clearSourceRect();
  }

  private renderInteractiveHandCard(
    card: Card,
    opts: RenderInteractiveHandCardOptions,
  ): HTMLElement {
    const pending = Boolean(this.callbacks.isPending?.());
    const canPlay = Boolean(opts.legal && !opts.disabled && !pending);
    if (canPlay) {
      this.cardPlayHandlers.set(card.id, {
        card,
        verb: opts.verb,
        onPlay: opts.onPlay,
      });
    }
    const isSelected = opts.selected ?? (this.tapTracker.getSelected() === card.id || this.ui.selectedHandId === card.id);
    const cardEl = renderCardFace(card, {
      selected: isSelected,
      legal: canPlay,
      unavailable: Boolean(opts.disabled || pending || !canPlay),
      badge: opts.badge,
      interactive: true,
      testId: `hand-card-${card.id}`,
    });

    if (!pending) cardEl.classList.add('sol-drag-source');
    attachCardDragAndTap({
      cardEl,
      cardId: card.id,
      canInteract: () => Boolean(opts.legal && !opts.disabled && !(this.callbacks.isPending?.())),
      canDrag: () => !this.callbacks.isPending?.(),
      getDropZone: opts.dropTarget ?? (() => this.host.querySelector<HTMLElement>('[data-drop-zone="table-center"]')),
      onTapActivate: (source, sourceRect) => {
        const result = this.tapTracker.handleTap(card.id, {
          canPlay: Boolean(opts.legal && !opts.disabled && !(this.callbacks.isPending?.())),
          source,
        });
        this.ui.selectedHandId = this.tapTracker.getSelected();
        if (result === 'selected' || result === 'rearmed') {
          if (opts.onSelect) {
            opts.onSelect();
          } else {
            this.updateHandSelectionDom();
          }
          return;
        }
        if (result === 'played') {
          this.flight.recordSourceRect(card.id, sourceRect);
          this.ui.selectedHandId = null;
          opts.onPlay();
        }
      },
      onDragStart: () => {
        if (!canPlay) return;
        this.tapTracker.setSelected(card.id);
        this.ui.selectedHandId = card.id;
        this.updateHandSelectionDom();
      },
      onDragCommit: (releaseRect) => {
        if (!this.tapTracker.markPlayed(card.id)) return;
        this.flight.recordSourceRect(card.id, releaseRect);
        this.ui.selectedHandId = null;
        opts.onPlay();
      },
      registerCleanup: (cleanup) => this.cardCleanups.push(cleanup),
    });

    return cardEl;
  }

  private buildSelectedPlayButton(defaultVerb: 'play' | 'discard' = 'play'): HTMLElement | null {
    if (this.cardPlayHandlers.size === 0) return null;
    const activeId =
      this.ui.selectedHandId && this.cardPlayHandlers.has(this.ui.selectedHandId)
        ? this.ui.selectedHandId
        : [...this.cardPlayHandlers.keys()][0]!;
    const entry = this.cardPlayHandlers.get(activeId)!;
    const verb = entry.verb ?? defaultVerb;
    const label =
      verb === 'discard'
        ? `${tr('Discard', 'رد کردن')} ${entry.card.rank}${suitSymbol(entry.card.suit)}`
        : `${tr('Play', 'بازی')} ${entry.card.rank}${suitSymbol(entry.card.suit)}`;

    return h(
      'button',
      {
        class: 'btn btn--primary btn--sm',
        attrs: {
          type: 'button',
          'data-testid': 'play-card-btn',
          'data-verb': verb,
          'data-selected-card-id': entry.card.id,
        },
        on: {
          click: () => {
            const currentId =
              this.tapTracker.getSelected() && this.cardPlayHandlers.has(this.tapTracker.getSelected()!)
                ? this.tapTracker.getSelected()!
                : this.ui.selectedHandId && this.cardPlayHandlers.has(this.ui.selectedHandId)
                  ? this.ui.selectedHandId
                  : [...this.cardPlayHandlers.keys()][0];
            if (!currentId) return;
            const handler = this.cardPlayHandlers.get(currentId);
            if (!handler) return;
            this.ui.selectedHandId = null;
            this.tapTracker.markPlayed(currentId);
            handler.onPlay();
          },
        },
      },
      [label],
    );
  }

  private updateHandSelectionDom(): void {
    const selected = this.tapTracker.getSelected() ?? this.ui.selectedHandId;
    const cards = this.host.querySelectorAll<HTMLElement>('[data-testid="player-hand"] [data-card-id]');
    for (const el of cards) {
      const cid = el.getAttribute('data-card-id');
      const isSel = Boolean(cid && cid === selected);
      el.classList.toggle('ca-card--selected', isSel);
      el.setAttribute('aria-pressed', String(isSel));
    }
    const playBtn = this.host.querySelector<HTMLButtonElement>('[data-testid="play-card-btn"]');
    if (playBtn && selected && this.cardPlayHandlers.has(selected)) {
      const entry = this.cardPlayHandlers.get(selected)!;
      const verb = entry.verb ?? (playBtn.getAttribute('data-verb') === 'discard' ? 'discard' : 'play');
      playBtn.setAttribute('data-selected-card-id', entry.card.id);
      playBtn.textContent =
        verb === 'discard'
          ? `${tr('Discard', 'رد کردن')} ${entry.card.rank}${suitSymbol(entry.card.suit)}`
          : `${tr('Play', 'بازی')} ${entry.card.rank}${suitSymbol(entry.card.suit)}`;
    }
  }

  private createGameRendererContext(): GameRendererContext {
    return {
      callbacks: this.callbacks,
      ui: this.ui,
      host: this.host,
      flight: this.flight,
      cardCleanups: this.cardCleanups,
      cardPlayHandlers: this.cardPlayHandlers,
      render: (view) => this.render(view),
      renderInteractiveHandCard: (card, options) => this.renderInteractiveHandCard(card, options),
      buildSelectedPlayButton: (defaultVerb) => this.buildSelectedPlayButton(defaultVerb),
      renderTricksWonBoard: (view) => this.renderTricksWonBoard(view),
      renderTrickTakingElements: (view) => this.renderTrickTakingElements(view),
    };
  }

  render(view: BaseView): void {
    const stateChanged = view.version !== this.lastVersion;
    const restoreFocus = preserveTableFocus(this.host);
    if (stateChanged) this.capturePreRenderFlights();
    this.clearCardCleanups();
    this.cardPlayHandlers.clear();

    if (stateChanged) {
      this.lastVersion = view.version;
      this.tapTracker.clearCommitted();
    } else if (!(this.callbacks.isPending?.())) {
      this.tapTracker.clearCommitted();
      this.flight.clearSourceRect();
    }
    this.tapTracker.syncHand(view.hand.map((c) => c.id));

    const meta = getGame(view.gameId).meta;
    const settings = getSettings();

    // Clean stale selections if the card left the player's hand.
    const handIds = new Set(view.hand.map((c) => c.id));
    if (this.ui.selectedHandId && !handIds.has(this.ui.selectedHandId)) {
      this.ui.selectedHandId = null;
      this.ui.selectedTableIds.clear();
    }
    for (const id of [...this.ui.selectedHandIds]) {
      if (!handIds.has(id)) this.ui.selectedHandIds.delete(id);
    }

    const connState = this.callbacks.connectionState?.() ?? null;
    const connBadge = connState
      ? h('span', {
          class: `badge ${connState === 'connected' ? 'badge--ok' : connState === 'offline' ? 'badge--danger' : 'badge--warn'}`,
          attrs: { 'data-testid': 'connection-status' },
          text:
            connState === 'connected'
              ? tr('Live', 'متصل')
              : connState === 'offline'
                ? tr('Disconnected', 'قطع ارتباط')
                : tr('Reconnecting…', 'در حال اتصال مجدد…'),
        })
      : null;

    const soundOn = settings.sound;
    const soundLabel = soundOn ? t('table.soundOn') : t('table.soundOff');

    const extraView = view as unknown as Record<string, unknown>;
    const roundNum = Number(extraView.round ?? extraView.dealNumber ?? extraView.handNumber ?? 1) || 1;
    const scoreboardEl =
      meta.teamPlay && view.scores.length >= 2
        ? h('div', { class: 'scoreboard', attrs: { 'data-testid': 'scoreboard', 'aria-label': t('table.score') } }, [
            h('span', { class: 'scoreboard__team scoreboard__team--us' }, [
              h('span', { text: tr('Team A', 'تیم الف') }),
              h('span', { class: 'scoreboard__score', text: n(view.scores[0] ?? 0) }),
            ]),
            h('span', { class: 'scoreboard__sep', text: '–' }),
            h('span', { class: 'scoreboard__team' }, [
              h('span', { text: tr('Team B', 'تیم ب') }),
              h('span', { class: 'scoreboard__score', text: n(view.scores[1] ?? 0) }),
            ]),
          ])
        : view.scores.length >= 2
          ? h('div', { class: 'scoreboard', attrs: { 'data-testid': 'scoreboard', 'aria-label': t('table.score') } }, [
              h('span', { class: 'scoreboard__team scoreboard__team--us' }, [
                h('span', { text: tr('You', 'شما') }),
                h('span', { class: 'scoreboard__score', text: n(view.scores[Math.max(0, view.you)] ?? 0) }),
              ]),
              h('span', { class: 'scoreboard__sep', text: '–' }),
              h('span', { class: 'scoreboard__team' }, [
                h('span', { text: view.seats.find((s) => s.seat !== view.you)?.name ?? tr('Rival', 'حریف') }),
                h('span', {
                  class: 'scoreboard__score',
                  text: n(view.scores[view.seats.find((s) => s.seat !== view.you)?.seat ?? 1] ?? 0),
                }),
              ]),
            ])
          : null;

    const hud = h('header', { class: 'game-header arena-hud', attrs: { 'data-testid': 'arena-hud' } }, [
      h(
        'button',
        {
          class: 'btn btn--ghost btn--sm',
          attrs: { type: 'button', 'data-testid': 'leave-match', 'aria-label': tr('Leave table', 'خروج از میز') },
          on: { click: () => this.callbacks.onLeave() },
        },
        [icon('back', 16), h('span', { class: 'hide-xs', text: tr('Leave table', 'خروج از میز') })],
      ),
      h('span', { class: 'round-chip arena-hud__title' }, [
        h('b', { text: loc(meta.name) }),
        h('span', { class: 'muted', text: ' · ' }),
        h('span', { class: 'arena-hud__mode', text: `${this.callbacks.modeLabel ?? tr('Offline', 'آفلاین')} · ${tr('R', 'دور')} ${n(roundNum)}` }),
      ]),
      h('div', { class: 'game-header__spacer' }),
      scoreboardEl,
      h('span', { class: 'trump-chip arena-hud__status', attrs: { 'data-testid': 'arena-status' } }, [
        h('span', { text: formatDigitsInText(loc(view.status)) }),
      ]),
      connBadge,
      h(
        'button',
        {
          class: 'btn btn--ghost btn--sm',
          attrs: { type: 'button', 'data-testid': 'rules-sheet-btn' },
          on: { click: () => this.openRulesSheet(view.gameId) },
        },
        [h('span', { text: tr('Rules', 'قوانین') })],
      ),
      h(
        'button',
        {
          class: 'btn btn--ghost btn--icon btn--sm',
          attrs: {
            type: 'button',
            'aria-pressed': String(soundOn),
            'aria-label': soundLabel,
            title: soundLabel,
            'data-testid': 'toggle-sound',
          },
          on: {
            click: () => {
              const next = !getSettings().sound;
              updateSettings({ sound: next });
              if (next) unlockAudio();
              toast(next ? t('table.soundOn') : t('table.soundOff'), 'info');
              this.render(view);
            },
          },
        },
        [icon(soundOn ? 'sound' : 'mute', 16)],
      ),
    ]);

    const isTrickTaking = TRICK_TAKING_GAME_IDS.has(view.gameId);
    const trickWins = isTrickTaking ? extractTrickWinsForView(view) : null;
    const explicitThinkingSeat = view.thinkingSeat;

    const seatCount = view.seats.length;
    const relPosForSeat = (seatIdx: number): string => {
      const rel = (seatIdx - Math.max(0, view.you) + seatCount) % Math.max(1, seatCount);
      if (seatCount <= 2) return rel === 0 ? 'bottom' : 'top';
      if (seatCount === 3) return rel === 0 ? 'bottom' : rel === 1 ? 'left' : 'right';
      if (seatCount === 4) return (['bottom', 'left', 'top', 'right'] as const)[rel] ?? 'top';
      if (seatCount === 5) return (['bottom', 'left', 'top-left', 'top-right', 'right'] as const)[rel] ?? 'top';
      return (['bottom', 'left', 'top-left', 'top', 'top-right', 'right'] as const)[rel] ?? 'top';
    };

    const seatNodes =
      seatCount > 1
        ? view.seats.map((seat) => {
            const isYou = seat.seat === view.you;
            const relPos = relPosForSeat(seat.seat);
            const isPartner = meta.teamPlay && seatCount === 4 && (seat.seat + 4 - view.you) % 4 === 2;
            const isBotThinking = Boolean(
              seat.isBot &&
                (explicitThinkingSeat === seat.seat ||
                  (explicitThinkingSeat === undefined && seat.active && view.phase !== 'matchOver')),
            );
            const seatTricks = trickWins ? (trickWins.bySeat[seat.seat] ?? 0) : null;

            const hideMiniHand = view.gameId === 'blackjack' || view.gameId === 'baccarat' || view.gameId === 'red-dog';
            const miniHand =
              !isYou && !hideMiniHand && seat.handCount > 0
                ? h(
                    'div',
                    { class: 'seat__mini-hand arena-seat__fan', attrs: { 'aria-hidden': 'true' } },
                    Array.from({ length: Math.min(7, seat.handCount) }, () =>
                      h('div', { class: 'card card--xs card--back arena-seat__mini-card' }, [
                        h('span', { class: 'card__back-pattern', html: CARD_BACK_SVG }),
                      ]),
                    ),
                  )
                : null;

            const rawLabel = seat.label ? formatDigitsInText(loc(seat.label)) : '';
            const cleanedLabel = isTrickTaking
              ? rawLabel
                  .replace(/\s*·\s*(?:Won|برد)\s*[\d۰-۹]+/gi, '')
                  .replace(/^(?:[\d۰-۹]+\s*(?:tricks|دست)|(?:Won|برد)\s*[\d۰-۹]+)$/i, '')
                  .trim()
              : rawLabel;

            const subText = seat.active
              ? cleanedLabel
                ? `${t('table.turn')} · ${cleanedLabel}`
                : t('table.turn')
              : cleanedLabel
                ? cleanedLabel
                : seat.isBot
                  ? t('table.seat.bot')
                  : `${n(seat.handCount)} ${tr('cards', 'کارت')}`;

            return h(
              'div',
              {
                class: [
                  'seat',
                  `seat--${relPos}`,
                  'arena-seat',
                  isYou ? 'seat--you arena-seat--you' : '',
                  isPartner ? 'seat--partner' : '',
                  seat.active ? 'seat--active arena-seat--active' : '',
                  isBotThinking ? 'arena-seat--thinking' : '',
                ]
                  .filter(Boolean)
                  .join(' '),
                attrs: {
                  'data-testid': `seat-${seat.seat}`,
                  'data-seat': String(seat.seat),
                  'data-rel': relPos,
                },
              },
              [
                miniHand,
                h('div', { class: 'seat__plate' }, [
                  h(
                    'div',
                    { class: `seat__avatar arena-seat__avatar${isYou ? ' seat__avatar--you arena-seat__avatar--you' : ''}` },
                    isYou ? [icon('user', 16)] : [seat.name.slice(0, 1).toUpperCase()],
                  ),
                  h('div', { class: 'seat__info arena-seat__meta' }, [
                    h('span', { class: 'seat__name arena-seat__name', text: isYou ? t('table.you') : seat.name }),
                    h('span', { class: 'seat__meta arena-seat__sub' }, [
                      seat.active ? h('span', { class: 'seat__turn-dot', attrs: { 'aria-hidden': 'true' } }) : null,
                      h('span', { text: subText }),
                    ]),
                    isBotThinking
                      ? h(
                          'span',
                          {
                            class: 'ai-thinking-badge',
                            attrs: {
                              'data-testid': 'ai-thinking-indicator',
                              'data-thinking-seat': String(seat.seat),
                              role: 'status',
                            },
                          },
                          [
                            h('span', { text: tr('Thinking…', 'در حال فکر…') }),
                            h('span', { class: 'ai-thinking-dots', attrs: { 'aria-hidden': 'true' } }, [
                              h('span'),
                              h('span'),
                              h('span'),
                            ]),
                          ],
                        )
                      : null,
                  ]),
                  seatTricks !== null
                    ? h('span', {
                        class: 'seat__tricks-won badge',
                        attrs: {
                          'data-testid': `seat-tricks-won-${seat.seat}`,
                          title: tr(`Tricks won: ${n(seatTricks)}`, `دست‌های برده: ${n(seatTricks)}`),
                        },
                        text: `✦ ${n(seatTricks)}`,
                      })
                    : null,
                  !isYou && seat.handCount > 0
                    ? h('span', {
                        class: 'seat__count arena-seat__count',
                        attrs: { 'aria-label': `${n(seat.handCount)} ${tr('cards', 'کارت')}` },
                        text: n(seat.handCount),
                      })
                    : null,
                ]),
              ],
            );
          })
        : [];

    const tricksBoard = isTrickTaking ? this.renderTricksWonBoard(view) : null;
    const surface = renderArenaGame(view, this.createGameRendererContext());
    const overlay = this.renderOverlayIfAny(view);

    // Dock informational .arena-strip pills at the top edge of the stage on multi-seat tables
    // so they never clutter the center of the green felt over the CARD ARENA watermark.
    const topStripCandidate =
      seatCount > 1 ? surface.querySelector<HTMLElement>(':scope > .arena-strip') : null;
    const dockedTopStrip =
      topStripCandidate && !topStripCandidate.querySelector('button') ? topStripCandidate : null;
    if (dockedTopStrip) {
      dockedTopStrip.classList.add('arena-strip--hud');
    }

    // Dock the player's hand and bottom action controls into Hokm's footer.hand-bar
    const handEl = surface.querySelector<HTMLElement>(':scope > [data-testid="player-hand"]');
    if (handEl) {
      handEl.classList.add('hand');
    }
    const controlBars = Array.from(
      surface.querySelectorAll<HTMLElement>(':scope > .arena-controls, :scope > .arena-bid-bar'),
    );

    const stage = h(
      'section',
      {
        class: `table-stage arena-table-stage${seatCount <= 1 ? ' arena-table-stage--solo' : ''}${isTrickTaking ? ' arena-table-stage--trick' : ''}`,
        attrs: { 'aria-label': loc(meta.name) },
      },
      [
        h('div', { class: 'felt-rim' }, [h('div', { class: 'felt' })]),
        h('div', { class: 'table-watermark', attrs: { 'aria-hidden': 'true' }, text: 'CARD ARENA' }),
        tricksBoard,
        dockedTopStrip,
        h('div', { class: 'arena-stage-center' }, [surface]),
        ...seatNodes,
        overlay,
      ],
    );

    const isCompactFooter = !handEl && controlBars.length === 0;
    const handFooter = h(
      'footer',
      {
        class: `hand-bar arena-board arena-hand-dock${isCompactFooter ? ' hand-bar--compact' : ''}`,
      },
      [
        h(
          'div',
          {
            class: `turn-hint${view.canAct ? ' turn-hint--yours' : ''}`,
            attrs: { 'aria-live': 'polite', tabindex: '-1', 'data-testid': 'turn-hint' },
          },
          [
            h('span', { text: formatDigitsInText(loc(view.status)) }),
            ...controlBars,
          ],
        ),
        handEl,
      ],
    );

    const screen = h(
      'div',
      {
        class: `game-screen arena-screen arena-screen--${view.gameId}`,
        attrs: { 'data-testid': 'game-screen', 'data-game-id': view.gameId },
      },
      [hud, stage, handFooter],
    );

    this.host.replaceChildren(screen);
    // Lay out the fan synchronously before measuring flight destinations; the RAF below
    // is still used to catch late font/viewport changes after the frame is painted.
    this.layoutHand();
    restoreFocus();
    this.runPostRenderFlights(view, stateChanged);
    if (!this.hasRendered) {
      this.hasRendered = true;
      this.dealStartedAt = performance.now();
      this.dealTimer = window.setTimeout(() => {
        this.dealTimer = null;
        this.dealStartedAt = null;
        this.host.querySelectorAll<HTMLElement>('.arena-hand--deal-in, .arena-board--deal-in').forEach((el) => {
          el.classList.remove('arena-hand--deal-in', 'arena-board--deal-in');
          el.style.removeProperty('--deal-elapsed');
        });
        this.host.querySelectorAll<HTMLElement>('[style*="--deal-index"]').forEach((el) => {
          el.style.removeProperty('--deal-index');
        });
      }, 950);
    }
    this.applyOpeningDealAnimation();
    this.attachHandObserver();
    if (this.fitFrame !== null) cancelAnimationFrame(this.fitFrame);
    this.fitFrame = requestAnimationFrame(() => {
      this.fitFrame = null;
      this.layoutHand();
    });
  }

  private applyOpeningDealAnimation(): void {
    if (this.dealStartedAt === null) return;
    const elapsed = Math.max(0, Math.min(949, performance.now() - this.dealStartedAt));
    const hand = this.host.querySelector<HTMLElement>('[data-testid="player-hand"]');
    if (hand) {
      hand.classList.add('arena-hand--deal-in');
      hand.style.setProperty('--deal-elapsed', `${elapsed.toFixed(0)}ms`);
      hand.querySelectorAll<HTMLElement>(':scope > .ca-card').forEach((cardEl, index) => {
        cardEl.style.setProperty('--deal-index', String(index));
      });
    }
    const solitaireBoard = this.host.querySelector<HTMLElement>('.arena-board--solitaire');
    if (solitaireBoard) {
      solitaireBoard.classList.add('arena-board--deal-in');
      solitaireBoard.style.setProperty('--deal-elapsed', `${elapsed.toFixed(0)}ms`);
      solitaireBoard.querySelectorAll<HTMLElement>('.sol-tableau .sol-col').forEach((column, index) => {
        column.style.setProperty('--deal-index', String(index));
      });
    }
  }

  private attachHandObserver(): void {
    this.resizeObserver?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    const hand = this.host.querySelector<HTMLElement>('[data-testid="player-hand"]');
    if (!hand) return;
    if (!this.resizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.layoutHand());
    }
    this.resizeObserver.observe(hand);
  }

  private layoutHand(): void {
    const hand = this.host.querySelector<HTMLElement>('[data-testid="player-hand"]');
    if (!hand) return;
    const cards = hand.querySelectorAll<HTMLElement>(':scope > .ca-card');
    if (cards.length <= 1) {
      hand.style.setProperty('--overlap', '0px');
      return;
    }
    const cardWidth = cards[0]?.getBoundingClientRect().width || 74;
    const available = (hand.clientWidth || 720) - 24;
    const needed = cards.length * cardWidth;
    if (needed <= available) {
      hand.style.setProperty('--overlap', '6px');
      return;
    }
    const overlap = Math.min(cardWidth * 0.72, (needed - available) / (cards.length - 1));
    hand.style.setProperty('--overlap', `${Math.round(overlap)}px`);
  }

  private renderTricksWonBoard(view: BaseView): HTMLElement {
    const wins = extractTrickWinsForView(view);
    const items: HTMLElement[] = [];
    if (wins.byTeam) {
      items.push(
        h('span', {
          class: 'tricks-won-board__team badge badge--ok',
          attrs: { 'data-testid': 'team-tricks-won-0' },
          text: `${tr('Team A Tricks', 'دست‌های تیم الف')}: ${n(wins.byTeam[0])}`,
        }),
        h('span', {
          class: 'tricks-won-board__team badge',
          attrs: { 'data-testid': 'team-tricks-won-1' },
          text: `${tr('Team B Tricks', 'دست‌های تیم ب')}: ${n(wins.byTeam[1])}`,
        }),
      );
    }
    for (let s = 0; s < view.seats.length; s += 1) {
      const seatName = view.seats[s]?.name ?? `P${s + 1}`;
      items.push(
        h('span', {
          class: 'tricks-won-board__player badge',
          attrs: { 'data-testid': `board-seat-tricks-${s}` },
          text: `${seatName}: ✦ ${n(wins.bySeat[s] ?? 0)}`,
        }),
      );
    }
    return h(
      'div',
      {
        class: 'tricks-won-board row',
        style: { gap: '8px', flexWrap: 'wrap', justifyContent: 'center' },
        attrs: { 'data-testid': 'tricks-won-board' },
      },
      items,
    );
  }

  private renderTrickTakingElements(view: BaseView): HTMLElement[] {
    const extra = view as unknown as Record<string, unknown>;
    const trick = (extra.trick as readonly { seat: number; card: Card }[] | undefined) ?? [];
    const lastTrick = extra.lastTrick as
      | { winner: number; plays?: readonly { seat: number; card: Card }[]; points?: number }
      | null
      | undefined;

    if (trick.length > 0) {
      const seatCount = Math.max(2, view.seats.length);
      return trick.map((play, idx) => {
        const rel = (play.seat - Math.max(0, view.you) + seatCount) % seatCount;
        const posClass =
          seatCount === 2
            ? rel === 0
              ? 'south'
              : 'north'
            : rel === 0
              ? 'south'
              : rel === 1
                ? 'west'
                : rel === 2
                  ? 'north'
                  : 'east';
        const slotPos =
          posClass === 'south'
            ? 'bottom'
            : posClass === 'west'
              ? 'left'
              : posClass === 'north'
                ? 'top'
                : 'right';
        return h(
          'div',
          {
            class: `trick-slot trick-slot--${slotPos} arena-trick-play arena-trick-play--${posClass}`,
            attrs: {
              'data-played-by-seat': String(play.seat),
            },
          },
          [
            renderCardFace(play.card, {
              badge: idx === 0 ? tr('Lead', 'شروع') : undefined,
              testId: `trick-card-${play.card.id}`,
            }),
            h('span', {
              class: 'arena-trick-play__who',
              text: view.seats[play.seat]?.name ?? `P${play.seat + 1}`,
            }),
          ],
        );
      });
    }

    if (lastTrick && typeof lastTrick.winner === 'number') {
      const plays = lastTrick.plays ?? [];
      const roundKey = String(extra.round ?? extra.dealNumber ?? 1);
      const trickKey = `${view.gameId}:${roundKey}:${lastTrick.winner}:${plays.map((p) => p.card.id).join(',')}`;
      const shouldAnimate = this.lastAnimatedTrickId !== trickKey;
      this.lastAnimatedTrickId = trickKey;
      const winnerName = view.seats[lastTrick.winner]?.name ?? `P${lastTrick.winner + 1}`;

      const cardsRow =
        plays.length > 0
          ? h(
              'div',
              { class: 'trick-collect-showcase__cards row', style: { gap: '10px', justifyContent: 'center', flexWrap: 'wrap' } },
              plays.map((play) => {
                const isWinnerCard = play.seat === lastTrick.winner;
                const cardEl = renderCardFace(play.card, {
                  compact: true,
                  badge: isWinnerCard ? '★' : undefined,
                  testId: `completed-trick-card-${play.card.id}`,
                });
                if (isWinnerCard) {
                  cardEl.classList.add('ca-card--winner-highlight');
                  cardEl.setAttribute('data-winning-card', 'true');
                  cardEl.setAttribute('data-winner-card', 'true');
                }
                return h(
                  'div',
                  {
                    class: `arena-trick-play${isWinnerCard ? ' arena-trick-play--winner' : ''}`,
                    attrs: {
                      'data-played-by-seat': String(play.seat),
                      ...(isWinnerCard ? { 'data-winner-seat': String(lastTrick.winner) } : {}),
                    },
                  },
                  [
                    cardEl,
                    h('span', {
                      class: 'arena-trick-play__who',
                      text: view.seats[play.seat]?.name ?? `P${play.seat + 1}`,
                    }),
                  ],
                );
              }),
            )
          : null;

      return [
        h(
          'div',
          {
            class: `trick-collect-showcase${shouldAnimate ? ' trick-collect-showcase--animate' : ''}`,
            attrs: {
              'data-testid': 'completed-trick-showcase',
              'data-trick-id': trickKey,
              'data-winner-seat': String(lastTrick.winner),
              'data-collect-to-seat': String(lastTrick.winner),
            },
          },
          [
            cardsRow,
            h('div', {
              class: 'last-trick-label badge badge--ok',
              attrs: {
                'data-testid': 'trick-winner',
                'data-winner-seat': String(lastTrick.winner),
                role: 'status',
              },
              text: tr(
                `Trick collected by ${winnerName}!`,
                `دست توسط ${winnerName} جمع شد!`,
              ),
            }),
          ],
        ),
      ];
    }

    return [];
  }

  private openRulesSheet(gameId: string): void {
    const meta = getGame(gameId).meta;
    const list = getActiveLang() === 'fa' ? meta.rules.fa : meta.rules.en;
    const body = h('div', { class: 'stack' }, [
      h('p', { class: 'muted', text: loc(meta.description) }),
      h(
        'ul',
        { class: 'rules-list' },
        list.map((line) => h('li', { text: line })),
      ),
    ]);
    openModal({ title: loc(meta.name), body });
  }

  /* ============================================================== OVERLAYS */

  private renderOverlayIfAny(view: BaseView): HTMLElement | null {
    if (
      view.phase === 'roundOver' ||
      view.phase === 'roundEnd' ||
      view.phase === 'dealOver'
    ) {
      const nextAction = view.legal.find((a) => a.type === 'nextRound' || a.type === 'nextDeal') ?? {
        type: view.phase === 'dealOver' ? 'nextDeal' : 'nextRound',
      };
      return h('div', { class: 'table-overlay', attrs: { 'data-testid': 'round-over-overlay' } }, [
        h('div', { class: 'table-overlay__panel stack' }, [
          h('p', { class: 'eyebrow', text: tr('ROUND SUMMARY', 'خلاصه دور') }),
          h('h2', { class: 'section-title', text: tr('Round complete', 'پایان دور') }),
          h('p', { class: 'muted', text: formatDigitsInText(loc(view.status)) }),
          h('div', { class: 'row', style: { justifyContent: 'center', marginTop: 'var(--sp-2)' } }, [
            h(
              'button',
              {
                class: 'btn btn--primary',
                attrs: { type: 'button', 'data-testid': 'next-round-btn' },
                on: { click: () => this.callbacks.onAction(nextAction) },
              },
              [tr('Continue to next round', 'ادامه به دور بعد')],
            ),
          ]),
        ]),
      ]);
    }

    if (view.phase === 'matchOver' && view.outcome) {
      const scorePills =
        view.outcome.scores.length > 0
          ? h(
              'div',
              { class: 'row', style: { justifyContent: 'center', gap: '6px', flexWrap: 'wrap' } },
              view.outcome.scores.map((sc, idx) => {
                const label = view.outcome!.byTeam
                  ? idx === 0
                    ? tr('Team A', 'تیم الف')
                    : tr('Team B', 'تیم ب')
                  : (view.seats[idx]?.name ?? `#${n(idx + 1)}`);
                return h('span', {
                  class: `badge ${view.outcome!.winners.includes(idx) ? 'badge--ok' : ''}`,
                  attrs: { 'data-testid': `match-score-pill-${idx}` },
                  text: `${label}: ${n(sc)}`,
                });
              }),
            )
          : null;

      return h('div', { class: 'table-overlay', attrs: { 'data-testid': 'match-over-overlay' } }, [
        h('div', { class: 'table-overlay__panel stack' }, [
          h('div', { class: 'action-card__icon', style: { margin: '0 auto' } }, [icon('trophy', 22)]),
          h('h2', { class: 'section-title', text: tr('Match complete', 'پایان مسابقه') }),
          h('p', { class: 'muted', text: formatDigitsInText(loc(view.outcome.summary)) }),
          scorePills,
          h('div', { class: 'row', style: { gap: '8px', justifyContent: 'center', flexWrap: 'wrap', marginTop: 'var(--sp-2)' } }, [
            this.callbacks.onRematch
              ? h(
                  'button',
                  {
                    class: 'btn btn--primary',
                    attrs: { type: 'button', 'data-testid': 'play-again-btn' },
                    on: { click: () => this.callbacks.onRematch!() },
                  },
                  [tr('Play again', 'بازی دوباره')],
                )
              : null,
            h(
              'button',
              {
                class: 'btn btn--ghost',
                attrs: { type: 'button', 'data-testid': 'back-to-collection-btn' },
                on: { click: () => this.callbacks.onLeave() },
              },
              [tr('Back to lobby', 'بازگشت به لابی')],
            ),
          ]),
        ]),
      ]);
    }

    return null;
  }
}
