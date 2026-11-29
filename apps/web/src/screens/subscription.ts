import { navigate } from '../app/router.js';
import { backButton, pageHeader, shell } from '../components/shell.js';
import { api, ApiError } from '../core/api.js';
import { h } from '../core/dom.js';
import { getActiveLang } from '../core/i18n.js';
import { isSignedIn } from '../core/session.js';
import { toast } from '../core/toast.js';

export function subscriptionScreen(host: HTMLElement): void {
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  const panel = h('section', { class: 'panel panel--pad stack', attrs: { 'data-testid': 'subscription-panel' } }, [
    h('span', { class: 'eyebrow', text: tr('COSMETIC-ONLY PATRONAGE · NO PAY-TO-WIN', 'صرفاً ظاهری · بدون برتری در بازی') }),
    h('h2', { class: 'section-title', text: tr('Grand Salon Patron Pass', 'کارت حامی تالار بزرگ') }),
    h('p', {
      class: 'muted',
      text: tr(
        'Unlocks seasonal Persian Termeh & Lapis card backs, Imperial table baizes, and profile signets. Never affects card deals, AI decisions, or match scoring.',
        'شامل پشت‌کارت‌های ترمه و لاجورد، میزهای شاهانه و قاب‌های ویژه پروفایل. هیچ تاثیری بر پخش کارت یا امتیازات ندارد.',
      ),
    }),
    h('ul', { class: 'rules-list' }, [
      h('li', { text: tr('Cosmetic-only items — zero gameplay advantage, zero cash wagering.', 'فقط آیتم‌های ظاهری — بدون هیچ برتری در بازی یا شرط‌بندی مالی.') }),
      h('li', {
        text: tr(
          'Store billing adapter status: Disconnected (requires Cafe Bazaar / Myket / Google Play / App Store server credentials).',
          'وضعیت درگاه فروشگاهی: غیرفعال در این محیط (نیازمند تنظیم کلید سرور کافه‌بازار / مایکت / گوگل‌پلی).',
        ),
      }),
    ]),
    h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, [
      h(
        'button',
        {
          class: 'btn btn--primary',
          attrs: { type: 'button', 'data-testid': 'subscribe-btn' },
          on: {
            click: async () => {
              if (!isSignedIn()) {
                navigate('/signin');
                return;
              }
              try {
                await api.purchase('cb_midnight', { provider: 'store_pass', payload: 'patron_monthly' });
              } catch (err) {
                const msg =
                  err instanceof ApiError
                    ? `${err.code}: ${err.message}`
                    : tr('Store billing is not configured on this server', 'درگاه پرداخت روی این سرور تنظیم نشده است');
                toast(msg, 'info');
              }
            },
          },
        },
        [tr('Verify Store Pass (501 Boundary)', 'بررسی اشتراک فروشگاهی')],
      ),
      h(
        'button',
        {
          class: 'btn btn--ghost',
          attrs: { type: 'button' },
          on: { click: () => navigate('/shop') },
        },
        [tr('Claim free cosmetics in Shop', 'دریافت آیتم‌های رایگان در فروشگاه')],
      ),
    ]),
  ]);

  host.replaceChildren(
    shell({
      content: h('div', { class: 'narrow stack' }, [
        pageHeader(
          tr('Salon Patron Pass & Billing Status', 'اشتراک تالار و وضعیت پرداخت'),
          tr('Transparent cosmetic-only monetization boundary.', 'مرز شفاف پرداخت‌های درون‌برنامه‌ای (صرفاً ظاهری).'),
          backButton(),
        ),
        panel,
      ]),
      active: 'shop',
    }),
  );
}
