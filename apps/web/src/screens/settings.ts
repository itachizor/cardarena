import { refreshRoute } from '../app/router.js';
import { pageHeader, shell } from '../components/shell.js';
import { h } from '../core/dom.js';
import { getActiveLang, t } from '../core/i18n.js';
import { confirmModal } from '../core/modal.js';
import {
  getSettings,
  resetSettings,
  updateSettings,
  type AnimationIntensity,
  type Difficulty,
  type MotionPreference,
  type ThemeId,
} from '../core/settings.js';
import { unlockAudio } from '../core/sound.js';
import { toast } from '../core/toast.js';

function segmented<T extends string>(
  options: { id: T; label: string; testId: string }[],
  current: T,
  onSelect: (value: T) => void,
): HTMLElement {
  const buttons = options.map((option) =>
    h(
      'button',
      {
        attrs: {
          type: 'button',
          'aria-pressed': String(option.id === current),
          'data-testid': option.testId,
        },
        text: option.label,
        on: {
          click: () => {
            for (const [index, button] of buttons.entries()) {
              button.setAttribute('aria-pressed', String(options[index].id === option.id));
            }
            onSelect(option.id);
          },
        },
      },
    ),
  );
  return h('div', { class: 'segmented', attrs: { role: 'group' } }, buttons);
}

