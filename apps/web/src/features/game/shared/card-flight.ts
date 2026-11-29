import { motionIsReduced } from '../../../core/settings.js';

export const DEFAULT_DOUBLE_TAP_MS = 350;
export const DRAG_THRESHOLD_PX = 8;

let configuredDoubleTapMs = DEFAULT_DOUBLE_TAP_MS;

export function getDoubleTapIntervalMs(): number {
  return configuredDoubleTapMs;
}

export function setDoubleTapIntervalMs(ms: number): void {
  configuredDoubleTapMs = Math.max(50, Math.floor(ms));
}

export type TapResult = 'ignored' | 'selected' | 'rearmed' | 'played';

export interface TapAttemptOptions {
  readonly canPlay: boolean;
  readonly source: 'pointer' | 'click' | 'keyboard';
  readonly now?: number;
}

/**
 * Tracks card selection and genuine double-tap activation for a card hand.
 *
 * Interaction model:
 * - 1st tap on a legal card selects it and records the tap timestamp.
 * - 2nd tap on the same selected card within `getDoubleTapIntervalMs()` (350 ms default)
 *   commits the play.
 * - 2nd tap on the same selected card AFTER the interval does NOT accidentally play it;
 *   instead it refreshes the tap timestamp (`'rearmed'`) while keeping the card selected,
 *   so a subsequent quick tap within the interval will play it.
 * - Keyboard activation (`Enter` / `Space` on an already-selected card) commits the play
 *   without requiring rapid double-press timing.
 * - Deduplicates `pointerup` followed immediately by the browser's synthetic `click`.
 */
export class DoubleTapTracker {
  private selectedCardId: string | null = null;
  private lastTapCardId: string | null = null;
  private lastTapTime = -Infinity;
  private lastPointerUpTime = -Infinity;
  private readonly committedCardIds = new Set<string>();

  getSelected(): string | null {
    return this.selectedCardId;
  }

  setSelected(cardId: string | null, now = Date.now()): void {
    this.selectedCardId = cardId;
    this.lastTapCardId = cardId;
    this.lastTapTime = cardId ? now : -Infinity;
  }

  clearCommitted(): void {
    this.committedCardIds.clear();
  }

  reset(): void {
    this.selectedCardId = null;
    this.lastTapCardId = null;
    this.lastTapTime = -Infinity;
    this.lastPointerUpTime = -Infinity;
    this.committedCardIds.clear();
  }

  syncHand(validCardIds: Iterable<string>): void {
    const valid = new Set(validCardIds);
    if (this.selectedCardId && !valid.has(this.selectedCardId)) {
      this.selectedCardId = null;
      this.lastTapCardId = null;
      this.lastTapTime = -Infinity;
    }
    for (const committed of [...this.committedCardIds]) {
      if (!valid.has(committed)) {
        this.committedCardIds.delete(committed);
      }
    }
  }

  handleTap(cardId: string, opts: TapAttemptOptions): TapResult {
    if (!opts.canPlay) return 'ignored';
    if (this.committedCardIds.has(cardId)) return 'ignored';

    const now = opts.now ?? Date.now();

    if (opts.source === 'pointer') {
      this.lastPointerUpTime = now;
    } else if (opts.source === 'click') {
      const sincePointerUp = now - this.lastPointerUpTime;
      if (sincePointerUp >= 0 && sincePointerUp < 85) {
        return 'ignored';
      }
    }

    const interval = getDoubleTapIntervalMs();
    if (this.selectedCardId === cardId) {
      const elapsed = now - this.lastTapTime;
      const withinWindow = this.lastTapCardId === cardId && elapsed >= 0 && elapsed <= interval;
      if (opts.source === 'keyboard' || withinWindow) {
        this.selectedCardId = null;
        this.lastTapCardId = null;
        this.lastTapTime = -Infinity;
        this.committedCardIds.add(cardId);
        return 'played';
      }
      // Late tap after the double-tap window: keep selected and re-arm timestamp without playing.
      this.lastTapCardId = cardId;
      this.lastTapTime = now;
      return 'rearmed';
    }

    this.selectedCardId = cardId;
    this.lastTapCardId = cardId;
    this.lastTapTime = now;
    return 'selected';
  }

  markPlayed(cardId: string): boolean {
    if (this.committedCardIds.has(cardId)) return false;
    this.committedCardIds.add(cardId);
    this.selectedCardId = null;
    this.lastTapCardId = null;
    this.lastTapTime = -Infinity;
    return true;
  }

