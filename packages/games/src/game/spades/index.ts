/**
 * Spades — standard North American partnership rules with Nil bids and bags.
 *
 * Rules summary:
 *  - Four players in fixed partnerships (0+2 vs 1+3). 13 cards each.
 *  - Bidding: starting left of the dealer, every player bids 0 ("Nil")..13.
 *    Each player bids once; there is no passing.
 *  - Play: player left of the dealer leads the first trick. Players must follow
 *    the led suit if able. Spades are always trump. A player may not lead a
 *    spade until spades have been "broken" (played on a non-spade lead), unless
 *    that player's hand contains only spades.
 *  - Scoring per team at the end of 13 tricks:
 *      • Any player who bid 0 (Nil) is scored separately: +100 if that player
 *        took 0 tricks, −100 if they took 1 or more. Tricks taken by a failed
 *        Nil bidder DO NOT count toward the partner's contract, and instead
 *        count as bags.
 *      • Non-Nil bids are combined for the team. If the team takes at least its
 *        contract: `10 × contract + overtricks`, and the overtricks are added
 *        to the team's running bag total. If the team falls short: `−10 × contract`.
 *      • Every time a team's cumulative bags reach 10, 100 points are deducted
 *        and bags roll over (`bags = bags % 10`).
 *  - Match ends at the end of a round when a team reaches `targetScore`
 *    (default 500) or falls to −200 or below, provided the scores are not tied.
 */
import type { Card, Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, removeCard, sortHand } from '../../shared/cards.js';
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

export const SPADES_META: GameMeta = {
  id: 'spades',
  name: { en: 'Spades', fa: 'پیک (اسپیدز)' },
  tagline: { en: 'Bid your hand. Mind the bags.', fa: 'تعداد دست را پیش‌بینی کن و مراقب کیسه‌ها باش.' },
  description: {
    en: 'Precision partnership trick-taking where spades are always trump. Call your contract, dare a 100-point Nil, and avoid the ten-bag penalty.',
    fa: 'بازی تیمی و دقیق که در آن پیک همیشه حکم است. قرارداد خود را اعلام کن، ریسک «نیل» ۱۰۰ امتیازی را بپذیر و از جریمه ده دست اضافی دوری کن.',
  },
  rules: {
    en: [
      'Four players in two partnerships (0 & 2 vs 1 & 3), 13 cards each.',
      'Each player bids 0 (Nil) to 13 tricks; partner bids combine.',
      'Spades are always trump and cannot be led until broken (unless you hold only spades).',
      'Making your team contract scores 10 × bid + 1 per overtrick (bag); failing costs −10 × bid.',
      'Nil (0 bid) scores +100 if you take zero tricks, or −100 if you take any.',
      'Every 10 cumulative bags deducts 100 points. First team to 500 wins.',
    ],
    fa: [
      'چهار بازیکن در دو تیم (۰ و ۲ در برابر ۱ و ۳)، هر نفر ۱۳ کارت.',
      'هر بازیکن از ۰ (نیل) تا ۱۳ دست پیشنهاد می‌دهد؛ پیشنهاد هم‌تیمی‌ها جمع می‌شود.',
      'پیک همیشه حکم است و تا وقتی شکسته نشده نمی‌توان با آن شروع کرد (مگر فقط پیک داشته باشید).',
      'رسیدن به تعهد تیمی ۱۰ برابر پیشنهاد به‌علاوه ۱ امتیاز برای هر دست اضافه دارد؛ نرسیدن ۱۰− برابر پیشنهاد.',
      'پیشنهاد نیل (۰) در صورت نگرفتن هیچ دست ۱۰۰+ و در غیر این صورت ۱۰۰− امتیاز دارد.',
      'هر ۱۰ دست اضافی انباشته ۱۰۰ امتیاز جریمه دارد. اولین تیم به ۵۰۰ برنده است.',
    ],
  },
  minPlayers: 4,
  maxPlayers: 4,
  teamPlay: true,
  offline: true,
  online: true,
  difficulty: 2,
  accent: '#4f86f7',
  minutes: 15,
  order: 4,
};

export interface SpadesPlay {
  readonly seat: number;
  readonly card: Card;
}

