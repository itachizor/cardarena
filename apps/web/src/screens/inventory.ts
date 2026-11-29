import { navigate } from '../app/router.js';
import { backButton, pageHeader, shell } from '../components/shell.js';
import { api, type CosmeticCategory, type CosmeticItem } from '../core/api.js';
import { h } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang, t, type StringKey } from '../core/i18n.js';
import { isSignedIn } from '../core/session.js';
import { toast } from '../core/toast.js';
import { authScreen } from '../features/auth/auth-screen.js';

const CATEGORY_LABELS: Record<CosmeticCategory, StringKey> = {
  cardBack: 'shop.category.cardBack',
  tableTheme: 'shop.category.tableTheme',
  avatar: 'shop.category.avatar',
  profileFrame: 'shop.category.profileFrame',
  effect: 'shop.category.effect',
};

export function inventoryScreen(host: HTMLElement): () => void {
  if (!isSignedIn()) {
    authScreen(host);
    return () => undefined;
  }

  let items: CosmeticItem[] = [];
  let equipped: Record<string, string | null> = {};
  let loading = true;
  let busy = false;
  let disposed = false;
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  async function load(): Promise<void> {
    if (disposed) return;
    loading = true;
    render();
    try {
      const inv = await api.inventory();
      if (disposed) return;
      items = inv.items;
      equipped = inv.equipped;
    } catch (err) {
      if (!disposed) toast((err as Error).message, 'danger');
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  function render(): void {
    if (disposed) return;
    const equippedSet = new Set(Object.values(equipped).filter(Boolean));
    const list = loading
      ? h('div', { class: 'skeleton', style: { height: '160px' } })
      : h(
          'div',
          { class: 'grid grid--cards', attrs: { 'data-testid': 'inventory-grid' } },
          items.map((item) => {
            const isEquipped = equippedSet.has(item.id);
            const categoryLabel = CATEGORY_LABELS[item.category] ? t(CATEGORY_LABELS[item.category]) : item.category;
            return h('article', { class: 'panel panel--pad stack' }, [
              h('div', { class: 'row row--between' }, [
                h('h3', { class: 'action-card__title', text: lang === 'fa' ? item.name.fa : item.name.en }),
                h('span', { class: `badge ${isEquipped ? 'badge--ok' : ''}`, text: isEquipped ? tr('Equipped', 'فعال') : categoryLabel }),
              ]),
              item.description
                ? h('p', { class: 'muted small', text: lang === 'fa' ? item.description.fa : item.description.en })
                : null,
              h(
                'button',
                {
                  class: `btn btn--sm ${isEquipped ? 'btn--ghost' : 'btn--primary'}`,
                  attrs: { type: 'button', ...(isEquipped ? { disabled: true } : {}), 'data-testid': `inv-equip-${item.id}` },
                  on: {
                    click: async () => {
                      if (busy) return;
                      busy = true;
                      try {
                        const res = await api.equip(item.id);
                        equipped = res.equipped;
                        toast(tr('Equipped', 'اعمال شد'), 'ok');
                        render();
                      } catch (err) {
                        toast((err as Error).message || tr('Could not equip item', 'خطا در اعمال آیتم'), 'danger');
                      } finally {
                        busy = false;
                      }
                    },
                  },
                },
                [isEquipped ? tr('Equipped', 'در حال استفاده') : tr('Equip', 'استفاده')],
              ),
            ]);
          }),
        );

    const actions = h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, [
      h(
        'button',
        {
          class: 'btn btn--ghost btn--sm',
          attrs: { type: 'button', 'data-testid': 'restore-purchases-btn' },
          on: {
            click: async () => {
              if (busy) return;
              busy = true;
              try {
                const res = await api.restorePurchases();
                items = res.items;
                equipped = res.equipped;
                toast(
                  tr(`Restored ${n(res.restoredCount)} owned items`, `${n(res.restoredCount)} آیتم بازیابی شد`),
                  'ok',
                );
                render();
              } catch (err) {
                toast((err as Error).message || tr('Could not restore items', 'خطا در بازیابی آیتم‌ها'), 'danger');
              } finally {
                busy = false;
              }
            },
          },
        },
        [tr('Restore owned items', 'بازیابی آیتم‌های خریداری‌شده')],
      ),
      h(
        'button',
        {
          class: 'btn btn--primary btn--sm',
          attrs: { type: 'button' },
          on: { click: () => navigate('/shop') },
        },
        [tr('Browse cosmetic shop', 'مشاهده فروشگاه')],
      ),
      h(
        'button',
        {
          class: 'btn btn--ghost btn--sm',
          attrs: { type: 'button' },
          on: { click: () => navigate('/subscription') },
        },
        [tr('Salon Patron Pass', 'اشتراک تالار')],
      ),
      backButton(),
    ]);

    host.replaceChildren(
      shell({
        content: h('div', { class: 'stack' }, [
          pageHeader(
            tr('Cosmetic Inventory', 'کلکسیون ظاهری شما'),
            tr('Server-authoritative card backs, table themes, avatars, and profile frames.', 'پشت‌کارت‌ها، تم‌های میز، نشان‌ها و قاب‌های ثبت‌شده در سرور.'),
            actions,
          ),
          list,
        ]),
        active: 'shop',
      }),
    );
  }

  void load();
  return () => {
    disposed = true;
  };
}