  unmarkPlayed(cardId?: string): void {
    if (cardId) {
      this.committedCardIds.delete(cardId);
    } else {
      this.committedCardIds.clear();
    }
  }
}

export interface CardInteractionBindingOptions {
  readonly cardEl: HTMLElement;
  readonly cardId: string;
  readonly canInteract: () => boolean;
  readonly getDropZone: () => HTMLElement | null;
  readonly onTapActivate: (source: 'pointer' | 'click' | 'keyboard', sourceRect: DOMRect) => void;
  readonly onDragStart?: (cardId: string) => void;
  readonly onDragCommit: (releaseRect: DOMRect) => void;
  readonly onDragCancel?: () => void;
  readonly registerCleanup: (cleanup: () => void) => void;
}

export function isPointOverDropZone(clientX: number, clientY: number, dropZone: HTMLElement | null): boolean {
  if (!dropZone || !dropZone.isConnected) return false;
  const rect = dropZone.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    const pad = 12;
    return (
      clientX >= rect.left - pad &&
      clientX <= rect.right + pad &&
      clientY >= rect.top - pad &&
      clientY <= rect.bottom + pad
    );
  }
  if (typeof document.elementFromPoint === 'function') {
    const hit = document.elementFromPoint(clientX, clientY);
    if (hit && dropZone.contains(hit)) return true;
  }
  return false;
}

function stripTestAttributes(root: HTMLElement): void {
  root.removeAttribute('id');
  root.removeAttribute('data-testid');
  for (const child of root.querySelectorAll<HTMLElement>('[id], [data-testid]')) {
    child.removeAttribute('id');
    child.removeAttribute('data-testid');
  }
}

