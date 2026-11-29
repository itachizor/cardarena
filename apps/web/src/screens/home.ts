import { allMeta, getPopularGameIds, popularMeta, tryGetGame, type GameMeta } from '@cardarena/games';
import { makeCard } from '@cardarena/rules-engine';
import { navigate } from '../app/router.js';
import { renderCard } from '../components/card.js';
import { quickLaunchOffline, renderGameTile, renderPopularGameCard } from '../components/game-tile.js';
import { shell } from '../components/shell.js';
import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang, t } from '../core/i18n.js';
import { getSession } from '../core/session.js';
import {
  getFavorites,
  getRecentGames,
  getSettings,
  hasSeenOnboarding,
  loadOfflineStats,
  markOnboardingSeen,
} from '../core/settings.js';

type CatalogFilter = 'all' | 'popular' | 'favorites' | 'online' | 'teams' | 'solo';

export function homeScreen(host: HTMLElement): void {
  let activeFilter: CatalogFilter = 'all';
  let searchQuery = '';

  function render(): void {
    const session = getSession();
    const stats = loadOfflineStats();
    const settings = getSettings();
    const lang = getActiveLang();
    const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
    const allGames = allMeta();
    const popularList = popularMeta();
    const totalCount = allGames.length;
    const onlineCount = allGames.filter((g) => g.online).length;

    const onboardingBanner = !hasSeenOnboarding()
      ? h('section', { class: 'onboarding-banner', attrs: { 'data-testid': 'onboarding-banner' } }, [
          h('div', { class: 'onboarding-banner__text' }, [
            h('span', { class: 'eyebrow', text: tr(`CARD ARENA 2.1 · ${n(totalCount)} COMPLETE GAMES`, `کارت‌آرِنا ۲.۱ · ${n(totalCount)} بازی کامل`) }),
            h('h2', {
              class: 'onboarding-banner__title',
              text: tr(
                `Welcome to the Grand Salon — ${totalCount} Classic Card Games, One Table`,
                `به تالار بزرگ خوش آمدید — ${n(totalCount)} بازی اصیل ورق در یک پلتفرم`,
              ),
            }),
            h('p', {
              class: 'muted small',
              text: tr(
                'Play Hokm, Pasur, Rummy, Spades, Hearts, Crazy Eights, Go Fish, Sevens, Solitaire Klondike, and Blackjack offline against smart AI or in private online rooms.',
                'حکم، پاسور (چهاربرگ)، رامی، پیک، دل، هشت دیوانه، گو فیش، هفت‌ها، سولیتیر و بلک‌جک را آفلاین با هوش مصنوعی یا در اتاق‌های آنلاین بازی کنید.',
              ),
            }),
          ]),
          h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, [
            h(
              'button',
              {
                class: 'btn btn--primary btn--sm',
                attrs: { type: 'button', 'data-testid': 'open-onboarding' },
                on: { click: () => navigate('/onboarding') },
              },
              [tr('Interactive tour', 'راهنمای تعاملی')],
            ),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'dismiss-onboarding' },
                on: {
                  click: () => {
                    markOnboardingSeen();
                    render();
                  },
                },
              },
              [tr('Got it', 'متوجه شدم')],
            ),
          ]),
        ])
      : null;

    const sessionStrip = session
      ? h('div', { class: 'session-strip' }, [
          h('div', { class: 'session-strip__avatar', text: session.user.displayName.slice(0, 1).toUpperCase() }),
          h('div', { class: 'session-strip__text' }, [
            h('b', { text: session.user.displayName }),
            h('span', { text: `@${session.user.username}` }),
          ]),
          h('div', { class: 'topbar__spacer' }),
          h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, [
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'home-friends-btn' },
                on: { click: () => navigate('/friends') },
              },
              [icon('users', 14), tr('Friends', 'دوستان')],
            ),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'home-leaderboard-btn' },
                on: { click: () => navigate('/leaderboard') },
              },
              [icon('trophy', 14), tr('Leaderboard', 'برترین‌ها')],
            ),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'home-history-btn' },
                on: { click: () => navigate('/history') },
              },
              [icon('history', 14), tr('History', 'تاریخچه')],
            ),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button' },
                on: { click: () => navigate('/profile') },
              },
              [t('profile.title')],
            ),
          ]),
        ])
      : h('div', { class: 'session-strip' }, [
          h('div', { class: 'session-strip__avatar', text: '♠' }),
          h('div', { class: 'session-strip__text' }, [
            h('b', { text: t('home.stats.guest') }),
            h('span', { text: t('home.stats.signin') }),
          ]),
          h('div', { class: 'topbar__spacer' }),
          h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, [
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'home-leaderboard-btn' },
                on: { click: () => navigate('/leaderboard') },
              },
              [icon('trophy', 14), tr('Leaderboard', 'جدول برترین‌ها')],
            ),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'home-history-btn' },
                on: { click: () => navigate('/history') },
              },
              [icon('history', 14), tr('History', 'تاریخچه')],
            ),
            h(
              'a',
              {
                class: 'btn btn--primary btn--sm',
                text: t('nav.signin'),
                attrs: { href: '#/online' },
                on: {
                  click: (event) => {
                    event.preventDefault();
                    navigate('/online');
                  },
                },
              },
            ),
          ]),
        ]);

    const totalGamesCount = totalCount;
    const hero = h('section', { class: 'hero' }, [
      h('div', { class: 'stack', style: { gap: 'var(--sp-2)' } }, [
        h('p', {
          class: 'eyebrow',
          text: tr(
            `${totalGamesCount} COMPLETE GAMES · PERSIAN & INTERNATIONAL SALON`,
            `${n(totalGamesCount)} بازی کامل · تالار ورق ایرانی و جهانی`,
          ),
        }),
        h('h1', { class: 'hero__title' }, [
          t('home.hero.titleA'),
          h('span', { text: t('home.hero.titleB') }),
        ]),
        h('p', { class: 'hero__motto', text: t('home.hero.motto') }),
        h('p', {
          class: 'muted small',
          text: tr(
            'Hokm, Pasur, Shelem, Rummy, Spades, Hearts, Cribbage, Pinochle, Skat, Belote, Solitaire & more — engineered with authoritative rules and zero fake bots.',
            'حکم، پاسور، شلم، رامی، پیک، دل، کریباج، پینوکل، اسکات، بلوت، سولیتیر و ده‌ها بازی دیگر — با موتور قوانین دقیق، هوش مصنوعی منصفانه و اتاق‌های آنلاین واقعی.',
          ),
        }),
        h('div', { class: 'hero__actions' }, [
          h(
            'button',
            {
              class: 'btn btn--primary',
              attrs: { type: 'button', 'data-testid': 'hero-play-offline' },
              on: { click: () => navigate('/play/offline') },
            },
            [icon('bot', 18), t('home.offline.cta')],
          ),
          h(
            'button',
            {
              class: 'btn btn--ghost',
              attrs: { type: 'button', 'data-testid': 'hero-play-online' },
              on: { click: () => navigate('/online') },
            },
            [icon('users', 18), t('home.online.cta')],
          ),
          h(
            'button',
            {
              class: 'btn btn--ghost',
              attrs: { type: 'button', 'data-testid': 'hero-browse-collection' },
              on: { click: () => navigate('/collection') },
            },
            [icon('grid', 16), tr(`All ${totalGamesCount} games`, `هر ${n(totalGamesCount)} بازی`)],
          ),
        ]),
        h('div', { class: 'hero__meta' }, [
          h('span', {}, [h('b', { text: n(totalCount) }), ` ${tr('complete games', 'بازی کامل')}`]),
          h('span', {}, [h('b', { text: n(onlineCount) }), ` ${tr('online-capable', 'دارای اتاق آنلاین')}`]),
          h('span', {}, [h('b', { text: n(stats.matches) }), ` ${tr('offline matches played', 'مسابقه آفلاین')}`]),
        ]),
      ]),
      h('div', { class: 'hero__art', attrs: { 'aria-hidden': 'true' } }, [
        h('div', { class: 'hero__felt' }),
        h('div', { class: 'hero__cards' }, [
          renderCard(makeCard('hearts', 'A'), { size: 'md' }),
          renderCard(makeCard('spades', 'K'), { size: 'md' }),
          renderCard(makeCard('diamonds', 'Q'), { size: 'md' }),
        ]),
        h('div', { class: 'hero__chips' }, [
          h('span', { class: 'badge badge--ok' }, [icon('wifi', 12), tr('2.0 Salon Live', 'نسخه ۲.۰ فعال')]),
          stats.matches > 0
            ? h('span', { class: 'badge' }, [t('profile.local.offlineWins'), `: ${n(stats.wins)}`])
            : h('span', { class: 'badge' }, [settings.lang === 'fa' ? 'فارسی' : 'English']),
        ]),
      ]),
    ]);

    const recentIds = getRecentGames();
    const favIds = getFavorites();
    const quickChips = [...new Set([...recentIds, ...favIds])]
      .map((id) => tryGetGame(id)?.meta)
      .filter((m): m is NonNullable<typeof m> => Boolean(m));

    const recentBar =
      quickChips.length > 0
        ? h('section', { class: 'recent-strip', attrs: { 'data-testid': 'recent-favorites-strip' } }, [
            h('span', { class: 'recent-strip__label', text: tr('Quick launch · Recent & Favorites:', 'شروع سریع · اخیر و محبوب:') }),
            h(
              'div',
              { class: 'recent-strip__items' },
              quickChips.map((meta) =>
                h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--sm',
                    attrs: { type: 'button', 'data-testid': `quick-${meta.id}` },
                    on: { click: () => quickLaunchOffline(meta) },
                  },
                  [h('span', { text: lang === 'fa' ? meta.name.fa : meta.name.en }), icon('arrow', 14)],
                ),
              ),
            ),
          ])
        : null;

    const popularGridHost = h('div', {
      class: 'popular-games-grid',
      attrs: { 'data-testid': 'popular-games-grid' },
    });
    const popularSection = h(
      'section',
      {
        class: 'popular-games-section stack',
        attrs: { 'data-testid': 'popular-games-section' },
      },
      [
        h('div', { class: 'popular-games-section__header row', style: { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' } }, [
          h('div', { class: 'stack', style: { gap: '2px' } }, [
            h('h2', {
              class: 'section-title',
              attrs: { 'data-testid': 'popular-games-title' },
              text: tr(`Popular Games (${n(popularList.length)})`, `بازی‌های محبوب (${n(popularList.length)})`),
            }),
            h('p', {
              class: 'muted small',
              text: tr(
                'Most-played classics across poker, trick-taking, rummy, shedding, and solo patience.',
                'محبوب‌ترین بازی‌های کلاسیک پوکر، دست‌گیری، رامی، سرعتی و تک‌نفره.',
              ),
            }),
          ]),
          h('span', {
            class: 'badge badge--ok',
            text: tr(`${n(popularList.length)} Featured`, `${n(popularList.length)} بازی منتخب`),
          }),
        ]),
        popularGridHost,
      ],
    );

    const gridHost = h('div', { class: 'game-catalog-grid', attrs: { 'data-testid': 'home-game-grid' } });

    function matchesFilterAndSearch(g: GameMeta, favSet: ReadonlySet<string>, popSet: ReadonlySet<string>, q: string): boolean {
      if (activeFilter === 'popular' && !popSet.has(g.id)) return false;
      if (activeFilter === 'favorites' && !favSet.has(g.id)) return false;
      if (activeFilter === 'online' && !g.online) return false;
      if (activeFilter === 'teams' && !g.teamPlay) return false;
      if (activeFilter === 'solo' && g.minPlayers !== 1) return false;
      if (q) {
        const hay = `${g.name.en} ${g.name.fa} ${g.tagline.en} ${g.tagline.fa} ${g.description.en} ${g.description.fa}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }

    function filterList(): GameMeta[] {
      const favSet = new Set(getFavorites());
      const popSet = new Set(getPopularGameIds());
      const q = searchQuery.trim().toLowerCase();
      return allGames.filter((g) => matchesFilterAndSearch(g, favSet, popSet, q));
    }

    function updateCatalogGrid(): void {
      const favSet = new Set(getFavorites());
      const popSet = new Set(getPopularGameIds());
      const q = searchQuery.trim().toLowerCase();
      const matchingPopular = popularList.filter((g) => matchesFilterAndSearch(g, favSet, popSet, q));
      if (matchingPopular.length > 0) {
        popularSection.style.display = '';
        popularGridHost.replaceChildren(...matchingPopular.map((meta) => renderPopularGameCard(meta)));
      } else {
        popularSection.style.display = 'none';
        popularGridHost.replaceChildren();
      }

      const matches = filterList();
      if (matches.length === 0) {
        gridHost.replaceChildren(
          h('div', { class: 'empty stack', style: { 'grid-column': '1 / -1', alignItems: 'center' } }, [
            h('span', {
              text: tr('No games match your filter — try clearing the search or filter.', 'هیچ بازی‌ای با این فیلتر مطابقت ندارد.'),
            }),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'home-clear-search' },
                on: {
                  click: () => {
                    activeFilter = 'all';
                    searchQuery = '';
                    render();
                  },
                },
              },
              [tr('Reset filter', 'پاک کردن فیلتر')],
            ),
          ]),
        );
        return;
      }
      gridHost.replaceChildren(...matches.map((meta) => renderGameTile(meta, () => render())));
    }

    const filterTabs: { id: CatalogFilter; label: string }[] = [
      { id: 'all', label: tr(`All (${n(totalCount)})`, `همه (${n(totalCount)})`) },
      { id: 'popular', label: tr(`Popular (${n(popularList.length)})`, `محبوب (${n(popularList.length)})`) },
      { id: 'favorites', label: tr('★ Favorites', '★ محبوب‌ها') },
      { id: 'online', label: tr(`Online (${n(onlineCount)})`, `آنلاین (${n(onlineCount)})`) },
      { id: 'teams', label: tr('Partnership', 'تیمی') },
      { id: 'solo', label: tr('Solo', 'تک‌نفره') },
    ];

    const filterButtons = filterTabs.map((tab) =>
      h(
        'button',
        {
          class: `btn btn--sm ${activeFilter === tab.id ? 'btn--primary' : 'btn--ghost'}`,
          attrs: {
            type: 'button',
            'aria-pressed': String(activeFilter === tab.id),
            'data-testid': `home-filter-${tab.id}`,
          },
          on: {
            click: () => {
              activeFilter = tab.id;
              for (const [idx, btn] of filterButtons.entries()) {
                const active = filterTabs[idx].id === activeFilter;
                btn.className = `btn btn--sm ${active ? 'btn--primary' : 'btn--ghost'}`;
                btn.setAttribute('aria-pressed', String(active));
              }
              updateCatalogGrid();
            },
          },
        },
        [tab.label],
      ),
    );

    const searchInput = h('input', {
      class: 'input',
      attrs: {
        type: 'search',
        placeholder: tr(`Search ${n(totalCount)} games…`, `جستجو در ${n(totalCount)} بازی…`),
        'aria-label': tr('Search games', 'جستجوی بازی‌ها'),
        'data-testid': 'home-search-input',
      },
    }) as HTMLInputElement;
    searchInput.value = searchQuery;
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      updateCatalogGrid();
    });

    updateCatalogGrid();

    const catalogSection = h('section', { class: 'stack' }, [
      h('div', { class: 'catalog-toolbar' }, [
        h('div', { class: 'stack', style: { gap: '2px' } }, [
          h('h2', { class: 'section-title', text: tr(`Choose Your Game (${n(totalCount)} Titles)`, `انتخاب بازی (${n(totalCount)} عنوان کامل)`) }),
          h('p', {
            class: 'muted small',
            text: tr(
              'Every game below has its own dedicated rules engine, AI opponents, and custom table layout.',
              'هر بازی دارای موتور قوانین مستقل، هوش مصنوعی مخصوص و چیدمان میز اختصاصی است.',
            ),
          }),
        ]),
        h('div', { class: 'catalog-toolbar__controls' }, [
          h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, filterButtons),
          h('div', { class: 'search-box' }, [icon('search', 16), searchInput]),
        ]),
      ]),
      gridHost,
    ]);

    const footer = h(
      'footer',
      { class: 'muted small', style: { 'text-align': 'center', 'padding-block': 'var(--sp-4)' } },
      [t('app.name'), ' 2.0 · ', t('settings.about.body'), ' · ', t('home.footer')],
    );

    host.replaceChildren(
      shell({
        content: h('div', { class: 'home' }, [
          onboardingBanner,
          sessionStrip,
          hero,
          recentBar,
          popularSection,
          catalogSection,
          footer,
        ]),
        active: 'home',
      }),
    );
  }

  render();
}
