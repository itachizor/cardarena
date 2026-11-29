/**
 * Canasta — classic Rummy-family game using a 108-card double deck (two 52-card
 * decks + 4 Jokers).
 *
 * Rules & Gameplay:
 *  - Supports 2-player standard Canasta (15 cards dealt per player) and modular
 *    4-player partnership mode (11 cards dealt per player).
 *  - 108-card deck: 2 copies of each standard card (`<suit>_<rank>` and
 *    `<suit>_<rank>_2`) plus 4 Jokers (`s_A_j1`, `h_A_j1`, `d_A_j1`, `c_A_j1`).
 *  - Wild cards: Jokers (50 pts) and Deuces / 2s (20 pts).
 *  - Red Threes (`3♥`, `3♦`): automatically placed in the bonus area and replaced
 *    from the stock (+100 pts each, +800 for all four; negative if no melds made).
 *  - Black Threes (`3♠`, `3♣`): discarding a Black Three blocks the next player
 *    from taking the discard pile; Black Threes may only be melded when going out.
 *  - Opening meld requirement by score: < 0 → 15, 0–1495 → 50, 1500–2995 → 90,
 *    3000+ → 120.
 *  - Melds: 3+ cards of the same rank (at least 2 natural cards, at most 3 wild
 *    cards). A meld of 7+ cards is a Canasta: Natural Canasta (no wilds) = +500,
 *    Mixed Canasta (with wilds) = +300.
 *  - Going out requires at least 1 completed Canasta (+100 going-out bonus).
 */
import { createDeck, cryptoShuffle, makeCard, shuffle, type Card, type Rank } from '@cardarena/rules-engine';
import { clone, deriveRoundSeed, hasCard, removeCard, rngFromSeed, sortHand } from '../../shared/cards.js';
import type {
  ApplyResult,
  BaseView,
  CreateOptions,
  Difficulty,
  GameAction,
  GameDefinition,
  GameMeta,
  LocalizedText,
  Outcome,
  PlayerSpec,
  SeatView,
} from '../../shared/types.js';
import { fail, ok } from '../../shared/types.js';

export interface CanastaMeld {
  readonly id: string;
  readonly rank: Rank;
  readonly side: number;
  readonly cards: readonly Card[];
  readonly naturalCount: number;
  readonly wildCount: number;
  readonly isCanasta: boolean;
  readonly isNaturalCanasta: boolean;
}

export interface CanastaRoundBreakdown {
  readonly side: number;
  readonly meldPoints: number;
  readonly canastaBonus: number;
  readonly redThreeBonus: number;
  readonly goingOutBonus: number;
  readonly handPenalty: number;
  readonly totalDelta: number;
}

export interface CanastaState {
  readonly version: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly step: 'draw' | 'play';
  readonly players: readonly PlayerSpec[];
  readonly teamMode: boolean;
  readonly sideCount: number;
  readonly round: number;
  readonly targetScore: number;
  readonly dealer: number;
  readonly turn: number;
  readonly stock: readonly Card[];
  readonly discard: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly meldsBySide: readonly (readonly CanastaMeld[])[];
  readonly redThreesBySide: readonly (readonly Card[])[];
  readonly openedBySide: readonly boolean[];
  readonly pileFrozen: boolean;
  readonly blackThreeBlocked: boolean;
  readonly scores: readonly number[];
  readonly lastBreakdown: readonly CanastaRoundBreakdown[] | null;
  readonly lastSummary: LocalizedText | null;
  readonly seed: number | null;
  readonly baseSeed: number | null;
}

export interface CanastaView extends BaseView {
  readonly step: 'draw' | 'play';
  readonly teamMode: boolean;
  readonly round: number;
  readonly targetScore: number;
  readonly stockCount: number;
  readonly discardCount: number;
  readonly discardTop: Card | null;
  readonly meldsBySide: readonly (readonly CanastaMeld[])[];
  readonly redThreesBySide: readonly (readonly Card[])[];
  readonly openedBySide: readonly boolean[];
  readonly pileFrozen: boolean;
  readonly blackThreeBlocked: boolean;
  readonly minOpeningMeld: number;
  readonly hasCanasta: boolean;
  readonly lastBreakdown: readonly CanastaRoundBreakdown[] | null;
}

export function isCanastaJoker(card: Card): boolean {
  return card.id.endsWith('_j1') || card.id.endsWith('_j2');
}

export function isCanastaWild(card: Card): boolean {
  return isCanastaJoker(card) || card.rank === '2';
}

export function isRedThree(card: Card): boolean {
  return !isCanastaJoker(card) && card.rank === '3' && (card.suit === 'hearts' || card.suit === 'diamonds');
}

export function isBlackThree(card: Card): boolean {
  return !isCanastaJoker(card) && card.rank === '3' && (card.suit === 'spades' || card.suit === 'clubs');
}

export function canastaCardPoints(card: Card): number {
  if (isCanastaJoker(card)) return 50;
  if (card.rank === '2' || card.rank === 'A') return 20;
  if (['8', '9', '10', 'J', 'Q', 'K'].includes(card.rank)) return 10;
  return 5;
}

