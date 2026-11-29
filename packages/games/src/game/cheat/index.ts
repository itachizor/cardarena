/**
 * Cheat (Bullshit / I Doubt It) — 3–4 player bluffing shedding game.
 *
 * Rules:
 *  - Entire 52-card deck is dealt evenly to all players.
 *  - Required rank cycles in ascending order:
 *      `A -> 2 -> 3 -> 4 -> 5 -> 6 -> 7 -> 8 -> 9 -> 10 -> J -> Q -> K -> A...`
 *  - On your turn, you may:
 *      1. `challenge` the previous player's face-down claim (if a claim was just
 *         made on the pile):
 *          • If the previous player LIED (`lastClaim.actualRank !== lastClaim.declaredRank`),
 *            the bluffing player must pick up the entire pile!
 *          • If the previous player told the TRUTH (`actualRank === declaredRank`),
 *            the challenger must pick up the entire pile!
 *      2. Or play 1 card face-down (`claim` with `cardId` and `declaredRank === requiredRank`),
 *         advancing `requiredRank` to the next rank in the cycle.
 *  - First player to shed all their cards (without being caught bluffing) wins!
 */
import type { Card, Rank } from '@cardarena/rules-engine';
import { RANKS } from '@cardarena/rules-engine';
import { buildDeck, clone, hasCard, removeCard, sortHand } from '../../shared/cards.js';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  Difficulty,
  GameAction,
  GameDefinition,
  GameMeta,
  Outcome,
  PlayerSpec,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

const RANK_CYCLE: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function nextCheatRank(rank: Rank): Rank {
  const idx = RANK_CYCLE.indexOf(rank);
  return RANK_CYCLE[(idx + 1) % RANK_CYCLE.length]!;
}

export const CHEAT_META: GameMeta = {
  id: 'cheat',
  name: { en: 'Cheat (I Doubt It)', fa: 'بلوف (شک دارم)' },
  tagline: {
    en: 'Play face-down, bluff the required rank, or call Challenge!',
    fa: 'کارت را به پشت بگذار، رتبه نوبت را ادعا کن یا دست بلوف‌زن را رو کن!',
  },
  description: {
    en: 'The classic game of nerve and deception. Players must claim cards in ascending order (A, 2, 3..K); play honestly when you hold the rank, bluff when you don’t, and challenge suspicious claims to make the liar swallow the pile!',
    fa: 'بازی هیجان‌انگیز بلوف و ذهن‌خوانی. بازیکنان باید به ترتیب از آس تا شاه کارت به پشت روی میز بگذارند؛ اگر کارت نوبت را ندارید بلوف بزنید، و اگر به حریف شک دارید «اعتراض» کنید!',
  },
  rules: {
    en: [
      '3 to 4 players; all 52 cards are dealt out.',
      'Required rank cycles upward every turn: A → 2 → 3 → … → Q → K → A.',
      'On your turn, play a card face-down and claim it is the current required rank.',
      'Before playing, you may Challenge the previous player’s claim! If they lied, they pick up the pile; if they told the truth, you pick up the pile!',
      'First player to empty their hand wins!',
    ],
    fa: [
      '۳ تا ۴ بازیکن؛ تمام ۵۲ کارت بین بازیکنان پخش می‌شود.',
      'رتبه موردنیاز در هر نوبت به ترتیب چرخشی بالا می‌رود: آس ← ۲ ← ۳ ... ← شاه ← آس.',
      'در نوبت خود یک کارت به پشت وسط بگذارید و ادعا کنید همان رتبه نوبت است.',
      'قبل از بازی می‌توانید به ادعای نفر قبلی اعتراض (Challenge) کنید! اگر دروغ گفته باشد او کل کارت‌های وسط را برمی‌دارد و اگر راست گفته باشد شما برمی‌دارید!',
      'اولین بازیکنی که دستش خالی شود برنده است!',
    ],
  },
  minPlayers: 3,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#7209b7',
  minutes: 7,
  order: 33,
};

