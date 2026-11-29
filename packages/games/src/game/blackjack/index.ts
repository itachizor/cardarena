/**
 * Blackjack (Twenty-One) — non-redeemable gameplay score only (§2 & §9).
 *
 * IMPORTANT PRODUCT POLICY:
 *  - This game uses purely non-redeemable, non-purchasable round points. There
 *    is no currency, no betting slider, no chip purchase, and no cash-out.
 *
 * Rules summary:
 *  - 1 to 4 seats play against an automated house dealer over `totalDeals`
 *    rounds (default 5; configurable via `targetScore` / `options.deals`).
 *  - Each deal starts with two cards to every player and two to the dealer
 *    (one face-up `upcard`, one hidden `hole` card that is NEVER included in
 *    any player view until the dealer's turn).
 *  - Card values: 2..10 = pip value, J/Q/K = 10, Ace = 11 or 1 (soft until 11
 *    would bust).
 *  - Natural Blackjack: an initial two-card 21 (Ace + 10-value card) stands
 *    immediately and scores +150 points unless the dealer also has a natural
 *    (push = 0).
 *  - Actions on an active hand:
 *      • `hit`: take one card; if total > 21 the hand busts immediately.
 *      • `stand`: lock the hand and move to the next hand/seat.
 *      • `double`: allowed only on a two-card unsplit hand; draws exactly one
 *        card, stands automatically, and doubles the hand's point stake (±200).
 *      • `split`: allowed once per seat when the initial two cards share the
 *        same rank; splits into two independent hands, deals one card to each,
 *        and plays them in order.
 *  - Once all player hands have finished, the dealer reveals the hole card and
 *    hits until reaching 17 or higher (dealer stands on all 17s, including
 *    soft 17).
 *  - Hand resolution (per hand, with `stake = 100` or `200` if doubled):
 *      • Natural Blackjack (unsplit 2-card 21) vs non-natural dealer: +150
 *      • Bust: −stake
 *      • Dealer busts or player total > dealer total: +stake
 *      • Player total < dealer total: −stake
 *      • Equal totals (push): 0
 */
import type { Card } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed } from '../../shared/cards.js';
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

export const BLACKJACK_META: GameMeta = {
  id: 'blackjack',
  name: { en: 'Blackjack (21)', fa: 'بلک‌جک (۲۱)' },
  tagline: { en: 'Race to 21 against the house — pure skill score.', fa: 'رقابت تا ۲۱ در برابر دیلر — فقط با امتیاز مهارتی.' },
  description: {
    en: 'Classic 21 scored strictly with non-redeemable match points. Hit, stand, double down, or split pairs while the dealer must draw to 16 and stand on all 17s.',
    fa: 'بازی کلاسیک ۲۱ تنها با امتیاز غیرنقدی مسابقه. کارت بکش، بایست، دوبرابر کن یا جفت را تفکیک کن؛ دیلر تا ۱۶ می‌کشد و روی ۱۷ می‌ایستد.',
  },
  rules: {
    en: [
      'Played over 5 deals for non-redeemable gameplay points (no wagering or cash value).',
      'Aces count as 11 or 1; face cards count as 10.',
      'A natural two-card 21 scores +150 points; standard wins score +100 (losses −100).',
      'Double Down on any initial two-card hand: draw one final card for ±200 points.',
      'Split a pair of matching-rank cards once into two separate hands.',
      'The dealer reveals the hole card after all players finish, hits to 16, and stands on all 17s.',
    ],
    fa: [
      'در ۵ دست و صرفاً با امتیاز غیرنقدی بازی می‌شود (بدون شرط‌بندی یا ارزش مالی).',
      'آس ۱۱ یا ۱ و کارت‌های عکس ۱۰ حساب می‌شوند.',
      'بلک‌جک طبیعی (۲۱ با دو کارت اول) ۱۵۰+ امتیاز و برد معمولی ۱۰۰± امتیاز دارد.',
      'روی دو کارت اول می‌توانید «دوبرابر» کنید: فقط یک کارت دیگر می‌گیرید با امتیاز ۲۰۰±.',
      'جفت هم‌رتبه را می‌توان یک بار به دو دست مستقل تفکیک کرد.',
      'پس از پایان نوبت بازیکنان، دیلر کارت پنهان را رو می‌کند، تا ۱۶ می‌کشد و روی همه ۱۷ها می‌ایستد.',
    ],
  },
  minPlayers: 1,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#d4af37',
  minutes: 6,
  order: 10,
};

