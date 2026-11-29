import { h } from '../../../core/dom.js';
import { n } from '../../../core/format.js';
import { renderCardBack, renderCardFace } from '../shared/card-renderer.js';
import { tr } from '../shared/i18n.js';
import type { GameRendererContext } from '../shared/renderer-context.js';
import type { CanastaView } from '@cardarena/games';

export function renderCanasta(view: CanastaView, context: GameRendererContext): HTMLElement {
  const canDrawStock = view.legal.some((a) => a.type === 'drawStock');
  const takeDiscardAct = view.legal.find(
    (a) => a.type === 'drawDiscard' || a.type === 'takeDiscard',
  );
  const autoMelds = view.legal.filter((a) => a.type === 'meld');
  const layoffs = view.legal.filter((a) => a.type === 'layoff');
  const discards = view.legal.filter((a) => a.type === 'discard');

  const strip = h('div', { class: 'arena-strip', attrs: { 'data-testid': 'canasta-strip' } }, [
    h('span', {
      class: 'arena-pill',
      text: `${tr('Round', 'دور')} ${n(view.round)} · ${tr('Min Open Meld', 'حداقل مِلد شروع')}: ${n(view.minOpeningMeld)} ${tr('pts', 'امتیاز')}`,
    }),
    h('span', {
      class: 'arena-pill',
      text: view.pileFrozen
        ? tr('❄ Discard Pile FROZEN', '❄ دسته سوخته منجمد است')
        : tr('Discard Pile Unfrozen', 'دسته سوخته باز است'),
    }),
  ]);

  const pilesRow = h('div', { class: 'arena-piles', attrs: { 'data-drop-zone': 'table-center', 'data-testid': 'play-drop-zone' } }, [
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: `${tr('108 Stock', 'ذخیره')} (${n(view.stockCount)})` }),
      renderCardBack(
        String(view.stockCount),
        view.canAct && canDrawStock ? () => context.callbacks.onAction({ type: 'drawStock' }) : undefined,
      ),
      view.canAct && canDrawStock
        ? h(
            'button',
            {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': 'canasta-draw-stock' },
              on: { click: () => context.callbacks.onAction({ type: 'drawStock' }) },
            },
            [tr('Draw stock', 'کشیدن از ذخیره')],
          )
        : null,
    ]),
    h('div', { class: 'arena-pile' }, [
      h('span', { class: 'arena-pile__label', text: `${tr('Discard Pile', 'سوخته')} (${n(view.discardCount)})` }),
      view.discardTop
        ? renderCardFace(view.discardTop, {
            legal: Boolean(view.canAct && takeDiscardAct),
            onClick:
              view.canAct && takeDiscardAct
                ? () => context.callbacks.onAction(takeDiscardAct)
                : undefined,
          })
        : h('div', { class: 'arena-empty-slot', text: '—' }),
      view.canAct && takeDiscardAct
        ? h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'canasta-take-discard' },
              on: { click: () => context.callbacks.onAction(takeDiscardAct) },
            },
            [tr('Take pile & meld', 'برداشتن کل دسته و مِلد')],
          )
        : null,
    ]),
  ]);

  const meldsZone = h(
    'div',
    { class: 'arena-melds', attrs: { 'data-testid': 'canasta-melds' } },
    view.meldsBySide.map((sideMelds, sideIdx) => {
      const sideLabel = view.teamMode
        ? sideIdx === 0
          ? tr('Team A', 'تیم الف')
          : tr('Team B', 'تیم ب')
        : (view.seats[sideIdx]?.name ?? `P${sideIdx + 1}`);
      const sideRed3s = view.redThreesBySide[sideIdx] ?? [];
      return h('div', { class: 'arena-meld-group stack' }, [
        h('strong', {
          text: `${sideLabel}: ${n(sideMelds.length)} ${tr('melds', 'مِلد')} · ${n(sideRed3s.length)} ${tr('Red 3s', '۳ قرمز')}`,
        }),
        h(
          'div',
          { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
          sideMelds.map((m) =>
            h('span', {
              class: `badge ${m.isNaturalCanasta ? 'badge--ok' : m.isCanasta ? 'badge--online' : ''}`,
              text: `${m.rank}×${n(m.cards.length)}${m.isNaturalCanasta ? ' ★ Natural Canasta (+500)' : m.isCanasta ? ' ★ Mixed Canasta (+300)' : ''}`,
            }),
          ),
        ),
      ]);
    }),
  );

  const controls: HTMLElement[] = [];
  if (view.canAct && view.step === 'play') {
    for (const m of autoMelds.slice(0, 4)) {
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'canasta-meld-btn' },
            on: { click: () => context.callbacks.onAction(m) },
          },
          [tr(`Meld (${(m.cardIds as readonly string[]).join(', ')})`, `ثبت مِلد (${(m.cardIds as readonly string[]).join(', ')})`)],
        ),
      );
    }
    for (const l of layoffs.slice(0, 3)) {
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': 'canasta-layoff-btn' },
            on: { click: () => context.callbacks.onAction(l) },
          },
          [tr(`Add ${String(l.cardId)} to meld`, `افزودن ${String(l.cardId)} به مِلد`)],
        ),
      );
    }
    if (discards.length > 0) {
      const chosenDiscard =
        discards.find((d) => d.cardId === context.ui.selectedHandId) ?? discards[0]!;
      controls.push(
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'canasta-discard-btn' },
            on: { click: () => context.callbacks.onAction(chosenDiscard) },
          },
          [tr(`Discard ${String(chosenDiscard.cardId)}`, `سوزاندن ${String(chosenDiscard.cardId)}`)],
        ),
      );
    }
  }

  const discardIds = new Set(discards.map((d) => String(d.cardId)));
  const handBar = h(
    'div',
    { class: 'arena-hand', attrs: { 'data-testid': 'player-hand' } },
    view.hand.map((card) => {
      const canDiscard = view.canAct && view.step === 'play' && discardIds.has(card.id);
      return context.renderInteractiveHandCard(card, {
        legal: canDiscard,
        disabled: !view.canAct,
        badge: card.id.includes('_j') ? 'JOKER' : card.rank === '2' ? 'WILD' : undefined,
        onSelect: () => {
          context.ui.selectedHandId = card.id;
          context.render(view);
        },
        onPlay: () => {
          if (canDiscard) {
            context.callbacks.onAction({ type: 'discard', cardId: card.id });
          }
        },
      });
    }),
  );

  return h('div', { class: 'arena-board' }, [
    strip,
    pilesRow,
    meldsZone,
    h('div', { class: 'arena-controls' }, controls),
    handBar,
  ]);
}
