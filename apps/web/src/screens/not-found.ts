import { h } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { shell } from '../components/shell.js';
import { navigate } from '../app/router.js';

export function notFoundScreen(host: HTMLElement): void {
  const content = h('div', { class: 'narrow panel panel--pad stack', style: { 'text-align': 'center', 'margin-block': 'var(--sp-7)' } }, [
    h('p', { class: 'eyebrow', text: '404' }),
    h('h1', { class: 'screen-title', text: t('common.error') }),
    h('p', { class: 'muted', text: t('common.error.body') }),
    h('button', {
      class: 'btn btn--primary',
      attrs: { type: 'button' },
      on: { click: () => navigate('/') },
      text: t('nav.home'),
    }),
  ]);
  host.replaceChildren(shell({ content }));
}
