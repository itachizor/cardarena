import { allMeta } from '@cardarena/games';
import { navigate } from '../app/router.js';
import { pageHeader, shell } from '../components/shell.js';
import { h } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang } from '../core/i18n.js';
import { markOnboardingSeen } from '../core/settings.js';

export function onboardingScreen(host: HTMLElement): void {
  let step = 0;
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
  const totalGamesCount = allMeta().length;

  const steps = [
    {
      title: tr(`1. ${totalGamesCount} Complete Card Games`, `۱. ${n(totalGamesCount)} بازی کامل ورق`),
      body: tr(
        `CardArena 2.1 brings together ${totalGamesCount} classic Persian and international card games — Hokm, Pasur, Shelem, Rummy, Spades, Hearts, Cribbage, Pinochle, Skat, Belote, Solitaire Klondike, Blackjack, and more.`,
        `کارت‌آرِنا ۲.۱ مجموعه ${n(totalGamesCount)} بازی اصیل ایرانی و جهانی را گرد هم آورده است: حکم، پاسور، شلم، رامی، پیک، دل، کریباج، پینوکل، اسکات، بلوت، سولیتیر، بلک‌جک و ده‌ها بازی دیگر.`,
      ),
    },
    {
      title: tr('2. Fair AI & Authoritative Online Rooms', '۲. هوش مصنوعی منصفانه و اتاق‌های آنلاین واقعی'),
      body: tr(
        'Offline bots never peek at hidden cards. Online rooms run on an authoritative WebSocket server where private hands never leave the server.',
        'هوش مصنوعی آفلاین هرگز به کارت‌های پنهان نگاه نمی‌کند و اتاق‌های آنلاین روی سرور معتبر اجرا می‌شوند.',
      ),
    },
    {
      title: tr('3. Pure Skill & Cosmetic Customization', '۳. رقابت مهارتی و شخصی‌سازی ظاهری'),
      body: tr(
        'Every game is played for skill and match points only — never real-money wagering. Claim free card backs, table themes, avatars, and frames in the Shop.',
        'تمام بازی‌ها صرفاً مهارتی هستند و هیچ‌گونه شرط‌بندی مالی وجود ندارد. پشت‌کارت‌ها، تم‌های میز و نشان‌های رایگان را در فروشگاه دریافت کنید.',
      ),
    },
  ];

  function render(): void {
    const cur = steps[step];
    const panel = h('section', { class: 'panel panel--pad stack', attrs: { 'data-testid': 'onboarding-panel' } }, [
      h('div', { class: 'eyebrow', text: `${tr('Step', 'گام')} ${n(step + 1)} / ${n(steps.length)}` }),
      h('h2', { class: 'section-title', text: cur.title }),
      h('p', { class: 'muted', text: cur.body }),
      h(
        'div',
        { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
        allMeta().map((g) => h('span', { class: 'badge', text: lang === 'fa' ? g.name.fa : g.name.en })),
      ),
      h('div', { class: 'row', style: { gap: '8px', marginTop: '12px' } }, [
        step > 0
          ? h(
              'button',
              {
                class: 'btn btn--ghost',
                attrs: { type: 'button', 'data-testid': 'onboarding-prev' },
                on: {
                  click: () => {
                    step -= 1;
                    render();
                  },
                },
              },
              [tr('Previous', 'قبلی')],
            )
          : null,
        step < steps.length - 1
          ? h(
              'button',
              {
                class: 'btn btn--primary',
                attrs: { type: 'button', 'data-testid': 'onboarding-next' },
                on: {
                  click: () => {
                    step += 1;
                    render();
                  },
                },
              },
              [tr('Next', 'بعدی')],
            )
          : h(
              'button',
              {
                class: 'btn btn--primary',
                attrs: { type: 'button', 'data-testid': 'onboarding-finish' },
                on: {
                  click: () => {
                    markOnboardingSeen();
                    navigate('/');
                  },
                },
              },
              [tr('Enter the Salon', 'ورود به تالار')],
            ),
      ]),
    ]);

    host.replaceChildren(
      shell({
        content: h('div', { class: 'narrow stack' }, [
          pageHeader(tr('Welcome to CardArena 2.0', 'خوش آمدید به کارت‌آرِنا ۲.۰')),
          panel,
        ]),
        active: 'home',
      }),
    );
  }

  render();
}