export function canastaMinimumMeldRequirement(score: number): number {
  if (score < 0) return 15;
  if (score < 1500) return 50;
  if (score < 3000) return 90;
  return 120;
}

/**
 * Canonical unshuffled 108-card Canasta deck:
 *  - Copy 1: 52 standard cards (`s_2` .. `c_A`)
 *  - Copy 2: 52 standard cards (`s_2_2` .. `c_A_2`)
 *  - 4 Jokers: `s_A_j1`, `h_A_j1`, `d_A_j1`, `c_A_j1`
 */
export function createUnshuffledCanastaDeck108(): Card[] {
  const deck1 = createDeck();
  const deck2 = createDeck().map((c) => ({ ...c, id: `${c.id}_2` }));
  const jokers: Card[] = (['spades', 'hearts', 'diamonds', 'clubs'] as const).map((suit) => {
    const base = makeCard(suit, 'A');
    return { ...base, id: `${base.id}_j1` };
  });
  return [...deck1, ...deck2, ...jokers];
}

export function buildCanastaDeck108(seed?: number | null, explicit?: readonly Card[]): Card[] {
  if (explicit && explicit.length === 108) {
    return explicit.slice();
  }
  const base = createUnshuffledCanastaDeck108();
  if (typeof seed === 'number') {
    return shuffle(base, rngFromSeed(seed));
  }
  return cryptoShuffle(base);
}

function sideOfSeat(seat: number, teamMode: boolean): number {
  return teamMode ? seat % 2 : seat;
}

export function validateCanastaMeldCards(
  cards: readonly Card[],
  existingMeld?: CanastaMeld,
  allowBlackThrees = false,
): { valid: boolean; rank?: Rank; naturalCount: number; wildCount: number; reason?: string } {
  const combined = existingMeld ? [...existingMeld.cards, ...cards] : [...cards];
  if (combined.length < 3) {
    return { valid: false, naturalCount: 0, wildCount: 0, reason: 'Meld requires at least 3 cards' };
  }

  let wildCount = 0;
  let naturalCount = 0;
  let naturalRank: Rank | null = existingMeld?.rank ?? null;

  for (const c of combined) {
    if (isRedThree(c)) {
      return { valid: false, naturalCount: 0, wildCount: 0, reason: 'Red Threes cannot be melded' };
    }
    if (isCanastaWild(c)) {
      wildCount += 1;
    } else {
      if (isBlackThree(c) && !allowBlackThrees) {
        return {
          valid: false,
          naturalCount: 0,
          wildCount: 0,
          reason: 'Black Threes can only be melded when going out',
        };
      }
      if (naturalRank !== null && c.rank !== naturalRank) {
        return { valid: false, naturalCount: 0, wildCount: 0, reason: 'Natural cards must share the same rank' };
      }
      naturalRank = c.rank;
      naturalCount += 1;
    }
  }

  if (!naturalRank) {
    return { valid: false, naturalCount: 0, wildCount: 0, reason: 'Wild-only melds are illegal in Canasta' };
  }
  if (naturalRank === '3' && wildCount > 0) {
    return { valid: false, naturalCount, wildCount, reason: 'Black Three melds cannot contain wild cards' };
  }
  if (naturalCount < 2) {
    return { valid: false, naturalCount, wildCount, reason: 'Meld must contain at least 2 natural cards' };
  }
  if (wildCount > 3) {
    return { valid: false, naturalCount, wildCount, reason: 'Meld cannot contain more than 3 wild cards' };
  }

  return { valid: true, rank: naturalRank, naturalCount, wildCount };
}

function buildMeldObject(side: number, rank: Rank, cards: readonly Card[]): CanastaMeld {
  const wildCount = cards.filter((c) => isCanastaWild(c)).length;
  const naturalCount = cards.length - wildCount;
  return {
    id: `meld_${side}_${rank}`,
    rank,
    side,
    cards,
    naturalCount,
    wildCount,
    isCanasta: cards.length >= 7,
    isNaturalCanasta: cards.length >= 7 && wildCount === 0,
  };
}

function replaceRedThreesInHand(
  hand: Card[],
  redThrees: Card[],
  stock: Card[],
): void {
  let i = 0;
  while (i < hand.length) {
    const c = hand[i]!;
    if (isRedThree(c)) {
      hand.splice(i, 1);
      redThrees.push(c);
      if (stock.length > 0) {
        hand.push(stock.shift()!);
      }
    } else {
      i += 1;
    }
  }
}