export interface BlackjackHand {
  readonly cards: readonly Card[];
  readonly doubled: boolean;
  readonly fromSplit: boolean;
  readonly status: 'playing' | 'stood' | 'busted' | 'blackjack';
  readonly delta: number | null;
}

export interface BlackjackState {
  readonly version: number;
  readonly players: readonly PlayerSpec[];
  readonly deal: number;
  readonly totalDeals: number;
  readonly phase: 'playing' | 'dealOver' | 'matchOver';
  readonly turn: number | null;
  readonly activeHandIndex: number;
  readonly shoe: readonly Card[];
  readonly dealer: readonly Card[];
  readonly dealerRevealed: boolean;
  readonly playerHands: readonly (readonly BlackjackHand[])[];
  readonly scores: readonly number[];
  readonly seed: number | null;
}

export interface BlackjackView extends BaseView {
  readonly deal: number;
  readonly totalDeals: number;
  readonly activeHandIndex: number;
  readonly dealerCards: readonly Card[];
  readonly dealerHiddenCount: number;
  readonly dealerTotal: number | null;
  readonly playerHands: ReadonlyArray<ReadonlyArray<{
    readonly cards: readonly Card[];
    readonly total: number;
    readonly soft: boolean;
    readonly doubled: boolean;
    readonly status: BlackjackHand['status'];
    readonly delta: number | null;
  }>>;
}

export function evaluateHand(cards: readonly Card[]): { total: number; soft: boolean; blackjack: boolean; bust: boolean } {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') {
      total += 11;
      aces += 1;
    } else if (c.rank === 'K' || c.rank === 'Q' || c.rank === 'J') {
      total += 10;
    } else {
      total += c.value;
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  const blackjack = cards.length === 2 && total === 21;
  return { total, soft: aces > 0, blackjack, bust: total > 21 };
}

function drawCard(shoe: Card[], seed: number | null): Card {
  if (shoe.length === 0) {
    shoe.push(...buildDeck(deriveRoundSeed(seed, 991)));
  }
  return shoe.shift()!;
}

function advanceCursor(
  playerHands: readonly (readonly BlackjackHand[])[],
  fromSeat: number,
  fromHand: number,
): { seat: number | null; handIndex: number } {
  for (let s = fromSeat; s < playerHands.length; s += 1) {
    const startH = s === fromSeat ? fromHand : 0;
    for (let h = startH; h < playerHands[s].length; h += 1) {
      if (playerHands[s][h].status === 'playing') return { seat: s, handIndex: h };
    }
  }
  return { seat: null, handIndex: 0 };
}

function settleDeal(
  state: BlackjackState,
  shoe: Card[],
  playerHands: BlackjackHand[][],
): BlackjackState {
  const dealer = state.dealer.slice();
  const anyLive = playerHands.some((hands) =>
    hands.some((h) => h.status === 'stood' || h.status === 'blackjack'),
  );
  while (anyLive && evaluateHand(dealer).total < 17) {
    dealer.push(drawCard(shoe, deriveRoundSeed(state.seed, dealer.length)));
  }
  const dealerEval = evaluateHand(dealer);
  const scores = state.scores.slice();

  const resolved = playerHands.map((hands, seat) =>
    hands.map((h): BlackjackHand => {
      const ev = evaluateHand(h.cards);
      const stake = h.doubled ? 200 : 100;
      let delta = 0;
      if (h.status === 'busted' || ev.bust) {
        delta = -stake;
      } else if (h.status === 'blackjack' && !h.fromSplit) {
        delta = dealerEval.blackjack ? 0 : 150;
      } else if (dealerEval.blackjack) {
        delta = -stake;
      } else if (dealerEval.bust || ev.total > dealerEval.total) {
        delta = stake;
      } else if (ev.total < dealerEval.total) {
        delta = -stake;
      } else {
        delta = 0;
      }
      scores[seat] += delta;
      return { ...h, delta };
    }),
  );

  const phase: BlackjackState['phase'] = state.deal >= state.totalDeals ? 'matchOver' : 'dealOver';
  return {
    ...state,
    version: state.version + 1,
    phase,
    turn: null,
    activeHandIndex: 0,
    shoe,
    dealer,
    dealerRevealed: true,
    playerHands: resolved,
    scores,
  };
}

