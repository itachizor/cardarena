import { h } from '../../../core/dom.js';
import { confirmModal } from '../../../core/modal.js';
import { tr } from './i18n.js';
import type { BaseView } from '@cardarena/games';
import type { GameRendererContext } from './renderer-context.js';

export function renderFinishDeal(view: BaseView, context: GameRendererContext): HTMLElement | null {
  if (!view.legal.some((action) => action.type === 'pass')) return null;
  return h('button', {
    class: 'btn btn--ghost btn--sm',
    attrs: { type: 'button', 'data-testid': 'finish-patience-deal' },
    text: tr('End deal', 'پایان دست'),
    on: {
      click: async () => {
        const confirmed = await confirmModal({
          title: tr('End this deal?', 'دست را تمام می‌کنی؟'),
          body: tr('This unsolved deal will be recorded as a loss.', 'این دست حل‌نشده به‌عنوان باخت ثبت می‌شود.'),
          confirmLabel: tr('End deal', 'پایان دست'),
          cancelLabel: tr('Keep playing', 'ادامهٔ بازی'),
          danger: true,
        });
        if (confirmed) context.callbacks.onAction({ type: 'pass' });
      },
    },
  });
}