export function canTakeCanastaDiscardPile(state: CanastaState, seat: number): {
  allowed: boolean;
  matchingIds: string[];
} {
  if (state.discard.length === 0 || state.blackThreeBlocked) {
    return { allowed: false, matchingIds: [] };
  }
  const top = state.discard[state.discard.length - 1]!;
  if (isCanastaWild(top) || isBlackThree(top) || isRedThree(top)) {
    return { allowed: false, matchingIds: [] };
  }

  const side = sideOfSeat(seat, state.teamMode);
  const hand = state.hands[seat]!;
  const existing = state.meldsBySide[side]!.find((m) => m.rank === top.rank);
  const matchingNaturals = hand.filter((c) => !isCanastaWild(c) && c.rank === top.rank);
  const opened = state.openedBySide[side]!;

  if (state.pileFrozen || !opened) {
    if (matchingNaturals.length < 2) {
      return { allowed: false, matchingIds: [] };
    }
    const pair = matchingNaturals.slice(0, 2);
    if (!opened) {
      const meldPts =
        canastaCardPoints(top) + canastaCardPoints(pair[0]!) + canastaCardPoints(pair[1]!);
      const minReq = canastaMinimumMeldRequirement(state.scores[side]!);
      if (meldPts < minReq) {
        return { allowed: false, matchingIds: [] };
      }
    }
    return { allowed: true, matchingIds: pair.map((c) => c.id) };
  }

  // Unfrozen and already opened
  if (existing) {
    return { allowed: true, matchingIds: [] };
  }
  if (matchingNaturals.length >= 2) {
    return { allowed: true, matchingIds: matchingNaturals.slice(0, 2).map((c) => c.id) };
  }
  const wilds = hand.filter((c) => isCanastaWild(c));
  if (matchingNaturals.length >= 1 && wilds.length >= 1) {
    return { allowed: true, matchingIds: [matchingNaturals[0]!.id, wilds[0]!.id] };
  }
  return { allowed: false, matchingIds: [] };
}

export function scoreCanastaRound(
  state: CanastaState,
  goingOutSide: number | null,
): { scores: number[]; breakdowns: CanastaRoundBreakdown[] } {
  const breakdowns: CanastaRoundBreakdown[] = [];
  const nextScores = [...state.scores];

  for (let side = 0; side < state.sideCount; side += 1) {
    const melds = state.meldsBySide[side]!;
    const hasMelds = melds.length > 0;
    let meldPoints = 0;
    let canastaBonus = 0;
    for (const m of melds) {
      for (const c of m.cards) {
        meldPoints += canastaCardPoints(c);
      }
      if (m.isCanasta) {
        canastaBonus += m.isNaturalCanasta ? 500 : 300;
      }
    }

    const r3Count = state.redThreesBySide[side]!.length;
    const rawR3 = r3Count === 4 ? 800 : r3Count * 100;
    const redThreeBonus = r3Count === 0 ? 0 : hasMelds ? rawR3 : -rawR3;

    const goingOutBonus = goingOutSide === side ? 100 : 0;

    let handPenalty = 0;
    for (let s = 0; s < state.players.length; s += 1) {
      if (sideOfSeat(s, state.teamMode) === side) {
        for (const c of state.hands[s]!) {
          handPenalty += canastaCardPoints(c);
        }
      }
    }

    const totalDelta = meldPoints + canastaBonus + redThreeBonus + goingOutBonus - handPenalty;
    nextScores[side]! += totalDelta;
    breakdowns.push({
      side,
      meldPoints,
      canastaBonus,
      redThreeBonus,
      goingOutBonus,
      handPenalty,
      totalDelta,
    });
  }

  return { scores: nextScores, breakdowns };
}

function startCanastaDeal(
  players: readonly PlayerSpec[],
  round: number,
  targetScore: number,
  dealer: number,
  scores: readonly number[],
  baseSeed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): CanastaState {
  const playerCount = players.length;
  const teamMode = playerCount === 4;
  const sideCount = teamMode ? 2 : playerCount;
  const handSize = playerCount === 2 ? 15 : 11;

  const seed = deriveRoundSeed(baseSeed, round * 61);
  const stock = buildCanastaDeck108(seed, explicitDeck);

  const hands: Card[][] = players.map(() => []);
  const redThreesBySide: Card[][] = Array.from({ length: sideCount }, () => []);

  for (let i = 0; i < handSize; i += 1) {
    for (let s = 0; s < playerCount; s += 1) {
      const card = stock.shift();
      if (card) hands[s]!.push(card);
    }
  }

  for (let s = 0; s < playerCount; s += 1) {
    const side = sideOfSeat(s, teamMode);
    replaceRedThreesInHand(hands[s]!, redThreesBySide[side]!, stock);
    hands[s] = sortHand(hands[s]!);
  }

  const discard: Card[] = [];
  let pileFrozen = false;
  while (stock.length > 0) {
    const up = stock.shift()!;
    if (isRedThree(up)) {
      redThreesBySide[sideOfSeat(dealer, teamMode)]!.push(up);
      continue;
    }
    discard.push(up);
    if (isCanastaWild(up)) {
      pileFrozen = true;
      continue;
    }
    break;
  }

  const topDiscard = discard[discard.length - 1];
  const blackThreeBlocked = Boolean(topDiscard && isBlackThree(topDiscard));

  return {
    version,
    phase: 'playing',
    step: 'draw',
    players,
    teamMode,
    sideCount,
    round,
    targetScore,
    dealer,
    turn: (dealer + 1) % playerCount,
    stock,
    discard,
    hands,
    meldsBySide: Array.from({ length: sideCount }, () => []),
    redThreesBySide,
    openedBySide: new Array<boolean>(sideCount).fill(false),
    pileFrozen,
    blackThreeBlocked,
    scores,
    lastBreakdown: null,
    lastSummary: null,
    seed: baseSeed,
    baseSeed,
  };
}

