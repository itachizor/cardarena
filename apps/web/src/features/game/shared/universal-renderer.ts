import { bindBoardCardMoves } from './board-card-moves.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { getActiveLang, suitName } from '../../../core/i18n.js';
import { renderCardBack, renderCardFace } from './card-renderer.js';
import { loc, tr } from './i18n.js';
import type { GameRendererContext } from './renderer-context.js';
import { formatDigitsInText } from './text.js';
import { TRICK_TAKING_GAME_IDS } from './tricks.js';
import type { BaseView, Card, GameAction, Suit } from '@cardarena/games';
import { getGame, suitSymbol } from '@cardarena/games';

export function renderUniversalArenaSurface(view: BaseView, context: GameRendererContext): HTMLElement {
  const meta = getGame(view.gameId).meta;
  const extra = view as unknown as Record<string, unknown>;
  const pills: HTMLElement[] = [];

  if (meta.teamPlay && view.scores.length >= 2) {
    pills.push(
      h('span', {
        class: 'arena-pill',
        text: `${tr('Team A', 'تیم الف')}: ${n(view.scores[0] ?? 0)} · ${tr('Team B', 'تیم ب')}: ${n(view.scores[1] ?? 0)}`,
      }),
    );
  } else if (view.scores.length > 0) {
    pills.push(
      h('span', {
        class: 'arena-pill',
        text: view.scores
          .map((sc, idx) => `${view.seats[idx]?.name ?? `#${n(idx + 1)}`}: ${n(sc)}`)
          .join(' · '),
      }),
    );
  }

  if (typeof extra.round === 'number') {
    const totalRounds = typeof extra.totalRounds === 'number' ? `/${n(extra.totalRounds)}` : '';
    pills.push(h('span', { class: 'arena-pill', text: `${tr('Round', 'دور')} ${n(extra.round)}${totalRounds}` }));
  }

  if (typeof extra.trumpSuit === 'string') {
    const sym = suitSymbol(extra.trumpSuit as Suit);
    pills.push(h('span', { class: 'arena-pill', text: `${tr('Trump', 'حکم')}: ${sym}` }));
  } else if (typeof extra.activeSuit === 'string') {
    const sym = suitSymbol(extra.activeSuit as Suit);
    pills.push(h('span', { class: 'arena-pill', text: `${tr('Suit', 'خال فعال')}: ${sym}` }));
  }

  if (typeof extra.stockCount === 'number') {
    pills.push(h('span', { class: 'arena-pill', text: `${tr('Stock', 'دسته')}: ${n(extra.stockCount)}` }));
  } else if (typeof extra.talonCount === 'number') {
    pills.push(h('span', { class: 'arena-pill', text: `${tr('Talon', 'دسته')}: ${n(extra.talonCount)}` }));
  }

  if (typeof extra.runningCount === 'number') {
    pills.push(h('span', { class: 'arena-pill', text: `${tr('Count', 'شمارش')}: ${n(extra.runningCount)}/${n(31)}` }));
  }

  if (view.gameId === 'shelem' && view.phase === 'burying') {
    pills.push(h('span', { class: 'arena-pill', text: formatDigitsInText(loc(view.status)) }));
  }

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'arena-strip' } }, pills);

  // Non-card action controls (bid, declareTrump, pass, draw, take, knock, challenge, stand, hit, double, etc.)
  const actionButtons: HTMLElement[] = [];
  if (view.canAct) {
    for (const act of view.legal) {
      if (act.type === 'bid' || act.type === 'contractBid') {
        const bidVal = Number(act.bid ?? 0);
        const wager = typeof act.wager === 'string' ? ` (${act.wager})` : '';
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `bid-${bidVal}${act.wager ? `-${act.wager}` : ''}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Bid', 'پیشنهاد')} ${n(bidVal)}${wager}`],
          ),
        );
      } else if (act.type === 'declareTrump') {
        const s = act.suit as Suit;
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `declare-trump-${s}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${suitSymbol(s)} ${suitName(s, getActiveLang())}`],
          ),
        );
      } else if (act.type === 'pass') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'action-pass' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('Pass', 'پاس')],
          ),
        );
      } else if (act.type === 'take') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'action-take' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('Take cards', 'برداشتن کارت‌ها')],
          ),
        );
      } else if (act.type === 'draw' || act.type === 'drawStock') {
        const slotIdx = typeof act.slotIndex === 'number' ? act.slotIndex : null;
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: {
                type: 'button',
                'data-testid': slotIdx !== null ? `action-draw-${slotIdx}` : `action-${act.type}`,
              },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [
              slotIdx !== null
                ? `${tr('Draw card', 'کشیدن کارت')} #${n(slotIdx + 1)}`
                : tr('Draw from stock', 'کشیدن از دسته'),
            ],
          ),
        );
      } else if (act.type === 'drawDiscard') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'action-drawDiscard' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('Take discard', 'برداشتن از رو')],
          ),
        );
      } else if (act.type === 'knock') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `action-knock${act.cardId ? `-${act.cardId}` : ''}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [act.cardId ? `${tr('Knock', 'ناک')} (${String(act.cardId)})` : tr('Knock', 'ناک')],
          ),
        );
      } else if (act.type === 'challenge') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--danger btn--sm',
              attrs: { type: 'button', 'data-testid': 'action-challenge' },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [tr('Challenge! (Bluff)', 'اعتراض! (بلوف)')],
          ),
        );
      } else if (act.type === 'hit' || act.type === 'stand' || act.type === 'double' || act.type === 'recycle' || act.type === 'restart') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `action-${act.type}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [act.type.toUpperCase()],
          ),
        );
      } else if (act.type === 'marriage') {
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `action-marriage-${String(act.cardId)}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Declare Marriage', 'اعلام ازدواج (شاه و بی‌بی)')} (${String(act.cardId)})`],
          ),
        );
      } else if (act.type === 'pair') {
        const ids = (act.cardIds as readonly string[]) ?? [];
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `action-pair-${ids.join('-')}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Clear 13', 'حذف ۱۳')}: ${ids.join(' + ')}`],
          ),
        );
      } else if (act.type === 'swap') {
        const slot = Number(act.slotIndex ?? 0);
        actionButtons.push(
          h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': `action-swap-${slot}` },
              on: { click: () => context.callbacks.onAction(act) },
            },
            [`${tr('Swap slot', 'تعویض خانه')} #${n(slot + 1)}`],
          ),
        );
      }
    }
  }

  const usesCombinations = view.gameId === 'big-two' || view.gameId === 'president';
  const selected = context.ui.selectedHandIds;
  const cardsForAction = (action: GameAction): readonly string[] =>
    Array.isArray(action.cardIds) ? action.cardIds : typeof action.cardId === 'string' ? [action.cardId] : [];
  const combinations = usesCombinations
    ? view.legal.filter((action) => action.type === 'playCombo' || action.type === 'playCard')
    : [];
  const eligible = new Set(combinations.flatMap(cardsForAction));
  const selectedPlay = combinations.find((action) => {
    const ids = cardsForAction(action);
    return selected.size > 0 && ids.length === selected.size && ids.every((id) => selected.has(id));
  });
  if (usesCombinations && view.canAct) {
    actionButtons.unshift(h('button', {
      class: 'btn btn--primary btn--sm',
      attrs: { type: 'button', disabled: !selectedPlay, 'data-testid': 'play-combination-btn' },
      text: tr('Play selected cards', 'بازی با کارت‌های انتخاب‌شده'),
      on: { click: () => {
        if (!selectedPlay || context.callbacks.isPending?.()) return;
        selected.clear();
        context.callbacks.onAction(selectedPlay);
      } },
    }));
  }

  // Map each card in hand to its primary legal action (prefer playCard/play/discard over marriage/knock)
  const cardActionMap = new Map<string, GameAction>();
  for (const act of view.legal) {
    if (act.type === 'marriage' || act.type === 'knock') continue;
    if (typeof act.cardId === 'string' && !cardActionMap.has(act.cardId)) {
      cardActionMap.set(act.cardId, act);
    } else if (Array.isArray(act.cardIds) && act.cardIds.length > 0) {
      const firstId = String(act.cardIds[0]);
      if (!cardActionMap.has(firstId)) cardActionMap.set(firstId, act);
    }
  }
  for (const act of view.legal) {
    if (typeof act.cardId === 'string' && !cardActionMap.has(act.cardId)) {
      cardActionMap.set(act.cardId, act);
    }
  }

  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      if (usesCombinations) return renderCardFace(card, {
        legal: eligible.has(card.id),
        selected: selected.has(card.id),
        testId: `hand-card-${card.id}`,
        onClick: () => {
          if (selected.has(card.id)) selected.delete(card.id);
          else if (eligible.has(card.id)) selected.add(card.id);
          else return;
          context.render(view);
        },
      });
      const matchedAction = cardActionMap.get(card.id);
      const isLegal = Boolean(view.canAct && matchedAction);
      return context.renderInteractiveHandCard(card, {
        legal: isLegal,
        disabled: !isLegal,
        verb: matchedAction?.type === 'discard' || matchedAction?.type === 'buryCard' ? 'discard' : 'play',
        onPlay: () => {
          if (matchedAction) context.callbacks.onAction(matchedAction);
        },
      });
    }),
  );

  const playBtn = context.buildSelectedPlayButton();
  if (playBtn) {
    actionButtons.unshift(playBtn);
  }

  const actionBar =
    actionButtons.length > 0
      ? h('div', { class: 'arena-bid-bar', attrs: { 'data-testid': 'universal-action-bar' } }, [
          h('div', { class: 'arena-bid-bar__buttons' }, actionButtons),
        ])
      : null;

  // Center table area
  const centerChildren: HTMLElement[] = [];
  const stockOrTalon =
    typeof extra.stockCount === 'number'
      ? extra.stockCount
      : typeof extra.talonCount === 'number'
        ? extra.talonCount
        : null;
  if (stockOrTalon !== null && stockOrTalon > 0) {
    centerChildren.push(
      h('div', { class: 'arena-trick-play', attrs: { 'data-testid': 'table-stock-pile' } }, [
        renderCardBack(String(stockOrTalon)),
        h('span', { class: 'arena-trick-play__who', text: `${tr('Deck', 'دسته')} (${n(stockOrTalon)})` }),
      ]),
    );
  }

  const upcard = (extra.upcard ?? extra.trumpCard) as Card | undefined;
  if (upcard?.id) {
    centerChildren.push(
      h('div', { class: 'arena-trick-play', attrs: { 'data-testid': 'table-upcard' } }, [
        renderCardFace(upcard, { compact: true, badge: tr('Trump', 'حکم') }),
        h('span', { class: 'arena-trick-play__who', text: tr('Trump / Upcard', 'کارت رو / حکم') }),
      ]),
    );
  } else if (typeof extra.trumpSuit === 'string') {
    const ts = extra.trumpSuit as Suit;
    centerChildren.push(
      h('div', { class: 'arena-trick-play', attrs: { 'data-testid': 'table-trump-orb' } }, [
        h('div', {
          class: `arena-suit-ORB arena-suit-ORB--${ts}`,
          text: `${suitSymbol(ts)} ${suitName(ts, getActiveLang())}`,
        }),
        h('span', { class: 'arena-trick-play__who', text: tr('Trump Suit', 'خال حکم') }),
      ]),
    );
  }

  const lastCombo = extra.lastCombo as
    | { seat?: number; cards?: readonly Card[]; kind?: string }
    | null
    | undefined;
  if (lastCombo && Array.isArray(lastCombo.cards) && lastCombo.cards.length > 0) {
    for (const c of lastCombo.cards) {
      centerChildren.push(
        h('div', { class: 'arena-trick-play' }, [
          renderCardFace(c, { badge: lastCombo.kind, testId: `trick-card-${c.id}` }),
          h('span', {
            class: 'arena-trick-play__who',
            text:
              typeof lastCombo.seat === 'number'
                ? (view.seats[lastCombo.seat]?.name ?? '')
                : tr('Active Combo', 'ترکیب فعلی'),
          }),
        ]),
      );
    }
  }

  if (TRICK_TAKING_GAME_IDS.has(view.gameId)) {
    centerChildren.push(...context.renderTrickTakingElements(view));
  } else {
    const trick = extra.trick as readonly { seat: number; card: Card }[] | undefined;
    if (Array.isArray(trick) && trick.length > 0) {
      for (const play of trick) {
        centerChildren.push(
          h('div', { class: 'arena-trick-play' }, [
            renderCardFace(play.card, { testId: `trick-card-${play.card.id}` }),
            h('span', { class: 'arena-trick-play__who', text: view.seats[play.seat]?.name ?? '' }),
          ]),
        );
      }
    }
  }

  const discardTop = extra.discardTop as Card | null | undefined;
  if (discardTop?.id && !lastCombo?.cards?.some((card) => card.id === discardTop.id)) {
    centerChildren.push(
      h('div', { class: 'arena-trick-play', attrs: { 'data-testid': 'table-discard-top' } }, [
        renderCardFace(discardTop, { testId: `trick-card-${discardTop.id}` }),
        h('span', { class: 'arena-trick-play__who', text: tr('Top card', 'کارت رو') }),
      ]),
    );
  }

  const hasPlayedCardsOnMat =
    Boolean(lastCombo?.cards?.length) ||
    Boolean(discardTop?.id) ||
    (Array.isArray(extra.trick) && (extra.trick as unknown[]).length > 0) ||
    Boolean(extra.lastTrick);

  if (!hasPlayedCardsOnMat) {
    const slotSeats = view.seats.slice(0, 4);
    centerChildren.push(
      h('div', { class: 'arena-compass-empty', attrs: { 'aria-hidden': 'true' } }, [
        h(
          'div',
          { class: 'arena-compass-empty__slots' },
          slotSeats.map((s) =>
            h('div', { class: `arena-empty-slot${s.active ? ' arena-empty-slot--active' : ''}` }, [
              h('span', { text: s.name.slice(0, 8) }),
            ]),
          ),
        ),
        h('span', { class: 'arena-compass-empty__hint muted small', text: formatDigitsInText(loc(view.status)) }),
      ]),
    );
  }

  const centerMat = h(
    'div',
    {
      class: 'arena-trick-mat arena-generic-drop-zone',
      attrs: { 'data-testid': `${view.gameId}-center`, 'data-drop-zone': 'table-center' },
    },
    centerChildren,
  );

  const board = h('div', { class: 'arena-board' }, [strip, actionBar, centerMat, handBar]);
  if (usesCombinations) {
    const handCards = Array.from(handBar.querySelectorAll<HTMLElement>('[data-card-id]'));
    const selectedCards = handCards.filter((card) => selected.has(card.dataset.cardId ?? ''));
    const movesByCard = new Map(combinations.filter((action) => action.type === 'playCard')
      .map((action) => [action.cardId, action]));
    bindBoardCardMoves(board, context, handCards, function* (card) {
      const isSelectedCard = selected.has(card.dataset.cardId ?? '');
      const move = selected.size
        ? (isSelectedCard ? selectedPlay : undefined)
        : movesByCard.get(card.dataset.cardId);
      if (move) yield [centerMat, move] as const;
    }, () => selected.clear(), (card) => selectedPlay && selectedCards.includes(card) ? selectedCards : [card]);
  }
  return board;
}