export interface SpadesRoundSummary {
  readonly round: number;
  readonly bids: readonly [number, number, number, number];
  readonly tricks: readonly [number, number, number, number];
  readonly delta: readonly [number, number];
  readonly bagPenalty: readonly [number, number];
  readonly nilBonus: readonly [number, number];
  readonly scoresAfter: readonly [number, number];
}

export interface SpadesState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly targetScore: number;
  readonly round: number;
  readonly dealer: number;
  readonly phase: 'bidding' | 'playing' | 'roundOver' | 'matchOver';
  readonly turn: number;
  readonly hands: readonly [readonly Card[], readonly Card[], readonly Card[], readonly Card[]];
  readonly bids: readonly [number | null, number | null, number | null, number | null];
  readonly tricksWon: readonly [number, number, number, number];
  readonly spadesBroken: boolean;
  readonly ledSuit: Suit | null;
  readonly trick: readonly SpadesPlay[];
  readonly lastTrick: { readonly plays: readonly SpadesPlay[]; readonly winner: number } | null;
  readonly scores: readonly [number, number];
  readonly bags: readonly [number, number];
  readonly history: readonly SpadesRoundSummary[];
  readonly seed: number | null;
}

export interface SpadesView extends BaseView {
  readonly round: number;
  readonly bids: readonly (number | null)[];
  readonly tricksWon: readonly number[];
  readonly bags: readonly [number, number];
  readonly spadesBroken: boolean;
  readonly ledSuit: Suit | null;
  readonly trick: readonly SpadesPlay[];
  readonly lastTrick: SpadesState['lastTrick'];
  readonly history: readonly SpadesRoundSummary[];
  readonly targetScore: number;
  readonly legalCardIds: readonly string[];
}

function dealRound(
  players: readonly PlayerSpec[],
  dealer: number,
  round: number,
  scores: readonly [number, number],
  bags: readonly [number, number],
  history: readonly SpadesRoundSummary[],
  targetScore: number,
  seed: number | null,
  explicitDeck?: readonly Card[],
): SpadesState {
  const deck = buildDeck(deriveRoundSeed(seed, round * 131), explicitDeck);
  const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  for (let i = 0; i < 52; i += 1) {
    hands[i % 4].push(deck[i]);
  }
  return {
    version: 1,
    players,
    targetScore,
    round,
    dealer,
    phase: 'bidding',
    turn: (dealer + 1) % 4,
    hands: [sortHand(hands[0]), sortHand(hands[1]), sortHand(hands[2]), sortHand(hands[3])],
    bids: [null, null, null, null],
    tricksWon: [0, 0, 0, 0],
    spadesBroken: false,
    ledSuit: null,
    trick: [],
    lastTrick: null,
    scores,
    bags,
    history,
    seed,
  };
}

export function legalSpadesCards(state: SpadesState, seat: number): Card[] {
  if (state.phase !== 'playing' || state.turn !== seat) return [];
  const hand = state.hands[seat];
  if (state.trick.length === 0) {
    if (state.spadesBroken) return hand.slice();
    const nonSpades = hand.filter((c) => c.suit !== 'spades');
    return nonSpades.length > 0 ? nonSpades : hand.slice();
  }
  const led = state.ledSuit!;
  const matching = hand.filter((c) => c.suit === led);
  return matching.length > 0 ? matching : hand.slice();
}

function trickWinner(plays: readonly SpadesPlay[]): number {
  const led = plays[0].card.suit;
  let best = plays[0];
  for (let i = 1; i < plays.length; i += 1) {
    const p = plays[i];
    const bestIsSpade = best.card.suit === 'spades';
    const curIsSpade = p.card.suit === 'spades';
    if (curIsSpade && !bestIsSpade) best = p;
    else if (curIsSpade && bestIsSpade && p.card.value > best.card.value) best = p;
    else if (!bestIsSpade && p.card.suit === led && p.card.value > best.card.value) best = p;
  }
  return best.seat;
}

