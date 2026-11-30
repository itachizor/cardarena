/**
 * The small, explicit interface a game-specific table renderer may use.
 * Rules stay in `@cardarena/games`; this context contains only UI state,
 * callbacks, and shared interaction helpers.
 */
import type { BaseView, Card, GameAction } from '@cardarena/games';
import type { CardFlightAnimator } from './card-flight.js';

export interface ArenaTableCallbacks {
  readonly onAction: (action: GameAction) => void;
  readonly onLeave: () => void;
  readonly onRematch?: () => void;
  readonly onHint?: () => GameAction | null;
  readonly modeLabel?: string;
  readonly connectionState?: () => 'connected' | 'reconnecting' | 'offline' | null;
  readonly isPending?: () => boolean;
}

/** Persistent per-table UI selection state across re-renders. */
export interface TableUiMemory {
  selectedHandId: string | null;
  selectedHandIds: Set<string>;
  selectedTableIds: Set<string>;
  selectedTargetSeat: number | null;
  pendingWildCardId: string | null;
  solitaireSource: { kind: 'foundation'; suit: string } | { kind: 'waste' } | { kind: 'tableau'; col: number; index: number } | null;
  freecellSource:
    | { kind: 'freeCell'; cellIndex: number }
    | { kind: 'tableau'; col: number; index: number }
    | null;
  freecellHintVisible: boolean;
  spiderSource: { col: number; index: number } | null;
  lastRummyTap: { cardId: string; time: number } | null;
  selectedGolfSlot: number;
}

export interface RenderInteractiveHandCardOptions {
  readonly selected?: boolean;
  readonly legal: boolean;
  readonly disabled?: boolean;
  readonly badge?: string;
  readonly verb?: 'play' | 'discard';
  readonly onPlay: () => void;
  readonly onSelect?: () => void;
  readonly dropTarget?: () => HTMLElement | null;
}

export interface CardPlayHandler {
  readonly card: Card;
  readonly verb?: 'play' | 'discard';
  readonly onPlay: () => void;
}

export interface GameRendererContext {
  readonly callbacks: ArenaTableCallbacks;
  readonly ui: TableUiMemory;
  readonly host: HTMLElement;
  readonly flight: CardFlightAnimator;
  readonly cardCleanups: Array<() => void>;
  readonly cardPlayHandlers: Map<string, CardPlayHandler>;
  readonly render: (view: BaseView) => void;
  readonly renderInteractiveHandCard: (
    card: Card,
    options: RenderInteractiveHandCardOptions,
  ) => HTMLElement;
  readonly buildSelectedPlayButton: (defaultVerb?: 'play' | 'discard') => HTMLElement | null;
  readonly renderTricksWonBoard: (view: BaseView) => HTMLElement;
  readonly renderTrickTakingElements: (view: BaseView) => HTMLElement[];
}
