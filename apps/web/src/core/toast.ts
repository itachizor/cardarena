import { h } from './dom.js';

export type ToastKind = 'info' | 'ok' | 'danger';

export function toast(message: string, kind: ToastKind = 'info', timeoutMs = 3600): void {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const node = h('div', {
    class: `toast${kind === 'danger' ? ' toast--danger' : kind === 'ok' ? ' toast--ok' : ''}`,
    text: message,
    attrs: { role: kind === 'danger' ? 'alert' : 'status', tabindex: '0', title: message },
  });
  host.appendChild(node);

  // Tapping dismisses early: on a phone a toast can sit over the content the
  // player is about to use, so it must never be in the way for long.
  const dismiss = (): void => {
    if (!node.isConnected) return;
    node.style.opacity = '0';
    node.style.transition = 'opacity 200ms ease';
    window.setTimeout(() => node.remove(), 220);
  };
  node.addEventListener('click', dismiss);
  node.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') dismiss();
  });
  window.setTimeout(dismiss, timeoutMs);
}
