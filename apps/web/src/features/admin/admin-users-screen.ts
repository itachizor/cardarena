import { h } from '../../core/dom.js';
import { formatDate, n } from '../../core/format.js';
import { t } from '../../core/i18n.js';
import { api, ApiError, type AdminUserPage, type AdminUserStatus, type AdminUserSummary } from '../../core/api.js';
import { isSignedIn, updateSessionUser } from '../../core/session.js';
import { navigate } from '../../app/router.js';
import { pageHeader, shell, subscribeShellUpdates } from '../../components/shell.js';
import { toast } from '../../core/toast.js';

const PAGE_SIZE = 25;

export function adminUsersScreen(host: HTMLElement): () => void {
  if (!isSignedIn()) {
    navigate('/signin');
    return () => undefined;
  }

  let disposed = false;
  let loading = true;
  let authorized = false;
  let query = '';
  let statusFilter: 'all' | AdminUserStatus = 'all';
  let offset = 0;
  let page: AdminUserPage | null = null;
  let errorKey: 'admin.forbidden' | 'admin.error' | null = null;
  let pendingActionUserId: string | null = null;
  const searchInput = h('input', {
    class: 'input',
    attrs: { type: 'search', maxlength: '80', 'data-testid': 'admin-user-search', 'aria-label': t('admin.search') },
  });
  const statusSelect = h('select', {
    class: 'input',
    attrs: { 'data-testid': 'admin-status-filter', 'aria-label': t('admin.status') },
  }, [
    h('option', { attrs: { value: 'all' }, text: t('admin.filter.all') }),
    h('option', { attrs: { value: 'active' }, text: t('admin.filter.active') }),
    h('option', { attrs: { value: 'suspended' }, text: t('admin.filter.suspended') }),
  ]);
  const resultsHost = h('div', { class: 'stack', attrs: { 'data-testid': 'admin-user-results' } });
  const pagerHost = h('div', { class: 'row row--between' });
  const totalLabel = h('span', { class: 'muted small', attrs: { 'data-testid': 'admin-user-total' } });

  function userRow(user: AdminUserSummary): HTMLElement {
    const cells: HTMLElement[] = [
      h('td', {}, [
        h('strong', { text: user.displayName }),
        h('div', { class: 'muted small', text: `@${user.username}` }),
      ]),
      h('td', {}, [
        h('span', {
          class: `badge ${user.status === 'active' ? 'badge--ok' : 'badge--danger'}`,
          text: t(user.status === 'active' ? 'admin.filter.active' : 'admin.filter.suspended'),
        }),
      ]),
      h('td', { class: 'num', text: n(user.matchCount) }),
      h('td', { text: formatDate(user.createdAt) }),
    ];

    if (user.role === 'admin') {
      cells.push(h('td', {}, [h('span', { class: 'muted small', text: t('nav.admin') })]));
    } else if (pendingActionUserId === user.id) {
      const nextStatus: AdminUserStatus = user.status === 'active' ? 'suspended' : 'active';
      const reason = h('textarea', {
        class: 'input',
        attrs: {
          rows: '2',
          maxlength: '500',
          minlength: '3',
          required: 'true',
          placeholder: t('admin.reason.hint'),
          'aria-label': t('admin.reason'),
          'data-testid': `admin-reason-${user.id}`,
        },
      });
      cells.push(h('td', {}, [
        h('div', { class: 'stack', style: { 'min-width': '220px', gap: 'var(--sp-2)' } }, [
          reason,
          h('div', { class: 'row' }, [
            h('button', {
              class: `btn btn--sm ${nextStatus === 'suspended' ? 'btn--danger' : 'btn--primary'}`,
              attrs: { type: 'button', disabled: loading, 'data-testid': `admin-confirm-${user.id}` },
              text: t('admin.confirm'),
              on: {
                click: () => {
                  const trimmedReason = reason.value.trim();
                  if (trimmedReason.length < 3) {
                    toast(t('admin.reason.hint'), 'danger');
                    reason.focus();
                    return;
                  }
                  void updateStatus(user, nextStatus, trimmedReason);
                },
              },
            }),
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', disabled: loading, 'data-testid': `admin-cancel-${user.id}` },
              text: t('admin.cancel'),
              on: { click: () => { pendingActionUserId = null; render(); } },
            }),
          ]),
        ]),
      ]));
    } else {
      const nextStatus: AdminUserStatus = user.status === 'active' ? 'suspended' : 'active';
      cells.push(h('td', {}, [
        h('button', {
          class: `btn btn--sm ${nextStatus === 'suspended' ? 'btn--danger' : 'btn--primary'}`,
          attrs: { type: 'button', disabled: loading, 'data-testid': `admin-toggle-${user.id}` },
          text: t(nextStatus === 'suspended' ? 'admin.action.suspend' : 'admin.action.activate'),
          on: { click: () => { pendingActionUserId = user.id; render(); } },
        }),
      ]));
    }
    return h('tr', { attrs: { 'data-testid': `admin-user-${user.id}` } }, cells);
  }

  function renderRows(): void {
    if (loading && !page) {
      resultsHost.replaceChildren(h('p', { class: 'muted small', text: t('admin.loading') }));
      pagerHost.replaceChildren();
      totalLabel.textContent = '';
      return;
    }
    if (errorKey) {
      resultsHost.replaceChildren(h('p', { class: 'form-error', attrs: { role: 'alert' }, text: t(errorKey) }));
      pagerHost.replaceChildren();
      totalLabel.textContent = '';
      return;
    }
    if (!page || page.users.length === 0) {
      resultsHost.replaceChildren(h('p', { class: 'muted small', text: t('admin.empty') }));
      pagerHost.replaceChildren();
      totalLabel.textContent = n(page?.total ?? 0);
      return;
    }

    resultsHost.replaceChildren(
      h('div', { class: 'data-table-wrap', attrs: { 'data-testid': 'admin-user-table-wrap' } }, [
        h('table', { class: 'data-table' }, [
          h('thead', {}, [
            h('tr', {}, [
              h('th', { text: t('admin.user') }),
              h('th', { text: t('admin.status') }),
              h('th', { class: 'num', text: t('admin.matches') }),
              h('th', { text: t('admin.created') }),
              h('th', { text: '' }),
            ]),
          ]),
          h('tbody', {}, page.users.map(userRow)),
        ]),
      ]),
    );
    totalLabel.textContent = t('admin.accountCount', { count: n(page.total) });
    const canPrevious = offset > 0;
    const canNext = offset + page.limit < page.total;
    pagerHost.replaceChildren(
      h('button', {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', disabled: loading || !canPrevious, 'data-testid': 'admin-previous' },
        text: t('admin.previous'),
        on: { click: () => { offset = Math.max(0, offset - PAGE_SIZE); void loadUsers(); } },
      }),
      totalLabel,
      h('button', {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button', disabled: loading || !canNext, 'data-testid': 'admin-next' },
        text: t('admin.next'),
        on: { click: () => { offset += PAGE_SIZE; void loadUsers(); } },
      }),
    );
  }

  function render(): void {
    if (disposed) return;
    renderRows();
    const content = h('div', { class: 'stack', attrs: { 'data-testid': 'admin-users-screen' } }, [
      pageHeader(t('admin.title'), t('admin.subtitle')),
      h('section', { class: 'settings-section' }, [
        h('form', {
          class: 'row',
          attrs: { 'data-testid': 'admin-user-filters' },
          on: {
            submit: (event) => {
              event.preventDefault();
              query = searchInput.value.trim();
              statusFilter = statusSelect.value as 'all' | AdminUserStatus;
              offset = 0;
              void loadUsers();
            },
          },
        }, [
          searchInput,
          statusSelect,
          h('button', {
            class: 'btn btn--primary btn--sm',
            attrs: { type: 'submit', disabled: loading, 'data-testid': 'admin-search-submit' },
            text: t('admin.search.cta'),
          }),
        ]),
        h('p', { class: 'muted small', text: t('admin.reason.hint') }),
      ]),
      resultsHost,
      pagerHost,
    ]);
    host.replaceChildren(shell({ content, active: 'admin' }));
    searchInput.value = query;
    statusSelect.value = statusFilter;
  }

  async function loadUsers(): Promise<void> {
    if (!authorized || disposed) return;
    loading = true;
    errorKey = null;
    render();
    try {
      page = await api.adminUsers({ query, status: statusFilter, limit: PAGE_SIZE, offset });
    } catch (error) {
      errorKey = error instanceof ApiError && error.status === 403 ? 'admin.forbidden' : 'admin.error';
    } finally {
      loading = false;
      render();
    }
  }

  async function updateStatus(user: AdminUserSummary, status: AdminUserStatus, reason: string): Promise<void> {
    loading = true;
    render();
    try {
      await api.setAdminUserStatus(user.id, status, reason);
      pendingActionUserId = null;
      toast(t('admin.action.saved'), 'ok');
      await loadUsers();
    } catch (error) {
      loading = false;
      if (error instanceof ApiError && error.status === 403) errorKey = 'admin.forbidden';
      else errorKey = 'admin.error';
      render();
    }
  }

  const unsubscribeShell = subscribeShellUpdates(() => render());
  render();
  void (async () => {
    try {
      const profile = await api.me();
      updateSessionUser(profile.user);
      if (profile.user.role !== 'admin') {
        errorKey = 'admin.forbidden';
        loading = false;
        render();
        return;
      }
      authorized = true;
      await loadUsers();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiError && error.status === 401) {
        navigate('/signin');
        return;
      }
      errorKey = error instanceof ApiError && error.status === 403 ? 'admin.forbidden' : 'admin.error';
      loading = false;
      render();
    }
  })();

  return () => {
    disposed = true;
    unsubscribeShell();
  };
}
