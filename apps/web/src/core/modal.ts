import { h } from './dom.js';
import { t } from './i18n.js';

export interface ModalAction {
  label: string;
  variant?: 'primary' | 'ghost' | 'danger';
  onSelect?: () => void;
  closeOnSelect?: boolean;
  testId?: string;
}

export interface ModalOptions {
  title: string;
  body?: string | HTMLElement;
  actions?: ModalAction[];
  dismissible?: boolean;
  onClose?: () => void;
}

let activeClose: (() => void) | null = null;

export function closeModal(): void {
  activeClose?.();
}

export function openModal(options: ModalOptions): () => void {
  const host = document.getElementById('modal-host');
  if (!host) return () => undefined;
  closeModal();
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const dismissible = options.dismissible !== false;
  let closed = false;

  const teardownDom = () => {
    if (closed) return false;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (activeClose === close) {
      activeClose = null;
    }
    if (previouslyFocused && previouslyFocused.isConnected) {
      try {
        previouslyFocused.focus();
      } catch {
        // Ignore focus errors on detached/disabled nodes.
      }
    }
    return true;
  };

  const close = () => {
    if (!teardownDom()) return;
    options.onClose?.();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && dismissible) {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const focusables = dialog.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const actions = (options.actions ?? [{ label: t('common.close'), variant: 'ghost' }]).map((action) =>
    h(
      'button',
      {
        class: `btn ${action.variant === 'primary' ? 'btn--primary' : action.variant === 'danger' ? 'btn--danger' : 'btn--ghost'}`,
        text: action.label,
        attrs: {
          type: 'button',
          ...(action.testId ? { 'data-testid': action.testId } : {}),
        },
        on: {
          click: () => {
            if (action.closeOnSelect !== false) {
              const didClose = teardownDom();
              action.onSelect?.();
              if (didClose) {
                options.onClose?.();
              }
            } else {
              action.onSelect?.();
            }
          },
        },
      },
    ),
  );

  const dialog = h(
    'div',
    {
      class: 'modal',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': options.title },
    },
    h('div', { class: 'stack' }, [
      h('h2', { class: 'section-title', text: options.title }),
      typeof options.body === 'string'
        ? h('p', { class: 'muted', text: options.body })
        : options.body ?? null,
      h('div', { class: 'row', style: { 'justify-content': 'flex-end', 'margin-top': 'var(--sp-3)' } }, actions),
    ]),
  );

  const backdrop = h('div', {
    class: 'modal-backdrop',
    attrs: { 'data-testid': 'modal' },
  });
  backdrop.appendChild(dialog);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop && dismissible) close();
  });
  document.addEventListener('keydown', onKey);
  host.appendChild(backdrop);
  activeClose = close;
  const focusTarget = dialog.querySelector<HTMLElement>('button, input');
  focusTarget?.focus();
  return close;
}

export function confirmModal(options: {
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const close = openModal({
      title: options.title,
      body: options.body,
      dismissible: true,
      onClose: () => finish(false),
      actions: [
        {
          label: options.cancelLabel ?? t('common.cancel'),
          variant: 'ghost',
          testId: 'modal-cancel',
          onSelect: () => finish(false),
        },
        {
          label: options.confirmLabel,
          variant: options.danger ? 'danger' : 'primary',
          testId: 'modal-confirm',
          onSelect: () => {
            finish(true);
            close();
          },
        },
      ],
    });
  });
}