export function scoreSpadesTeam(
  bids: readonly [number, number],
  tricks: readonly [number, number],
  priorBags: number,
): { delta: number; nextBags: number; bagPenalty: number; nilBonus: number } {
  let nilBonus = 0;
  let contract = 0;
  let contractTricks = 0;
  let extraBags = 0;

  for (let i = 0; i < 2; i += 1) {
    if (bids[i] === 0) {
      if (tricks[i] === 0) nilBonus += 100;
      else {
        nilBonus -= 100;
        extraBags += tricks[i];
      }
    } else {
      contract += bids[i];
      contractTricks += tricks[i];
    }
  }

  let contractDelta = 0;
  if (contract > 0) {
    if (contractTricks >= contract) {
      const over = contractTricks - contract;
      contractDelta = contract * 10 + over;
      extraBags += over;
    } else {
      contractDelta = -contract * 10;
    }
  } else {
    // Double Nil: any tricks taken already counted in extraBags.
    contractDelta = 0;
  }

  const totalBags = priorBags + extraBags;
  const bagPenalty = Math.floor(totalBags / 10) * 100;
  const nextBags = totalBags % 10;
  const delta = contractDelta + nilBonus - bagPenalty;
  return { delta, nextBags, bagPenalty, nilBonus };
}

function estimateHandBid(hand: readonly Card[], difficulty: Difficulty): number {
  let tricks = 0;
  const spades = hand.filter((c) => c.suit === 'spades');
  for (const c of hand) {
    if (c.suit === 'spades') {
      if (c.rank === 'A' || c.rank === 'K') tricks += 1;
      else if (c.rank === 'Q' && spades.length >= 3) tricks += 0.85;
      else if (spades.length >= 4 && c.value >= 10) tricks += 0.6;
    } else {
      const suitLen = hand.filter((h) => h.suit === c.suit).length;
      if (c.rank === 'A') tricks += suitLen <= 5 ? 0.9 : 0.6;
      else if (c.rank === 'K' && suitLen >= 2 && suitLen <= 4) tricks += 0.65;
    }
  }
  if (spades.length >= 5) tricks += (spades.length - 4) * 0.6;
  const rounded = Math.round(tricks);
  if (difficulty === 'hard' && rounded === 0 && spades.every((s) => s.value <= 9) && !hand.some((c) => c.rank === 'A')) {
    return 0; // Opportunistic Nil
  }
  return Math.max(1, Math.min(13, rounded));
}

