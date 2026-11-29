import { h } from '../core/dom.js';
import { getActiveLang, suitName, t } from '../core/i18n.js';
import { n } from '../core/format.js';
import type { Card, Suit } from '@cardarena/rules-engine';

export const SUIT_SYMBOLS: Record<Suit, string> = {
  spades: '\u2660',
  hearts: '\u2665',
  diamonds: '\u2666',
  clubs: '\u2663',
};

const SUIT_CLASS: Record<Suit, string> = {
  spades: 'spades',
  hearts: 'hearts',
  diamonds: 'diamonds',
  clubs: 'clubs',
};

const COURT_RANKS = new Set(['J', 'Q', 'K']);

export function cardLabel(card: Card, faceDown = false): string {
  if (faceDown) return getActiveLang() === 'fa' ? 'کارت به پشت' : 'Face-down card';
  return `${card.rank} ${suitName(card.suit, getActiveLang())}`;
}

export interface CardOptions {
  faceDown?: boolean;
  interactive?: boolean;
  disabled?: boolean;
  selected?: boolean;
  /** Visual size preset. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Animation origin for trick cards: bottom | left | top | right | none. */
  from?: 'bottom' | 'left' | 'top' | 'right' | 'none';
  index?: number;
  dimmed?: boolean;
  onClick?: () => void;
  testId?: string;
}

export function renderCard(card: Card, options: CardOptions = {}): HTMLElement {
  const {
    faceDown = false,
    interactive = false,
    disabled = false,
    selected = false,
    size = 'md',
    from = 'none',
    index,
    dimmed = false,
    onClick,
    testId,
  } = options;

  const isCourt = !faceDown && COURT_RANKS.has(card.rank);
  const isAce = !faceDown && card.rank === 'A';

  const classes = [
    'card',
    `card--${size}`,
    faceDown ? 'card--back' : `card--${SUIT_CLASS[card.suit]}`,
    isCourt ? 'card--court' : '',
    isAce ? 'card--ace' : '',
    interactive ? 'card--interactive' : '',
    disabled ? 'card--blocked' : '',
    selected ? 'card--selected' : '',
    dimmed ? 'card--dimmed' : '',
    from !== 'none' ? `card--enter-${from}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const style: Record<string, string> = {};
  if (index !== undefined) style['--i'] = String(index);

  const common = {
    class: classes,
    attrs: {
      'data-card-id': card.id,
      'data-testid': testId ?? `card-${card.id}`,
      'aria-label': cardLabel(card, faceDown),
    },
    style,
  };

  if (!interactive) {
    return h(
      'div',
      { ...common, attrs: { ...common.attrs, role: faceDown ? 'img' : 'group' } },
      faceDown ? backContent() : faceContent(card),
    );
  }

  return h(
    'button',
    {
      ...common,
      attrs: {
        ...common.attrs,
        type: 'button',
        'aria-pressed': selected ? 'true' : 'false',
        'aria-disabled': disabled ? 'true' : 'false',
        'data-legal': disabled ? 'false' : 'true',
        tabindex: disabled ? '-1' : '0',
      },
      on: onClick
        ? {
            click: (event) => {
              event.preventDefault();
              if (!disabled) onClick();
            },
          }
        : undefined,
    },
    faceContent(card),
  );
}

function faceContent(card: Card): HTMLElement[] {
  const symbol = SUIT_SYMBOLS[card.suit];
  const isCourt = COURT_RANKS.has(card.rank);
  const crown = card.rank === 'K' ? '♔' : card.rank === 'Q' ? '♕' : '♗';
  return [
    h(
      'span',
      { class: 'card__corner card__corner--tl', attrs: { 'aria-hidden': 'true' } },
      h('span', { class: 'card__rank', text: card.rank }),
      h('span', { class: 'card__suit', text: symbol }),
    ),
    h(
      'span',
      { class: 'card__pip', attrs: { 'aria-hidden': 'true' } },
      isCourt
        ? [
            h('span', { class: 'card__court-crown', text: crown }),
            h('span', { text: symbol }),
          ]
        : [symbol],
    ),
    h(
      'span',
      { class: 'card__corner card__corner--br', attrs: { 'aria-hidden': 'true' } },
      h('span', { class: 'card__rank', text: card.rank }),
      h('span', { class: 'card__suit', text: symbol }),
    ),
  ];
}

export const CARD_BACK_SVG = `<svg viewBox="0 0 40 60" preserveAspectRatio="none"><defs><pattern id="ca-back" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M4 0v8M0 4h8" stroke="currentColor" stroke-width=".65" opacity=".5"/><circle cx="4" cy="4" r="1.1" fill="currentColor" opacity=".45"/></pattern></defs><rect width="40" height="60" fill="url(#ca-back)"/><rect x="3.5" y="3.5" width="33" height="53" rx="3" fill="none" stroke="currentColor" stroke-width=".75" opacity=".6"/><ellipse cx="20" cy="30" rx="11" ry="15" fill="rgba(6,24,21,0.52)" stroke="currentColor" stroke-width=".9" opacity=".85"/><path d="M20 21l2.4 4.9 5.4.7-4 3.7 1 5.3-4.8-2.6-4.8 2.6 1-5.3-4-3.7 5.4-.7z" fill="currentColor" opacity=".88"/></svg>`;

function backContent(): HTMLElement[] {
  return [
    h('span', {
      class: 'card__back-pattern',
      attrs: { 'aria-hidden': 'true', 'data-testid': 'card-back' },
      html: CARD_BACK_SVG,
    }),
    h('span', { class: 'visually-hidden', text: 'Face-down card' }),
  ];
}

export function suitBadge(suit: Suit, size: 'sm' | 'md' | 'lg' = 'md'): HTMLElement {
  return h(
    'span',
    {
      class: `suit-badge suit-badge--${size} suit-badge--${SUIT_CLASS[suit]}`,
      attrs: { 'aria-label': suitName(suit, getActiveLang()), 'data-testid': `trump-${suit}` },
      text: SUIT_SYMBOLS[suit],
    },
  );
}

export function cardCountLabel(count: number): string {
  return t('table.cardsLeft', { count: n(count) });
}
