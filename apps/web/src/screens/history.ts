import { allMeta, tryGetGame } from '@cardarena/games';
import { backButton, pageHeader, shell } from '../components/shell.js';
import { api, type MatchHistoryEntry } from '../core/api.js';
import { h } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang } from '../core/i18n.js';
import { isSignedIn } from '../core/session.js';
import { loadOfflineStats } from '../core/settings.js';

export function historyScreen(host: HTMLElement): () => void {
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
  const offlineStats = loadOfflineStats();
  let onlineHistory: MatchHistoryEntry[] = [];
  let loading = isSignedIn();
  let disposed = false;

  function render(): void {
    if (disposed) return;
    const perGameRows = allMeta().map((meta) => {
      const rec = offlineStats.byGame?.[meta.id] ?? { matches: 0, wins: 0 };
      return h('div', { class: 'seat-row' }, [
        h('div', { class: 'seat-row__info' }, [
          h('span', { class: 'seat-row__name', text: lang === 'fa' ? meta.name.fa : meta.name.en }),
          h('span', { class: 'seat-row__meta', text: lang === 'fa' ? meta.tagline.fa : meta.tagline.en }),
        ]),
        h('span', {
          class: 'badge',
          text: `${n(rec.wins)} ${tr('wins', 'برد')} / ${n(rec.matches)} ${tr('played', 'بازی')}`,
        }),
      ]);
    });

    const onlineSection = !isSignedIn()
      ? h('div', {
          class: 'panel panel--pad muted',
          text: tr('Sign in to view your authoritative online match history.', 'برای مشاهده تاریخچه مسابقات آنلاین وارد حساب شوید.'),
        })
      : loading
        ? h('div', { class: 'skeleton', style: { height: '140px' } })
        : onlineHistory.length === 0
          ? h('div', {
              class: 'panel panel--pad muted',
              text: tr('No completed online matches yet.', 'هنوز مسابقه آنلاینی به پایان نرسیده است.'),
            })
          : h(
              'div',
              { class: 'panel panel--pad stack', attrs: { 'data-testid': 'history-online-list' } },
              onlineHistory.map((m) => {
                const gameMeta = tryGetGame(m.game)?.meta;
                const gameLabel = gameMeta ? (lang === 'fa' ? gameMeta.name.fa : gameMeta.name.en) : m.game.toUpperCase();
                return h('div', { class: 'seat-row' }, [
                  h('div', { class: 'seat-row__info' }, [
                    h('span', {
                      class: 'seat-row__name',
                      text: `${gameLabel} · ${n(m.scores[0])}–${n(m.scores[1])}`,
                    }),
                    h('span', { class: 'seat-row__meta', text: m.opponents.join(', ') }),
                  ]),
                  h('span', {
                    class: `badge ${(m.won ?? m.winnerTeam === m.yourTeam) ? 'badge--ok' : ''}`,
                    text: (m.won ?? m.winnerTeam === m.yourTeam) ? tr('Won', 'برد') : tr('Completed', 'پایان‌یافته'),
                  }),
                ]);
              }),
            );

    host.replaceChildren(
      shell({
        content: h('div', { class: 'stack' }, [
          pageHeader(
            tr('Match History & Game Statistics', 'تاریخچه مسابقات و آمار بازی‌ها'),
            tr('Personal performance across all ten games.', 'عملکرد شما در هر ده بازی.'),
            backButton(),
          ),
          h('section', { class: 'panel panel--pad stack', attrs: { 'data-testid': 'history-offline-breakdown' } }, [
            h('h2', { class: 'section-title', text: tr('Offline Record by Game', 'آمار آفلاین به تفکیک بازی') }),
            ...perGameRows,
          ]),
          h('section', { class: 'stack' }, [
            h('h2', { class: 'section-title', text: tr('Online Match History', 'تاریخچه مسابقات آنلاین') }),
            onlineSection,
          ]),
        ]),
        active: 'profile',
      }),
    );
  }

  render();
  if (isSignedIn()) {
    void api
      .matchHistory(25)
      .then((res) => {
        if (!disposed) onlineHistory = res.matches;
      })
      .catch(() => {
        if (!disposed) onlineHistory = [];
      })
      .finally(() => {
        if (!disposed) {
          loading = false;
          render();
        }
      });
  }
  return () => {
    disposed = true;
  };
}