function findAutoMeldsForHand(state: CanastaState, seat: number): GameAction[] {
  const side = sideOfSeat(seat, state.teamMode);
  const hand = state.hands[seat]!;
  const opened = state.openedBySide[side]!;
  const minReq = canastaMinimumMeldRequirement(state.scores[side]!);

  const byRank = new Map<Rank, Card[]>();
  const wilds: Card[] = [];
  for (const c of hand) {
    if (isRedThree(c)) continue;
    if (isCanastaWild(c)) {
      wilds.push(c);
    } else if (!isBlackThree(c)) {
      const list = byRank.get(c.rank) ?? [];
      list.push(c);
      byRank.set(c.rank, list);
    }
  }

  const actions: GameAction[] = [];
  for (const [rank, naturals] of byRank.entries()) {
    const existing = state.meldsBySide[side]!.find((m) => m.rank === rank);
    if (!existing && naturals.length >= 3) {
      const pts = naturals.reduce((acc, c) => acc + canastaCardPoints(c), 0);
      if (opened || pts >= minReq) {
        actions.push({ type: 'meld', cardIds: naturals.map((c) => c.id) });
      } else if (wilds.length > 0 && pts + canastaCardPoints(wilds[0]!) >= minReq) {
        actions.push({ type: 'meld', cardIds: [...naturals.map((c) => c.id), wilds[0]!.id] });
      }
    } else if (!existing && naturals.length === 2 && wilds.length >= 1) {
      const cand = [...naturals, wilds[0]!];
      const pts = cand.reduce((acc, c) => acc + canastaCardPoints(c), 0);
      if (opened || pts >= minReq) {
        actions.push({ type: 'meld', cardIds: cand.map((c) => c.id) });
      }
    }
  }
  return actions;
}

