import {
  assertInvariants,
  createMatch,
  declareTrump,
  getLegalMoves,
  mulberry32,
  playCard,
  projectFor,
  startNextRound,
  type GameState,
  type PlayerIndex,
  type PlayerInfo,
} from '@cardarena/rules-engine';
import { chooseCard, chooseTrump, type Difficulty } from '../src/index.js';

export interface AiMatchOptions {
  readonly seed: number;
  readonly difficulties: readonly [Difficulty, Difficulty, Difficulty, Difficulty];
  readonly targetScore?: number;
  readonly maxRounds?: number;
}

export interface AiMatchResult {
  readonly state: GameState;
  readonly illegalMoves: number;
  readonly rejected: string[];
  readonly decisions: number;
  readonly completed: boolean;
}

const BOT_NAMES = ['North', 'East', 'South', 'West'];

/**
 * Run a complete AI-vs-AI match through the public rules API. Each decision is
 * made from a PlayerView projection, exactly as a remote client would see it.
 */
export function playAiMatch(options: AiMatchOptions): AiMatchResult {
  const rng = mulberry32((options.seed * 2246822519) >>> 0);
  const players = [0, 1, 2, 3].map((seat) => ({
    id: `bot-${seat}`,
    name: `${BOT_NAMES[seat]} (${options.difficulties[seat]})`,
    seat: seat as PlayerIndex,
    isBot: true,
  })) as [PlayerInfo, PlayerInfo, PlayerInfo, PlayerInfo];

  let state = createMatch({
    players,
    seed: options.seed,
    rules: { targetScore: options.targetScore ?? 7 },
  });
  let illegalMoves = 0;
  const rejected: string[] = [];
  let decisions = 0;
  let loopGuard = 0;

  while (
    state.phase !== 'matchOver' &&
    loopGuard++ < (options.maxRounds ?? 40) * 60
  ) {
    if (state.phase === 'awaitingTrump') {
      const view = projectFor(state, state.hakem);
      let suit;
      try {
        suit = chooseTrump(view, options.difficulties[state.hakem], rng);
      } catch (error) {
        rejected.push(`trump:${(error as Error).message}`);
        throw error;
      }
      const declared = declareTrump(state, state.hakem, suit);
      if (!declared.ok) {
        rejected.push(`declare:${declared.error.code}`);
        throw new Error(`AI trump declaration rejected: ${declared.error.code}`);
      }
      state = declared.value;
      assertInvariants(state);
      continue;
    }

    if (state.phase === 'playing') {
      const seat = state.turn as PlayerIndex;
      const view = projectFor(state, seat);
      const decision = chooseCard(view, options.difficulties[seat], rng);
      decisions += 1;
      const legal = getLegalMoves(state, seat).map((c) => c.id);
      if (!legal.includes(decision.card.id)) {
        illegalMoves += 1;
        rejected.push(`illegal:${decision.card.id}`);
        throw new Error(`AI selected illegal card ${decision.card.id}`);
      }
      const played = playCard(state, seat, decision.card.id);
      if (!played.ok) {
        illegalMoves += 1;
        rejected.push(`rejected:${played.error.code}`);
        throw new Error(`AI move rejected by engine: ${played.error.code}`);
      }
      state = played.value;
      assertInvariants(state);
      continue;
    }

    if (state.phase === 'roundOver') {
      const next = startNextRound(state, { seed: (options.seed + state.roundNumber * 2654435761) >>> 0 });
      if (!next.ok) throw new Error(`startNextRound failed: ${next.error.code}`);
      state = next.value;
      assertInvariants(state);
      continue;
    }
  }

  return {
    state,
    illegalMoves,
    rejected,
    decisions,
    completed: state.phase === 'matchOver',
  };
}
