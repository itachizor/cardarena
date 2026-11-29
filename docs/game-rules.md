# Hokm rules implemented by CardArena

This document is the specification the tests enforce. Where Hokm is played
differently in different regions, the chosen variant is stated explicitly and the
alternatives are listed in §9.

## 1. Components

- One standard **52-card deck**, no jokers.
- Four players in fixed seats `0..3`.
- Two partnerships: **Team 0 = seats 0 & 2**, **Team 1 = seats 1 & 3**.
- Play proceeds **clockwise**: seat `n` → seat `(n + 1) mod 4`.
- Card identity is a stable id such as `s_A` (ace of spades), `h_10` (ten of
  hearts). Ranks order `2 < 3 < … < 10 < J < Q < K < A`.

## 2. Roles

- **Hakem (حاکم)**: the round's dealer and trump caller.
- The hakem picks the **trump suit (حکم)** after seeing the first five cards.

## 3. First hakem

The first hakem of a match is chosen with the seeded RNG (or supplied explicitly
in deterministic tests/replays). From round two onward the rule in §7 applies.

## 4. Dealing

1. Five cards are dealt to the hakem.
2. All other players have empty hands at this point.
3. The hakem declares trump.
4. The remaining 47 cards are dealt **one at a time, clockwise, starting with the
   seat to the hakem's left**, until every player holds 13.

**Deviation note:** some regions deal five cards to *every* player before trump
selection so everyone can judge their hand. CardArena deals only to the hakem,
which is the more common tournament convention and keeps the hakem's decision
private. Because only the hakem holds cards before the declaration, the
projection at that moment shows 5 cards to the hakem and 0 to everyone else —
that is correct, not a leak.

## 5. Leading and following

- The hakem leads the first trick.
- The winner of a trick leads the next one.
- A player who **can** follow the led suit **must** follow it
  (error `MUST_FOLLOW_SUIT` otherwise).
- A player void in the led suit may play **any** card, including trump.
- There is no obligation to beat the current winning card and no obligation to
  trump. ("Must beat if you can" is a regional variant that this build does **not**
  implement — see §9.)

## 6. Trick resolution

A trick is complete after all four players have played once. The winner is
determined as follows:

1. Any **trump** card beats any non-trump card.
2. Among trump cards, the highest trump wins.
3. If no trump was played, the **highest card of the led suit** wins.
4. Off-suit, non-trump cards can never win a trick.

The winner's partnership scores one trick, and the winner leads the next trick.
`trickWinner()` and `currentTrickWinner()` in `packages/rules-engine/src/engine.ts`
implement exactly this, with unit tests per case.

## 7. Round scoring

After 13 tricks:

- The partnership with **more tricks** wins the round (13 tricks, so no ties).
- **Normal win:** the winning partnership scores **1 point**.
- **Kot / sweep (کت):** if the winning partnership took **all 13 tricks**, it
  scores **2 points** (configurable via `rules.sweepBonus`).
- **Hakem rotation:** if the hakem's own partnership won the round, the hakem
  keeps the role; otherwise the hakem role passes to the **next seat clockwise**.

**Deviation note:** some tables award the hakem's team 2 points when it defends
successfully ("hakem kot"), or make a failed hakem lose the role for a full cycle.
This build uses the simple two rules above, which are the most common in casual
Iranian play and are unambiguous to test.

## 8. Match completion

- The match ends when a partnership reaches the **target score** (default **7**,
  configurable to 5, 7 or 9 from the offline setup screen).
- The engine sets `phase = 'matchOver'` and records a `MatchResult`
  (`winnerTeam`, `scores`, `roundsPlayed`, `completedAtVersion`).
- Further actions return `GAME_OVER`.

## 9. Regional variations (documented, not implemented)

| Variation | Status here |
| --- | --- |
| Deal 5 cards to every player before trump | Not used (only the hakem sees cards). |
| "Must beat the current winner if able" | Not enforced. |
| Hakem's team scores 2 for defending, or extra for a sweep by the hakem | Not used; constant scoring in §7. |
| Trump chosen by the player who takes the first trick instead of the hakem | Not used. |
| Four players where partners sit opposite but rotate each round | Not used; seating is fixed for the match. |
| "Kot" paying double for the whole match | Not used. |

If a second variant is ever needed, add it as a `rules` variant field rather than
changing these defaults, so replays and stored matches stay interpretable.

## 10. Determinism and replay

- `createMatch({ seed })` produces the same deal on every run.
- Tests may pass an explicit `deck` (a permutation of the 52 cards) to force an
  exact deal; the first element is dealt first.
- `GameState.seed` is retained per round; online matches also record the seed in
  `match_events` with the `match.started` event for audit.
- `version` increments once per accepted transition; a full match can be replayed
  from the seed plus the ordered list of actions.

## 11. Invariants (checked by `checkInvariants`)

- Exactly 52 accounted-for card instances: hands + current trick + completed
  tricks + undealt.
- No duplicate card instances.
- `tricksByTeam[0] + tricksByTeam[1] == completedTricks.length`, and the same for
  `tricksByPlayer`.
- Each completed trick contains exactly four plays.
- `awaitingTrump`: hakem holds 5 cards, everyone else 0, undealt = 47.
- `playing`: undealt is empty, trump is set, every player holds 13 minus what
  they have played, hand sizes differ by at most one, the same player never plays
  twice in a trick.