function startDeal(
  players: readonly PlayerSpec[],
  deal: number,
  totalDeals: number,
  scores: readonly number[],
  seed: number | null,
  existingShoe?: readonly Card[],
  explicitDeck?: readonly Card[],
): BlackjackState {
  const shoe =
    existingShoe && existingShoe.length >= 20
      ? existingShoe.slice()
      : buildDeck(deriveRoundSeed(seed, deal * 257), explicitDeck);
  const count = players.length;
  const rawHands: Card[][] = Array.from({ length: count }, () => []);
  const dealer: Card[] = [];
  for (let round = 0; round < 2; round += 1) {
    for (let s = 0; s < count; s += 1) rawHands[s].push(drawCard(shoe, seed));
    dealer.push(drawCard(shoe, seed));
  }
  const playerHands: BlackjackHand[][] = rawHands.map((cards) => {
    const ev = evaluateHand(cards);
    return [
      {
        cards,
        doubled: false,
        fromSplit: false,
        status: ev.blackjack ? 'blackjack' : 'playing',
        delta: null,
      },
    ];
  });

  const cursor = advanceCursor(playerHands, 0, 0);
  const base: BlackjackState = {
    version: 1,
    players,
    deal,
    totalDeals,
    phase: 'playing',
    turn: cursor.seat,
    activeHandIndex: cursor.handIndex,
    shoe,
    dealer,
    dealerRevealed: false,
    playerHands,
    scores,
    seed,
  };
  if (cursor.seat === null) {
    return { ...settleDeal(base, shoe, playerHands), version: 1 };
  }
  return base;
}