export interface CheatState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly phase: 'playing' | 'matchOver';
  readonly turn: number;
  readonly requiredRank: Rank;
  readonly pile: readonly Card[];
  readonly lastClaim: {
    readonly seat: number;
    readonly declaredRank: Rank;
    readonly actualRank: Rank;
  } | null;
  readonly hands: readonly (readonly Card[])[];
  readonly scores: readonly number[];
  readonly winnerSeat: number | null;
  readonly seed: number | null;
}

export interface CheatView extends BaseView {
  readonly requiredRank: Rank;
  readonly pileCount: number;
  readonly lastClaimSummary: { readonly seat: number; readonly declaredRank: Rank } | null;
}

export const cheatGame: GameDefinition<CheatState, CheatView> = {
  meta: CHEAT_META,

  create(options: CreateOptions): CheatState {
    const count = options.players.length;
    if (count < 3 || count > 4) throw new Error('Cheat requires 3 or 4 players');
    const deck = buildDeck(options.seed ?? null, options.deck);
    const hands: Card[][] = options.players.map(() => []);
    for (let i = 0; i < deck.length; i += 1) {
      hands[i % count]!.push(deck[i]!);
    }
    return {
      version: 1,
      players: options.players,
      phase: 'playing',
      turn: 0,
      requiredRank: 'A',
      pile: [],
      lastClaim: null,
      hands: hands.map((h) => sortHand(h)),
      scores: options.players.map(() => 0),
      winnerSeat: null,
      seed: options.seed ?? null,
    };
  },

  legalActions(state: CheatState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length || state.phase !== 'playing' || state.turn !== seat) return [];
    const actions: GameAction[] = [];
    if (state.lastClaim && state.pile.length > 0) {
      actions.push({ type: 'challenge' });
    }
    for (const c of state.hands[seat]!) {
      actions.push({ type: 'claim', cardId: c.id, declaredRank: state.requiredRank });
    }
    return actions;
  },

  act(state: CheatState, seat: number, action: GameAction): ApplyResult<CheatState> {
    if (seat < 0 || seat >= state.players.length) return fail('INVALID_SEAT', 'Invalid seat index');
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'The match has already finished');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'It is not your turn');

    const count = state.players.length;

    if (action.type === 'challenge') {
      if (!state.lastClaim || state.pile.length === 0) {
        return fail('NOTHING_TO_CHALLENGE', 'There is no claim on the pile to challenge');
      }
      const lied = state.lastClaim.actualRank !== state.lastClaim.declaredRank;
      const loser = lied ? state.lastClaim.seat : seat;
      const hands = state.hands.map((h, i) => (i === loser ? sortHand([...h, ...state.pile]) : h.slice()));

      // Check if the previous claimant had 0 cards and told the truth -> they win!
      const prevSeat = state.lastClaim.seat;
      if (!lied && hands[prevSeat]!.length === 0) {
        const scores = state.players.map((_, idx) => (idx === prevSeat ? 10 : 0));
        return ok(
          {
            ...state,
            version: state.version + 1,
            phase: 'matchOver',
            pile: [],
            lastClaim: null,
            hands,
            scores,
            winnerSeat: prevSeat,
          },
          [{ type: 'cheat.won', seat: prevSeat }],
        );
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          pile: [],
          lastClaim: null,
          hands,
          turn: lied ? seat : (seat + 1) % count,
        },
        [{ type: 'cheat.challenged', challenger: seat, lied, loser }],
      );
    }

    if (action.type !== 'claim') {
      return fail('UNKNOWN_ACTION', `Unknown Cheat action "${action.type}"`);
    }

    const cardId = String(action.cardId ?? '');
    const declaredRank = String(action.declaredRank ?? '') as Rank;
    if (!RANKS.includes(declaredRank) || declaredRank !== state.requiredRank) {
      return fail('WRONG_RANK', `Must declare the required rank ${state.requiredRank}`);
    }
    const hand = state.hands[seat]!;
    if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
    const card = hand.find((c) => c.id === cardId)!;

    const hands = state.hands.map((h, i) => (i === seat ? removeCard(h, cardId) : h.slice()));
    const rawPile = [...state.pile, card];
    // Keep the top 3 cards in the active challenge pile; deeper buried cards are retired
    const pile = rawPile.slice(-3);

    // If a player empties their hand (or a previous player's empty hand went unchallenged), end match
    const emptySeat = hands.findIndex((h) => h.length === 0);
    if (emptySeat !== -1 && (emptySeat !== seat || card.rank === declaredRank || hands.every((h, i) => i === seat || h.length <= 1))) {
      const scores = state.players.map((_, idx) => (idx === emptySeat ? 10 : 0));
      return ok(
        {
          ...state,
          version: state.version + 1,
          phase: 'matchOver',
          pile,
          hands,
          scores,
          winnerSeat: emptySeat,
        },
        [{ type: 'cheat.won', seat: emptySeat }],
      );
    }

    return ok(
      {
        ...state,
        version: state.version + 1,
        requiredRank: nextCheatRank(state.requiredRank),
        pile,
        lastClaim: {
          seat,
          declaredRank,
          actualRank: card.rank,
        },
        hands,
        turn: (seat + 1) % count,
      },
      [{ type: 'cheat.claimed', seat, declaredRank }],
    );
  },

  outcome(state: CheatState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.winnerSeat ?? 0;
    const name = state.players[winner]?.name ?? `#${winner + 1}`;
    return {
      winners: [winner],
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${name} sheds every card and wins Cheat!`,
        fa: `${name} تمام کارت‌های خود را خالی کرد و برنده بازی بلوف شد!`,
      },
    };
  },

  view(state: CheatState, seat: number): CheatView {
    const hand = seat >= 0 && seat < state.players.length ? state.hands[seat] : [];
    const legal = this.legalActions(state, seat);
    // CRITICAL: Never expose `lastClaim.actualRank` or `state.pile` in `view`!
    const lastClaimSummary = state.lastClaim
      ? { seat: state.lastClaim.seat, declaredRank: state.lastClaim.declaredRank }
      : null;

    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : {
            en: `Required rank: ${state.requiredRank} · Pile: ${state.pile.length} face-down · ${state.players[state.turn]?.name ?? ''}'s turn`,
            fa: `رتبه نوبت: ${state.requiredRank} · کارت‌های به پشت: ${state.pile.length} · نوبت ${state.players[state.turn]?.name ?? ''}`,
          };

    return {
      gameId: 'cheat',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats: state.players.map((p, idx) => ({
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        active: state.phase === 'playing' && state.turn === idx,
        label: {
          en: `${state.hands[idx].length} cards`,
          fa: `${state.hands[idx].length} کارت`,
        },
      })),
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      requiredRank: state.requiredRank,
      pileCount: state.pile.length,
      lastClaimSummary,
    };
  },

  ai(state: CheatState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (difficulty === 'easy') {
      return view.legal[Math.floor(rng() * view.legal.length)]!;
    }
    // Challenge if we hold 3+ cards of the rank the previous player just claimed (or 2+ when claimant has <=2 cards)!
    if (view.lastClaimSummary && view.legal.some((a) => a.type === 'challenge')) {
      const heldOfClaimed = view.hand.filter((c) => c.rank === view.lastClaimSummary!.declaredRank).length;
      const claimantCards = view.seats[view.lastClaimSummary.seat]?.handCount ?? 99;
      if (heldOfClaimed >= 3 || (heldOfClaimed >= 2 && claimantCards <= 2)) {
        return { type: 'challenge' };
      }
    }
    // Play truthfully whenever we hold the required rank!
    const truthful = view.hand.find((c) => c.rank === view.requiredRank);
    if (truthful) {
      return { type: 'claim', cardId: truthful.id, declaredRank: view.requiredRank };
    }
    if (view.lastClaimSummary && view.legal.some((a) => a.type === 'challenge')) {
      const heldOfClaimed = view.hand.filter((c) => c.rank === view.lastClaimSummary!.declaredRank).length;
      if (heldOfClaimed >= 2) {
        return { type: 'challenge' };
      }
    }
    const claims = view.legal.filter((a) => a.type === 'claim');
    return claims[0] ?? view.legal[0]!;
  },

  serialize(state: CheatState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): CheatState {
    return clone(data as CheatState);
  },
};
