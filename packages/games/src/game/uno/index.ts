/**
 * Chroma Clash (UNO-Style Shedding Card Game) — complete shedding-card game for
 * 2–4 players with Skip, Reverse, Draw Two (+2), Wild, Wild Draw Four (+4)
 * challenge rules, final-card ("UNO!") declaration & 2-card penalty, discard
 * reshuffling, and difficulty-aware AI.
 *
 * Documented Ruleset & Card Mapping:
 *  - Four colors mapped to the canonical suits:
 *    • Spades (`♠`) = Sapphire Blue
 *    • Hearts (`♥`) = Crimson Red
 *    • Diamonds (`♦`) = Solar Gold
 *    • Clubs (`♣`) = Emerald Green
 *  - Card Types (`unoCardKind`):
 *    • Number cards (`2–7, 9, 10`): match by active color/suit or by rank.
 *    • `J` = **Skip** (20 pts): skips the next player in turn order.
 *    • `Q` = **Reverse** (20 pts): reverses play direction (`1` ↔ `-1`). In a
 *      2-player game, Reverse acts immediately like Skip!
 *    • `K` = **Draw Two (+2)** (20 pts): next player draws 2 cards and loses
 *      their turn.
 *    • `8` = **Wild** (50 pts): playable on any turn; active player selects the
 *      new `activeSuit`.
 *    • `A` = **Wild Draw Four (+4)** (50 pts): playable with a chosen `activeSuit`.
 *      Opens a Challenge Window for the next player:
 *        - `take`: next player accepts, draws 4 cards, and loses their turn.
 *        - `challenge`: if the Wild+4 player held a card matching the previous
 *          color (`hadMatchingColor === true`), the Wild+4 player draws 4 penalty
 *          cards and the challenger keeps their turn; otherwise the challenger
 *          draws 6 cards and loses their turn!
 *  - Final-Card Rule ("UNO!"):
 *    • When playing down from 2 cards to 1 card, passing `callUno: true` (or
 *      calling `callUno` before an opponent calls `catchUno`) protects the player.
 *    • Failing to declare leaves `vulnerableToCatchSeat` set; an opponent who
 *      submits `catchUno` forces the offending player to draw 2 penalty cards!
 */
import { SUITS, cryptoShuffle, shuffle, type Card, type Suit } from '@cardarena/rules-engine';
import { buildDeck, clone, deriveRoundSeed, hasCard, removeCard, rngFromSeed, sortHand } from '../../shared/cards.js';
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

export type UnoCardKind = 'number' | 'skip' | 'reverse' | 'drawTwo' | 'wild' | 'wildDrawFour';

export interface PendingWildDrawFour {
  readonly sourceSeat: number;
  readonly targetSeat: number;
  readonly previousSuit: Suit;
  readonly chosenSuit: Suit;
  readonly hadMatchingColor: boolean;
}

export interface UnoState {
  readonly version: number;
  readonly phase: 'playing' | 'roundOver' | 'matchOver';
  readonly players: readonly PlayerSpec[];
  readonly round: number;
  readonly targetScore: number;
  readonly dealer: number;
  readonly turn: number;
  readonly direction: 1 | -1;
  readonly stock: readonly Card[];
  readonly discard: readonly Card[];
  readonly hands: readonly (readonly Card[])[];
  readonly activeSuit: Suit;
  readonly drewThisTurn: boolean;
  readonly consecutivePasses: number;
  readonly unoCalled: readonly boolean[];
  readonly vulnerableToCatchSeat: number | null;
  readonly pendingWildDrawFour: PendingWildDrawFour | null;
  readonly scores: readonly number[];
  readonly lastWinner: number | null;
  readonly lastPoints: number;
  readonly lastSummary: LocalizedText | null;
  readonly seed: number | null;
  readonly baseSeed: number | null;
}