export function settingsScreen(host: HTMLElement): void {
  const settings = getSettings();
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  const languageRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: t('settings.language') }),
      h('span', { class: 'settings-row__desc', text: t('settings.language.body') }),
    ]),
    segmented<'en' | 'fa'>(
      [
        { id: 'en', label: 'English', testId: 'lang-en' },
        { id: 'fa', label: 'فارسی', testId: 'lang-fa' },
      ],
      settings.lang,
      (nextLang) => {
        updateSettings({ lang: nextLang });
        refreshRoute();
      },
    ),
  ]);

  const difficultyRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: t('settings.difficulty') }),
      h('span', { class: 'settings-row__desc', text: t('offline.setup.hint') }),
    ]),
    segmented<Difficulty>(
      [
        { id: 'easy', label: t('offline.setup.easy'), testId: 'settings-easy' },
        { id: 'medium', label: t('offline.setup.medium'), testId: 'settings-medium' },
        { id: 'hard', label: t('offline.setup.hard'), testId: 'settings-hard' },
      ],
      settings.difficulty,
      (difficulty) => updateSettings({ difficulty }),
    ),
  ]);

  const soundRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: t('settings.sound') }),
      h('span', { class: 'settings-row__desc', text: t('settings.sound.body') }),
    ]),
    h('button', {
      class: 'switch',
      attrs: {
        type: 'button',
        role: 'switch',
        'aria-checked': String(settings.sound),
        'aria-label': t('settings.sound'),
        'data-testid': 'settings-sound',
      },
      on: {
        click: (event) => {
          const button = event.currentTarget as HTMLButtonElement;
          const next = button.getAttribute('aria-checked') !== 'true';
          button.setAttribute('aria-checked', String(next));
          updateSettings({ sound: next });
        },
      },
    }),
  ]);

  const musicRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: tr('Ambient salon music', 'موسیقی ملایم تالار') }),
      h('span', {
        class: 'settings-row__desc',
        text: tr('Soft WebAudio chord pad after interaction (never autoplays).', 'پخش آکورد ملایم پس از تعامل کاربر (بدون پخش خودکار).'),
      }),
    ]),
    h('button', {
      class: 'switch',
      attrs: {
        type: 'button',
        role: 'switch',
        'aria-checked': String(settings.music),
        'aria-label': tr('Ambient salon music', 'موسیقی ملایم تالار'),
        'data-testid': 'settings-music',
      },
      on: {
        click: (event) => {
          const button = event.currentTarget as HTMLButtonElement;
          const next = button.getAttribute('aria-checked') !== 'true';
          button.setAttribute('aria-checked', String(next));
          updateSettings({ music: next });
          if (next) unlockAudio();
        },
      },
    }),
  ]);

  const hapticsRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: tr('Haptic feedback', 'لرزش لمسی (Haptics)') }),
      h('span', {
        class: 'settings-row__desc',
        text: tr('Subtle tactile vibration on card plays and captures on Android devices.', 'لرزش لطیف هنگام بازی و جمع کردن کارت در دستگاه‌های اندروید.'),
      }),
    ]),
    h('button', {
      class: 'switch',
      attrs: {
        type: 'button',
        role: 'switch',
        'aria-checked': String(settings.haptics),
        'aria-label': tr('Haptic feedback', 'لرزش لمسی'),
        'data-testid': 'settings-haptics',
      },
      on: {
        click: (event) => {
          const button = event.currentTarget as HTMLButtonElement;
          const next = button.getAttribute('aria-checked') !== 'true';
          button.setAttribute('aria-checked', String(next));
          updateSettings({ haptics: next });
        },
      },
    }),
  ]);

  const animRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: tr('Animation intensity', 'شدت انیمیشن‌ها') }),
      h('span', {
        class: 'settings-row__desc',
        text: tr('Control card movement flair and table transitions.', 'تنظیم سرعت و جلوه حرکت کارت‌ها.'),
      }),
    ]),
    segmented<AnimationIntensity>(
      [
        { id: 'full', label: tr('Full', 'کامل'), testId: 'anim-full' },
        { id: 'subtle', label: tr('Subtle', 'ملایم'), testId: 'anim-subtle' },
        { id: 'minimal', label: tr('Minimal', 'حداقل'), testId: 'anim-minimal' },
      ],
      settings.animationIntensity,
      (animationIntensity) => updateSettings({ animationIntensity }),
    ),
  ]);

  const motionRow = h('div', { class: 'settings-row' }, [
    h('div', { class: 'settings-row__text' }, [
      h('span', { class: 'settings-row__title', text: t('settings.motion') }),
      h('span', { class: 'settings-row__desc', text: t('settings.motion.body') }),
    ]),
    segmented<MotionPreference>(
      [
        { id: 'system', label: t('settings.motion.system'), testId: 'motion-system' },
        { id: 'full', label: t('settings.motion.full'), testId: 'motion-full' },
        { id: 'reduced', label: t('settings.motion.reduced'), testId: 'motion-reduced' },
      ],
      settings.motion,
      (motion) => updateSettings({ motion }),
    ),
  ]);

  const themeButtons = (['classic', 'noir', 'sand'] as ThemeId[]).map((theme) =>
    h(
      'button',
      {
        class: `theme-swatch theme-swatch--${theme}`,
        attrs: { type: 'button', 'aria-pressed': String(settings.theme === theme), 'data-testid': `theme-${theme}` },
        on: {
          click: (event) => {
            const current = event.currentTarget as HTMLElement;
            updateSettings({ theme });
            for (const button of themeButtons) {
              button.setAttribute('aria-pressed', String(button === current));
            }
          },
        },
      },
      [
        h('span', { class: 'theme-swatch__felt' }),
        h('span', { text: t(`settings.theme.${theme}` as never) }),
      ],
    ),
  );

  const content = h('div', { class: 'stack' }, [
    pageHeader(t('settings.title')),
    h('section', { class: 'settings-section' }, [languageRow, difficultyRow]),
    h('section', { class: 'settings-section' }, [soundRow, musicRow, hapticsRow, animRow, motionRow]),
    h('section', { class: 'settings-section' }, [
      h('div', { class: 'settings-row' }, [
        h('div', { class: 'settings-row__text' }, [
          h('span', { class: 'settings-row__title', text: t('settings.theme') }),
          h('span', { class: 'settings-row__desc', text: t('settings.theme.hint') }),
        ]),
      ]),
      h('div', { class: 'theme-options' }, themeButtons),
    ]),
    h('section', { class: 'settings-section' }, [
      h('div', { class: 'settings-row' }, [
        h('div', { class: 'settings-row__text' }, [
          h('span', { class: 'settings-row__title', text: t('settings.about') }),
          h('span', { class: 'settings-row__desc', text: t('settings.about.body') }),
        ]),
      ]),
      h('div', { class: 'row' }, [
        h(
          'button',
          {
            class: 'btn btn--danger btn--sm',
            attrs: { type: 'button', 'data-testid': 'reset-settings' },
            on: {
              click: async () => {
                const confirmed = await confirmModal({
                  title: t('settings.reset'),
                  body: t('settings.resetConfirm'),
                  confirmLabel: t('settings.reset'),
                  cancelLabel: t('common.cancel'),
                  danger: true,
                });
                if (!confirmed) return;
                resetSettings();
                toast(t('settings.reset'), 'ok');
                refreshRoute();
              },
            },
          },
          [t('settings.reset')],
        ),
      ]),
    ]),
  ]);

  host.replaceChildren(shell({ content, active: 'settings' }));
}
