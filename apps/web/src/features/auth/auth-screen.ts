import { h } from '../../core/dom.js';
import { t, type StringKey } from '../../core/i18n.js';
import { api, ApiError } from '../../core/api.js';
import { shell } from '../../components/shell.js';
import { navigate, refreshRoute } from '../../app/router.js';
import { toast } from '../../core/toast.js';
import { unlockAudio, playCue } from '../../core/sound.js';

type Mode = 'login' | 'register';

const ERROR_KEYS: Record<string, StringKey> = {
  INVALID_CREDENTIALS: 'auth.error.INVALID_CREDENTIALS',
  ACCOUNT_SUSPENDED: 'auth.error.ACCOUNT_SUSPENDED',
  USERNAME_TAKEN: 'auth.error.USERNAME_TAKEN',
  VALIDATION: 'auth.error.VALIDATION',
  RATE_LIMITED: 'auth.error.RATE_LIMITED',
  NETWORK: 'auth.error.NETWORK',
};

export function authScreen(host: HTMLElement): void {
  let mode: Mode = 'login';
  let busy = false;

  const errorBox = h('p', { class: 'form-error', attrs: { role: 'alert', 'data-testid': 'auth-error' } });
  errorBox.hidden = true;

  const username = h('input', {
    class: 'input',
    attrs: {
      name: 'username',
      type: 'text',
      autocomplete: 'username',
      required: 'true',
      minlength: '3',
      maxlength: '20',
      'data-testid': 'auth-username',
      'aria-label': t('auth.username'),
    },
  });
  const password = h('input', {
    class: 'input',
    attrs: {
      name: 'password',
      type: 'password',
      autocomplete: 'current-password',
      required: 'true',
      minlength: '10',
      maxlength: '72',
      'data-testid': 'auth-password',
      'aria-label': t('auth.password'),
    },
  });
  const displayName = h('input', {
    class: 'input',
    attrs: {
      name: 'displayName',
      type: 'text',
      autocomplete: 'nickname',
      minlength: '2',
      maxlength: '24',
      'data-testid': 'auth-display-name',
      'aria-label': t('auth.displayName'),
    },
  });

  const displayField = h('div', { class: 'field' }, [
    h('label', { text: t('auth.displayName'), attrs: { for: 'displayName' } }),
    displayName,
    h('span', { class: 'form-hint', text: t('auth.displayName.hint') }),
  ]);
  displayField.hidden = true;

  const passwordHint = h('span', { class: 'form-hint', text: t('auth.password.hint') });

  const submit = h('button', {
    class: 'btn btn--primary',
    attrs: { type: 'submit', 'data-testid': 'auth-submit', style: 'width:100%' },
    text: t('auth.submit.login'),
  });

  const tabLogin = h('button', {
    class: 'auth-tab',
    attrs: { type: 'button', role: 'tab', 'aria-selected': 'true', 'data-testid': 'auth-tab-login' },
    text: t('auth.login'),
  });
  const tabRegister = h('button', {
    class: 'auth-tab',
    attrs: { type: 'button', role: 'tab', 'aria-selected': 'false', 'data-testid': 'auth-tab-register' },
    text: t('auth.register'),
  });

  const setMode = (next: Mode) => {
    mode = next;
    tabLogin.setAttribute('aria-selected', String(next === 'login'));
    tabRegister.setAttribute('aria-selected', String(next === 'register'));
    displayField.hidden = next !== 'register';
    displayName.required = next === 'register';
    password.setAttribute('autocomplete', next === 'register' ? 'new-password' : 'current-password');
    submit.textContent = next === 'register' ? t('auth.submit.register') : t('auth.submit.login');
    passwordHint.textContent = next === 'register' ? t('auth.password.hint') : '';
    errorBox.hidden = true;
  };

  tabLogin.addEventListener('click', () => setMode('login'));
  tabRegister.addEventListener('click', () => setMode('register'));

  const form = h(
    'form',
    {
      class: 'panel panel--pad stack',
      attrs: { 'data-testid': 'auth-form', novalidate: 'true' },
      on: {
        submit: async (event) => {
          event.preventDefault();
          if (busy) return;
          errorBox.hidden = true;
          busy = true;
          submit.setAttribute('disabled', 'true');
          try {
            if (mode === 'register') {
              await api.register({
                username: username.value.trim(),
                password: password.value,
                displayName: displayName.value.trim() || username.value.trim(),
              });
              toast(t('auth.welcome', { name: displayName.value.trim() || username.value.trim() }), 'ok');
            } else {
              const session = await api.login({ username: username.value.trim(), password: password.value });
              toast(t('auth.welcome', { name: session.user.displayName }), 'ok');
            }
            unlockAudio();
            playCue('ready');
            if (window.location.hash.startsWith('#/signin')) {
              navigate('/online');
            } else {
              refreshRoute();
            }
          } catch (error) {
            const code = error instanceof ApiError ? error.code : 'NETWORK';
            errorBox.textContent = t(ERROR_KEYS[code] ?? 'auth.error.NETWORK');
            errorBox.hidden = false;
          } finally {
            busy = false;
            submit.removeAttribute('disabled');
          }
        },
      },
    },
    h('div', { class: 'auth-tabs', attrs: { role: 'tablist' } }, [tabLogin, tabRegister]),
    errorBox,
    h('div', { class: 'field' }, [
      h('label', { text: t('auth.username'), attrs: { for: 'username' } }),
      username,
      h('span', { class: 'form-hint', text: t('auth.username.hint') }),
    ]),
    displayField,
    h('div', { class: 'field' }, [
      h('label', { text: t('auth.password'), attrs: { for: 'password' } }),
      password,
      passwordHint,
    ]),
    submit,
    h('p', { class: 'muted small', style: { 'text-align': 'center' }, text: t('auth.guestNote') }),
    h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        attrs: { type: 'button' },
        on: { click: () => navigate('/play/offline') },
        style: { width: '100%' },
        text: t('home.offline.cta'),
      },
    ),
  );

  const content = h('div', { class: 'auth-card stack' }, [
    h('div', { class: 'screen-head__text', style: { 'text-align': 'center', margin: '0 auto' } }, [
      h('p', { class: 'eyebrow', text: t('home.hero.eyebrow') }),
      h('h1', { class: 'screen-title', text: t('auth.title') }),
      h('p', { class: 'screen-sub', text: t('auth.subtitle') }),
    ]),
    form,
  ]);

  host.replaceChildren(shell({ content, active: 'online' }));
}