export interface UnoView extends BaseView {
  readonly round: number;
  readonly targetScore: number;
  readonly direction: 1 | -1;
  readonly stockCount: number;
  readonly discardCount: number;
  readonly discardTop: Card;
  readonly activeSuit: Suit;
  readonly drewThisTurn: boolean;
  readonly unoCalled: readonly boolean[];
  readonly vulnerableToCatchSeat: number | null;
  readonly pendingWildDrawFour: {
    readonly sourceSeat: number;
    readonly targetSeat: number;
    readonly chosenSuit: Suit;
  } | null;
  readonly legalCardIds: readonly string[];
}

export function unoCardKind(card: Card): UnoCardKind {
  switch (card.rank) {
    case 'J':
      return 'skip';
    case 'Q':
      return 'reverse';
    case 'K':
      return 'drawTwo';
    case '8':
      return 'wild';
    case 'A':
      return 'wildDrawFour';
    default:
      return 'number';
  }
}

export function unoCardPoints(card: Card): number {
  const kind = unoCardKind(card);
  if (kind === 'wild' || kind === 'wildDrawFour') return 50;
  if (kind === 'skip' || kind === 'reverse' || kind === 'drawTwo') return 20;
  return card.value;
}

export function isUnoCardPlayable(card: Card, discardTop: Card, activeSuit: Suit): boolean {
  const kind = unoCardKind(card);
  if (kind === 'wild' || kind === 'wildDrawFour') return true;
  return card.suit === activeSuit || card.rank === discardTop.rank;
}

function advanceSeat(seat: number, direction: 1 | -1, playerCount: number, steps = 1): number {
  return (((seat + direction * steps) % playerCount) + playerCount) % playerCount;
}

function drawCardsWithReshuffle(
  stockInput: readonly Card[],
  discardInput: readonly Card[],
  count: number,
  seed: number | null,
): { drawn: Card[]; stock: Card[]; discard: Card[] } {
  let stock = [...stockInput];
  let discard = [...discardInput];
  const drawn: Card[] = [];

  for (let i = 0; i < count; i += 1) {
    if (stock.length === 0 && discard.length > 1) {
      const top = discard[discard.length - 1]!;
      const under = discard.slice(0, -1);
      stock = typeof seed === 'number' ? shuffle(under, rngFromSeed(seed + i + 17)) : cryptoShuffle(under);
      discard = [top];
    }
    if (stock.length === 0) break;
    drawn.push(stock.shift()!);
  }

  return { drawn, stock, discard };
}

function startUnoRound(
  players: readonly PlayerSpec[],
  round: number,
  targetScore: number,
  dealer: number,
  scores: readonly number[],
  baseSeed: number | null,
  explicitDeck?: readonly Card[],
  version = 1,
): UnoState {
  const n = players.length;
  const seed = deriveRoundSeed(baseSeed, round * 73);
  const deck = buildDeck(seed, explicitDeck);

  const hands: Card[][] = players.map(() => []);
  for (let i = 0; i < 7; i += 1) {
    for (let s = 0; s < n; s += 1) {
      hands[s]!.push(deck.shift()!);
    }
  }
  const sortedHands = hands.map((h) => sortHand(h));
  const firstDiscard = deck.shift()!;

  return {
    version,
    phase: 'playing',
    players,
    round,
    targetScore,
    dealer,
    turn: (dealer + 1) % n,
    direction: 1,
    stock: deck,
    discard: [firstDiscard],
    hands: sortedHands,
    activeSuit: firstDiscard.suit,
    drewThisTurn: false,
    consecutivePasses: 0,
    unoCalled: new Array<boolean>(n).fill(false),
    vulnerableToCatchSeat: null,
    pendingWildDrawFour: null,
    scores,
    lastWinner: null,
    lastPoints: 0,
    lastSummary: null,
    seed: baseSeed,
    baseSeed,
  };
}

