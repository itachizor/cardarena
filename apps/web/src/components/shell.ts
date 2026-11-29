import { allMeta } from '@cardarena/games';
import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang, t } from '../core/i18n.js';
import { getSession, onSessionChange } from '../core/session.js';
import { navigate } from '../app/router.js';

export interface ShellOptions {
  content: HTMLElement;
  active?: 'home' | 'collection' | 'profile' | 'settings' | 'shop' | 'online' | 'admin';
  /** Optional actions rendered on the right of the top bar. */
  actions?: HTMLElement[];
}

export function brandMark(): HTMLElement {
  return h(
    'a',
    {
      class: 'topbar__brand',
      attrs: { href: '#/', 'aria-label': t('app.name') },
      on: {
        click: (event) => {
          event.preventDefault();
          navigate('/');
        },
      },
    },
    [
      h('span', {
        html: `<svg width="32" height="32" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="15" fill="#0f3a33" stroke="rgba(232,194,122,0.35)" stroke-width="2"/><rect x="12" y="14" width="28" height="38" rx="5" fill="#f7f1e3" stroke="#a87f2f" stroke-width="1.2" transform="rotate(-9 26 33)"/><rect x="23" y="10" width="28" height="38" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.6" transform="rotate(7 37 29)"/><text x="37" y="36" text-anchor="middle" font-family="Georgia, serif" font-size="21" fill="#bc2f28" transform="rotate(7 37 29)">♥</text></svg>`,
      }),
      h('span', { text: t('app.name') }),
    ],
  );
}

export function shell(options: ShellOptions): HTMLElement {
  const session = getSession();
  const lang = getActiveLang();
  const totalGamesCount = allMeta().length;
  const gamesLabel = lang === 'fa' ? `بازی‌ها (${n(totalGamesCount)})` : `Games (${n(totalGamesCount)})`;
  const gamesShortLabel = lang === 'fa' ? 'بازی‌ها' : 'Games';

  const navLink = (label: string, path: string, key: ShellOptions['active'], testId?: string) =>
    h(
      'a',
      {
        class: `btn btn--ghost btn--sm${options.active === key ? ' btn--active' : ''}`,
        attrs: {
          href: `#${path}`,
          ...(options.active === key ? { 'aria-current': 'page' } : {}),
          ...(testId ? { 'data-testid': testId } : {}),
        },
        on: {
          click: (event) => {
            event.preventDefault();
            navigate(path);
          },
        },
      },
      [label],
    );

  const account = session
    ? h('div', { class: 'row', style: { gap: 'var(--sp-2)' } }, [
        ...(session.user.role === 'admin' ? [navLink(t('nav.admin'), '/admin', 'admin', 'nav-admin')] : []),
        h(
          'a',
          {
            class: `btn btn--ghost btn--sm${options.active === 'profile' ? ' btn--active' : ''}`,
            attrs: { href: '#/profile', 'data-testid': 'nav-profile' },
            on: {
              click: (event) => {
                event.preventDefault();
                navigate('/profile');
              },
            },
          },
          [icon('user', 16), h('span', { class: 'hide-xs', text: session.user.displayName })],
        ),
      ])
    : h(
        'a',
        {
          class: 'btn btn--primary btn--sm',
          attrs: { href: '#/online', 'data-testid': 'nav-signin' },
          on: {
            click: (event) => {
              event.preventDefault();
              navigate('/online');
            },
          },
        },
        [t('nav.signin')],
      );

  const topbar = h('header', { class: 'topbar' }, [
    brandMark(),
    h('nav', { class: 'row topbar__nav', style: { gap: '4px' }, attrs: { 'aria-label': t('nav.primary') } }, [
      navLink(t('nav.home'), '/', 'home', 'nav-home'),
      navLink(gamesLabel, '/collection', 'collection', 'nav-collection'),
      navLink(t('common.online'), '/online', 'online', 'nav-online'),
      navLink(t('nav.shop'), '/shop', 'shop', 'nav-shop'),
      navLink(t('nav.settings'), '/settings', 'settings', 'nav-settings'),
    ]),
    h('div', { class: 'topbar__spacer' }),
    ...(options.actions ?? []),
    account,
  ]);

  // Phones get a 5-item bottom tab bar: Home, Games, Online, Shop, Settings.
  const tab = (label: string, path: string, iconName: string, key: ShellOptions['active'], testId?: string) =>
    h(
      'a',
      {
        class: `tabbar__item${options.active === key ? ' tabbar__item--active' : ''}`,
        attrs: {
          href: `#${path}`,
          'aria-current': options.active === key ? 'page' : 'false',
          ...(testId ? { 'data-testid': testId } : {}),
        },
        on: {
          click: (event) => {
            event.preventDefault();
            navigate(path);
          },
        },
      },
      [icon(iconName, 19), h('span', { text: label })],
    );

  const tabbar = h('nav', { class: 'tabbar', attrs: { 'aria-label': t('nav.primary') } }, [
    tab(t('nav.home'), '/', 'home', 'home', 'tab-home'),
    tab(gamesShortLabel, '/collection', 'grid', 'collection', 'tab-collection'),
    tab(t('common.online'), '/online', 'users', 'online', 'tab-online'),
    tab(t('nav.shop'), '/shop', 'shop', 'shop', 'tab-shop'),
    tab(t('nav.settings'), '/settings', 'settings', 'settings', 'tab-settings'),
  ]);

  const page = h('div', { class: 'page' }, [
    topbar,
    h('main', { class: 'page-inner', attrs: { id: 'main' } }, [options.content]),
    tabbar,
  ]);
  return page;
}

export function pageHeader(title: string, subtitle?: string, extra?: HTMLElement): HTMLElement {
  return h('div', { class: 'screen-head' }, [
    h('div', { class: 'screen-head__text' }, [
      h('h1', { class: 'screen-title', text: title }),
      subtitle ? h('p', { class: 'screen-sub', text: subtitle }) : null,
    ]),
    extra ?? null,
  ]);
}

export function backButton(label = t('nav.back')): HTMLElement {
  return h(
    'button',
    {
      class: 'btn btn--ghost btn--sm',
      attrs: { type: 'button', 'data-testid': 'back-btn' },
      on: { click: () => (history.length > 1 ? history.back() : navigate('/')) },
    },
    [icon('back', 16), h('span', { text: label })],
  );
}

/** Keeps the shell account area in sync after login/logout without a reload. */
export function subscribeShellUpdates(rerender: () => void): () => void {
  return onSessionChange(() => rerender());
}
