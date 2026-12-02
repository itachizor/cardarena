/**
 * Hokm — adapter over the original, independently tested rules engine in
 * `@cardarena/rules-engine`.
 *
 * The engine itself is untouched: this module only translates the generic
 * platform contract (`act`/`view`/`ai`) to the existing functions, and embeds
 * the legacy `PlayerView` fields in the generic view so the online protocol and
 * the original table renderer keep working unchanged.
 */
import {
  createMatch,
  declareTrump,
  getLegalMoves,
  projectFor,
  projectPublic,
  startNextRound,
  playCard,
  SUITS,
  type GameState,
  type PlayerIndex,
  type PlayerView,
  type Suit,
} from '@cardarena/rules-engine';
import { chooseCard, chooseTrump } from '@cardarena/ai';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  Difficulty,
  GameAction,
  GameDefinition,
  GameMeta,
  Outcome,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export const HOKM_META: GameMeta = {
  id: 'hokm',
  name: { en: 'Hokm', fa: 'حکم' },
  tagline: { en: 'Call the trump. Take the tricks.', fa: 'حکم را انتخاب کن، دست را ببر.' },
  description: {
    en: 'The classic Persian partnership game. The hakem names the trump suit after seeing five cards; the highest trump — or the highest card of the led suit — takes each trick.',
    fa: 'بازی کلاسیک و تیمی ایرانی. حاکم پس از دیدن پنج کارت، خال حکم را تعیین می‌کند؛ بالاترین حکم یا بالاترین کارت از خال زمین، دست را می‌برد.',
  },
  rules: {
    en: [
      'Four players in two partnerships, partners sit opposite.',
      'The hakem receives five cards, then names the trump suit.',
      'Finish the five-card packets, then deal two four-card packets to each player.',
      'Follow the led suit if you can; trumps always beat plain cards.',
      'Win 7 tricks to take the round; a 13–0 sweep scores two points.',
      'First partnership to the target score wins the match.',
    ],
    fa: [
      'چهار بازیکن در دو تیم؛ هم‌تیمی‌ها روبه‌روی هم می‌نشینند.',
      'حاکم پنج کارت می‌گیرد و سپس خال حکم را اعلام می‌کند.',
      'هر بازیکن کارت‌هایش را در سه بستهٔ پنج، چهار و چهار کارتی می‌گیرد.',
      'اگر می‌توانی باید هم‌خال زمین بازی کنی؛ حکم همیشه بر کارت معمولی می‌برد.',
      'هر تیم با بردن هفت دور، دست را تمام می‌کند. برد هفت بر صفر برای تیم حاکم دو و برای حریف سه امتیاز دارد.',
      'تیمی که اول به امتیاز هدف برسد برنده مسابقه است.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#d9a93f',
  minutes: 12,
  order: 1,
};

function assertSeat(seat: number): PlayerIndex {
  if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
    throw new Error(`Hokm seat out of range: ${seat}`);
  }
  return seat as PlayerIndex;
}

function nameOf(state: GameState, seat: number): string {
  return state.players[assertSeat(seat)]?.name ?? '—';
}

export interface HokmView extends BaseView {
  /** Legacy Hokm projection fields, kept for protocol compatibility. */
  readonly matchId: string;
  readonly rules: { targetScore: number; sweepBonus: number };
  readonly roundNumber: number;
  readonly hakem: number;
  readonly trumpSuit: Suit | null;
  readonly players: readonly unknown[];
  readonly ledSuit: Suit | null;
  readonly trick: readonly unknown[];
  readonly lastTrick: unknown;
  readonly completedTrickCount: number;
  readonly playedCards: readonly unknown[];
  readonly tricksByTeam: readonly [number, number];
  readonly tricksByPlayer: readonly [number, number, number, number];
  readonly roundHistory: readonly unknown[];
  readonly yourTeam: number;
  readonly legalCardIds: readonly string[];
  readonly canDeclareTrump: boolean;
  readonly result: unknown;
}

function statusFor(state: GameState, seat: number): { en: string; fa: string } {
  if (state.phase === 'matchOver') {
    const winner = state.result ? (state.result.winnerTeam === 0 ? 'Team A' : 'Team B') : '';
    const winnerFa = state.result ? (state.result.winnerTeam === 0 ? 'تیم الف' : 'تیم ب') : '';
    return { en: `Match over — ${winner} wins`, fa: `پایان مسابقه — ${winnerFa} برنده شد` };
  }
  if (state.phase === 'roundOver') {
    const last = state.roundHistory[state.roundHistory.length - 1];
    const team = last ? (last.winningTeam === 0 ? 'Team A' : 'Team B') : '';
    const teamFa = last ? (last.winningTeam === 0 ? 'تیم الف' : 'تیم ب') : '';
    return { en: `Round ${state.roundNumber} to ${team}`, fa: `دور ${state.roundNumber} برای ${teamFa}` };
  }
  if (state.phase === 'awaitingTrump') {
    const hakem = nameOf(state, state.hakem);
    return seat === state.hakem
      ? { en: 'Choose the trump suit', fa: 'خال حکم را انتخاب کن' }
      : { en: `Waiting for ${hakem} to call trump`, fa: `منتظر اعلام حکم ${hakem}` };
  }
  if (state.turn === seat) return { en: 'Your turn', fa: 'نوبت شماست' };
  return { en: `Waiting for ${nameOf(state, state.turn ?? 0)}`, fa: `منتظر ${nameOf(state, state.turn ?? 0)}` };
}

export const hokmGame: GameDefinition<GameState, HokmView> = {
  meta: HOKM_META,

  create(options: CreateOptions): GameState {
    if (options.players.length !== 4) throw new Error('Hokm needs exactly four players');
    const seats = options.players.slice(0, 4);
    const players = seats.map((player, index) => ({
      id: player.id,
      name: player.name,
      seat: index as PlayerIndex,
      isBot: player.isBot,
    })) as unknown as GameState['players'];
    return createMatch({
      players,
      seed: options.seed,
      deck: options.deck,
      rules: options.targetScore ? { targetScore: options.targetScore } : undefined,
    });
  },

  act(state: GameState, seat: number, action: GameAction): ApplyResult<GameState> {
    if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) {
      return fail<GameState>('INVALID_SEAT', `Hokm seat out of range: ${seat}`);
    }
    const player = seat as PlayerIndex;
    const result = (() => {
      switch (action.type) {
        case 'declareTrump': {
          const suit = action.suit;
          if (typeof suit !== 'string' || !(SUITS as readonly string[]).includes(suit)) {
            return fail<GameState>('INVALID_SUIT', 'Unknown suit');
          }
          return declareTrump(state, player, suit as Suit);
        }
        case 'playCard': {
          const cardId = String(action.cardId ?? '');
          return playCard(state, player, cardId);
        }
        case 'nextRound':
        case 'restart':
          return startNextRound(state, {});
        default:
          return fail<GameState>('INVALID_ACTION', `Unknown Hokm action "${action.type}"`);
      }
    })();
    if (!result.ok) return fail<GameState>(result.error.code, result.error.message);
    return ok(result.value, result.events as never);
  },

  legalActions(state: GameState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'awaitingTrump') {
      return state.hakem === seat ? SUITS.map((suit) => ({ type: 'declareTrump', suit })) : [];
    }
    if (state.phase === 'roundOver') return state.turn === null ? [{ type: 'nextRound' }] : [];
    if (state.turn !== seat) return [];
    return getLegalMoves(state, assertSeat(seat)).map((card) => ({ type: 'playCard', cardId: card.id }));
  },

  view(state: GameState, seat: number): HokmView {
    const base = seat >= 0 ? projectFor(state, assertSeat(seat)) : null;
    const pub = projectPublic(state);
    const projection = base ?? pub;
    const hand = seat >= 0 ? state.hands[assertSeat(seat)] : [];
    const legalCards = seat >= 0 ? getLegalMoves(state, assertSeat(seat)) : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const seats = state.players.map((player, index) => ({
      seat: index,
      name: player.name,
      isBot: player.isBot,
      handCount: state.hands[index].length,
      team: index % 2,
      active: state.turn === index,
    }));
    return {
      ...(projection as unknown as Record<string, unknown>),
      ...(base ?? {}),
      gameId: 'hokm',
      version: state.version,
      you: seat,
      turn: state.turn,
      phase: state.phase,
      seats,
      hand,
      legal,
      status: statusFor(state, seat),
      outcome: hokmOutcome(state),
      scores: state.scores,
      canAct: this.legalActions(state, seat).length > 0,
      // legacy fields (explicit so the wire contract stays stable)
      matchId: state.matchId,
      rules: state.rules,
      roundNumber: state.roundNumber,
      hakem: state.hakem,
      trumpSuit: state.trumpSuit,
      players: projection.players,
      ledSuit: state.ledSuit,
      trick: projection.trick,
      lastTrick: projection.lastTrick,
      completedTrickCount: projection.completedTrickCount,
      playedCards: projection.playedCards,
      tricksByTeam: state.tricksByTeam,
      tricksByPlayer: state.tricksByPlayer,
      roundHistory: state.roundHistory,
      yourTeam: (assertSeat(Math.max(seat, 0)) % 2) as 0 | 1,
      legalCardIds: legalCards.map((card) => card.id),
      canDeclareTrump: state.phase === 'awaitingTrump' && state.hakem === seat,
      result: state.result,
    } as unknown as HokmView;
  },

  outcome(state: GameState): Outcome | null {
    return hokmOutcome(state);
  },

  ai(state: GameState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    if (seat !== 0 && seat !== 1 && seat !== 2 && seat !== 3) return null;
    const player = seat as PlayerIndex;
    const v = this.view(state, player);
    if (v.phase === 'awaitingTrump' && v.hakem === player) {
      return { type: 'declareTrump', suit: chooseTrump(v as unknown as PlayerView, difficulty, rng) };
    }
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.phase !== 'playing' || v.turn !== player) return null;
    const decision = chooseCard(v as unknown as PlayerView, difficulty, rng);
    return { type: 'playCard', cardId: decision.card.id };
  },

  serialize(state: GameState): unknown {
    return JSON.parse(JSON.stringify(state));
  },

  deserialize(data: unknown): GameState {
    return data as GameState;
  },
};

function hokmOutcome(state: GameState): Outcome | null {
  if (state.phase !== 'matchOver' || !state.result) return null;
  const team = state.result.winnerTeam;
  return {
    winners: [team],
    byTeam: true,
    scores: state.result.scores,
    summary:
      team === 0
        ? { en: 'Team A takes the match', fa: 'تیم الف برنده مسابقه شد' }
        : { en: 'Team B takes the match', fa: 'تیم ب برنده مسابقه شد' },
  };
}