export function attachCardDragAndTap(options: CardInteractionBindingOptions): void {
  const { cardEl, cardId, canInteract, getDropZone, onTapActivate, onDragStart, onDragCommit, onDragCancel, registerCleanup } =
    options;

  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let offsetX = 36;
  let offsetY = 50;
  let initialRect: DOMRect = new DOMRect(0, 0, 72, 100);
  let dragging = false;
  let ghost: HTMLElement | null = null;
  let snapBackGhost: HTMLElement | null = null;
  let snapBackTimer: number | null = null;
  let suppressClickUntil = -Infinity;

  const setDropZoneActive = (active: boolean) => {
    const zone = getDropZone();
    if (!zone) return;
    zone.classList.toggle('drop-zone--active', active);
    if (active) {
      zone.setAttribute('data-drop-active', 'true');
    } else {
      zone.removeAttribute('data-drop-active');
    }
  };

  const removeGhostImmediate = () => {
    if (snapBackTimer !== null) {
      window.clearTimeout(snapBackTimer);
      snapBackTimer = null;
    }
    if (snapBackGhost) {
      snapBackGhost.remove();
      snapBackGhost = null;
    }
    if (ghost) {
      ghost.remove();
      ghost = null;
    }
    cardEl.classList.remove('card--dragging-source', 'ca-card--dragging-source');
    cardEl.removeAttribute('data-dragging');
    setDropZoneActive(false);
  };

  const detachWindowListeners = () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
  };

  const createGhost = () => {
    const clone = cardEl.cloneNode(true) as HTMLElement;
    stripTestAttributes(clone);
    clone.classList.remove('card--selected', 'ca-card--selected', 'card--dragging-source', 'ca-card--dragging-source');
    clone.classList.add('card-drag-ghost');
    clone.setAttribute('data-testid', 'drag-ghost');
    clone.setAttribute('data-drag-card-id', cardId);
    clone.setAttribute('aria-hidden', 'true');
    clone.removeAttribute('disabled');
    const width = initialRect.width > 0 ? initialRect.width : 72;
    const height = initialRect.height > 0 ? initialRect.height : 100;
    clone.style.position = 'fixed';
    clone.style.left = `${initialRect.left}px`;
    clone.style.top = `${initialRect.top}px`;
    clone.style.transform = 'translate3d(0px, 0px, 0px)';
    clone.style.width = `${ width }px`;
    clone.style.height = `${ height }px`;
    clone.style.margin = '0';
    clone.style.pointerEvents = 'none';
    clone.style.zIndex = '100';
    document.body.appendChild(clone);
    return clone;
  };

  const snapGhostBackToHand = () => {
    if (!ghost) {
      removeGhostImmediate();
      return;
    }
    const targetRect = cardEl.isConnected ? cardEl.getBoundingClientRect() : initialRect;
    if (motionIsReduced() || targetRect.width === 0) {
      removeGhostImmediate();
      return;
    }
    const ghostEl = ghost;
    ghost = null;
    if (snapBackGhost && snapBackGhost !== ghostEl) {
      snapBackGhost.remove();
    }
    snapBackGhost = ghostEl;
    const baseLeft = Number.parseFloat(ghostEl.style.left) || initialRect.left;
    const baseTop = Number.parseFloat(ghostEl.style.top) || initialRect.top;
    const snapX = targetRect.left - baseLeft;
    const snapY = targetRect.top - baseTop;
    ghostEl.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease';
    ghostEl.style.transform = `translate3d(${snapX}px, ${snapY}px, 0px) scale(1) rotate(0deg)`;
    ghostEl.style.opacity = '0.85';
    setDropZoneActive(false);
    snapBackTimer = window.setTimeout(() => {
      snapBackTimer = null;
      if (snapBackGhost === ghostEl) {
        snapBackGhost = null;
      }
      ghostEl.remove();
      cardEl.classList.remove('card--dragging-source', 'ca-card--dragging-source');
      cardEl.removeAttribute('data-dragging');
    }, 165);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (activePointerId === null || event.pointerId !== activePointerId) return;
    if (!canInteract()) {
      cancelActiveDrag();
      return;
    }

    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const distance = Math.hypot(dx, dy);

    if (!dragging && distance >= DRAG_THRESHOLD_PX) {
      dragging = true;
      cardEl.classList.add('card--dragging-source', 'ca-card--dragging-source');
      cardEl.setAttribute('data-dragging', 'true');
      ghost = createGhost();
      onDragStart?.(cardId);
    }

    if (!dragging || !ghost) return;

    if (event.cancelable) {
      event.preventDefault();
    }

    const tilt = Math.max(-8, Math.min(8, dx * 0.06));
    // Keep pointer motion on the compositor: changing fixed-position left/top every
    // pointer event forced layout and made drag animation stutter on busy tables.
    ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0px) scale(1.06) rotate(${tilt.toFixed(2)}deg)`;

    const overZone = isPointOverDropZone(event.clientX, event.clientY, getDropZone());
    setDropZoneActive(overZone);
    ghost.classList.toggle('card-drag-ghost--over-target', overZone);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (activePointerId === null || event.pointerId !== activePointerId) return;
    const finishedPointerId = activePointerId;
    activePointerId = null;
    detachWindowListeners();
    try {
      if (cardEl.hasPointerCapture?.(finishedPointerId)) {
        cardEl.releasePointerCapture(finishedPointerId);
      }
    } catch {
      // Ignore pointer capture release errors in synthetic environments.
    }

    if (!dragging) {
      if (canInteract()) {
        const rect = cardEl.getBoundingClientRect();
        onTapActivate('pointer', rect);
      }
      return;
    }

    dragging = false;
    suppressClickUntil = Date.now() + 180;
    const dropZone = getDropZone();
    const validDrop = canInteract() && isPointOverDropZone(event.clientX, event.clientY, dropZone);

    if (validDrop) {
      const width = initialRect.width > 0 ? initialRect.width : 72;
      const height = initialRect.height > 0 ? initialRect.height : 100;
      const ghostRect = ghost?.getBoundingClientRect();
      const releaseRect =
        ghostRect && ghostRect.width > 0
          ? ghostRect
          : new DOMRect(event.clientX - offsetX, event.clientY - offsetY, width, height);
      removeGhostImmediate();
      onDragCommit(releaseRect);
    } else {
      snapGhostBackToHand();
      onDragCancel?.();
    }
  };

  const cancelActiveDrag = () => {
    if (activePointerId === null && !dragging && !ghost) return;
    const finishedPointerId = activePointerId;
    activePointerId = null;
    const wasDragging = dragging;
    dragging = false;
    detachWindowListeners();
    if (finishedPointerId !== null) {
      try {
        if (cardEl.hasPointerCapture?.(finishedPointerId)) {
          cardEl.releasePointerCapture(finishedPointerId);
        }
      } catch {
        // Ignore
      }
    }
    if (wasDragging) {
      suppressClickUntil = Date.now() + 180;
      snapGhostBackToHand();
      onDragCancel?.();
    } else {
      removeGhostImmediate();
    }
  };

  const onPointerCancel = (event: PointerEvent) => {
    if (activePointerId === null || event.pointerId !== activePointerId) return;
    cancelActiveDrag();
  };

  cardEl.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.isPrimary === false) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!canInteract()) return;

    removeGhostImmediate();
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    dragging = false;

    const rect = cardEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      initialRect = rect;
      offsetX = Math.max(8, Math.min(rect.width - 8, startX - rect.left));
      offsetY = Math.max(8, Math.min(rect.height - 8, startY - rect.top));
    } else {
      initialRect = new DOMRect(startX - 36, startY - 50, 72, 100);
      offsetX = 36;
      offsetY = 50;
    }

    try {
      cardEl.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore in environments without pointer capture table
    }

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  });

  cardEl.addEventListener('lostpointercapture', () => {
    if (activePointerId !== null && dragging) {
      cancelActiveDrag();
    }
  });

  cardEl.addEventListener('click', (event: MouseEvent) => {
    if (Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!canInteract()) {
      event.preventDefault();
      return;
    }
    const source: 'keyboard' | 'click' = event.detail === 0 ? 'keyboard' : 'click';
    onTapActivate(source, cardEl.getBoundingClientRect());
  });

  cardEl.addEventListener('dblclick', (event: MouseEvent) => {
    // Prevent native browser dblclick text selection or duplicate handler side effects.
    event.preventDefault();
  });

  registerCleanup(() => {
    detachWindowListeners();
    removeGhostImmediate();
    activePointerId = null;
    dragging = false;
  });
}

interface ActiveFlight {
  readonly cardId: string;
  readonly clone: HTMLElement;
  readonly destEl: HTMLElement;
  animation: Animation | null;
  timer: number | null;
  delayTimer: number | null;
  frame: number | null;
}

export interface CardFlightOptions {
  /** Override the natural-motion duration. Ignored when reduced motion is enabled. */
  readonly durationMs?: number;
  /** Small stagger for multi-card moves such as a deal or a solitaire stack. */
  readonly delayMs?: number;
  /** Start with the card back visible and flip the face in during the flight. */
  readonly flip?: boolean;
}

/**
 * Manages real source-to-destination FLIP / Web Animations API card travel
 * from a player's hand (or drag release point) or opponent's seat to the
 * central table slot, with safe cleanup on route unmount.
 */
export class CardFlightAnimator {
  private readonly sourceRects = new Map<string, DOMRect>();
  private readonly activeFlights = new Map<string, ActiveFlight>();

  recordSourceRect(cardId: string, rect: DOMRect | null | undefined): void {
    if (!rect) return;
    this.sourceRects.set(cardId, rect);
  }

  hasSourceRect(cardId: string): boolean {
    return this.sourceRects.has(cardId);
  }

  clearSourceRect(cardId?: string): void {
    if (cardId) {
      this.sourceRects.delete(cardId);
    } else {
      this.sourceRects.clear();
    }
  }

  getActiveFlightCount(): number {
    return this.activeFlights.size;
  }

  /**
   * Flies a card from its recorded source rect (or `fallbackSourceEl`'s bounding rect)
   * into `destEl`'s bounding rect. Web Animations API is preferred, with a CSS
   * transition fallback so the motion still works in browsers without WAAPI.
   */
  flyToDestination(
    cardId: string,
    destEl: HTMLElement | null,
    fallbackSourceEl?: HTMLElement | null,
    options: CardFlightOptions = {},
  ): boolean {
    const recorded = this.sourceRects.get(cardId);
    this.sourceRects.delete(cardId);
    if (!destEl || !destEl.isConnected) return false;

    // Cancel any existing flight for the same card id before measuring the new destination.
    this.finishFlight(cardId);

    const sourceRect = recorded ?? fallbackSourceEl?.getBoundingClientRect() ?? null;
    const destRect = destEl.getBoundingClientRect();
    if (
      !sourceRect ||
      sourceRect.width <= 0 ||
      sourceRect.height <= 0 ||
      destRect.width <= 0 ||
      destRect.height <= 0
    ) {
      return false;
    }

    const dx = sourceRect.left - destRect.left;
    const dy = sourceRect.top - destRect.top;
    if (Math.hypot(dx, dy) < 3 && Math.abs(sourceRect.width - destRect.width) < 3) {
      return false;
    }

    const reduced = motionIsReduced();
    const duration = reduced ? 75 : Math.max(190, Math.min(520, options.durationMs ?? 320));
    const delay = reduced ? 0 : Math.max(0, Math.min(180, options.delayMs ?? 0));
    const flip = Boolean(options.flip && !reduced);
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

    const clone = destEl.cloneNode(true) as HTMLElement;
    stripTestAttributes(clone);
    clone.classList.add('card-flight-clone');
    if (flip) clone.classList.add('card-flight-clone--deal');
    clone.setAttribute('data-flight-card-id', cardId);
    clone.setAttribute('aria-hidden', 'true');
    clone.style.position = 'fixed';
    clone.style.left = `${destRect.left}px`;
    clone.style.top = `${destRect.top}px`;
    clone.style.width = `${destRect.width}px`;
    clone.style.height = `${destRect.height}px`;
    clone.style.margin = '0';
    clone.style.pointerEvents = 'none';
    clone.style.zIndex = '95';
    clone.style.transformOrigin = 'top left';
    if (flip) {
      clone.style.setProperty('--flight-duration', `${duration}ms`);
      clone.style.setProperty('--flight-delay', `${delay}ms`);
    }

    const scaleX = Math.max(0.45, Math.min(1.45, sourceRect.width / destRect.width));
    const scaleY = Math.max(0.45, Math.min(1.45, sourceRect.height / destRect.height));
    const midX = dx * 0.38;
    const midY = dy * 0.38 - 14;
    const tiltDeg = Math.max(-9, Math.min(9, -dx * 0.035));
    const fromTransform =
      `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) ` +
      `scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)}) rotate(${tiltDeg.toFixed(2)}deg)`;
    const midTransform =
      `translate(${midX.toFixed(1)}px, ${midY.toFixed(1)}px) ` +
      `scale(1.06, 1.06) rotate(${(tiltDeg * 0.35).toFixed(2)}deg)`;
    const toTransform = 'translate(0px, 0px) scale(1, 1) rotate(0deg)';

    // Suppress the destination's own entry keyframe only after a valid flight is confirmed.
    destEl.classList.add('card--flight-managed');
    destEl.style.visibility = 'hidden';
    clone.style.transform = reduced ? 'scale(0.98)' : fromTransform;
    clone.style.opacity = reduced ? '0.72' : '0.94';
    document.body.appendChild(clone);

    const active: ActiveFlight = {
      cardId,
      clone,
      destEl,
      animation: null,
      timer: null,
      delayTimer: null,
      frame: null,
    };
    this.activeFlights.set(cardId, active);

    if (typeof clone.animate === 'function') {
      try {
        const frames: Keyframe[] = reduced
          ? [
              { opacity: 0.72, transform: 'scale(0.98)' },
              { opacity: 1, transform: 'scale(1)' },
            ]
          : [
              { transform: fromTransform, opacity: 0.94, offset: 0 },
              { transform: midTransform, opacity: 1, offset: 0.55 },
              { transform: toTransform, opacity: 1, offset: 1 },
            ];
        active.animation = clone.animate(frames, {
          duration,
          delay,
          easing,
          fill: 'forwards',
        });
      } catch {
        active.animation = null;
      }
    }

    if (!active.animation) {
      const startFallback = () => {
        if (!this.activeFlights.has(cardId)) return;
        if (reduced) {
          clone.style.transition = `opacity ${duration}ms ease-out`;
          active.frame = window.requestAnimationFrame(() => {
            active.frame = null;
            clone.style.opacity = '1';
          });
          return;
        }
        // Force the initial translated state to commit before enabling the transition.
        void clone.offsetWidth;
        clone.style.transition = `transform ${duration}ms ${easing}, opacity ${duration}ms ease-out`;
        active.frame = window.requestAnimationFrame(() => {
          active.frame = null;
          clone.style.transform = toTransform;
          clone.style.opacity = '1';
        });
      };
      if (delay > 0) active.delayTimer = window.setTimeout(startFallback, delay);
      else startFallback();
    }

    active.timer = window.setTimeout(() => this.finishFlight(cardId), delay + duration + 45);
    if (active.animation) {
      active.animation.onfinish = () => this.finishFlight(cardId);
      active.animation.oncancel = () => this.finishFlight(cardId);
    }
    return true;
  }

  private finishFlight(cardId: string): void {
    const active = this.activeFlights.get(cardId);
    if (!active) return;
    this.activeFlights.delete(cardId);
    if (active.timer !== null) window.clearTimeout(active.timer);
    if (active.delayTimer !== null) window.clearTimeout(active.delayTimer);
    if (active.frame !== null) window.cancelAnimationFrame(active.frame);
    try {
      active.animation?.cancel();
    } catch {
      // Ignore animation cancel errors
    }
    active.clone.remove();
    active.destEl.classList.remove('card--flight-managed');
    if (active.destEl.isConnected) active.destEl.style.visibility = '';
  }

  destroy(): void {
    this.sourceRects.clear();
    for (const cardId of [...this.activeFlights.keys()]) {
      this.finishFlight(cardId);
    }
  }
}
