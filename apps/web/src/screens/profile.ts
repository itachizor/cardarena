import { h, icon } from '../core/dom.js';
import { getActiveLang, t, type StringKey } from '../core/i18n.js';
import { formatDate, n, percent } from '../core/format.js';
import {
  api,
  ApiError,
  type MatchHistoryEntry,
  type ProfileResponse,
} from '../core/api.js';
import {
  clearOfflineStats,
  getSettings,
  loadOfflineStats,
  updateSettings,
} from '../core/settings.js';
import { getSession, isSignedIn, onSessionChange } from '../core/session.js';
import { pageHeader, shell } from '../components/shell.js';
import { navigate } from '../app/router.js';
import { toast } from '../core/toast.js';

export function profileScreen(host: HTMLElement): () => void {
  let signedIn = isSignedIn();
  const localStats = loadOfflineStats();
  let profile: ProfileResponse | null = null;
  let history: MatchHistoryEntry[] = [];
  let loading = signedIn;
  let error: string | null = null;
  let disposed = false;
  let signingOut = false;

  const statsHost = h('div', { class: 'stack' });
  const historyHost = h('div', { class: 'stack' });
  const nameHost = h('div', { class: 'stack' });

  function localStatsBlock(): HTMLElement {
    return h('section', { class: 'settings-section' }, [
      h('div', { class: 'row row--between' }, [
        h('h2', { class: 'settings-row__title', text: t('profile.local.title') }),
        h('span', { class: 'badge', text: t('common.offline') }),
      ]),
      h('div', { class: 'stat-grid' }, [
        statTile(n(localStats.matches), t('profile.local.offlineMatches')),
        statTile(n(localStats.wins), t('profile.local.offlineWins')),
        statTile(percent(localStats.wins, localStats.matches), t('profile.stats.winRate')),
      ]),
      h('div', { class: 'row' }, [
        h('button', {
          class: 'btn btn--danger btn--sm',
          attrs: { type: 'button', 'data-testid': 'clear-local-stats', disabled: localStats.matches === 0 },
          text: t('profile.local.reset'),
          on: {
            click: () => {
              clearOfflineStats();
              toast(t('profile.local.reset'), 'ok');
              navigate('/profile');
            },
          },
        }),
      ]),
    ]);
  }

  function statTile(value: string, label: string): HTMLElement {
    return h('div', { class: 'stat-tile' }, [
      h('div', { class: 'stat-tile__value', text: value }),
      h('div', { class: 'stat-tile__label', text: label }),
    ]);
  }

  function renderStats(): void {
    if (!signedIn) {
      statsHost.replaceChildren(
        h('section', { class: 'panel panel--pad stack' }, [
          h('h2', { class: 'settings-row__title', text: t('profile.guest.title') }),
          h('p', { class: 'muted small', text: t('profile.guest.body') }),
          h('button', {
            class: 'btn btn--primary',
            attrs: { type: 'button' },
            on: { click: () => navigate('/online') },
            text: t('nav.signin'),
          }),
        ]),
      );
      return;
    }
    if (loading) {
      statsHost.replaceChildren(h('div', { class: 'skeleton', style: { height: '140px' } }));
      return;
    }
    if (error || !profile) {
      statsHost.replaceChildren(
        h('div', { class: 'notice notice--warn' }, [
          h('span', { text: error ?? t('common.error.body') }),
          h('button', {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button' },
            on: { click: () => void load() },
            text: t('common.retry'),
          }),
        ]),
      );
      return;
    }
    const stats = profile.stats;
    statsHost.replaceChildren(
      h('section', { class: 'settings-section' }, [
        h('div', { class: 'row row--between' }, [
          h('h2', { class: 'settings-row__title', text: t('profile.title') }),
          h('span', { class: 'badge badge--ok', text: `@${profile.user.username}` }),
        ]),
        h('div', { class: 'stat-grid' }, [
          statTile(n(stats.matches), t('profile.stats.matches')),
          statTile(n(stats.wins), t('profile.stats.wins')),
          statTile(percent(stats.wins, stats.matches), t('profile.stats.winRate')),
          statTile(n(stats.roundsPlayed), t('profile.stats.rounds')),
        ]),
      ]),
    );
  }

  function renderHistory(): void {
    if (!signedIn) {
      historyHost.replaceChildren(
        h('p', { class: 'muted small', text: t('profile.history.offlineEmpty') }),
      );
      return;
    }
    if (loading) {
      historyHost.replaceChildren(h('div', { class: 'skeleton', style: { height: '120px' } }));
      return;
    }
    if (history.length === 0) {
      historyHost.replaceChildren(h('p', { class: 'muted small', text: t('profile.history.empty') }));
      return;
    }
    historyHost.replaceChildren(
      h('div', { class: 'history-table-wrap' }, [
        h('table', { class: 'data-table' }, [
          h('thead', {}, [
            h('tr', {}, [
              h('th', { text: t('profile.history.date') }),
              h('th', { text: t('profile.history.opponent') }),
              h('th', { text: t('profile.history.score') }),
              h('th', { text: t('profile.history.result') }),
            ]),
          ]),
          h(
            'tbody',
            {},
            history.map((match) => {
              const won = match.winnerTeam === match.yourTeam;
              return h('tr', { attrs: { 'data-testid': 'history-row' } }, [
                h('td', { text: formatDate(match.playedAt) }),
                h('td', { text: match.opponents.join(', ') || '—' }),
                h('td', { class: 'num', text: `${n(match.scores[0])} – ${n(match.scores[1])}` }),
                h('td', {}, [
                  h('span', {
                    class: `badge ${won ? 'badge--ok' : 'badge--danger'}`,
                    text: won ? t('profile.history.win') : t('profile.history.loss'),
                  }),
                ]),
              ]);
            }),
          ),
        ]),
      ]),
    );
  }

  function renderNameEditor(): void {
    if (!signedIn || !profile) {
      nameHost.replaceChildren();
      return;
    }
    const input = h('input', {
      class: 'input',
      attrs: { type: 'text', maxlength: '24', 'aria-label': t('profile.share'), 'data-testid': 'profile-name' },
    });
    input.value = profile.user.displayName;
    nameHost.replaceChildren(
      h('section', { class: 'settings-section' }, [
        h('h2', { class: 'settings-row__title', text: t('profile.share') }),
        h('div', { class: 'row' }, [
          input,
          h('button', {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'button', 'data-testid': 'save-profile' },
            text: t('profile.save'),
            on: {
              click: async () => {
                try {
                  const { user } = await api.updateProfile({ displayName: input.value.trim() });
                  if (profile) profile = { ...profile, user };
                  updateSettings({ playerName: user.displayName });
                  toast(t('profile.saved'), 'ok');
                  renderNameEditor();
                } catch {
                  toast(t('common.error.body'), 'danger');
                }
              },
            },
          }),
        ]),
      ]),
    );
  }

  function render(): void {
    if (disposed) return;
    signedIn = isSignedIn();
    const currentSession = getSession();
    renderStats();
    renderHistory();
    const content = h('div', { class: 'stack' }, [
      pageHeader(t('profile.title'), signedIn ? t('profile.stats.online') : t('profile.guest.body')),
      h('div', { class: 'profile-head' }, [
        (() => {
          const avatarName = profile?.cosmetics?.avatar?.name;
          const label = avatarName
            ? avatarName[getActiveLang()]
            : currentSession
              ? currentSession.user.displayName.slice(0, 1).toUpperCase()
              : null;
          const avatar = h('div', {
            class: 'profile-avatar',
            attrs: { 'data-testid': 'profile-avatar', title: avatarName?.[getActiveLang()] ?? '' },
          });
          if (label) avatar.textContent = label.slice(0, 1).toUpperCase();
          else avatar.innerHTML = icon('user', 28).outerHTML;
          if (profile?.cosmetics?.profileFrame) avatar.classList.add('profile-avatar--framed');
          return avatar;
        })(),
        h('div', { class: 'stack', style: { gap: '2px' } }, [
          h('h2', {
            class: 'section-title',
            text: currentSession ? currentSession.user.displayName : t('home.stats.guest'),
          }),
          h('p', {
            class: 'muted small',
            text: currentSession ? `@${currentSession.user.username}` : t('home.stats.signin'),
          }),
        ]),
        h('div', { class: 'topbar__spacer' }),
        signedIn
          ? h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: {
                type: 'button',
                'data-testid': 'sign-out',
                ...(signingOut ? { disabled: 'true' } : {}),
              },
              on: {
                click: async (event) => {
                  if (signingOut || disposed) return;
                  signingOut = true;
                  const btn = event.currentTarget as HTMLButtonElement | null;
                  btn?.setAttribute('disabled', 'true');
                  try {
                    const result = await api.logout();
                    if (result.remoteRevoked) {
                      toast(t('nav.signout'), 'info');
                    } else {
                      const lang = getActiveLang();
                      toast(
                        lang === 'fa'
                          ? 'خروج محلی انجام شد (سرور در دسترس نبود)'
                          : 'Signed out locally (server unreachable)',
                        'info',
                      );
                    }
                    if (!disposed) {
                      navigate('/');
                    }
                  } finally {
                    signingOut = false;
                  }
                },
              },
              text: t('nav.signout'),
            })
          : null,
      ]),
      statsHost,
      signedIn
        ? h('section', { class: 'settings-section' }, [
            h('h2', { class: 'settings-row__title', text: t('profile.history') }),
            historyHost,
          ])
        : h('section', { class: 'settings-section' }, [
            h('h2', { class: 'settings-row__title', text: t('profile.history') }),
            historyHost,
          ]),
      nameHost,
      localStatsBlock(),
      h('p', { class: 'muted small', text: `${t('settings.language')}: ${getSettings().lang === 'fa' ? 'فارسی' : 'English'}` }),
    ]);
    host.replaceChildren(shell({ content, active: 'profile' }));
    renderNameEditor();
  }

  async function load(): Promise<void> {
    if (!signedIn || disposed || signingOut) return;
    loading = true;
    error = null;
    render();
    try {
      const nextProfile = await api.me();
      if (disposed || signingOut || !isSignedIn()) return;
      profile = nextProfile;
      const result = await api.matchHistory(20);
      if (disposed || signingOut || !isSignedIn()) return;
      history = result.matches;
      updateSettings({ playerName: profile.user.displayName });
    } catch (err) {
      if (disposed || signingOut) return;
      const code = err instanceof ApiError ? err.code : 'NETWORK';
      const keys: Record<string, StringKey> = {
        NETWORK: 'lobby.error.NETWORK',
        NOT_AUTHENTICATED: 'lobby.error.NOT_AUTHENTICATED',
      };
      error = t(keys[code] ?? 'common.error.body');
    } finally {
      if (!disposed && !signingOut) {
        loading = false;
        render();
      }
    }
  }

  render();
  void load();

  const unsubscribeSession = onSessionChange(() => {
    if (disposed || signingOut) return;
    const nextSignedIn = isSignedIn();
    if (nextSignedIn === signedIn) return;
    signedIn = nextSignedIn;
    if (!signedIn) {
      profile = null;
      history = [];
      loading = false;
      error = null;
    }
    render();
  });

  return () => {
    disposed = true;
    unsubscribeSession();
  };
}
