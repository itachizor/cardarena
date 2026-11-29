import { allMeta, getPopularGameIds, popularMeta, type GameMeta } from '@cardarena/games';
import type { RouteContext } from '../app/router.js';
import { renderGameTile, renderPopularGameCard } from '../components/game-tile.js';
import { pageHeader, shell } from '../components/shell.js';
import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang, t } from '../core/i18n.js';
import { getFavorites } from '../core/settings.js';

type FilterMode = 'all' | 'popular' | 'favorites' | 'online' | 'teams' | 'solo';

export function collectionScreen(host: HTMLElement, ctx?: RouteContext): void {
  const initialFilter = ctx?.query?.get('filter') as FilterMode | null;
  let filter: FilterMode =
    initialFilter && ['all', 'popular', 'favorites', 'online', 'teams', 'solo'].includes(initialFilter)
      ? initialFilter
      : 'all';
  let searchQuery = '';
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  function filterGames(list: readonly GameMeta[]): GameMeta[] {
    const favs = new Set(getFavorites());
    const pops = new Set(getPopularGameIds());
    const q = searchQuery.trim().toLowerCase();
    return list.filter((g) => {
      if (filter === 'popular' && !pops.has(g.id)) return false;
      if (filter === 'favorites' && !favs.has(g.id)) return false;
      if (filter === 'online' && !g.online) return false;
      if (filter === 'teams' && !g.teamPlay) return false;
      if (filter === 'solo' && g.minPlayers !== 1) return false;
      if (q) {
        const hay = `${g.name.en} ${g.name.fa} ${g.tagline.en} ${g.tagline.fa} ${g.description.en} ${g.description.fa}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render(): void {
    const allGames = allMeta();
    const popularList = popularMeta();
    const totalCount = allGames.length;
    const onlineCount = allGames.filter((g) => g.online).length;
    const tabs: { id: FilterMode; label: string }[] = [
      { id: 'all', label: tr(`All ${n(totalCount)} games`, `همه ${n(totalCount)} بازی`) },
      { id: 'popular', label: tr(`Popular (${n(popularList.length)})`, `محبوب (${n(popularList.length)})`) },
      { id: 'favorites', label: tr('★ Favorites', '★ علاقه‌مندی‌ها') },
      { id: 'online', label: tr(`Online multiplayer (${n(onlineCount)})`, `چندنفره آنلاین (${n(onlineCount)})`) },
      { id: 'teams', label: tr('Partnership', 'تیمی') },
      { id: 'solo', label: tr('Solo & 1-Player', 'تک‌نفره') },
    ];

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
          h('h2', {
            class: 'section-title',
            attrs: { 'data-testid': 'popular-games-title' },
            text: tr(`Popular Games (${n(popularList.length)})`, `بازی‌های محبوب (${n(popularList.length)})`),
          }),
          h('span', {
            class: 'badge badge--ok',
            text: tr(`${n(popularList.length)} Featured`, `${n(popularList.length)} بازی منتخب`),
          }),
        ]),
        popularGridHost,
      ],
    );

    const gridHost = h('div', { class: 'game-catalog-grid', attrs: { 'data-testid': 'collection-grid' } });

    function updateGrid(): void {
      const matchingPopular = filterGames(popularList);
      if (matchingPopular.length > 0) {
        popularSection.style.display = '';
        popularGridHost.replaceChildren(...matchingPopular.map((meta) => renderPopularGameCard(meta)));
      } else {
        popularSection.style.display = 'none';
        popularGridHost.replaceChildren();
      }

      const games = filterGames(allMeta());
      if (games.length === 0) {
        gridHost.replaceChildren(
          h('div', { class: 'empty stack', style: { 'grid-column': '1 / -1', alignItems: 'center' } }, [
            h('span', {
              text: tr('No games in this filter yet — star your favorites or clear the search!', 'هنوز بازی‌ای در این دسته نیست.'),
            }),
            h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': 'collection-clear-search' },
                on: {
                  click: () => {
                    filter = 'all';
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
      gridHost.replaceChildren(...games.map((meta) => renderGameTile(meta, () => render())));
    }

    const searchInput = h('input', {
      class: 'input',
      attrs: {
        type: 'search',
        placeholder: tr('Filter by game name or rule…', 'جستجوی نام بازی یا قانون…'),
        'aria-label': tr('Search games', 'جستجوی بازی‌ها'),
        'data-testid': 'collection-search-input',
      },
    }) as HTMLInputElement;
    searchInput.value = searchQuery;
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      updateGrid();
    });

    const filterBar = h('div', { class: 'catalog-toolbar__controls', attrs: { 'data-testid': 'collection-filters' } }, [
      h(
        'div',
        { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        tabs.map((tab) =>
          h(
            'button',
            {
              class: `btn btn--sm ${filter === tab.id ? 'btn--primary' : 'btn--ghost'}`,
              attrs: {
                type: 'button',
                'aria-pressed': String(filter === tab.id),
                'data-testid': `filter-${tab.id}`,
              },
              on: {
                click: () => {
                  filter = tab.id;
                  render();
                },
              },
            },
            [tab.label],
          ),
        ),
      ),
      h('div', { class: 'search-box' }, [icon('search', 16), searchInput]),
    ]);

    updateGrid();

    const content = h('div', { class: 'stack' }, [
      pageHeader(
        t('home.collection.title'),
        tr(
          `${n(totalCount)} complete card games with independent rules engines, offline AI, and truthful online availability.`,
          `${n(totalCount)} بازی کامل ورق با موتور قوانین مستقل، هوش مصنوعی آفلاین و وضعیت شفاف آنلاین.`,
        ),
      ),
      filterBar,
      popularSection,
      gridHost,
    ]);

    host.replaceChildren(shell({ content, active: 'collection' }));
  }

  render();
}