function settleUnoRoundByEmptyHand(
  state: UnoState,
  winnerSeat: number,
  hands: readonly (readonly Card[])[],
): UnoState {
  let points = 0;
  for (let s = 0; s < state.players.length; s += 1) {
    if (s === winnerSeat) continue;
    for (const c of hands[s]!) {
      points += unoCardPoints(c);
    }
  }
  const nextScores = state.scores.map((sc, s) => (s === winnerSeat ? sc + points : sc));
  const reached = nextScores[winnerSeat]! >= state.targetScore;
  const winnerName = state.players[winnerSeat]?.name ?? `P${winnerSeat + 1}`;

  return {
    ...state,
    phase: reached ? 'matchOver' : 'roundOver',
    hands,
    scores: nextScores,
    pendingWildDrawFour: null,
    vulnerableToCatchSeat: null,
    lastWinner: winnerSeat,
    lastPoints: points,
    lastSummary: {
      en: `${winnerName} shed all cards and scored +${points} points!`,
      fa: `${winnerName} تمام کارت‌های خود را بازی کرد و +${points} امتیاز گرفت!`,
    },
  };
}

const meta: GameMeta = {
  id: 'uno',
  name: { en: 'Chroma Clash (UNO)', fa: 'کروما کلش (اونو)' },
  tagline: {
    en: 'Skip, Reverse, +2, Wild, Challengeable +4 & final-card UNO penalty calls.',
    fa: 'پرش، دور برعکس، +۲، وحشی، چالش +۴ و قانون اعلام تک‌کارت (اونو).',
  },
  description: {
    en: 'High-energy color-and-rank shedding game with full UNO-compatible rules: Skip (J), Reverse (Q), Draw Two (K), Wild (8), Challengeable Wild Draw Four (A), and the 2-card penalty for forgetting to call your final card!',
    fa: 'بازی پرهیجان رنگ و رتبه با قوانین کامل اونو: پرش (J)، تغییر جهت (Q)، دو کارت جریمه (K)، تغییر رنگ وحشی (8)، چهار کارت وحشی با قابلیت اعتراض (A) و جریمه ۲ کارتی فراموشی اعلام تک‌کارت!',
  },
  rules: {
    en: [
      'Each player starts with 7 cards; match the top discard card by color/suit or rank.',
      'Action cards: J = Skip next player; Q = Reverse direction (acts as Skip in 2-player); K = Next player draws 2 & loses turn.',
      'Wild cards: 8 = Wild (choose any color); A = Wild Draw Four (choose color; next player may Accept +4 or Challenge).',
      'Wild +4 Challenge: if the player illegally played +4 while holding the previous color, they draw 4; if legal, the challenger draws 6!',
      'Final Card ("UNO!"): declare when playing down to 1 card (`callUno: true`), or opponents can call `catchUno` to force a 2-card penalty.',
    ],
    fa: [
      'هر بازیکن با ۷ کارت شروع می‌کند؛ کارت بازی‌شده باید هم‌رنگ (هم‌خال) یا هم‌رتبه کارت رویی باشد.',
      'کارت‌های حرکتی: سرباز (J) = پرش از نوبت نفر بعد؛ بی‌بی (Q) = برعکس کردن جهت چرخش؛ شاه (K) = ۲ کارت جریمه و سوخت نوبت نفر بعد.',
      'کارت‌های وحشی: ۸ = تغییر رنگ آزاد؛ آس (A) = +۴ وحشی با قابلیت پذیرش یا اعتراض (Challenge) توسط نفر بعد.',
      'قانون اعتراض به +۴: اگر بازیکن با وجود داشتن رنگ قبلی +۴ انداخته باشد خودش ۴ کارت جریمه می‌کشد؛ وگرنه معترض ۶ کارت می‌کشد!',
      'قانون تک‌کارت (UNO): هنگام رسیدن به ۱ کارت باید تک‌کارت اعلام شود، در غیر این صورت حریف می‌تواند با `catchUno` دو کارت جریمه اعمال کند.',
    ],
  },
  minPlayers: 2,
  maxPlayers: 4,
  teamPlay: false,
  offline: true,
  online: true,
  difficulty: 1,
  accent: '#e63946',
  minutes: 8,
  order: 49,
};