const meta: GameMeta = {
  id: 'canasta',
  name: { en: 'Canasta', fa: 'کاناستا' },
  tagline: {
    en: '108-card double deck, wild Jokers & 2s, Red Threes, frozen discard pile & 7-card Canastas.',
    fa: 'دسته ۱۰۸ کارتی، جوکر و ۲ وحشی، ۳ قرمز پاداشی، دسته سوخته منجمد و کاناستای ۷ کارتی.',
  },
  description: {
    en: 'Classic South American Rummy played with two full decks and four Jokers. Build 7-card Natural (+500) and Mixed (+300) Canastas, meet escalating opening meld thresholds, and capture the discard stack!',
    fa: 'شاهکار خانواده رامی با دو دسته کامل ورق و چهار جوکر. کاناستاهای طبیعی (+۵۰۰) و ترکیبی (+۳۰۰) هفت‌کارتی بسازید، حد نصاب شروع مِلد را رعایت کنید و کل دسته سوخته را شکار کنید!',
  },
  rules: {
    en: [
      'Uses 108 cards (two 52-card decks + 4 Jokers). Jokers (50 pts) and 2s (20 pts) are wild.',
      'Red 3s are automatically placed in your bonus area (+100 pts each, +800 for all four) and replaced from stock.',
      'Opening meld minimum depends on your score: <0 requires 15 pts; 0–1495 requires 50 pts; 1500–2995 requires 90 pts; 3000+ requires 120 pts.',
      'A valid meld has 3+ cards of the same rank with at least 2 natural cards and at most 3 wild cards.',
      'A 7-card meld is a Canasta (+500 Natural with no wilds, +300 Mixed with wilds). You need at least 1 Canasta to go out (+100 bonus).',
    ],
    fa: [
      'با ۱۰۸ کارت (دو دسته ۵۲ کارتی و ۴ جوکر) بازی می‌شود. جوکرها (۵۰ امتیاز) و ۲ها (۲۰ امتیاز) وحشی هستند.',
      'سه‌های قرمز به صورت خودکار در بخش پاداش قرار می‌گیرند (هر کدام ۱۰۰ امتیاز و هر چهار کارت ۸۰۰ امتیاز) و از دسته جایگزین می‌شوند.',
      'حد نصاب اولین مِلد بر اساس امتیاز کل: زیر صفر ۱۵ امتیاز، ۰ تا ۱۴۹۵ نیازمند ۵۰ امتیاز، ۱۵۰۰ تا ۲۹۹۵ نیازمند ۹۰ امتیاز و بالای ۳۰۰۰ نیازمند ۱۲۰ امتیاز.',
      'هر مِلد معتبر حداقل ۳ کارت هم‌رتبه دارد که دست‌کم ۲ کارت آن طبیعی و حداکثر ۳ کارت آن وحشی است.',
      'مِلد ۷ کارتی کاناستا محسوب می‌شود (+۵۰۰ طبیعی بدون وحشی، +۳۰۰ ترکیبی). برای بستن دست داشتن حداقل ۱ کاناستا الزامی است (+۱۰۰ پاداش).',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 3,
  accent: '#a33b20',
  minutes: 15,
  order: 43,
};

export const canastaGame: GameDefinition<CanastaState, CanastaView> = {
  meta,

  create(options: CreateOptions): CanastaState {
    const { players } = options;
    if (players.length !== 2 && players.length !== 4) {
      if (players.length < 2 || players.length > 4) {
        throw new Error('Canasta requires 2 to 4 players');
      }
    }
    const targetScore = Number(options.targetScore ?? 1500);
    const baseSeed = typeof options.seed === 'number' ? options.seed : null;
    const sideCount = players.length === 4 ? 2 : players.length;
    const scores = new Array<number>(sideCount).fill(0);
    return startCanastaDeal(players, 1, targetScore, 0, scores, baseSeed, options.deck, 1);
  },

  legalActions(state: CanastaState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') {
      return [{ type: 'nextRound' }];
    }
    if (state.turn !== seat) return [];

    const side = sideOfSeat(seat, state.teamMode);
    const hand = state.hands[seat]!;
    const sideHasCanasta = state.meldsBySide[side]!.some((m) => m.isCanasta);

    if (state.step === 'draw') {
      const actions: GameAction[] = [];
      if (state.stock.length > 0) {
        actions.push({ type: 'drawStock' });
      }
      const takeCheck = canTakeCanastaDiscardPile(state, seat);
      if (takeCheck.allowed) {
        actions.push({ type: 'drawDiscard' });
      }
      // If stock is empty and discard cannot be taken, allow drawStock to trigger clean round settlement
      if (actions.length === 0) {
        actions.push({ type: 'drawStock' });
      }
      return actions;
    }

    // Play step
    const actions: GameAction[] = [];

    // 1. Auto-discovered valid melds in hand
    const autoMelds = findAutoMeldsForHand(state, seat);
    for (const m of autoMelds) {
      const remaining = hand.length - ((m.cardIds as readonly string[])?.length ?? 0);
      const createsCanasta = ((m.cardIds as readonly string[])?.length ?? 0) >= 7;
      if (remaining > 0 || sideHasCanasta || createsCanasta) {
        actions.push(m);
      }
    }

    // 2. Layoffs onto own side's existing melds
    if (state.openedBySide[side]) {
      for (const meld of state.meldsBySide[side]!) {
        for (const c of hand) {
          if (isRedThree(c)) continue;
          const matchesNatural = !isCanastaWild(c) && c.rank === meld.rank;
          const matchesWild = isCanastaWild(c) && meld.wildCount < 3 && meld.rank !== '3';
          if (matchesNatural || matchesWild) {
            const remaining = hand.length - 1;
            const becomesCanasta = meld.cards.length + 1 >= 7;
            if (remaining > 0 || sideHasCanasta || becomesCanasta) {
              actions.push({ type: 'layoff', meldId: meld.id, cardId: c.id });
            }
          }
        }
      }
    }

    // 3. Discards (always allow discarding when hand has >1 card, or 1 card if side has a Canasta or stock is empty)
    for (const c of hand) {
      if (hand.length > 1 || sideHasCanasta || state.stock.length === 0) {
        actions.push({ type: 'discard', cardId: c.id });
      }
    }

    // Fallback if player has 1 card left, no Canasta yet, and stock still has cards: allow discarding or passing turn
    if (actions.length === 0 && hand.length > 0) {
      actions.push({ type: 'discard', cardId: hand[0]!.id });
    }

    return actions;
  },

  act(state: CanastaState, seat: number, action: GameAction): ApplyResult<CanastaState> {
    if (seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid seat index');
    }
    if (state.phase === 'matchOver') {
      return fail('GAME_OVER', 'Match is already over');
    }

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') {
        return fail('WRONG_PHASE', 'Round is still in progress');
      }
      return ok(
        startCanastaDeal(
          state.players,
          state.round + 1,
          state.targetScore,
          (state.dealer + 1) % state.players.length,
          state.scores,
          state.baseSeed,
          undefined,
          state.version + 1,
        ),
        [{ type: 'roundStarted', round: state.round + 1 }],
      );
    }

    if (state.phase !== 'playing') {
      return fail('WRONG_PHASE', 'Hand is not in playing phase');
    }
    if (state.turn !== seat) {
      return fail('NOT_YOUR_TURN', 'It is not your turn');
    }

    const side = sideOfSeat(seat, state.teamMode);

    if (state.step === 'draw') {
      if (action.type === 'drawStock') {
        if (state.stock.length === 0) {
          // Stock exhausted — settle round without a going-out bonus
          const { scores, breakdowns } = scoreCanastaRound(state, null);
          const reached = scores.some((s) => s >= state.targetScore);
          return ok(
            {
              ...state,
              version: state.version + 1,
              phase: reached ? 'matchOver' : 'roundOver',
              scores,
              lastBreakdown: breakdowns,
              lastSummary: {
                en: 'Stock exhausted — Canasta hand scored.',
                fa: 'دسته کارت تمام شد — امتیازات دور کاناستا محاسبه گردید.',
              },
            },
            [{ type: 'roundCompleted', breakdowns, scores }],
          );
        }

        const stock = [...state.stock];
        const hand = [...state.hands[seat]!];
        const redThrees = state.redThreesBySide.map((r) => [...r]);

        const drawn = stock.shift()!;
        hand.push(drawn);
        replaceRedThreesInHand(hand, redThrees[side]!, stock);

        const nextHands = state.hands.map((h, s) => (s === seat ? sortHand(hand) : h));
        return ok(
          {
            ...state,
            version: state.version + 1,
            step: 'play',
            stock,
            hands: nextHands,
            redThreesBySide: redThrees,
            blackThreeBlocked: false,
          },
          [{ type: 'drewStock', seat }],
        );
      }

      if (action.type === 'drawDiscard') {
        const check = canTakeCanastaDiscardPile(state, seat);
        if (!check.allowed) {
          return fail('ILLEGAL_MOVE', 'Cannot legally take the discard pile right now');
        }
        const discard = [...state.discard];
        const top = discard.pop()!;
        let hand = [...state.hands[seat]!];
        const usedFromHand: Card[] = [];
        for (const id of check.matchingIds) {
          const found = hand.find((c) => c.id === id);
          if (found) {
            usedFromHand.push(found);
            hand = removeCard(hand, id);
          }
        }

        const sideMelds = [...state.meldsBySide[side]!];
        const existingIdx = sideMelds.findIndex((m) => m.rank === top.rank);
        if (existingIdx >= 0) {
          const existing = sideMelds[existingIdx]!;
          sideMelds[existingIdx] = buildMeldObject(side, top.rank, [
            ...existing.cards,
            top,
            ...usedFromHand,
          ]);
        } else {
          sideMelds.push(buildMeldObject(side, top.rank, [top, ...usedFromHand]));
        }

        // Rest of discard pile goes into player's hand (extracting any Red Threes)
        const redThrees = state.redThreesBySide.map((r) => [...r]);
        for (const c of discard) {
          if (isRedThree(c)) {
            redThrees[side]!.push(c);
          } else {
            hand.push(c);
          }
        }

        const nextHands = state.hands.map((h, s) => (s === seat ? sortHand(hand) : h));
        const nextMelds = state.meldsBySide.map((m, idx) => (idx === side ? sideMelds : m));
        const nextOpened = state.openedBySide.map((op, idx) => (idx === side ? true : op));

        return ok(
          {
            ...state,
            version: state.version + 1,
            step: 'play',
            discard: [],
            hands: nextHands,
            meldsBySide: nextMelds,
            redThreesBySide: redThrees,
            openedBySide: nextOpened,
            pileFrozen: false,
            blackThreeBlocked: false,
          },
          [{ type: 'tookDiscardPile', seat, count: discard.length + 1 }],
        );
      }

      return fail('WRONG_PHASE', 'Must draw from stock or take discard pile first');
    }

    // Play step
    if (action.type === 'meld') {
      const cardIds = Array.isArray(action.cardIds) ? (action.cardIds as string[]) : [];
      if (cardIds.length < 3) {
        return fail('ILLEGAL_MOVE', 'A meld requires at least 3 cards');
      }
      let hand = [...state.hands[seat]!];
      const chosenCards: Card[] = [];
      for (const id of cardIds) {
        const c = hand.find((hCard) => hCard.id === id);
        if (!c) {
          return fail('CARD_NOT_IN_HAND', `Card ${id} is not in your hand`);
        }
        chosenCards.push(c);
        hand = removeCard(hand, id);
      }

      const goingOutNow = hand.length === 0;
      const tempVal = validateCanastaMeldCards(chosenCards, undefined, goingOutNow);
      if (!tempVal.valid || !tempVal.rank) {
        return fail('ILLEGAL_MOVE', tempVal.reason ?? 'Invalid Canasta meld');
      }

      const sideMelds = [...state.meldsBySide[side]!];
      const existingIdx = sideMelds.findIndex((m) => m.rank === tempVal.rank);
      const existing = existingIdx >= 0 ? sideMelds[existingIdx] : undefined;
      const fullVal = validateCanastaMeldCards(chosenCards, existing, goingOutNow);
      if (!fullVal.valid) {
        return fail('ILLEGAL_MOVE', fullVal.reason ?? 'Invalid Canasta meld');
      }

      // Check opening meld requirement if side has not yet opened
      if (!state.openedBySide[side]) {
        const meldPts = chosenCards.reduce((acc, c) => acc + canastaCardPoints(c), 0);
        const minReq = canastaMinimumMeldRequirement(state.scores[side]!);
        const isCompleteCanasta = (existing ? existing.cards.length : 0) + chosenCards.length >= 7;
        if (meldPts < minReq && !isCompleteCanasta) {
          return fail(
            'ILLEGAL_MOVE',
            `Initial meld requires at least ${minReq} points (selected cards total ${meldPts})`,
          );
        }
      }

      if (existingIdx >= 0) {
        sideMelds[existingIdx] = buildMeldObject(side, tempVal.rank, [
          ...existing!.cards,
          ...chosenCards,
        ]);
      } else {
        sideMelds.push(buildMeldObject(side, tempVal.rank, chosenCards));
      }

      const hasCanastaAfter = sideMelds.some((m) => m.isCanasta);
      if (goingOutNow && !hasCanastaAfter) {
        return fail('ILLEGAL_MOVE', 'Cannot go out without at least one completed 7-card Canasta');
      }

      const nextHands = state.hands.map((h, s) => (s === seat ? hand : h));
      const nextMelds = state.meldsBySide.map((m, idx) => (idx === side ? sideMelds : m));
      const nextOpened = state.openedBySide.map((op, idx) => (idx === side ? true : op));

      const updated: CanastaState = {
        ...state,
        version: state.version + 1,
        hands: nextHands,
        meldsBySide: nextMelds,
        openedBySide: nextOpened,
      };

      if (goingOutNow) {
        const { scores, breakdowns } = scoreCanastaRound(updated, side);
        const reached = scores.some((s) => s >= updated.targetScore);
        return ok(
          {
            ...updated,
            phase: reached ? 'matchOver' : 'roundOver',
            scores,
            lastBreakdown: breakdowns,
            lastSummary: {
              en: `${state.players[seat]?.name} went out with a Canasta!`,
              fa: `${state.players[seat]?.name} با کاناستا دست را تمام کرد!`,
            },
          },
          [{ type: 'wentOut', seat, scores }],
        );
      }

      return ok(updated, [{ type: 'melded', seat, rank: tempVal.rank }]);
    }

    if (action.type === 'layoff') {
      const meldId = String(action.meldId ?? '');
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat]!;
      if (!hasCard(hand, cardId)) {
        return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      }
      const card = hand.find((c) => c.id === cardId)!;
      const sideMelds = [...state.meldsBySide[side]!];
      const idx = sideMelds.findIndex((m) => m.id === meldId);
      if (idx < 0) {
        return fail('ILLEGAL_MOVE', 'Target meld not found on your side');
      }
      const targetMeld = sideMelds[idx]!;
      const goingOutNow = hand.length === 1;
      const check = validateCanastaMeldCards([card], targetMeld, goingOutNow);
      if (!check.valid) {
        return fail('ILLEGAL_MOVE', check.reason ?? 'Cannot lay off card onto this meld');
      }

      sideMelds[idx] = buildMeldObject(side, targetMeld.rank, [...targetMeld.cards, card]);
      const hasCanastaAfter = sideMelds.some((m) => m.isCanasta);
      if (goingOutNow && !hasCanastaAfter) {
        return fail('ILLEGAL_MOVE', 'Cannot go out without at least one completed Canasta');
      }

      const nextHands = state.hands.map((h, s) => (s === seat ? removeCard(h, cardId) : h));
      const nextMelds = state.meldsBySide.map((m, i) => (i === side ? sideMelds : m));

      const updated: CanastaState = {
        ...state,
        version: state.version + 1,
        hands: nextHands,
        meldsBySide: nextMelds,
      };

      if (goingOutNow) {
        const { scores, breakdowns } = scoreCanastaRound(updated, side);
        const reached = scores.some((s) => s >= updated.targetScore);
        return ok(
          {
            ...updated,
            phase: reached ? 'matchOver' : 'roundOver',
            scores,
            lastBreakdown: breakdowns,
            lastSummary: {
              en: `${state.players[seat]?.name} went out!`,
              fa: `${state.players[seat]?.name} دست را بست!`,
            },
          },
          [{ type: 'wentOut', seat, scores }],
        );
      }

      return ok(updated, [{ type: 'laidOff', seat, cardId, meldId }]);
    }

    if (action.type === 'discard') {
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat]!;
      if (!hasCard(hand, cardId)) {
        return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      }
      const card = hand.find((c) => c.id === cardId)!;
      const sideHasCanasta = state.meldsBySide[side]!.some((m) => m.isCanasta);

      if (hand.length === 1 && !sideHasCanasta && state.stock.length > 0) {
        // Keep the last card if the player has no Canasta yet and stock remains, or draw replacement
        // Wait: if the player had >1 card they couldn't reach here; if they already only have 1 card
        // and no Canasta, pass the turn while keeping their last card so they don't illegally go out!
        return ok(
          {
            ...state,
            version: state.version + 1,
            step: 'draw',
            turn: (seat + 1) % state.players.length,
            blackThreeBlocked: false,
          },
          [{ type: 'heldFinalCard', seat }],
        );
      }

      const nextHands = state.hands.map((h, s) => (s === seat ? removeCard(h, cardId) : h));
      const nextDiscard = [...state.discard, card];
      const nextFrozen = state.pileFrozen || isCanastaWild(card);
      const nextBlackBlocked = isBlackThree(card);

      const updated: CanastaState = {
        ...state,
        version: state.version + 1,
        step: 'draw',
        turn: (seat + 1) % state.players.length,
        hands: nextHands,
        discard: nextDiscard,
        pileFrozen: nextFrozen,
        blackThreeBlocked: nextBlackBlocked,
      };

      if (nextHands[seat]!.length === 0) {
        const goingOutSide = sideHasCanasta ? side : null;
        const { scores, breakdowns } = scoreCanastaRound(updated, goingOutSide);
        const reached = scores.some((s) => s >= updated.targetScore);
        return ok(
          {
            ...updated,
            phase: reached ? 'matchOver' : 'roundOver',
            scores,
            lastBreakdown: breakdowns,
            lastSummary: {
              en: `${state.players[seat]?.name} went out and ended the hand!`,
              fa: `${state.players[seat]?.name} آخرین کارت را بازی کرد و دور پایان یافت!`,
            },
          },
          [{ type: 'roundCompleted', breakdowns, scores }],
        );
      }

      return ok(updated, [{ type: 'discarded', seat, card }]);
    }

    return fail('UNKNOWN_ACTION', `Unsupported Canasta action ${action.type}`);
  },

  view(state: CanastaState, seat: number): CanastaView {
    const legal = this.legalActions(state, seat);
    const viewerSide = seat >= 0 && seat < state.players.length ? sideOfSeat(seat, state.teamMode) : 0;
    const minOpeningMeld = canastaMinimumMeldRequirement(state.scores[viewerSide] ?? 0);
    const hasCanasta = state.meldsBySide[viewerSide]?.some((m) => m.isCanasta) ?? false;

    const seats: SeatView[] = state.players.map((p, s) => {
      const side = sideOfSeat(s, state.teamMode);
      const canastaCount = state.meldsBySide[side]!.filter((m) => m.isCanasta).length;
      const r3Count = state.redThreesBySide[side]!.length;
      return {
        seat: s,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[s]!.length,
        team: state.teamMode ? side : undefined,
        active: state.turn === s && state.phase === 'playing',
        label: {
          en: `${canastaCount} Canasta · ${r3Count} Red 3`,
          fa: `${canastaCount} کاناستا · ${r3Count} سه قرمز`,
        },
      };
    });

    const discardTop = state.discard.length > 0 ? state.discard[state.discard.length - 1]! : null;
    const turnName = state.players[state.turn]?.name ?? '';
    const status: LocalizedText =
      state.phase !== 'playing'
        ? state.lastSummary ?? { en: 'Hand complete.', fa: 'دور به پایان رسید.' }
        : {
            en: `Round ${state.round} · ${turnName} (${state.step === 'draw' ? 'Draw' : 'Meld / Discard'}) · Pile ${state.discard.length}${state.pileFrozen ? ' [Frozen]' : ''}`,
            fa: `دور ${state.round} · نوبت ${turnName} (${state.step === 'draw' ? 'کشیدن کارت' : 'مِلد / سوزاندن'}) · سوخته ${state.discard.length}${state.pileFrozen ? ' [منجمد]' : ''}`,
          };

    return {
      gameId: 'canasta',
      version: state.version,
      you: seat,
      turn: state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand: seat >= 0 && seat < state.players.length ? state.hands[seat]! : [],
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.players.map((_, s) => state.scores[sideOfSeat(s, state.teamMode)] ?? 0),
      canAct: legal.length > 0 && (state.phase === 'roundOver' || state.turn === seat),
      step: state.step,
      teamMode: state.teamMode,
      round: state.round,
      targetScore: state.targetScore,
      stockCount: state.stock.length,
      discardCount: state.discard.length,
      discardTop,
      meldsBySide: state.meldsBySide,
      redThreesBySide: state.redThreesBySide,
      openedBySide: state.openedBySide,
      pileFrozen: state.pileFrozen,
      blackThreeBlocked: state.blackThreeBlocked,
      minOpeningMeld,
      hasCanasta,
      lastBreakdown: state.lastBreakdown,
    };
  },

  outcome(state: CanastaState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const maxScore = Math.max(...state.scores);
    const winners = state.scores
      .map((s, idx) => (s === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    return {
      winners,
      byTeam: state.teamMode,
      scores: state.scores,
      summary: {
        en: `Canasta match won with ${maxScore} points!`,
        fa: `مسابقه کاناستا با ${maxScore} امتیاز به پایان رسید!`,
      },
    };
  },

  ai(state: CanastaState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.phase === 'roundOver') return { type: 'nextRound' };

    if (view.step === 'draw') {
      const takeDiscard = view.legal.find((a) => a.type === 'drawDiscard');
      if (takeDiscard && (difficulty !== 'easy' || rng() < 0.6)) {
        return takeDiscard;
      }
      return view.legal.find((a) => a.type === 'drawStock') ?? view.legal[0]!;
    }

    // Play step: prioritize melding and laying off to build Canastas
    const meldAct = view.legal.find((a) => a.type === 'meld');
    if (meldAct && (difficulty !== 'easy' || rng() < 0.7)) {
      return meldAct;
    }
    const layoffAct = view.legal.find((a) => a.type === 'layoff');
    if (layoffAct && (difficulty !== 'easy' || rng() < 0.7)) {
      return layoffAct;
    }

    const discards = view.legal.filter((a) => a.type === 'discard');
    if (discards.length === 0) return view.legal[0]!;

    // Prefer discarding Black Threes or isolated non-wild cards
    const handMap = new Map(view.hand.map((c) => [c.id, c]));
    const rankCounts = new Map<Rank, number>();
    for (const c of view.hand) {
      if (!isCanastaWild(c)) {
        rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
      }
    }

    const scoredDiscards = discards.map((act) => {
      const card = handMap.get(String(act.cardId));
      if (!card) return { act, priority: 0 };
      if (isBlackThree(card)) return { act, priority: 100 };
      if (isCanastaWild(card)) return { act, priority: -50 };
      const count = rankCounts.get(card.rank) ?? 1;
      return { act, priority: 20 - count * 5 };
    });
    scoredDiscards.sort((a, b) => b.priority - a.priority);
    return scoredDiscards[0]!.act;
  },

  serialize(state: CanastaState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): CanastaState {
    return clone(data as CanastaState);
  },
};
