import { h, icon } from '../core/dom.js';
import { t, getActiveLang, type StringKey } from '../core/i18n.js';
import { formatDate, n } from '../core/format.js';
import { api, ApiError, type CosmeticCategory, type CosmeticItem, type PurchaseRecord } from '../core/api.js';
import { getSession, isSignedIn } from '../core/session.js';
import { pageHeader, shell } from '../components/shell.js';
import { navigate } from '../app/router.js';
import { toast } from '../core/toast.js';

const CATEGORY_LABELS: Record<CosmeticCategory, StringKey> = {
  cardBack: 'shop.category.cardBack',
  tableTheme: 'shop.category.tableTheme',
  avatar: 'shop.category.avatar',
  profileFrame: 'shop.category.profileFrame',
  effect: 'shop.category.effect',
};

export function shopScreen(host: HTMLElement): () => void {
  const signedIn = isSignedIn();
  const session = getSession();
  let items: CosmeticItem[] = [];
  let purchases: PurchaseRecord[] = [];
  let equipped: Record<string, string | null> = {};
  let coinBalance = session?.user.coinBalance ?? 0;
  let filter: CosmeticCategory | 'all' = 'all';
  let loading = true;
  let error: string | null = null;
  let busy = false;
  let disposed = false;

  const grid = h('div', { class: 'shop-grid', attrs: { 'data-testid': 'shop-grid' } });
  const historyHost = h('div', { class: 'stack' });

  function preview(item: CosmeticItem): HTMLElement {
    switch (item.category) {
      case 'cardBack':
        return h('div', { class: 'preview-cardback' }, ['\u2660']);
      case 'tableTheme':
        return h('div', { class: `preview-theme theme-swatch--${themeFor(item)}` }, [
          h('div', { class: 'theme-swatch__felt', style: { height: '100%' } }),
        ]);
      case 'avatar':
        return h('div', { class: 'preview-avatar' }, [item.name[getActiveLang()].slice(0, 1)]);
      case 'profileFrame':
        return h('div', { class: 'preview-frame' }, [icon('user', 26)]);
      case 'effect':
      default:
        return h('div', { class: 'preview-effect', html: iconMarkup('sparkle') });
    }
  }

  function themeFor(item: CosmeticItem): string {
    if (item.sku.includes('noir')) return 'noir';
    if (item.sku.includes('sand')) return 'sand';
    return 'classic';
  }

  async function act(fn: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'NETWORK';
      if (code === 'PAYMENTS_NOT_CONFIGURED') {
        toast(t('shop.purchase.disabled'), 'info');
      } else {
        toast(t(code === 'NETWORK' ? 'shop.error.NETWORK' : 'common.error.body'), 'danger');
      }
    } finally {
      busy = false;
      await load();
    }
  }

  function renderGrid(): void {
    const visible = filter === 'all' ? items : items.filter((item) => item.category === filter);
    if (loading) {
      grid.replaceChildren(
        ...Array.from({ length: 4 }, () => h('div', { class: 'skeleton', style: { height: '240px' } })),
      );
      return;
    }
    if (error) {
      grid.replaceChildren(
        h('div', { class: 'notice notice--warn', style: { 'grid-column': '1/-1' } }, [
          h('span', { text: error }),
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
    if (visible.length === 0) {
      grid.replaceChildren(h('div', { class: 'empty', style: { 'grid-column': '1/-1' }, text: t('shop.empty') }));
      return;
    }

    grid.replaceChildren(
      ...visible.map((item) => {
        const isEquipped = item.equipped || equipped[item.category] === item.id;
        const actions: HTMLElement[] = [];
        if (!signedIn) {
          actions.push(
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button' },
              on: { click: () => navigate('/online') },
              text: t('nav.signin'),
            }),
          );
        } else if (isEquipped) {
          actions.push(
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', disabled: true },
              text: t('shop.equipped'),
            }),
          );
        } else if (item.owned) {
          actions.push(
            h('button', {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `equip-${item.id}` },
              on: {
                click: () =>
                  void act(async () => {
                    await api.equip(item.id);
                    toast(t('shop.equipped'), 'ok');
                  }),
              },
              text: t('shop.equip'),
            }),
          );
        } else if (item.priceCoins === 0) {
          actions.push(
            h('button', {
              class: 'btn btn--primary btn--sm',
              attrs: { type: 'button', 'data-testid': `claim-${item.id}` },
              on: {
                click: () =>
                  void act(async () => {
                    await api.claim(item.id);
                    toast(t('shop.owned'), 'ok');
                  }),
              },
              text: t('shop.buy'),
            }),
          );
        } else {
          actions.push(
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: {
                type: 'button',
                disabled: true,
                title: t('shop.purchase.disabled.body'),
                'data-testid': `buy-${item.id}`,
              },
              text: t('shop.buy'),
            }),
          );
        }

        return h(
          'article',
          {
            class: `cosmetic${item.owned ? ' cosmetic--owned' : ''}`,
            attrs: { 'data-testid': `shop-item-${item.id}` },
          },
          [
            h('div', { class: 'cosmetic__preview' }, [preview(item)]),
            h('div', { class: 'cosmetic__meta' }, [
              h('span', { class: 'cosmetic__name', text: item.name[getActiveLang()] }),
              h('span', { class: 'badge', text: t(CATEGORY_LABELS[item.category]) }),
              h('span', {
                class: 'cosmetic__price',
                text: item.priceCoins === 0 ? t('shop.free') : t('shop.price', { price: n(item.priceCoins) }),
              }),
            ]),
            h('div', { class: 'cosmetic__actions' }, actions),
          ],
        );
      }),
    );
  }

  function renderHistory(): void {
    if (!signedIn) {
      historyHost.replaceChildren(h('p', { class: 'muted small', text: t('auth.guestNote') }));
      return;
    }
    if (purchases.length === 0) {
      historyHost.replaceChildren(h('p', { class: 'muted small', text: t('shop.history.empty') }));
      return;
    }
    historyHost.replaceChildren(
      h('div', { class: 'data-table-wrap' }, [
        h('table', { class: 'data-table' }, [
          h('thead', {}, [
            h('tr', {}, [
              h('th', { text: t('shop.history') }),
              h('th', { text: t('profile.history.date') }),
              h('th', { text: t('profile.history.result') }),
            ]),
          ]),
          h(
            'tbody',
            {},
            purchases.map((purchase) => {
              const catalogItem = items.find((i) => i.id === purchase.itemId);
              const lang = getActiveLang();
              const itemName = catalogItem ? catalogItem.name[lang] : purchase.itemId;
              const statusLabel =
                purchase.status === 'fulfilled'
                  ? lang === 'fa'
                    ? 'تکمیل‌شده'
                    : 'Fulfilled'
                  : purchase.status;
              return h('tr', {}, [
                h('td', { text: itemName }),
                h('td', { text: formatDate(purchase.createdAt) }),
                h('td', { text: statusLabel }),
              ]);
            }),
          ),
        ]),
      ]),
    );
  }

  function render(): void {
    if (disposed) return;
    // The grid is a persistent node reused across renders; repaint it from the
    // current items/filter every time, otherwise it keeps stale skeletons.
    renderGrid();
    const chips: (CosmeticCategory | 'all')[] = [
      'all',
      'cardBack',
      'tableTheme',
      'avatar',
      'profileFrame',
      'effect',
    ];
    const filterBar = h(
      'div',
      { class: 'row', attrs: { role: 'group', 'aria-label': t('shop.title') } },
      chips.map((chip) =>
        h('button', {
          class: `btn btn--sm ${filter === chip ? 'btn--primary' : 'btn--ghost'}`,
          attrs: { type: 'button', 'aria-pressed': String(filter === chip), 'data-testid': `shop-filter-${chip}` },
          text: chip === 'all' ? t('shop.title') : t(CATEGORY_LABELS[chip]),
          on: {
            click: () => {
              filter = chip;
              render();
            },
          },
        }),
      ),
    );

    const content = h('div', { class: 'stack' }, [
      pageHeader(
        t('shop.title'),
        t('shop.subtitle'),
        signedIn
          ? h('span', { class: 'badge badge--warn' }, [icon('shop', 14), `${t('shop.balance')}: ${n(coinBalance)}`])
          : undefined,
      ),
      h('div', { class: 'notice notice--warn' }, [
        h('div', { class: 'stack', style: { gap: '2px' } }, [
          h('b', { text: t('shop.purchase.disabled') }),
          h('span', { class: 'small', text: t('shop.purchase.disabled.body') }),
        ]),
      ]),
      filterBar,
      grid,
      h('section', { class: 'settings-section' }, [
        h('div', { class: 'row row--between', style: { flexWrap: 'wrap', gap: '8px' } }, [
          h('h2', { class: 'settings-row__title', text: t('shop.restore') }),
          h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, [
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: {
                type: 'button',
                ...(signedIn ? {} : { disabled: true }),
                'data-testid': 'restore-purchases',
              },
              text: t('shop.restore'),
              on: {
                click: async () => {
                  if (!signedIn) return;
                  try {
                    const res = await api.restorePurchases();
                    equipped = res.equipped;
                    const ownedIds = new Set(res.items.map((item) => item.id));
                    items = items.map((item) => ({ ...item, owned: item.owned || ownedIds.has(item.id) }));
                    toast(
                      getActiveLang() === 'fa'
                        ? `${n(res.restoredCount)} آیتم بازیابی شد`
                        : `Restored ${n(res.restoredCount)} owned items`,
                      'ok',
                    );
                    render();
                  } catch {
                    toast(t('common.error.body'), 'danger');
                  }
                },
              },
            }),
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'open-inventory-btn' },
              text: getActiveLang() === 'fa' ? 'کلکسیون من' : 'My Inventory',
              on: { click: () => navigate('/inventory') },
            }),
            h('button', {
              class: 'btn btn--ghost btn--sm',
              attrs: { type: 'button', 'data-testid': 'open-subscription-btn' },
              text: getActiveLang() === 'fa' ? 'اشتراک تالار' : 'Salon Patron Pass',
              on: { click: () => navigate('/subscription') },
            }),
          ]),
        ]),
        h('p', { class: 'muted small', text: t('shop.restore.body') }),
      ]),
      h('section', { class: 'settings-section' }, [
        h('h2', { class: 'settings-row__title', text: t('shop.history') }),
        historyHost,
      ]),
    ]);

    host.replaceChildren(shell({ content, active: 'shop' }));
  }

  async function load(): Promise<void> {
    loading = true;
    error = null;
    renderGrid();
    try {
      const catalog = await api.catalog();
      items = catalog.items;
      if (signedIn) {
        try {
          const inventory = await api.inventory();
          equipped = inventory.equipped;
          coinBalance = inventory.coinBalance;
          const ownedIds = new Set(inventory.items.map((item) => item.id));
          items = items.map((item) => ({ ...item, owned: item.owned || ownedIds.has(item.id) }));
        } catch {
          // Inventory requires a valid session; catalog remains usable.
        }
        try {
          purchases = (await api.purchases()).purchases;
        } catch {
          purchases = [];
        }
      }
      loading = false;
      renderHistory();
      render();
    } catch (err) {
      loading = false;
      error = t(err instanceof ApiError && err.code === 'NETWORK' ? 'shop.error.NETWORK' : 'common.error.body');
      render();
    }
  }

  render();
  void load();
  return () => {
    disposed = true;
  };
}

function iconMarkup(name: string): string {
  return {
    sparkle: '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2L12 2Z"/></svg>',
  }[name] ?? '';
}