export const unoGame: GameDefinition<UnoState, UnoView> = {
  meta,

  create(options: CreateOptions): UnoState {
    const { players } = options;
    if (players.length < 2 || players.length > 4) {
      throw new Error('Chroma Clash (UNO) requires 2 to 4 players');
    }
    const targetScore = Number(options.targetScore ?? 100);
    const baseSeed = typeof options.seed === 'number' ? options.seed : null;
    const scores = players.map(() => 0);
    return startUnoRound(players, 1, targetScore, 0, scores, baseSeed, options.deck, 1);
  },

  legalActions(state: UnoState, seat: number): readonly GameAction[] {
    if (seat < 0 || seat >= state.players.length) return [];
    if (state.phase === 'matchOver') return [];
    if (state.phase === 'roundOver') {
      return [{ type: 'nextRound' }];
    }

    // If a Wild Draw Four challenge window is open, only targetSeat can act (`take` or `challenge`)
    if (state.pendingWildDrawFour) {
      if (state.pendingWildDrawFour.targetSeat !== seat) return [];
      return [{ type: 'take' }, { type: 'challenge' }];
    }

    if (state.turn !== seat) return [];

    const actions: GameAction[] = [];
    const discardTop = state.discard[state.discard.length - 1]!;
    const hand = state.hands[seat]!;
    const playingToOneCard = hand.length === 2;

    if (state.vulnerableToCatchSeat !== null && state.vulnerableToCatchSeat !== seat) {
      actions.push({ type: 'catchUno', targetSeat: state.vulnerableToCatchSeat });
    }

    for (const c of hand) {
      if (!isUnoCardPlayable(c, discardTop, state.activeSuit)) continue;
      const kind = unoCardKind(c);
      if (kind === 'wild' || kind === 'wildDrawFour') {
        for (const suit of SUITS) {
          actions.push(
            playingToOneCard
              ? { type: 'play', cardId: c.id, suit, callUno: true }
              : { type: 'play', cardId: c.id, suit },
          );
        }
      } else {
        actions.push(
          playingToOneCard
            ? { type: 'play', cardId: c.id, callUno: true }
            : { type: 'play', cardId: c.id },
        );
      }
    }

    if (!state.drewThisTurn && (state.stock.length > 0 || state.discard.length > 1)) {
      actions.push({ type: 'draw' });
    } else {
      actions.push({ type: 'pass' });
    }

    return actions;
  },

  act(state: UnoState, seat: number, action: GameAction): ApplyResult<UnoState> {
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
        startUnoRound(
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
      return fail('WRONG_PHASE', 'Round is not in playing phase');
    }

    // Handle UNO declaration (`callUno`) or catching an opponent who failed to call UNO (`catchUno`)
    if (action.type === 'callUno') {
      if (state.hands[seat]!.length > 2) {
        return fail('ILLEGAL_MOVE', 'Can only call UNO with 1 or 2 cards in hand');
      }
      const nextUnoCalled = state.unoCalled.map((v, s) => (s === seat ? true : v));
      return ok(
        {
          ...state,
          version: state.version + 1,
          unoCalled: nextUnoCalled,
          vulnerableToCatchSeat:
            state.vulnerableToCatchSeat === seat ? null : state.vulnerableToCatchSeat,
        },
        [{ type: 'unoCalled', seat }],
      );
    }

    if (action.type === 'catchUno') {
      const target = state.vulnerableToCatchSeat;
      if (target === null || target === seat) {
        return fail('ILLEGAL_MOVE', 'No opponent is currently vulnerable to a missed-UNO penalty');
      }
      const drawRes = drawCardsWithReshuffle(state.stock, state.discard, 2, state.baseSeed);
      const nextHands = state.hands.map((h, s) =>
        s === target ? sortHand([...h, ...drawRes.drawn]) : h,
      );
      return ok(
        {
          ...state,
          version: state.version + 1,
          stock: drawRes.stock,
          discard: drawRes.discard,
          hands: nextHands,
          vulnerableToCatchSeat: null,
          lastSummary: {
            en: `${state.players[seat]?.name} caught ${state.players[target]?.name} not calling UNO (+2 penalty cards)!`,
            fa: `${state.players[seat]?.name} مچ ${state.players[target]?.name} را به خاطر نگفتن اونو گرفت (+۲ کارت جریمه)!`,
          },
        },
        [{ type: 'caughtUno', catcher: seat, target, drawnCount: drawRes.drawn.length }],
      );
    }

    // Handle Pending Wild Draw Four response (`take` or `challenge`)
    if (state.pendingWildDrawFour) {
      const pending = state.pendingWildDrawFour;
      if (seat !== pending.targetSeat) {
        return fail('NOT_YOUR_TURN', 'Waiting for the targeted player to accept or challenge Wild +4');
      }

      if (action.type === 'take') {
        const drawRes = drawCardsWithReshuffle(state.stock, state.discard, 4, state.baseSeed);
        const nextHands = state.hands.map((h, s) =>
          s === seat ? sortHand([...h, ...drawRes.drawn]) : h,
        );
        const nextTurn = advanceSeat(seat, state.direction, state.players.length, 1);
        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: nextTurn,
            stock: drawRes.stock,
            discard: drawRes.discard,
            hands: nextHands,
            pendingWildDrawFour: null,
            drewThisTurn: false,
            consecutivePasses: 0,
          },
          [{ type: 'wildDrawFourAccepted', seat, drawnCount: drawRes.drawn.length }],
        );
      }

      if (action.type === 'challenge') {
        if (pending.hadMatchingColor) {
          // Challenge succeeded: Wild+4 player was bluffing and draws 4 penalty cards; challenger keeps turn!
          const drawRes = drawCardsWithReshuffle(state.stock, state.discard, 4, state.baseSeed);
          const nextHands = state.hands.map((h, s) =>
            s === pending.sourceSeat ? sortHand([...h, ...drawRes.drawn]) : h,
          );
          return ok(
            {
              ...state,
              version: state.version + 1,
              turn: seat,
              stock: drawRes.stock,
              discard: drawRes.discard,
              hands: nextHands,
              pendingWildDrawFour: null,
              drewThisTurn: false,
              consecutivePasses: 0,
              lastSummary: {
                en: `Challenge won! ${state.players[pending.sourceSeat]?.name} illegally played +4 and drew 4 penalty cards.`,
                fa: `اعتراض وارد بود! ${state.players[pending.sourceSeat]?.name} غیرقانونی +۴ بازی کرده بود و ۴ کارت جریمه کشید.`,
              },
            },
            [{ type: 'challengeWon', challenger: seat, offender: pending.sourceSeat }],
          );
        }

        // Challenge failed: Wild+4 was legal; challenger draws 6 cards and loses turn!
        const drawRes = drawCardsWithReshuffle(state.stock, state.discard, 6, state.baseSeed);
        const nextHands = state.hands.map((h, s) =>
          s === seat ? sortHand([...h, ...drawRes.drawn]) : h,
        );
        const nextTurn = advanceSeat(seat, state.direction, state.players.length, 1);
        return ok(
          {
            ...state,
            version: state.version + 1,
            turn: nextTurn,
            stock: drawRes.stock,
            discard: drawRes.discard,
            hands: nextHands,
            pendingWildDrawFour: null,
            drewThisTurn: false,
            consecutivePasses: 0,
            lastSummary: {
              en: `Challenge failed! ${state.players[seat]?.name} drew 6 cards and lost their turn.`,
              fa: `اعتراض رد شد! ${state.players[seat]?.name} شش کارت کشید و نوبتش سوخت.`,
            },
          },
          [{ type: 'challengeLost', challenger: seat }],
        );
      }

      return fail('ILLEGAL_MOVE', 'Must either take (+4) or challenge the Wild Draw Four');
    }

    if (state.turn !== seat) {
      return fail('NOT_YOUR_TURN', 'It is not your turn');
    }

    if (action.type === 'draw') {
      if (state.drewThisTurn) {
        return fail('ALREADY_DREW', 'You already drew a card this turn');
      }
      const drawRes = drawCardsWithReshuffle(state.stock, state.discard, 1, state.baseSeed);
      if (drawRes.drawn.length === 0) {
        return fail('EMPTY_STOCK', 'No cards remaining to draw');
      }
      const nextHands = state.hands.map((h, s) =>
        s === seat ? sortHand([...h, ...drawRes.drawn]) : h,
      );
      const nextUno = state.unoCalled.map((v, s) => (s === seat ? false : v));
      return ok(
        {
          ...state,
          version: state.version + 1,
          stock: drawRes.stock,
          discard: drawRes.discard,
          hands: nextHands,
          drewThisTurn: true,
          unoCalled: nextUno,
          vulnerableToCatchSeat: null,
        },
        [{ type: 'drew', seat }],
      );
    }

    if (action.type === 'pass') {
      if (!state.drewThisTurn && (state.stock.length > 0 || state.discard.length > 1)) {
        return fail('MUST_DRAW', 'You must draw a card before passing');
      }
      const nextPasses = state.consecutivePasses + 1;
      const n = state.players.length;
      if (nextPasses >= n && state.stock.length === 0 && state.discard.length <= 1) {
        // Blocked round: player with lowest hand points wins
        const handPoints = state.hands.map((h) => h.reduce((s, c) => s + unoCardPoints(c), 0));
        const minPts = Math.min(...handPoints);
        const winner = handPoints.findIndex((p) => p === minPts);
        return ok(settleUnoRoundByEmptyHand({ ...state, version: state.version + 1 }, winner, state.hands), [
          { type: 'roundBlockedResolved', winner },
        ]);
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          turn: advanceSeat(seat, state.direction, n, 1),
          drewThisTurn: false,
          consecutivePasses: nextPasses,
          vulnerableToCatchSeat: null,
        },
        [{ type: 'passed', seat }],
      );
    }

    if (action.type === 'play' || action.type === 'playCard') {
      const cardId = String(action.cardId ?? '');
      const hand = state.hands[seat]!;
      if (!hasCard(hand, cardId)) {
        return fail('CARD_NOT_IN_HAND', 'Card is not in your hand');
      }
      const card = hand.find((c) => c.id === cardId)!;
      const discardTop = state.discard[state.discard.length - 1]!;
      if (!isUnoCardPlayable(card, discardTop, state.activeSuit)) {
        return fail('ILLEGAL_MOVE', 'Card does not match the active color or rank');
      }

      const kind = unoCardKind(card);
      const chosenSuit: Suit =
        (kind === 'wild' || kind === 'wildDrawFour') &&
        typeof action.suit === 'string' &&
        SUITS.includes(action.suit as Suit)
          ? (action.suit as Suit)
          : card.suit;

      const hadMatchingColor = hand.some(
        (c) =>
          c.id !== card.id &&
          unoCardKind(c) !== 'wild' &&
          unoCardKind(c) !== 'wildDrawFour' &&
          c.suit === state.activeSuit,
      );

      const remainingHand = removeCard(hand, cardId);
      const nextHands = state.hands.map((h, s) => (s === seat ? remainingHand : h));
      const nextDiscard = [...state.discard, card];

      // Check immediate win if player emptied their hand
      if (remainingHand.length === 0) {
        const updatedBase: UnoState = {
          ...state,
          version: state.version + 1,
          hands: nextHands,
          discard: nextDiscard,
          activeSuit: chosenSuit,
          drewThisTurn: false,
          consecutivePasses: 0,
        };
        return ok(settleUnoRoundByEmptyHand(updatedBase, seat, nextHands), [
          { type: 'roundWon', seat, card },
        ]);
      }

      // Track final-card UNO declaration
      const calledUnoNow = Boolean(action.callUno) || state.unoCalled[seat]!;
      const nextUnoCalled = state.unoCalled.map((v, s) =>
        s === seat ? remainingHand.length === 1 && calledUnoNow : v,
      );
      const nextVulnerable =
        remainingHand.length === 1 && !calledUnoNow ? seat : null;

      const n = state.players.length;
      let nextDirection = state.direction;
      let nextTurn = advanceSeat(seat, nextDirection, n, 1);
      let nextStock = state.stock;
      let finalDiscard: readonly Card[] = nextDiscard;
      let finalHands = nextHands;
      let pendingW4: PendingWildDrawFour | null = null;

      if (kind === 'skip') {
        nextTurn = advanceSeat(seat, nextDirection, n, 2);
      } else if (kind === 'reverse') {
        nextDirection = (nextDirection * -1) as 1 | -1;
        // In 2-player UNO, Reverse acts immediately like Skip!
        nextTurn = n === 2 ? seat : advanceSeat(seat, nextDirection, n, 1);
      } else if (kind === 'drawTwo') {
        const victim = advanceSeat(seat, nextDirection, n, 1);
        const drawRes = drawCardsWithReshuffle(nextStock, finalDiscard, 2, state.baseSeed);
        nextStock = drawRes.stock;
        finalDiscard = drawRes.discard;
        finalHands = finalHands.map((h, s) =>
          s === victim ? sortHand([...h, ...drawRes.drawn]) : h,
        );
        nextTurn = advanceSeat(seat, nextDirection, n, 2);
      } else if (kind === 'wildDrawFour') {
        const victim = advanceSeat(seat, nextDirection, n, 1);
        nextTurn = victim;
        pendingW4 = {
          sourceSeat: seat,
          targetSeat: victim,
          previousSuit: state.activeSuit,
          chosenSuit,
          hadMatchingColor,
        };
      }

      return ok(
        {
          ...state,
          version: state.version + 1,
          turn: nextTurn,
          direction: nextDirection,
          stock: nextStock,
          discard: finalDiscard,
          hands: finalHands,
          activeSuit: chosenSuit,
          drewThisTurn: false,
          consecutivePasses: 0,
          unoCalled: nextUnoCalled,
          vulnerableToCatchSeat: nextVulnerable,
          pendingWildDrawFour: pendingW4,
        },
        [{ type: 'cardPlayed', seat, card, kind, activeSuit: chosenSuit }],
      );
    }

    return fail('UNKNOWN_ACTION', `Unsupported UNO action ${action.type}`);
  },

  view(state: UnoState, seat: number): UnoView {
    const legal = this.legalActions(state, seat);
    const legalCardIds = [
      ...new Set(
        legal
          .filter((a) => a.type === 'play' && typeof a.cardId === 'string')
          .map((a) => String(a.cardId)),
      ),
    ];
    const discardTop = state.discard[state.discard.length - 1]!;
    const activeTurn = state.pendingWildDrawFour
      ? state.pendingWildDrawFour.targetSeat
      : state.phase === 'playing'
        ? state.turn
        : null;

    const seats: SeatView[] = state.players.map((p, s) => {
      const hCount = state.hands[s]!.length;
      const unoTag = hCount === 1 && state.unoCalled[s] ? ' · UNO!' : '';
      return {
        seat: s,
        name: p.name,
        isBot: p.isBot,
        handCount: hCount,
        active: activeTurn === s && state.phase === 'playing',
        label: {
          en: `${hCount} cards${unoTag} · ${state.scores[s]} pts`,
          fa: `${hCount} کارت${unoTag} · ${state.scores[s]} امتیاز`,
        },
      };
    });

    const dirArrow = state.direction === 1 ? '↻' : '↺';
    const turnName = activeTurn !== null ? state.players[activeTurn]?.name ?? '' : '';
    const status: LocalizedText =
      state.phase !== 'playing'
        ? state.lastSummary ?? { en: 'Round complete.', fa: 'دور به پایان رسید.' }
        : state.pendingWildDrawFour
          ? {
              en: `Wild +4 played! ${turnName} may Accept (+4) or Challenge!`,
              fa: `کارت +۴ وحشی بازی شد! ${turnName} می‌تواند بپذیرد (+۴) یا اعتراض کند!`,
            }
          : {
              en: `Round ${state.round} ${dirArrow} · Color: ${state.activeSuit.toUpperCase()} · ${turnName}'s turn`,
              fa: `دور ${state.round} ${dirArrow} · خال فعال: ${state.activeSuit.toUpperCase()} · نوبت ${turnName}`,
            };

    return {
      gameId: 'uno',
      version: state.version,
      you: seat,
      turn: activeTurn,
      phase: state.phase,
      seats,
      hand: seat >= 0 && seat < state.players.length ? state.hands[seat]! : [],
      legal,
      status,
      outcome: this.outcome(state),
      scores: state.scores,
      scoresBySeat: state.scores,
      canAct: legal.length > 0 && (state.phase === 'roundOver' || activeTurn === seat),
      round: state.round,
      targetScore: state.targetScore,
      direction: state.direction,
      stockCount: state.stock.length,
      discardCount: state.discard.length,
      discardTop,
      activeSuit: state.activeSuit,
      drewThisTurn: state.drewThisTurn,
      unoCalled: state.unoCalled,
      vulnerableToCatchSeat: state.vulnerableToCatchSeat,
      pendingWildDrawFour: state.pendingWildDrawFour
        ? {
            sourceSeat: state.pendingWildDrawFour.sourceSeat,
            targetSeat: state.pendingWildDrawFour.targetSeat,
            chosenSuit: state.pendingWildDrawFour.chosenSuit,
          }
        : null,
      legalCardIds,
    };
  },

  outcome(state: UnoState): Outcome | null {
    if (state.phase !== 'matchOver') return null;
    const maxScore = Math.max(...state.scores);
    const winners = state.scores
      .map((s, idx) => (s === maxScore ? idx : -1))
      .filter((idx) => idx >= 0);
    const names = winners.map((w) => state.players[w]?.name ?? `P${w + 1}`).join(', ');
    return {
      winners,
      byTeam: false,
      scores: state.scores,
      summary: {
        en: `${names} won Chroma Clash (UNO) with ${maxScore} points!`,
        fa: `${names} با ${maxScore} امتیاز برنده کروما کلش (اونو) شد!`,
      },
    };
  },

  ai(state: UnoState, seat: number, difficulty: Difficulty, rng: () => number): GameAction | null {
    const view = this.view(state, seat);
    if (view.legal.length === 0) return null;
    if (view.phase === 'roundOver') return { type: 'nextRound' };

    // Catch opponent who forgot to call UNO
    const catchAct = view.legal.find((a) => a.type === 'catchUno');
    if (catchAct && difficulty !== 'easy') return catchAct;

    // Pending Wild+4 response
    if (view.pendingWildDrawFour) {
      const challengeAct = view.legal.find((a) => a.type === 'challenge');
      const takeAct = view.legal.find((a) => a.type === 'take');
      if (challengeAct && rng() < 0.25) return challengeAct;
      return takeAct ?? view.legal[0]!;
    }

    const playActs = view.legal.filter((a) => a.type === 'play');
    if (playActs.length === 0) {
      return view.legal[0]!;
    }

    if (difficulty === 'easy') {
      return playActs[Math.floor(rng() * playActs.length)]!;
    }

    // Count dominant suit in hand for Wild selection
    const suitCounts = new Map<Suit, number>([
      ['spades', 0],
      ['hearts', 0],
      ['diamonds', 0],
      ['clubs', 0],
    ]);
    for (const c of view.hand) {
      if (unoCardKind(c) !== 'wild' && unoCardKind(c) !== 'wildDrawFour') {
        suitCounts.set(c.suit, (suitCounts.get(c.suit) ?? 0) + 1);
      }
    }
    const dominantSuit = [...suitCounts.entries()].sort((a, b) => b[1] - a[1])[0]![0];

    const handMap = new Map(view.hand.map((c) => [c.id, c]));
    // Prefer playing non-wild action/number cards before spending Wild/Wild+4, and pick dominantSuit for Wilds
    const scored = playActs.map((act) => {
      const card = handMap.get(String(act.cardId));
      if (!card) return { act, score: 0 };
      const kind = unoCardKind(card);
      let score = unoCardPoints(card);
      if (kind === 'wild' || kind === 'wildDrawFour') {
        score = act.suit === dominantSuit ? 15 : 5;
      } else if (kind === 'drawTwo' || kind === 'skip' || kind === 'reverse') {
        score = 40;
      }
      return { act, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0]!.act;
  },

  serialize(state: UnoState): unknown {
    return clone(state);
  },

  deserialize(data: unknown): UnoState {
    return clone(data as UnoState);
  },
};
