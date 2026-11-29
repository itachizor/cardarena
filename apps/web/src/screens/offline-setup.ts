import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { t } from '../core/i18n.js';
import { getSettings, updateSettings, type Difficulty } from '../core/settings.js';
import { shell } from '../components/shell.js';
import { navigate } from '../app/router.js';
import { OfflineGame, setActiveOfflineGame } from '../features/offline/controller.js';
import { toast } from '../core/toast.js';
import { playCue, unlockAudio } from '../core/sound.js';

const DIFFICULTIES: { id: Difficulty; label: string; desc: string }[] = [
  { id: 'easy', label: 'offline.setup.easy', desc: 'offline.setup.easy.desc' },
  { id: 'medium', label: 'offline.setup.medium', desc: 'offline.setup.medium.desc' },
  { id: 'hard', label: 'offline.setup.hard', desc: 'offline.setup.hard.desc' },
];

export function offlineSetupScreen(host: HTMLElement): void {
  const settings = getSettings();
  let difficulty: Difficulty = settings.difficulty;
  let targetScore = 7;

  const nameInput = h('input', {
    class: 'input',
    attrs: {
      type: 'text',
      maxlength: '24',
      placeholder: t('offline.setup.name'),
      'aria-label': t('offline.setup.name'),
      'data-testid': 'offline-name',
      autocomplete: 'nickname',
    },
  });
  nameInput.value = settings.playerName;

  const difficultyButtons = DIFFICULTIES.map((option) =>
    h(
      'button',
      {
        class: 'difficulty-option',
        attrs: {
          type: 'button',
          'aria-pressed': String(option.id === difficulty),
          'data-testid': `difficulty-${option.id}`,
        },
        on: {
          click: () => {
            difficulty = option.id;
            updateSettings({ difficulty: option.id });
            for (const [index, button] of difficultyButtons.entries()) {
              button.setAttribute('aria-pressed', String(DIFFICULTIES[index].id === difficulty));
            }
          },
        },
      },
      [h('b', { text: t(option.label as never) }), h('span', { text: t(option.desc as never) })],
    ),
  );

  const scoreSelect = h(
    'select',
    {
      class: 'select',
      attrs: { 'aria-label': t('offline.setup.target'), 'data-testid': 'offline-target' },
    },
    [5, 7, 9].map((score) => h('option', { attrs: { value: String(score) }, text: n(score) })),
  ) as HTMLSelectElement;
  scoreSelect.value = '7';
  scoreSelect.addEventListener('change', () => {
    targetScore = Number(scoreSelect.value) || 7;
  });

  const form = h('form', {
    class: 'panel panel--pad stack',
    attrs: { 'data-testid': 'offline-setup-form' },
    on: {
      submit: (event) => {
        event.preventDefault();
        const playerName = nameInput.value.trim() || (settings.lang === 'fa' ? 'بازیکن' : 'Player');
        updateSettings({ playerName, difficulty });
        unlockAudio();
        playCue('deal');
        const game = new OfflineGame(
          { playerName, difficulty, targetScore },
          (won) => toast(won ? t('table.matchEnd.win') : t('table.matchEnd.lose'), won ? 'ok' : 'info'),
        );
        setActiveOfflineGame(game);
        navigate('/game/offline');
      },
    },
  });

  form.append(
    h('div', { class: 'field' }, [h('label', { text: t('offline.setup.name'), attrs: { for: 'offline-name' } }), nameInput]),
    h('div', { class: 'field' }, [
      h('span', { class: 'settings-row__title', text: t('offline.setup.difficulty') }),
      h('div', { class: 'difficulty-grid' }, difficultyButtons),
    ]),
    h('div', { class: 'field', style: { 'max-width': '180px' } }, [
      h('label', { text: t('offline.setup.target') }),
      scoreSelect,
    ]),
    h('p', { class: 'form-hint', text: t('offline.setup.hint') }),
    h('div', { class: 'row', style: { 'margin-top': 'var(--sp-2)' } }, [
      h(
        'button',
        {
          class: 'btn btn--primary',
          attrs: { type: 'submit', 'data-testid': 'start-offline' },
        },
        [icon('bot', 18), t('offline.setup.start')],
      ),
      h(
        'button',
        {
          class: 'btn btn--ghost',
          attrs: { type: 'button' },
          on: { click: () => navigate('/') },
        },
        [t('common.cancel')],
      ),
    ]),
  );

  const content = h('div', { class: 'narrow stack' }, [
    h('div', { class: 'screen-head' }, [
      h('div', { class: 'screen-head__text' }, [
        h('p', { class: 'eyebrow', text: t('common.offline') }),
        h('h1', { class: 'screen-title', text: t('offline.setup.title') }),
        h('p', { class: 'screen-sub', text: t('offline.setup.subtitle') }),
      ]),
    ]),
    form,
  ]);

  host.replaceChildren(shell({ content, active: 'home' }));
}
