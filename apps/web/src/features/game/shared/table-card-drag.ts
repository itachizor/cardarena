export function bindTableCardDrag(
  card: HTMLElement,
  stack: readonly HTMLElement[],
  destinations: ReadonlyMap<HTMLElement, () => void>,
  recordSource: (cardId: string, rect: DOMRect) => void,
  registerCleanup: (cleanup: () => void) => void,
): void {
  let cancel: (() => void) | undefined;
  let dragConsumesClick = false;
  card.addEventListener('click', (event) => {
    if (!dragConsumesClick || event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  registerCleanup(() => cancel?.());
  card.classList.add('sol-drag-source');
  card.addEventListener('pointerdown', (start) => {
    if (!start.isPrimary || start.button !== 0) return;
    cancel?.();
    dragConsumesClick = false;
    const listeners = new AbortController();
    const { signal } = listeners;
    let preview: HTMLElement | undefined;

    const hitTest = (event: PointerEvent) => {
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      return Array.from(destinations.keys()).find((target) => target.contains(hit));
    };
    const cleanup = () => {
      cancel = undefined;
      listeners.abort();
      preview?.remove();
      for (const item of stack) item.classList.remove('sol-drag-origin');
      for (const target of destinations.keys()) target.classList.remove('sol-drag-target', 'sol-drag-hover');
    };

    cancel = cleanup;

    window.addEventListener('pointermove', (event) => {
      if (event.pointerId !== start.pointerId) return;
      if (!card.isConnected) {
        cleanup();
        return;
      }
      const x = event.clientX - start.clientX;
      const y = event.clientY - start.clientY;
      if (!preview) {
        if (Math.hypot(x, y) < 6) return;
        dragConsumesClick = true;
        card.setPointerCapture(event.pointerId);
        preview = document.createElement('div');
        preview.className = 'sol-drag-preview';
        preview.setAttribute('aria-hidden', 'true');
        for (const item of stack) {
          const rect = item.getBoundingClientRect();
          const copy = item.cloneNode(true) as HTMLElement;
          copy.removeAttribute('data-testid');
          copy.tabIndex = -1;
          copy.style.cssText = `position:absolute;inset:auto;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;margin:0;transform:none`;
          preview.append(copy);
          item.classList.add('sol-drag-origin');
        }
        document.body.append(preview);
        for (const target of destinations.keys()) target.classList.add('sol-drag-target');
      }
      preview.style.transform = `translate3d(${x}px,${y}px,0)`;
      const hovered = hitTest(event);
      for (const target of destinations.keys()) target.classList.toggle('sol-drag-hover', target === hovered);
    }, { signal });

    window.addEventListener('pointerup', (event) => {
      if (event.pointerId !== start.pointerId) return;
      if (preview) {
        const drop = hitTest(event);
        if (drop) {
          for (const copy of preview.querySelectorAll<HTMLElement>('[data-card-id]')) {
            recordSource(copy.dataset.cardId!, copy.getBoundingClientRect());
          }
        }
        cleanup();
        if (drop) destinations.get(drop)?.();
        return;
      }
      cleanup();
    }, { signal });
    window.addEventListener('pointercancel', (event) => {
      if (event.pointerId === start.pointerId) cleanup();
    }, { signal });
    card.addEventListener('lostpointercapture', cleanup, { signal });
    window.addEventListener('blur', cleanup, { signal });
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !preview) return;
      event.preventDefault();
      cleanup();
    }, { signal });
  });
}