export const spadesGame: GameDefinition<SpadesState, SpadesView> = {
  meta: SPADES_META,

  create(options: CreateOptions): SpadesState {
    if (options.players.length !== 4) throw new Error('Spades requires exactly 4 players');
    return dealRound(
      options.players,
      0,
      1,
      [0, 0],
      [0, 0],
      [],
      options.targetScore ?? 500,
      options.seed ?? null,
      options.deck,
    );
  },

  legalActions(state: SpadesState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') return [{ type: 'nextRound' }];
    if (state.turn !== seat) return [];
    if (state.phase === 'bidding') {
      return Array.from({ length: 14 }, (_, bid) => ({ type: 'bid', bid }));
    }
    return legalSpadesCards(state, seat).map((c) => ({ type: 'play', cardId: c.id }));
  },

  act(state: SpadesState, seat: number, action: GameAction): ApplyResult<SpadesState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'Match is already over');

    if (action.type === 'nextRound') {
      if (state.phase !== 'roundOver') return fail('WRONG_PHASE', 'Round is not finished');
      const next = dealRound(
        state.players,
        (state.dealer + 1) % 4,
        state.round + 1,
        state.scores,
        state.bags,
        state.history,
        state.targetScore,
        state.seed,
      );
      return ok({ ...next, version: state.version + 1 });
    }

    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');

    if (action.type === 'bid') {
      if (state.phase !== 'bidding') return fail('WRONG_PHASE', 'Bidding has ended');
      const bid = Number(action.bid);
      if (!Number.isInteger(bid) || bid < 0 || bid > 13) {
        return fail('INVALID_BID', 'Bid must be an integer from 0 to 13');
      }
      const bids = state.bids.slice() as [number | null, number | null, number | null, number | null];
      bids[seat] = bid;
      const allBid = bids.every((b) => b !== null);
      return ok(
        {
          ...state,
          version: state.version + 1,
          bids,
          phase: allBid ? 'playing' : 'bidding',
          turn: allBid ? (state.dealer + 1) % 4 : (seat + 1) % 4,
        },
        [{ type: 'bidPlaced', seat, bid }],
      );
    }

    if (action.type === 'play') {
      if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Finish bidding before playing');
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat];
      if (!hasCard(hand, cardId)) return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      const legal = legalSpadesCards(state, seat);
      if (!legal.some((c) => c.id === cardId)) {
        const reason =
          state.trick.length === 0 ? 'Spades have not been broken yet' : `You must follow ${state.ledSuit}`;
        return fail('ILLEGAL_PLAY', reason);
      }
      const card = hand.find((c) => c.id === cardId)!;
      const nextHands = state.hands.map((h, i) => (i === seat ? removeCard(h, card.id) : h)) as unknown as SpadesState['hands'];
      const nextTrick = [...state.trick, { seat, card }];
      const ledSuit = state.trick.length === 0 ? card.suit : state.ledSuit;
      const spadesBroken = state.spadesBroken || card.suit === 'spades';

      if (nextTrick.length < 4) {
        return ok({
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: nextTrick,
          ledSuit,
          spadesBroken,
          turn: (seat + 1) % 4,
        });
      }

      const winner = trickWinner(nextTrick);
      const tricksWon = state.tricksWon.slice() as [number, number, number, number];
      tricksWon[winner] += 1;
      const totalTricks = tricksWon[0] + tricksWon[1] + tricksWon[2] + tricksWon[3];

      if (totalTricks < 13) {
        return ok({
          ...state,
          version: state.version + 1,
          hands: nextHands,
          trick: [],
          ledSuit: null,
          lastTrick: { plays: nextTrick, winner },
          tricksWon,
          spadesBroken,
          turn: winner,
        });
      }

      const bids = state.bids as unknown as [number, number, number, number];
      const t0 = scoreSpadesTeam([bids[0], bids[2]], [tricksWon[0], tricksWon[2]], state.bags[0]);
      const t1 = scoreSpadesTeam([bids[1], bids[3]], [tricksWon[1], tricksWon[3]], state.bags[1]);
      const scores: [number, number] = [state.scores[0] + t0.delta, state.scores[1] + t1.delta];
      const bags: [number, number] = [t0.nextBags, t1.nextBags];
      const summary: SpadesRoundSummary = {
        round: state.round,
        bids,
        tricks: tricksWon,
        delta: [t0.delta, t1.delta],
        bagPenalty: [t0.bagPenalty, t1.bagPenalty],
        nilBonus: [t0.nilBonus, t1.nilBonus],
        scoresAfter: scores,
      };
      const reached =
        scores[0] >= state.targetScore ||
        scores[1] >= state.targetScore ||
        scores[0] <= -200 ||
        scores[1] <= -200;
      const phase: SpadesState['phase'] = reached && scores[0] !== scores[1] ? 'matchOver' : 'roundOver';

      return ok({
        ...state,
        version: state.version + 1,
        phase,
        hands: nextHands,
        trick: [],
        ledSuit: null,
        lastTrick: { plays: nextTrick, winner },
        tricksWon,
        spadesBroken,
        scores,
        bags,
        history: [...state.history, summary],
      });
    }

    return fail('INVALID_ACTION', `Unknown Spades action "${action.type}"`);
  },

  view(state: SpadesState, seat: number): SpadesView {
    const hand = seat >= 0 && seat < 4 ? state.hands[seat] : [];
    const legalCards = seat >= 0 && seat < 4 ? legalSpadesCards(state, seat) : [];
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const seats = state.players.map((p, idx) => {
      const bid = state.bids[idx];
      const won = state.tricksWon[idx];
      const bidText = bid === null ? '—' : bid === 0 ? 'Nil' : `${bid}`;
      const bidTextFa = bid === null ? '—' : bid === 0 ? 'نیل' : `${bid}`;
      return {
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.hands[idx].length,
        team: idx % 2,
        active: state.turn === idx && (state.phase === 'bidding' || state.phase === 'playing'),
        label: { en: `Bid ${bidText} · Won ${won}`, fa: `پیشنهاد ${bidTextFa} · برده ${won}` },
      };
    });
    const who = state.players[state.turn]?.name ?? '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'roundOver'
          ? { en: `Round ${state.round} complete`, fa: `پایان دور ${state.round}` }
          : state.phase === 'bidding'
            ? state.turn === seat
              ? { en: 'Place your bid (0 = Nil … 13)', fa: 'پیشنهاد خود را ثبت کنید (۰ = نیل تا ۱۳)' }
              : { en: `Waiting for ${who} to bid`, fa: `منتظر پیشنهاد ${who}` }
            : state.turn === seat
              ? { en: 'Your turn to play', fa: 'نوبت بازی شماست' }
              : { en: `${who} to play`, fa: `نوبت ${who}` };

    return {
      gameId: 'spades',
      version: state.version,
      you: seat,
      turn: state.phase === 'bidding' || state.phase === 'playing' ? state.turn : null,
      phase: state.phase,
      seats,
      hand,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      canAct: legal.length > 0,
      round: state.round,
      bids: state.bids,
      tricksWon: state.tricksWon,
      bags: state.bags,
      spadesBroken: state.spadesBroken,
      ledSuit: state.ledSuit,
      trick: state.trick,
      lastTrick: state.lastTrick,
      history: state.history,
      targetScore: state.targetScore,
      legalCardIds: legalCards.map((c) => c.id),
    };
  },

  outcome(state: SpadesState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const winner = state.scores[0] > state.scores[1] ? 0 : 1;
    return {
      winners: [winner],
      byTeam: true,
      scores: state.scores,
      summary: {
        en: `Team ${winner === 0 ? 'A' : 'B'} wins ${state.scores[0]}–${state.scores[1]}`,
        fa: `تیم ${winner === 0 ? 'الف' : 'ب'} با نتیجه ${state.scores[0]}–${state.scores[1]} برنده شد`,
      },
    };
  },

  ai(state: SpadesState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase === 'roundOver') return { type: 'nextRound' };
    if (v.turn !== seat) return null;
    if (v.phase === 'bidding') {
      return { type: 'bid', bid: estimateHandBid(v.hand, difficulty) };
    }
    const legalIds = new Set(v.legalCardIds);
    const legal = v.hand.filter((c) => legalIds.has(c.id));
    if (legal.length === 0) return null;
    if (difficulty === 'easy') {
      return { type: 'play', cardId: legal[Math.floor(rng() * legal.length)].id };
    }
    const myBid = v.bids[seat] ?? 1;
    const sorted = legal.slice().sort((a, b) => a.value - b.value);
    if (myBid === 0) {
      // Nil bidder tries to duck under the current winning card.
      if (v.trick.length > 0) {
        const led = v.ledSuit!;
        const winning = v.trick.reduce((best, p) =>
          p.card.suit === led && p.card.value > best.card.value ? p : best,
        );
        const under = sorted.filter((c) => c.suit === led && c.value < winning.card.value);
        if (under.length > 0) return { type: 'play', cardId: under[under.length - 1].id };
        const offSuitNonSpades = sorted.filter((c) => c.suit !== 'spades' && c.suit !== led);
        if (offSuitNonSpades.length > 0) {
          return { type: 'play', cardId: offSuitNonSpades[offSuitNonSpades.length - 1].id };
        }
      }
      const nonSpades = sorted.filter((c) => c.suit !== 'spades');
      if (nonSpades.length > 0) return { type: 'play', cardId: nonSpades[0].id };
      return { type: 'play', cardId: sorted[0].id };
    }
    // Normal play: if leading, cash a high non-spade; if following, try to win cheaply.
    if (v.trick.length === 0) {
      const aces = sorted.filter((c) => c.rank === 'A' && c.suit !== 'spades');
      if (aces.length > 0) return { type: 'play', cardId: aces[0].id };
      return { type: 'play', cardId: sorted[Math.floor(sorted.length / 2)].id };
    }
    const currentWin = trickWinner(v.trick);
    const partnerWinning = currentWin % 2 === seat % 2;
    if (partnerWinning) return { type: 'play', cardId: sorted[0].id };
    for (const c of sorted) {
      if (trickWinner([...v.trick, { seat, card: c }]) === seat) {
        return { type: 'play', cardId: c.id };
      }
    }
    return { type: 'play', cardId: sorted[0].id };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as SpadesState,
};
