import { onlineGames } from '@cardarena/games';
import { backButton, pageHeader, shell } from '../components/shell.js';
import { api, type LeaderboardEntry } from '../core/api.js';
import { h } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang } from '../core/i18n.js';

export function leaderboardScreen(host: HTMLElement): () => void {
  let selectedGame = 'all';
  let entries: LeaderboardEntry[] = [];
  let loading = true;
  let error: string | null = null;
  let disposed = false;
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  async function load(): Promise<void> {
    if (disposed) return;
    loading = true;
    error = null;
    render();
    try {
      const res = await api.leaderboard(selectedGame);
      if (disposed) return;
      entries = res.entries;
    } catch (err) {
      if (!disposed) error = (err as Error).message;
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  function render(): void {
    if (disposed) return;
    const filterButtons = [
      { id: 'all', label: tr('All games', 'همه بازی‌ها') },
      ...onlineGames().map((g) => ({
        id: g.meta.id,
        label: lang === 'fa' ? g.meta.name.fa : g.meta.name.en,
      })),
    ];

    const filterRow = h(
      'div',
      { class: 'row', style: { gap: '6px', flexWrap: 'wrap' }, attrs: { 'data-testid': 'leaderboard-filters' } },
      filterButtons.map((btn) =>
        h(
          'button',
          {
            class: `btn btn--sm ${selectedGame === btn.id ? 'btn--primary' : 'btn--ghost'}`,
            attrs: { type: 'button', 'data-testid': `lb-filter-${btn.id}` },
            on: {
              click: () => {
                selectedGame = btn.id;
                void load();
              },
            },
          },
          [btn.label],
        ),
      ),
    );

    const table = loading
      ? h('div', { class: 'skeleton', style: { height: '180px' } })
      : error
        ? h('div', { class: 'panel panel--pad', text: error })
        : entries.length === 0
          ? h('div', {
              class: 'panel panel--pad muted',
              text: tr('No completed online matches recorded yet.', 'هنوز مسابقه آنلاینی ثبت نشده است.'),
            })
          : h(
              'div',
              { class: 'panel panel--pad stack', attrs: { 'data-testid': 'leaderboard-list' } },
              entries.map((entry, idx) =>
                h('div', { class: 'seat-row' }, [
                  h('div', { class: 'seat-row__avatar', text: n(idx + 1) }),
                  h('div', { class: 'seat-row__info' }, [
                    h('span', { class: 'seat-row__name', text: entry.displayName }),
                    h('span', {
                      class: 'seat-row__meta',
                      text: `${n(entry.winRate)}% ${tr('win rate', 'نرخ برد')}`,
                    }),
                  ]),
                  h('span', {
                    class: 'badge badge--ok',
                    text: `${n(entry.wins)} ${tr('wins', 'برد')} · ${n(entry.matches)} ${tr('matches', 'بازی')} (${n(entry.winRate)}%)`,
                  }),
                ]),
              ),
            );

    host.replaceChildren(
      shell({
        content: h('div', { class: 'stack' }, [
          pageHeader(
            tr('Salon Leaderboard', 'جدول برترین‌های تالار'),
            tr('Ranked by authoritative online victories.', 'رده‌بندی بر اساس بردهای ثبت‌شده در مسابقات آنلاین.'),
            backButton(),
          ),
          filterRow,
          table,
        ]),
        active: 'online',
      }),
    );
  }

  void load();
  return () => {
    disposed = true;
  };
}