export const blackjackGame: GameDefinition<BlackjackState, BlackjackView> = {
  meta: BLACKJACK_META,

  create(options: CreateOptions): BlackjackState {
    const count = options.players.length;
    if (count < 1 || count > 4) throw new Error('Blackjack supports 1 to 4 players');
    const totalDeals = Number(options.options?.deals ?? options.targetScore ?? 5);
    return startDeal(
      options.players,
      1,
      Math.max(1, totalDeals),
      options.players.map(() => 0),
      options.seed ?? null,
      undefined,
      options.deck,
    );
  },

  legalActions(state: BlackjackState, seat: number): readonly GameAction[] {
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'dealOver') return [{ type: 'nextDeal' }];
    if (state.turn !== seat) return [];
    const hands = state.playerHands[seat];
    const current = hands?.[state.activeHandIndex];
    if (!current || current.status !== 'playing') return [];
    const actions: GameAction[] = [{ type: 'hit' }, { type: 'stand' }];
    if (current.cards.length === 2 && !current.fromSplit) {
      actions.push({ type: 'double' });
    }
    if (
      hands.length === 1 &&
      current.cards.length === 2 &&
      current.cards[0].rank === current.cards[1].rank
    ) {
      actions.push({ type: 'split' });
    }
    return actions;
  },

  act(state: BlackjackState, seat: number, action: GameAction): ApplyResult<BlackjackState> {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.players.length) {
      return fail('INVALID_SEAT', 'Invalid player seat');
    }
    if (state.phase === 'matchOver') return fail('GAME_OVER', 'All deals have been played');

    if (action.type === 'nextDeal' || action.type === 'nextRound') {
      if (state.phase !== 'dealOver') return fail('WRONG_PHASE', 'Current deal is still in progress');
      const next = startDeal(
        state.players,
        state.deal + 1,
        state.totalDeals,
        state.scores,
        state.seed,
        state.shoe,
      );
      return ok({ ...next, version: state.version + 1 });
    }

    if (state.phase !== 'playing') return fail('WRONG_PHASE', 'Deal is not active');
    if (state.turn !== seat) return fail('NOT_YOUR_TURN', 'Wait for your turn');

    const shoe = state.shoe.slice();
    const playerHands = state.playerHands.map((hands) => hands.map((h) => ({ ...h, cards: h.cards.slice() })));
    const hand = playerHands[seat][state.activeHandIndex];
    if (!hand || hand.status !== 'playing') return fail('WRONG_PHASE', 'Hand is already complete');

    if (action.type === 'hit') {
      const card = drawCard(shoe, state.seed);
      const nextCards = [...hand.cards, card];
      const ev = evaluateHand(nextCards);
      playerHands[seat][state.activeHandIndex] = {
        ...hand,
        cards: nextCards,
        status: ev.bust ? 'busted' : ev.total === 21 ? 'stood' : 'playing',
      };
    } else if (action.type === 'stand') {
      playerHands[seat][state.activeHandIndex] = { ...hand, status: 'stood' };
    } else if (action.type === 'double') {
      if (hand.cards.length !== 2 || hand.fromSplit) {
        return fail('CANNOT_DOUBLE', 'Double Down is only legal on an initial two-card hand');
      }
      const card = drawCard(shoe, state.seed);
      const nextCards = [...hand.cards, card];
      const ev = evaluateHand(nextCards);
      playerHands[seat][state.activeHandIndex] = {
        ...hand,
        cards: nextCards,
        doubled: true,
        status: ev.bust ? 'busted' : 'stood',
      };
    } else if (action.type === 'split') {
      if (
        playerHands[seat].length !== 1 ||
        hand.cards.length !== 2 ||
        hand.cards[0].rank !== hand.cards[1].rank
      ) {
        return fail('CANNOT_SPLIT', 'You may only split an initial pair once');
      }
      const c1 = [hand.cards[0], drawCard(shoe, state.seed)];
      const c2 = [hand.cards[1], drawCard(shoe, state.seed)];
      playerHands[seat] = [
        {
          cards: c1,
          doubled: false,
          fromSplit: true,
          status: evaluateHand(c1).total === 21 ? 'stood' : 'playing',
          delta: null,
        },
        {
          cards: c2,
          doubled: false,
          fromSplit: true,
          status: evaluateHand(c2).total === 21 ? 'stood' : 'playing',
          delta: null,
        },
      ];
    } else {
      return fail('INVALID_ACTION', `Unknown Blackjack action "${action.type}"`);
    }

    const cursor = advanceCursor(playerHands, seat, state.activeHandIndex);
    if (cursor.seat === null) {
      return ok(settleDeal(state, shoe, playerHands));
    }
    return ok({
      ...state,
      version: state.version + 1,
      turn: cursor.seat,
      activeHandIndex: cursor.handIndex,
      shoe,
      playerHands,
    });
  },

  view(state: BlackjackState, seat: number): BlackjackView {
    const legal = seat >= 0 ? this.legalActions(state, seat) : [];
    const projectedHands = state.playerHands.map((hands) =>
      hands.map((h) => {
        const ev = evaluateHand(h.cards);
        return {
          cards: h.cards,
          total: ev.total,
          soft: ev.soft,
          doubled: h.doubled,
          status: h.status,
          delta: h.delta,
        };
      }),
    );
    const myCurrent =
      seat >= 0 && seat < state.playerHands.length
        ? state.playerHands[seat][state.activeHandIndex]?.cards ?? state.playerHands[seat][0]?.cards ?? []
        : [];
    const seats = state.players.map((p, idx) => {
      const ev = evaluateHand(state.playerHands[idx][0]?.cards ?? []);
      return {
        seat: idx,
        name: p.name,
        isBot: p.isBot,
        handCount: state.playerHands[idx].reduce((acc, h) => acc + h.cards.length, 0),
        active: state.turn === idx && state.phase === 'playing',
        label: {
          en: `${ev.total} · ${state.scores[idx]} pts`,
          fa: `${ev.total} · ${state.scores[idx]} امتیاز`,
        },
      };
    });
    const dealerVisible = state.dealerRevealed ? state.dealer : state.dealer.slice(0, 1);
    const dealerTotal = state.dealerRevealed ? evaluateHand(state.dealer).total : null;
    const who = state.turn !== null ? state.players[state.turn]?.name ?? '' : '';
    const status =
      state.phase === 'matchOver'
        ? this.outcome(state)!.summary
        : state.phase === 'dealOver'
          ? {
              en: `Deal ${state.deal}/${state.totalDeals} settled — dealer has ${dealerTotal}`,
              fa: `دست ${state.deal} از ${state.totalDeals} تمام شد — جمع دیلر ${dealerTotal}`,
            }
          : state.turn === seat
            ? { en: 'Your hand — Hit, Stand, Double or Split', fa: 'نوبت شما — کارت بکشید، بایستید یا دوبرابر کنید' }
            : { en: `${who} is acting…`, fa: `نوبت ${who}` };

    return {
      gameId: 'blackjack',
      version: state.version,
      you: seat,
      turn: state.turn,
      phase: state.phase,
      seats,
      hand: myCurrent,
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.scores,
      canAct: legal.length > 0,
      deal: state.deal,
      totalDeals: state.totalDeals,
      activeHandIndex: state.activeHandIndex,
      dealerCards: dealerVisible,
      dealerHiddenCount: state.dealerRevealed ? 0 : Math.max(0, state.dealer.length - 1),
      dealerTotal,
      playerHands: projectedHands,
    };
  },

  outcome(state: BlackjackState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const max = Math.max(...state.scores);
    const winners = state.scores.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
    const names = winners.map((i) => state.players[i]?.name ?? 'Player').join(' & ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} finishes on top (${max >= 0 ? `+${max}` : max} pts)`,
        fa: `${names} با امتیاز ${max} در صدر قرار گرفت`,
      },
    };
  },

  ai(state: BlackjackState, seat: number, difficulty: Difficulty): GameAction | null {
    const v = this.view(state, seat);
    if (v.phase === 'dealOver') return { type: 'nextDeal' };
    if (v.phase !== 'playing' || v.turn !== seat) return null;
    const hand = v.playerHands[seat]?.[v.activeHandIndex];
    if (!hand || hand.status !== 'playing') return null;
    const up = v.dealerCards[0];
    if (!up) return { type: 'stand' };
    const upVal = up.rank === 'A' ? 11 : up.rank === 'K' || up.rank === 'Q' || up.rank === 'J' ? 10 : up.value;
    const legal = v.legal;

    if (difficulty !== 'easy') {
      if (
        legal.some((a) => a.type === 'split') &&
        (hand.cards[0].rank === 'A' || hand.cards[0].rank === '8')
      ) {
        return { type: 'split' };
      }
      if (
        legal.some((a) => a.type === 'double') &&
        (hand.total === 11 || (hand.total === 10 && upVal <= 9))
      ) {
        return { type: 'double' };
      }
    }
    if (hand.soft) {
      return hand.total <= 17 ? { type: 'hit' } : { type: 'stand' };
    }
    if (hand.total <= 11) return { type: 'hit' };
    if (hand.total >= 17) return { type: 'stand' };
    // 12..16: stand against a weak dealer upcard (2..6), hit against 7..A.
    return upVal >= 7 ? { type: 'hit' } : { type: 'stand' };
  },

  serialize: (state) => clone(state),
  deserialize: (data) => data as BlackjackState,
};
