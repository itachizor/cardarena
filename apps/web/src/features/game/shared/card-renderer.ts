import { isRedCard, suitSymbol, type Card } from '@cardarena/games';
import { CARD_BACK_SVG } from '../../../components/card.js';
import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { getActiveLang, suitName } from '../../../core/i18n.js';
import { tr } from './i18n.js';

const COURT_RANKS = new Set(['J', 'Q', 'K']);
export interface CardRenderOptions {
  readonly selected?: boolean;
  readonly destination?: boolean;
  readonly legal?: boolean;
  readonly disabled?: boolean;
  readonly unavailable?: boolean;
  readonly compact?: boolean;
  readonly interactive?: boolean;
  readonly testId?: string;
  readonly badge?: string;
  readonly onClick?: () => void;
}
export function renderCardFace(card: Card, opts: CardRenderOptions = {}): HTMLElement {
  const red = isRedCard(card);
  const sym = suitSymbol(card.suit);
  const isButton = Boolean(opts.onClick || opts.interactive);
  const isCourt = COURT_RANKS.has(card.rank);
  const isAce = card.rank === 'A';
  const classes = [
    'ca-card',
    `ca-card--suit-${card.suit}`,
    red ? 'ca-card--red' : 'ca-card--black',
    isCourt ? 'ca-card--court' : '',
    isAce ? 'ca-card--ace' : '',
    opts.selected ? 'ca-card--selected' : '',
    opts.destination ? 'card-destination' : '',
    opts.legal ? 'ca-card--legal' : '',
    opts.disabled || opts.unavailable ? 'ca-card--disabled' : '',
    opts.compact ? 'ca-card--compact' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const lang = getActiveLang();
  const ariaLabel = `${card.rank} ${suitName(card.suit, lang)}`;

  return h(
    isButton ? 'button' : 'div',
    {
      class: classes,
      attrs: {
        ...(isButton ? { type: 'button', 'aria-pressed': String(Boolean(opts.selected)) } : {}),
        ...(opts.disabled && isButton ? { disabled: true } : {}),
        ...(opts.unavailable && isButton ? { 'aria-disabled': 'true', tabindex: '-1' } : {}),
        'data-card-id': card.id,
        'data-rank': card.rank,
        'data-suit': card.suit,
        'data-legal': String(Boolean(opts.legal && !opts.disabled)),
        ...(opts.testId ? { 'data-testid': opts.testId } : {}),
        'aria-label': ariaLabel,
      },
      on: opts.onClick ? { click: () => opts.onClick!() } : undefined,
    },
    [
      h('span', { class: 'ca-card__corner ca-card__corner--top', attrs: { 'aria-hidden': 'true' } }, [
        h('span', { class: 'ca-card__rank', text: card.rank }),
        h('span', { class: 'ca-card__suit', text: sym }),
      ]),
      h(
        'span',
        { class: 'ca-card__pip', attrs: { 'aria-hidden': 'true' } },
        isCourt
          ? [
              h('span', {
                class: 'ca-card__court-crown',
                text: card.rank === 'K' ? '♔' : card.rank === 'Q' ? '♕' : '♗',
              }),
              h('span', { text: sym }),
            ]
          : [sym],
      ),
      h('span', { class: 'ca-card__corner ca-card__corner--bottom', attrs: { 'aria-hidden': 'true' } }, [
        h('span', { class: 'ca-card__rank', text: card.rank }),
        h('span', { class: 'ca-card__suit', text: sym }),
      ]),
      opts.badge ? h('span', { class: 'ca-card__badge', text: opts.badge }) : null,
    ],
  );
}
export function renderCardBack(label?: string, onClick?: () => void): HTMLElement {
  const formattedLabel =
    label !== undefined && /^\d+$/.test(label) ? n(Number(label)) : label;
  return h(
    onClick ? 'button' : 'div',
    {
      class: `ca-card ca-card--back${onClick ? ' ca-card--clickable' : ''}`,
      attrs: onClick
        ? { type: 'button', 'aria-label': tr(`Draw from stock (${formattedLabel ?? ''})`, `کشیدن از دسته (${formattedLabel ?? ''})`) }
        : { role: 'img', 'aria-label': tr('Face-down card', 'کارت به پشت') },
      on: onClick ? { click: onClick } : undefined,
    },
    [
      h('div', { class: 'ca-card__back-pattern', attrs: { 'aria-hidden': 'true' } }, [
        h('span', { class: 'ca-card__back-svg', html: CARD_BACK_SVG }),
        formattedLabel ? h('span', { class: 'ca-card__back-count', text: formattedLabel }) : null,
      ]),
    ],
  );
}