- `roundOver` / `matchOver`: exactly 13 completed tricks.
- `matchOver`: a result exists and the winning score reached the target.
- Scores equal the sum of `pointsAwarded` over `roundHistory`.

The invariant checker runs inside tests after every transition, after every AI
decision, and is asserted in the autonomous-match tests.

---

## 12. Games 2–10 Implemented in `@cardarena/games`

### 12.1 Pasur / Four-Card (`pasur`)
- **Players:** 2 (1v1) or 4 (2v2 partnerships).
- **Deal:** 4 cards to each player and 4 face-up cards to the table (`J` on the initial table is returned to the deck and redrawn); subsequent sub-deals deal 4 cards per player until the 52-card deck is exhausted.
- **Captures:** Number cards (`A=1 .. 10=10`) capture any non-empty subset of table number cards whose values sum to `11 - cardValue`; `K` captures `K`; `Q` captures `Q`; `J` sweeps all table cards except `K` and `Q`.
- **Suri (سور):** Clearing the entire table with a non-Jack play (outside the final sub-deal) awards a Suri (`+5` points).
- **20-Point Deck Breakdown + Suris:** `7♣ = 7`, `10♦ = 3`, `2♣ = 2`, each `A = 1` (4), and `7 or more clubs = 7` (total 20 base points per deck), first to `62` points wins.

### 12.2 Rummy (`rummy`)
- **Players:** 2–4 (10 cards each for 2P, 7 cards each for 3–4P).
- **Turn:** Draw 1 card from Stock or Discard, optionally lay down valid **sets** (3–4 of the same rank, distinct suits) or **runs** (3+ consecutive same-suit cards) and **lay off** cards on existing table melds, then discard 1 card (cannot immediately re-discard the exact card just drawn from the discard pile unless it is your final card).
- **Scoring:** Going out awards the sum of opponents' remaining deadwood (`A=1, 2..10=face, J/Q/K=10`), first to `100` points wins.

### 12.3 Spades (`spades`)
- **Players:** 4 in 2 partnerships (`seats 0 & 2` vs `seats 1 & 3`), 13 cards each.
- **Bidding & Trump:** Each player bids `0` (Nil) to `13`; Spades (`♠`) is always trump and cannot be led until broken (unless holding only spades).
- **Scoring:** Making team contract awards `10 × contract + overtrick bags`; accumulating `10` bags deducts `100` points; Nil bid awards `+100` if the bidder wins 0 tricks or `−100` if they win ≥1 trick. Target score `250`.

### 12.4 Hearts (`hearts`)
- **Players:** 4 individual players, 13 cards each.
- **Passing:** 3 cards passed per round (`left`, `right`, `across`, `hold` on a 4-round cycle).
- **Trick Rules:** Holder of `2♣` leads trick 1; `♥` and `Q♠` cannot be played on trick 1 (unless the hand contains only penalty cards); `♥` cannot be led until broken.
- **Scoring:** Each `♥ = 1` point, `Q♠ = 13` points (26 total per deal). **Shoot the Moon:** taking all 26 penalty points gives `0` to the shooter and `+26` to every opponent. Lowest score wins when any player reaches `100`.

### 12.5 Crazy Eights (`crazy-eights`)
- **Players:** 2–4 (7 cards each for 2P, 5 cards each for 3–4P).
- **Play:** Match active suit or rank of top discard; `8`s are wild and may be played on any turn with an explicit suit declaration. If unable/unwilling to play, draw 1 card from stock and then play or pass.
- **Scoring:** First player to empty their hand scores opponents' remaining cards (`8 = 50`, `J/Q/K = 10`, `A = 1`, `2..10 = face`), target `100`.

### 12.6 Go Fish (`go-fish`)
- **Players:** 2–4 (7 cards each for 2P, 5 cards each for 3–4P).
- **Play:** Ask a specific opponent for a rank you already hold at least one copy of. If they hold any, they transfer all copies of that rank and you keep your turn; otherwise they say "Go Fish!", you draw 1 card from the ocean, and if you draw the requested rank you keep your turn.
- **Books & Victory:** Four of a kind forms a Book immediately; the game ends when all 13 books are completed and the player with the most books wins.

### 12.7 Sevens / Fan Tan (`sevens`)
- **Players:** 3–4 (full 52-card deck dealt out).
- **Play:** Holder of `7♦` opens the round. Any `7` opens its suit lane (`♠ ♥ ♦ ♣`), after which adjacent ranks (`6` down to `2`, `8` up to `A`) may be played onto that suit lane. Passing is permitted **only** when the player holds zero legal plays.

### 12.8 Solitaire Klondike (`solitaire`)
- **Players:** 1 (Solo, offline-only).
- **Layout:** 7 tableau columns (`1..7` cards, top card face-up), 4 suit foundations (`A → K`), stock & waste (`Draw 1` or `Draw 3` mode), full undo stack, and smart-move hint engine.

### 12.9 Blackjack (`blackjack`)
- **Players:** 1–4 seats against the House Dealer (5-deal match, **non-redeemable gameplay points only**).
- **Rules:** `A = 1 or 11`, `J/Q/K = 10`; actions `Hit`, `Stand`, `Double Down` (2-card hand), and `Split Pair` (matching-value 2-card hand, once per deal). Dealer hits until `17+` and stands on all `17`s. Natural 21 pays `+150` pts, standard win `+100` pts (or `+200` doubled), push `0`.

