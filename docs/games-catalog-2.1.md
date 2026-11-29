# CardArena 2.1 — Design Specification for 30 New Playable Games (Games 11–40)

This document specifies the **30 new playable card games** added in CardArena 2.1, expanding the verified catalog from **10** games (`hokm`, `pasur`, `rummy`, `spades`, `hearts`, `crazy-eights`, `go-fish`, `sevens`, `solitaire`, `blackjack`) to **40** games.

None of the 30 games below duplicate existing titles or aliases. Each game implements:
- A pure, immutable rules engine (`create`, `act`, `legalActions`, `view`, `outcome`, `ai`, `serialize`, `deserialize`) in `@cardarena/games`.
- Per-seat `view(state, seat)` projection that never leaks opponent hands, hidden stock/shoe order, or unrevealed secrets.
- `ai(state, seat, difficulty, rng)` operating strictly from `this.view(state, seat)` with `easy`, `medium`, and `hard` heuristics.
- Full bilingual localization (`en` and `fa` Persian RTL).
- Authoritative online multiplayer room support for all 2–4 player games (`37` online games total) and solo offline play for 1-player patience games (`solitaire`, `tripeaks`, `pyramid`).

---

## Batch 1 (Games 11–15): Classic Trick-Taking & Trump Games

### 11. `whist` — Classic Whist (`ویست کلاسیک`)
- **Category:** Partnership Trick-Taking (`teamPlay: true`)
- **Player Count:** 4 players (Teams `0 & 2` vs `1 & 3`)
- **Deck Type & Card Count:** Standard 52-card deck (`A` high down to `2`)
- **Setup & Dealing Rules:** 13 cards dealt to each seat; the 52nd card's suit determines the round's trump suit automatically.
- **Turn Order:** Seat `(round - 1) % 4` leads Trick 1; subsequent tricks are led by the previous trick winner; clockwise play.
- **Legal Moves:** `playCard` (`cardId`): must follow led suit if holding any card of that suit; otherwise any card (trump or off-suit). `nextRound` when `phase === 'roundOver'`.
- **Scoring:** Partnership winning > 6 tricks scores `tricksWon - 6` points (1 point per "odd trick" over the book of 6).
- **Round & Match Termination:** 13 tricks per round; match terminates (`matchOver`) when either team reaches `targetScore` (default `5` points).
- **Win/Loss/Draw Conditions:** Team with higher score >= target wins (`byTeam: true`).
- **Multiplayer Behavior:** 4-player online room; per-seat hand isolation.
- **AI Strategy:** Easy plays random legal; Medium wins tricks cheaply or sloughs low off-suit; Hard tracks partner's winning card in trick and avoids overtrumping partner.
- **Unit & Integration Tests:** Suit-following enforcement, trump hierarchy, odd-trick book scoring, full-match simulation, view isolation.
- **Variant Rules:** Classical Cavendish 5-point Whist with automatic last-card trump turn-up.

### 12. `oh-hell` — Oh Hell (`او هِل / شرط‌بندی دقیق`)
- **Category:** Individual Exact-Bidding Trick-Taking (`teamPlay: false`)
- **Player Count:** 3–4 players
- **Deck Type & Card Count:** Standard 52-card deck
- **Setup & Dealing Rules:** 5 rounds with descending hand sizes (`7, 6, 5, 4, 3` cards per player); top remaining card reveals trump suit.
- **Turn Order:** Bidding starts left of dealer and ends with dealer; play starts left of dealer.
- **Legal Moves:** Bidding phase: `bid` (`0..handSize`), with the **Hook Rule** enforced on the dealer (dealer cannot bid a number that makes total bids equal total tricks in the round). Playing phase: `playCard` (`cardId`) following led suit if possible. `nextRound` between rounds.
- **Scoring:** Making exact bid awards `10 + bid` points; missing bid (over or under) awards `0` points.
- **Round & Match Termination:** 5 rounds total (`7..3` cards); match ends after Round 5.
- **Win/Loss/Draw Conditions:** Highest cumulative score wins (ties share victory).
- **Multiplayer Behavior:** 3–4 player online rooms; per-seat hand isolation.
- **AI Strategy:** Estimates expected tricks from high cards and trump length during bidding; plays high to reach contract and dumps high cards once contract is met.
- **Unit & Integration Tests:** Dealer hook-rule restriction, exact-bid `10 + bid` scoring, 5-round progression to `matchOver`.
- **Variant Rules:** Descending 5-deal schedule (`7, 6, 5, 4, 3`) with mandatory dealer hook rule.

### 13. `euchre` — Euchre (`یوکر`)
- **Category:** Partnership Bower Trick-Taking (`teamPlay: true`)
- **Player Count:** 4 players (Teams `0 & 2` vs `1 & 3`)
- **Deck Type & Card Count:** 24-card Euchre deck (`9, 10, J, Q, K, A` of all 4 suits)
- **Setup & Dealing Rules:** 5 cards dealt to each player, 4 cards in kitty with top card turned up as candidate trump.
- **Turn Order:** Trump-calling round 1 (accept turned suit or pass), round 2 (declare another suit, forced on dealer via "Stick the Dealer"); clockwise 5-trick play.
- **Legal Moves:** `declareTrump` (`suit`) or `pass` during trump selection; `playCard` (`cardId`) during play — Note: the **Left Bower** (Jack of the same-color suit as trump) belongs to the **trump suit** for following suit and ranks second only to the **Right Bower** (Jack of trump)!
- **Scoring:** Makers winning 3–4 tricks score `1` pt; Makers winning all 5 tricks (march) score `2` pts; Defenders winning 3+ tricks (**Euchre**) score `2` pts.
- **Round & Match Termination:** 5 tricks per round; match ends at `targetScore = 10` (default `5` in quick mode).
- **Win/Loss/Draw Conditions:** First partnership to target score wins.
- **Multiplayer Behavior:** 4-player online room.
- **AI Strategy:** Evaluates bowers + trump honours for calling trump; respects effective suit of Left Bower during trick play.
- **Unit & Integration Tests:** Right/Left Bower effective suit and rank ordering (`Right Bower > Left Bower > A > K > Q > 10 > 9`), Euchre penalty scoring, full match simulation.
- **Variant Rules:** Stick-the-Dealer enabled on second bidding pass so every deal is played.

### 14. `sixty-six` — Sixty-Six / Schnapsen (`شصت‌وشش / اشناپسن`)
- **Category:** 2-Player Point-Trick & Marriage Game (`teamPlay: false`)
- **Player Count:** 2 players
- **Deck Type & Card Count:** 20-card deck (`10, J, Q, K, A` in all 4 suits; point values `A=11, 10=10, K=4, Q=3, J=2`, rank order `A > 10 > K > Q > J`)
- **Setup & Dealing Rules:** 5 cards each, 1 face-up trump card at bottom of 10-card talon.
- **Turn Order:** Non-dealer leads first; winner of each trick draws 1 card from talon (loser draws next) and leads next trick.
- **Legal Moves:** While talon has cards, free play (no obligation to follow suit); once talon is exhausted, strict follow-suit and win-if-possible rules apply. Leader holding `K` and `Q` of same suit may play `K` or `Q` to score a **Marriage** (`+40` in trump, `+20` in non-trump).
- **Scoring:** Deal ends immediately when a player reaches `>= 66` card+marriage points (or wins the final trick), awarding `1` to `3` game points depending on opponent's captured points (`0` tricks = 3 pts, `< 33` pts = 2 pts, `>= 33` pts = 1 pt).
- **Round & Match Termination:** Match ends when a player reaches `7` game points (or single-deal target in quick mode).
- **Win/Loss/Draw Conditions:** First player to target game points wins.
- **Multiplayer Behavior:** 2-player online room.
- **AI Strategy:** Preserves `K+Q` marriage pairs, cashes high-value `A` and `10` tricks, and tracks 66-point threshold.
- **Unit & Integration Tests:** `A > 10 > K > Q > J` ordering, marriage bonuses (`+20`/`+40`), Talon exhaustion rule switch, 66-point termination.
- **Variant Rules:** Classic 20-card Austrian/German Schnapsen / Sixty-Six rules.

### 15. `briscola` — Briscola (`بریسکولا`)
- **Category:** Italian Point-Trick Game (`teamPlay: false` for 2P/3P, `true` for 4P)
- **Player Count:** 2 or 4 players
- **Deck Type & Card Count:** 40-card deck (`2, 3, 4, 5, 6, 7, J, Q, K, A` of all 4 suits; rank order `A > 3 > K > Q > J > 7 > 6 > 5 > 4 > 2`; point values `A=11, 3=10, K=4, Q=3, J=2`, others `0`, total `120` points)
- **Setup & Dealing Rules:** 3 cards dealt to each player; 1 face-up **Briscola** card placed bottom of stock defines trump suit.
- **Turn Order:** Trick winner draws first from stock, followed clockwise, then leads next trick.
- **Legal Moves:** `playCard` (`cardId`) — any card in hand is always legal (Briscola never requires following suit!).
- **Scoring:** Sum of captured card values (`120` total). Player/team with `> 60` points wins the deal (`60–60` tie).
- **Round & Match Termination:** Best of 3 deals (first to 2 deal wins) or single-deal target.
- **Win/Loss/Draw Conditions:** Highest deal wins / total points wins.
- **Multiplayer Behavior:** 2 or 4 player online rooms.
- **AI Strategy:** Avoids leading `A` or `3` (`carichi`), trumps opponent high-point leads (`A`/`3`), and plays 0-point cards (`liscio`) when losing a trick.
- **Unit & Integration Tests:** `A > 3 > K > Q > J` hierarchy, no-follow-suit freedom, 120-point conservation, full match simulation.
- **Variant Rules:** Traditional 40-card Italian Briscola.

---

## Batch 2 (Games 16–20): European & Persian Trick-Taking Classics

### 16. `shelem` — Shelem (`شلم`)
- **Category:** Persian Partnership Bidding & Trick-Taking (`teamPlay: true`)
- **Player Count:** 4 players (Teams `0 & 2` vs `1 & 3`)
- **Deck Type & Card Count:** Standard 52-card deck (`A=10, 10=10, 5=5` pts, plus `5` pts per trick = `165` total points per round)
- **Setup & Dealing Rules:** 12 cards dealt to each player + 4-card widow (`kitty`).
- **Turn Order:** Bidding phase from `100` to `165` in multiples of 5 (or `pass` via `bid: 0`); highest bidder receives the widow, discards 4 cards (automatic optimal low off-suit discard on trump declaration), declares trump (`declareTrump`), and leads Trick 1.
- **Legal Moves:** `bid` (`0` to pass, or `100..165` step 5 above current high bid), `declareTrump` (`suit`), `playCard` (`cardId` following suit), `nextRound`.
- **Scoring:** Defenders always score the points they capture. Declarer's team scores their captured points (`+165` bonus for taking all 12 tricks = **Shelem**) if `captured >= contract`, or `-contract` if they fail to make their bid!
- **Round & Match Termination:** Match ends when a team reaches `targetScore` (default `300` points) or after 3 rounds.
- **Win/Loss/Draw Conditions:** Team with higher score at match end wins.
- **Multiplayer Behavior:** 4-player online room.
- **AI Strategy:** Bids proportionally to high cards + longest suit; leads trumps as declarer and protects `5`/`10`/`A` counters as defender.
- **Unit & Integration Tests:** Bidding increments, 165-point conservation, contract success vs set penalty, full match simulation.
- **Variant Rules:** Standard 165-point Iranian Shelem.

### 17. `belote` — Belote (`بلوت فرانسوی`)
- **Category:** Partnership Trump Point-Trick Game (`teamPlay: true`)
- **Player Count:** 4 players (Teams `0 & 2` vs `1 & 3`)
- **Deck Type & Card Count:** 32-card deck (`7, 8, 9, 10, J, Q, K, A` of all 4 suits)
- **Setup & Dealing Rules:** 8 cards per player; trump suit determined by contract declaration (`declareTrump`) at round start.
- **Turn Order:** Declarer leads Trick 1; 8 tricks per round.
- **Legal Moves:** `declareTrump` (`suit`), `playCard` (`cardId`): must follow led suit; if void in led suit and opponent currently wins the trick, must play a trump card if holding one!
- **Scoring:** Trump card values: `J=20, 9=14, A=11, 10=10, K=4, Q=3, 8=0, 7=0` (rank order `J > 9 > A > 10 > K > Q > 8 > 7`). Non-trump values: `A=11, 10=10, K=4, Q=3, J=2, 9=0, 8=0, 7=0` (rank order `A > 10 > K > Q > J > 9 > 8 > 7`). Last trick awards `+10` (**Dix de Der**) for `162` base points + `+20` **Belote-Rebelote** if a player holds `K+Q` of trump. If declarer's team fails to take `> half` of total points, defenders score all `162` points (**Dedans**).
- **Round & Match Termination:** Match ends at `targetScore = 300` points.
- **Win/Loss/Draw Conditions:** Higher team score wins.
- **Multiplayer Behavior:** 4-player online room.
- **AI Strategy:** Recognizes `J` and `9` as top trumps, enforces mandatory trump when void in led suit.
- **Unit & Integration Tests:** `J` (20) and `9` (14) trump hierarchy, mandatory trump when void, Dix de Der (`+10`), Dedans penalty.
- **Variant Rules:** Classic French Belote with mandatory trump-when-void rule.

### 18. `skat` — Skat (`اسکات آلمانی`)
- **Category:** 3-Player Soloist vs Defenders Trick-Taking (`teamPlay: false`)
- **Player Count:** 3 players
- **Deck Type & Card Count:** 32-card deck (`7, 8, 9, 10, J, Q, K, A`; `A=11, 10=10, K=4, Q=3, J=2`, total `120` points)
- **Setup & Dealing Rules:** 10 cards dealt to each of the 3 players; 2 cards placed in the **Skat** (awarded to the Soloist).
- **Turn Order:** Seat `(round - 1) % 3` is Soloist and declares trump suit (`declareTrump`), absorbing the 2 Skat card points; 10 tricks played clockwise.
- **Legal Moves:** `declareTrump` (`suit`), `playCard` (`cardId` following suit; note all four Jacks `♣J > ♠J > ♥J > ♦J` are permanent top trumps belonging to the trump suit!).
- **Scoring:** Soloist wins the deal (`+60` + excess points) if Soloist's captured points (including Skat) `>= 61` out of `120`; otherwise the two Defenders each score `+40` points.
- **Round & Match Termination:** 3 rounds (each seat is Soloist once) or target 120 points.
- **Win/Loss/Draw Conditions:** Highest individual score wins.
- **Multiplayer Behavior:** 3-player online room.
- **AI Strategy:** Treats all 4 Jacks as trump suit, pulls defenders' trumps as Soloist, and feeds `10`/`A` counters (`schmieren`) to co-defendertricks.
- **Unit & Integration Tests:** Permanent 4-Jack trump order (`♣J > ♠J > ♥J > ♦J > A > 10 > K > Q > 9 > 8 > 7`), 120-point total, 61-point Soloist threshold.
- **Variant Rules:** Suit-game Skat with permanent 4-Jack top trumps.

### 19. `whist-bid` — Bid Whist (`بید ویست / ویست مزایده‌ای`)
- **Category:** Partnership Bidding Trick-Taking (`teamPlay: true`)
- **Player Count:** 4 players (Teams `0 & 2` vs `1 & 3`)
- **Deck Type & Card Count:** Standard 52-card deck
- **Setup & Dealing Rules:** 13 cards dealt to each player.
- **Turn Order:** Single-pass bidding around the table (`bid` from `4` to `7` books = 10 to 13 tricks, or `0` to Pass; dealer forced to `4` if all pass), winning bidder declares trump (`declareTrump`) and leads Trick 1.
- **Legal Moves:** `bid` (`0` or `4..7`), `declareTrump` (`suit`), `playCard` (`cardId` following suit), `nextRound`.
- **Scoring:** Each trick above 6 is 1 book. If declarer's team wins `>= 6 + bid` tricks, they score `+tricksAboveSix` points; otherwise they lose `-bid` points.
- **Round & Match Termination:** Match ends when a team reaches `+7` or drops to `-7` points (or after 3 rounds).
- **Win/Loss/Draw Conditions:** Team with higher score wins.
- **Multiplayer Behavior:** 4-player online room.
- **AI Strategy:** Evaluates longest suit and Aces/Kings to bid 4–6 books safely.
- **Unit & Integration Tests:** Book bidding validation, positive/negative book scoring, full match completion.
- **Variant Rules:** Uptown (Ace-high) Bid Whist.

### 20. `tressette` — Tressette (`ترِسِت ایتالیایی`)
- **Category:** No-Trump Point-Trick Game (`teamPlay: false` for 2P, `true` for 4P)
- **Player Count:** 2 or 4 players
- **Deck Type & Card Count:** 40-card Italian-rank deck (`2, 3, 4, 5, 6, 7, J, Q, K, A` in all 4 suits)
- **Setup & Dealing Rules:** 10 cards each (in 4P, entire 40-card deck dealt; in 2P, 10 cards each and 1 drawn from stock after each trick).
- **Turn Order:** Trick winner leads next trick; no trump suit exists!
- **Legal Moves:** `playCard` (`cardId`): **strictly must follow led suit** if holding any card of that suit. Rank hierarchy within suit: `3 > 2 > A > K > Q > J > 7 > 6 > 5 > 4`!
- **Scoring:** In thirds of a point (`terzi`): `A = 3 terzi (1 pt)`, `3, 2, K, Q, J = 1 terzo each`, plus `3 terzi (1 pt)` for winning the last trick = `33 terzi = 11 points` per deal (rounded down to integer points per side + last trick).
- **Round & Match Termination:** Match ends at `targetScore = 11` (or `21`) points.
- **Win/Loss/Draw Conditions:** Highest score wins.
- **Multiplayer Behavior:** 2 or 4 player online rooms.
- **AI Strategy:** Recognizes `3` and `2` as top ranks above `A`, cashes `A` safely once `3`/`2` are played.
- **Unit & Integration Tests:** `3 > 2 > A > K > Q > J` rank hierarchy, strict follow-suit, 11-point deal total.
- **Variant Rules:** Classical Italian Tressette without trump.

---

## Batch 3 (Games 21–25): Shedding, Climbing & Defense Games

### 21. `durak` — Durak (`دوراک`)
- **Category:** Attack-and-Defense Shedding Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** 36-card deck (`6, 7, 8, 9, 10, J, Q, K, A` of all 4 suits)
- **Setup & Dealing Rules:** 6 cards dealt to each player; bottom card of talon revealed face-up to set the trump suit.
- **Turn Order:** Attacker (`turn`) leads an attack card; Defender (`next active seat`) must beat it (`playCard` with higher rank of same suit or any trump) or pick up all bout cards (`pass` / take); once beaten, Attacker may throw in another card matching any rank currently in the bout (up to Defender's hand size / 6 cards) or `pass` (end bout, discard beaten cards, refill hands to 6 from talon, and Defender becomes next Attacker!).
- **Legal Moves:** Attacker: `playCard` (`cardId`) or `pass` (after at least 1 beaten card). Defender: `playCard` (`cardId` beating current un-beaten attack card) or `pass` (take all bout cards and forfeit next attack turn).
- **Scoring:** Players who shed all cards after the talon is empty are safe (`+10` pts); the last player holding cards is the **Durak** (`0` pts).
- **Round & Match Termination:** Single full 36-card bout-sequence to completion.
- **Win/Loss/Draw Conditions:** First player(s) out win; Durak loses.
- **Multiplayer Behavior:** 2–4 player online rooms.
- **AI Strategy:** Attacks with lowest non-trump cards, defends with lowest valid beating card, and avoids wasting high trumps early while talon remains.
- **Unit & Integration Tests:** Attack rank matching, defense validation (same-suit higher or trump), talon refill order, Durak termination.
- **Variant Rules:** Podkidnoy (Throw-in) Durak.

### 22. `president` — President (`رئیس‌جمهور / کاپیتالیسم`)
- **Category:** Climbing / Shedding Game (`teamPlay: false`)
- **Player Count:** 3–4 players
- **Deck Type & Card Count:** Standard 52-card deck (climbing rank order: `2 > A > K > Q > J > 10 > 9 > 8 > 7 > 6 > 5 > 4 > 3`)
- **Setup & Dealing Rules:** Entire 52-card deck dealt evenly (`13` cards each in 4P; `17/17/18` in 3P). Player holding `3♣` (or Seat 0) leads first.
- **Turn Order:** Clockwise; active player must play a higher single card (or `2` which clears the pile immediately and leads again) or `pass`. When all other active players pass, the last player to play leads a fresh trick.
- **Legal Moves:** `playCard` (`cardId` with climbing value strictly higher than current table top, or any card on an empty table) or `pass` (when table is non-empty).
- **Scoring:** Finish order awards points (`1st = 3 pts`, `2nd = 2 pts`, `3rd = 1 pt`, `Last = 0 pts`).
- **Round & Match Termination:** Ends when all but the last player have emptied their hands.
- **Win/Loss/Draw Conditions:** President (`1st out`) wins.
- **Multiplayer Behavior:** 3–4 player online rooms.
- **AI Strategy:** Sheds low ranks (`3..9`) early and conserves `A` and `2` bombs to regain the lead.
- **Unit & Integration Tests:** `2 > A > K ... > 3` climbing hierarchy, `2`-clear immediate lead, pass-around pile reset, finish-order scoring.
- **Variant Rules:** Single-card climbing with instant `2` sweep.

### 23. `big-two` — Big Two (`بیگ تو / دو بزرگ`)
- **Category:** Suit-Ordered Climbing Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Standard 52-card deck (13 cards per player)
- **Setup & Dealing Rules:** 13 cards dealt to each player. Rank order: `2 > A > K > Q > J > 10 > 9 > 8 > 7 > 6 > 5 > 4 > 3`; Suit order: `♠ > ♥ > ♣ > ♦` (`3♦` is lowest card, `2♠` is highest card in the deck).
- **Turn Order:** Holder of lowest card leads first; clockwise play.
- **Legal Moves:** `playCard` (`cardId` whose `(climberRank, suitRank)` is strictly higher than the current table top, or any card when leading) or `pass` (when not leading).
- **Scoring:** First player to shed all 13 cards wins immediately and scores penalty points from opponents' remaining cards (`1` pt per card, `2` pts per card if opponent holds `>= 10` cards).
- **Round & Match Termination:** Match ends when any player sheds their 13th card.
- **Win/Loss/Draw Conditions:** Player who goes out wins (`byTeam: false`).
- **Multiplayer Behavior:** 2–4 player online rooms.
- **AI Strategy:** Plays lowest winning card by `(rank, suit)` to preserve `A` and `2` control cards.
- **Unit & Integration Tests:** Exact `(rank, suit)` total ordering (`2♠ > 2♥ > 2♣ > 2♦ > A♠ ... > 3♦`), pass resolution, penalty scoring.
- **Variant Rules:** Cantonese Big Two suit hierarchy (`♠ > ♥ > ♣ > ♦`).

### 24. `palace` — Palace / Karma (`پالاس / کارما`)
- **Category:** Multi-Zone Shedding Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Standard 52-card deck
- **Setup & Dealing Rules:** Each player receives 3 face-down Palace cards, 3 face-up Palace cards on top of them, and 3 hand cards; remainder forms the draw stock.
- **Turn Order:** Clockwise. Players play from Hand while holding hand cards (refilling to 3 from stock while stock lasts), then from their 3 face-up Palace cards, and finally blind from their 3 face-down Palace cards.
- **Legal Moves:** `playCard` (`cardId` with `rank >= discardTop` or wild `2` / burn `10`), or `draw` (pick up the discard pile when unable to play). Playing a `2` resets the pile minimum to any rank; playing a `10` (or four of a kind on top of the pile) **burns** the discard pile out of the game and grants another turn!
- **Scoring:** First player to empty Hand + Face-Up Palace + Face-Down Palace wins (`+50` pts; others scored by remaining cards).
- **Round & Match Termination:** Ends when the first player clears all three zones.
- **Win/Loss/Draw Conditions:** First player with 0 total cards wins.
- **Multiplayer Behavior:** 2–4 player online rooms (face-down Palace cards are hidden from all players including the owner in `view()`).
- **AI Strategy:** Sheds lowest legal normal cards first, saving `2`s and `10`s for high discard tops (`J, Q, K, A`).
- **Unit & Integration Tests:** `2` reset, `10` burn + extra turn, 3-zone progression (hand -> face-up -> face-down), hidden face-down privacy in `view()`.
- **Variant Rules:** Standard 3×3 Palace with `2` reset and `10` burn.

### 25. `mau-mau` — Mau-Mau (`مائومائو`)
- **Category:** German Action-Card Shedding Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** 32-card deck (`7, 8, 9, 10, J, Q, K, A` of all 4 suits)
- **Setup & Dealing Rules:** 5 cards dealt to each player; 1 card turned face-up to start the discard pile.
- **Turn Order:** Clockwise (reversible by `A` in 3–4P).
- **Legal Moves:** `play` (`cardId`, optional `suit` when playing a Jack `J`):
  - Normal cards must match `activeSuit` or `discardTop.rank`.
  - `7`: next player draws 2 cards.
  - `8`: next player's turn is skipped.
  - `A`: reverses turn direction (in 2-player, acts as a skip).
  - `J`: wild suit wish (`suit`), playable on any non-Jack card (**Jack-on-Jack is forbidden** per classic German Mau-Mau rules!).
  - `draw`: draw 1 card from stock if unable or unwilling to play.
- **Scoring:** Winner scores the point values of opponents' remaining hands (`J=20, A=11, 10/K/Q=10, 7/8/9=face`).
- **Round & Match Termination:** Ends when a player sheds their last card (or reach `100` pts).
- **Win/Loss/Draw Conditions:** First player to empty hand wins.
- **Multiplayer Behavior:** 2–4 player online rooms.
- **AI Strategy:** Prioritizes action cards (`7, 8, A`), chooses most-held suit when playing `J`, and respects the no-Jack-on-Jack rule.
- **Unit & Integration Tests:** `7` draw-two, `8` skip, `A` reverse/skip, `J` suit wish & no-Jack-on-Jack rule, stock reshuffle.
- **Variant Rules:** Classic 32-card German Mau-Mau.

---

## Batch 4 (Games 26–30): Fishing, Rummy, Melding & Draw Games

### 26. `scopa` — Scopa (`اسکوپا`)
- **Category:** Italian Fishing & Table-Sweep Game (`teamPlay: false` for 2P/3P, `true` for 4P)
- **Player Count:** 2 or 4 players
- **Deck Type & Card Count:** 40-card deck (`A=1, 2..7=face value, J=8, Q=9, K=10` in all 4 suits)
- **Setup & Dealing Rules:** 4 cards placed face-up on table; 3 cards dealt to each player per sub-deal until the 40-card stock is exhausted.
- **Turn Order:** Clockwise; when all hands are empty, 3 more cards are dealt to each player from stock.
- **Legal Moves:** `play` (`cardId`, `captureIds`): if the played card's Scopa value (`1..10`) matches a single table card, capturing a single matching card takes precedence; otherwise any subset of table cards summing to the played card's value may be captured; if no capture exists, `captureIds: []` trails the card to the table. Clearing all cards from the table (except on the final play of the deal) scores `+1` **Scopa**!
- **Scoring:** At end of deal:
  - `+1` per **Scopa** sweep
  - `+1` for **Carte** (strictly most captured cards)
  - `+1` for **Denari / Diamonds** (strictly most captured `♦` cards)
  - `+1` for **Settebello** (capturing `7♦`)
  - `+1` for **Primiera** (highest 4-suit Prime total where `7=21, 6=18, A=16, 5=15, 4=14, 3=13, 2=12, face=10`).
- **Round & Match Termination:** Match ends when a player/team reaches `targetScore = 11` points (or after single deal in quick mode).
- **Win/Loss/Draw Conditions:** Highest score wins.
- **Multiplayer Behavior:** 2 or 4 player online rooms.
- **AI Strategy:** Prioritizes Scopa sweeps, `7♦` (Settebello), `7`s (for Primiera), and Diamonds (`♦`).
- **Unit & Integration Tests:** Single-card capture priority, sum captures, Scopa sweep bonus, Settebello & Primiera scoring.
- **Variant Rules:** Classic 40-card Scopa with single-card capture priority.

### 27. `cassino` — Cassino (`کاسینو`)
- **Category:** Anglo-American Fishing Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Standard 52-card deck (`A=1, 2..10=face, J=11, Q=12, K=13`)
- **Setup & Dealing Rules:** 4 cards dealt to each player and 4 face-up to the table; hands refilled 4 cards at a time from stock when empty.
- **Turn Order:** Clockwise; last player to capture takes any remaining table cards at deal end.
- **Legal Moves:** `play` (`cardId`, `captureIds`): capture table cards matching rank or summing to the played card's value (`1..13`), or trail (`captureIds: []`) if not capturing. Clearing the table awards `+1` **Sweep**.
- **Scoring:** 11 base deal points + sweeps:
  - Most Cards (`>= 27` or strictly highest): `+3` pts
  - Most Spades (`>= 7` or strictly highest): `+1` pt
  - Big Cassino (`10♦`): `+2` pts
  - Little Cassino (`2♠`): `+1` pt
  - Each Ace (`A♠, A♥, A♦, A♣`): `+1` pt each (`4` pts total)
  - Each Sweep: `+1` pt.
- **Round & Match Termination:** Match ends when a player reaches `targetScore = 11` (or `21`) points.
- **Win/Loss/Draw Conditions:** Highest score wins.
- **Multiplayer Behavior:** 2–4 player online rooms.
- **AI Strategy:** Prioritizes capturing `10♦` (Big Cassino), `2♠` (Little Cassino), Aces, Spades, and table sweeps.
- **Unit & Integration Tests:** Sum/rank captures, Big/Little Cassino & Aces scoring, sweep points.
- **Variant Rules:** Royal Cassino (face cards valued `J=11, Q=12, K=13` so they can capture sums as well as pairs).

### 28. `gin-rummy` — Gin Rummy (`جین رامی`)
- **Category:** 2-Player Draw-and-Discard Knock Rummy (`teamPlay: false`)
- **Player Count:** 2 players
- **Deck Type & Card Count:** Standard 52-card deck (`A=1, 2..10=face, J/Q/K=10` deadwood points)
- **Setup & Dealing Rules:** 10 cards dealt to each player, 1 upcard on discard pile, 31-card stock.
- **Turn Order:** Alternating 2-step turns: Step 1 (`drawStock` or `drawDiscard`), Step 2 (`discard` a card — or if remaining 10-card deadwood after partitioning into optimal sets/runs is `<= 10`, player goes out via **Gin** (`deadwood == 0`) or **Knock** (`deadwood <= 10`)).
- **Legal Moves:** `drawStock`, `drawDiscard` during draw step; `discard` (`cardId`) during discard step (automatically triggers Gin or Knock when post-discard deadwood `<= 10`).
- **Scoring:** Optimal meld solver partitions each 10-card hand into disjoint 3+/4-card sets and same-suit ascending runs to minimize deadwood:
  - **Gin (`0` deadwood):** Winner scores `25 + opponentDeadwood`.
  - **Knock (`1..10` deadwood):** If `knockerDeadwood < defenderDeadwood`, knocker scores `defenderDeadwood - knockerDeadwood`; if `defenderDeadwood <= knockerDeadwood` (**Undercut**), defender scores `25 + (knockerDeadwood - defenderDeadwood)`!
- **Round & Match Termination:** Single deal or multi-deal to `targetScore = 100` (default `25` in quick match).
- **Win/Loss/Draw Conditions:** Higher score wins.
- **Multiplayer Behavior:** 2-player online room; opponent hand strictly hidden until deal end.
- **AI Strategy:** Evaluates exact minimum deadwood after each candidate discard and draws discard only when it reduces deadwood.
- **Unit & Integration Tests:** Exact minimum-deadwood meld partitioning, Gin (`+25`), Knock differential, Undercut (`+25`), stock exhaustion draw.
- **Variant Rules:** Classical 10-card Gin Rummy with automatic Knock/Gin on `<= 10` deadwood discard.

### 29. `thirty-one` — Thirty-One / Scat (`سی‌ویک`)
- **Category:** 3-Card Suit-Sum Draw & Knock Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Standard 52-card deck (`A=11, K/Q/J=10, 2..10=face`)
- **Setup & Dealing Rules:** 3 cards dealt to each player, 1 face-up discard card.
- **Turn Order:** Clockwise: Step 1 (`drawStock`, `drawDiscard`, or `pass` to **Knock** before drawing if nobody has knocked yet); Step 2 (`discard` one of the 4 cards in hand). If any player reaches `31` points in a single suit, the round ends immediately (**Blitz**); otherwise after a Knock, every other player gets 1 final draw+discard turn.
- **Legal Moves:** `drawStock`, `drawDiscard`, `pass` (Knock), `discard` (`cardId`).
- **Scoring:** Hand value = max sum of cards in any single suit (`max 31`), or `30.5` for three of a kind (e.g. `7♠ 7♥ 7♦`). Winner(s) with highest hand score their hand points; lowest hand scores `0`.
- **Round & Match Termination:** Best of 3 rounds (or instant 31 Blitz).
- **Win/Loss/Draw Conditions:** Highest cumulative score wins.
- **Multiplayer Behavior:** 2–4 player online rooms.
- **AI Strategy:** Tracks single-suit sum, knocks when hand value `>= 27`, and discards off-suit low cards.
- **Unit & Integration Tests:** Single-suit sum calculation, `30.5` three-of-a-kind rule, `31` instant Blitz, Knock final-turn cycle.
- **Variant Rules:** Standard 31 with `30.5` three-of-a-kind and Knock round termination.

### 30. `golf` — Six-Card Golf (`گلف شش‌کارتی`)
- **Category:** Grid-Swapping Low-Score Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Standard 52-card deck
- **Setup & Dealing Rules:** Each player receives 6 cards arranged in a 2×3 grid (3 columns of 2 cards; first 2 cards face-up, remaining 4 cards face-down).
- **Turn Order:** Clockwise: Step 1 (`drawStock` or `drawDiscard`), Step 2 (`playCard` passing the target slot card ID `slot_0`..`slot_5` via `play` / `discard` to swap drawn card into slot `0..5` or discard the drawn card). When any player has all 6 grid cards face-up, every other player gets 1 final turn and all remaining face-down cards flip up.
- **Legal Moves:** `drawStock`, `drawDiscard`, and slot-replace/discard actions (`playCard` with `cardId` of the grid card to replace, or `discard` to discard the drawn card and flip a hidden slot).
- **Scoring:** Card values: `K = 0, A = 1, 2 = -2, 3..10 = face value, J/Q = 10`. **Column Cancellation:** if both cards in the same vertical column `(col, col+3)` have the **same rank**, that entire column scores `0` points! Since `BaseView.scores` uses higher-is-better convention for leaderboards, each player starts at `100` golf points and subtracts their stroke total (so fewer strokes = higher score).
- **Round & Match Termination:** Single 6-card hole (or 3 holes).
- **Win/Loss/Draw Conditions:** Lowest golf stroke total (highest remaining score) wins.
- **Multiplayer Behavior:** 2–4 player online rooms; unrevealed face-down grid slots are masked as placeholder backs in `view()` so no player (and no AI) can peek at face-down grid cards!
- **AI Strategy:** Pairs columns to cancel high cards to `0`, keeps `K` (`0`) and `2` (`-2`), and replaces high face-up cards (`8..Q`).
- **Unit & Integration Tests:** `K=0`, `2=-2`, column-pair cancellation to `0`, hidden-slot masking in `view()`, final-turn trigger.
- **Variant Rules:** Standard 6-Card Golf with `-2` Twos, `0` Kings, and column cancellation.

---

## Batch 5 (Games 31–35): Classic Comparison, Bluff, Pairing & Casino Games

### 31. `old-maid` — Old Maid (`پیرزن / بی‌بی پیک`)
- **Category:** Pair-Shedding & Blind-Draw Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** 51-card deck (`Q♣` removed so `Q♠` is the unpairable **Old Maid**)
- **Setup & Dealing Rules:** All 51 cards dealt around the table; every initial rank pair in each player's hand is automatically discarded face-up at setup.
- **Turn Order:** Clockwise among players who still hold cards.
- **Legal Moves:** Active player draws 1 card from the next non-empty player's hand by choosing a slot index (`playCard` / `draw`). If the drawn card matches the rank of a card already in the active player's hand, the pair is immediately discarded!
- **Scoring:** Every player who sheds all their cards is safe (`+10` pts); the single player left holding `Q♠` (the Old Maid) scores `0` pts.
- **Round & Match Termination:** Ends as soon as 25 pairs have been discarded and only `Q♠` remains.
- **Win/Loss/Draw Conditions:** All safe players win; holder of `Q♠` loses.
- **Multiplayer Behavior:** 2–4 player online rooms; neighbor's hand cards are never revealed before drawing.
- **AI Strategy:** Selects a random valid slot from the target neighbor's hand using `rng()`.
- **Unit & Integration Tests:** 51-card setup (`Q♣` absent), automatic pair stripping, guaranteed termination with `Q♠` as sole remaining card.
- **Variant Rules:** Classic `Q♠` Old Maid with automatic pair-stripping on deal and draw.

### 32. `war` — Strategic War (`جنگ ورق تاکتیکی`)
- **Category:** 2-Player Tactical Skirmish & War Game (`teamPlay: false`)
- **Player Count:** 2 players
- **Deck Type & Card Count:** Standard 52-card deck (`A` high down to `2`)
- **Setup & Dealing Rules:** 26 cards dealt to each player (3 in tactical hand, 23 in personal draw stock).
- **Turn Order:** Seat 0 deploys a card from their 3-card hand (`playCard`), then Seat 1 deploys a card from their 3-card hand (`playCard`), and each player refills their hand to 3 from their stock.
- **Legal Moves:** `playCard` (`cardId` from player's 3-card hand).
- **Scoring:** Higher rank wins all cards in the center pot (`+1` point per captured card). If both deployed cards have **equal rank**, **WAR** is triggered: 1 face-down bounty card from each player's stock is added to the center pot and the next skirmish winner captures the entire accumulated War pot!
- **Round & Match Termination:** Ends when all 52 cards have been deployed (or a player captures `>= 27` cards).
- **Win/Loss/Draw Conditions:** Player with more captured cards wins.
- **Multiplayer Behavior:** 2-player online room (Seat 0's deployed card is hidden from Seat 1 in `view(state, 1)` until Seat 1 also deploys their card for that skirmish, preventing second-mover peeking!).
- **AI Strategy:** Saves `A`/`K` for high-stakes War pots and plays mid-high cards calmly on normal skirmishes.
- **Unit & Integration Tests:** Simultaneous-reveal fairness (Seat 0's chosen card hidden until Seat 1 plays), War pot accumulation on tie, 52-card completion.
- **Variant Rules:** 3-card tactical hand War (eliminating zero-choice pure auto-flip while preserving classic War ties).

### 33. `cheat` — Cheat / I Doubt It (`بلوف / شک دارم`)
- **Category:** Bluffing & Shedding Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Standard 52-card deck
- **Setup & Dealing Rules:** Cards dealt evenly to all players; required claim rank starts at `A` and cycles `A, 2, 3, 4, 5, 6, 7, 8, 9, 10, J, Q, K, A...`.
- **Turn Order:** Clockwise.
- **Legal Moves:** When a previous claim is on the table, the current player may first choose `pass` (**Call Cheat / Challenge** the previous player's last face-down play) OR `playCard` (`cardId`) to play a card face-down claiming it is the current required rank.
  - If **Challenged**: if the previous player lied (`actualCard.rank !== claimedRank`), the bluffer picks up the entire center pile; if the previous player told the truth (`actualCard.rank === claimedRank`), the challenger picks up the entire center pile!
- **Scoring:** First player to empty their hand (and survive any immediate challenge or play an honest final card) wins (`+50` pts).
- **Round & Match Termination:** Ends when a player empties their hand and is not caught bluffing (or after 80 turns by fewest cards).
- **Win/Loss/Draw Conditions:** Fewest cards / first out wins.
- **Multiplayer Behavior:** 2–4 player online rooms; face-down pile contents and `lastPlayedCard` are strictly hidden in `view()` until a challenge resolves!
- **AI Strategy:** Plays truthfully whenever holding the required rank; bluffs with low-frequency ranks when forced; challenges with higher probability when pile is large or opponent is on their last card.
- **Unit & Integration Tests:** Truthful vs bluff challenge resolution, pile pickup, hidden claim privacy in `view()`.
- **Variant Rules:** Single-card cycling-rank I Doubt It.

### 34. `baccarat` — Baccarat Punto Banco (`باکارات پونتو بانکو`)
- **Category:** Casino Punto Banco Tableau Game (`teamPlay: false`)
- **Player Count:** 1–4 players
- **Deck Type & Card Count:** Standard 52-card shoe (`A=1, 2..9=face, 10/J/Q/K=0`; hand value = `(sum of cards) mod 10`)
- **Setup & Dealing Rules:** 5 deals per match; each player starts with a `1000`-chip bankroll and chooses their bet (`Punto / Player`, `Banco / Banker`, or `Tie`) before the coup is dealt.
- **Turn Order:** Players choose their bet for the current coup (`bid: 0` = Punto/Player `1:1`, `bid: 1` = Banco/Banker `1:1`, `bid: 2` = Tie `8:1`); once all players have bet, the engine deals 2 cards to Punto and 2 cards to Banco and applies the official Monte Carlo / Macau **Punto Banco third-card tableau**:
  - Natural `8` or `9` on either side stands immediately.
  - Otherwise Punto draws a 3rd card on `0..5` and stands on `6..7`.
  - If Punto stood, Banco draws on `0..5` and stands on `6..7`.
  - If Punto drew a 3rd card `p3`, Banco draws according to `(bancoTotal, p3)` official tableau (`<=2` always draws; `3` draws unless `p3==8`; `4` draws if `p3 in 2..7`; `5` draws if `p3 in 4..7`; `6` draws if `p3 in 6..7`; `7` stands).
- **Legal Moves:** `bid` (`0` = Player, `1` = Banker, `2` = Tie), `nextDeal` between deals.
- **Scoring:** Each coup bets `100` chips (`+100` on winning Player/Banker bet, `0` on push, `+800` on winning Tie bet).
- **Round & Match Termination:** 5 coups per match.
- **Win/Loss/Draw Conditions:** Highest chip bankroll after 5 coups wins.
- **Multiplayer Behavior:** 1–4 player online/offline rooms.
- **AI Strategy:** Favors Banker (`bid: 1`) and Player (`bid: 0`) per optimal mathematical expectation.
- **Unit & Integration Tests:** Modulo-10 hand valuation, natural 8/9 stand, official Banker third-card drawing rules, 5-deal match completion.
- **Variant Rules:** Official Punto Banco third-card tableau.

### 35. `red-dog` — Red Dog / Acey-Deucey (`رد داگ / ایسی دوسی`)
- **Category:** Casino Spread-Betting Game (`teamPlay: false`)
- **Player Count:** 1–4 players
- **Deck Type & Card Count:** Standard 52-card deck (`2..14`, Ace high)
- **Setup & Dealing Rules:** 5 deals per match; each player starts with `1000` chips (`100` ante per deal) and is dealt 2 face-up boundary cards `[c1, c2]`.
- **Turn Order:** Sequential per seat each deal:
  - If `c1` and `c2` are **consecutive** (`|c1.value - c2.value| === 1`), the hand is an automatic **Push** (`0` delta).
  - If `c1` and `c2` have **equal rank**, a 3rd card is automatically drawn (`11:1` payout if it matches the pair for Three-of-a-Kind, otherwise Push `0`).
  - Otherwise (`spread = |c1.value - c2.value| - 1 >= 1`), the player chooses `double` (**Raise** stake to `200`) or `stand` (**Keep** stake at `100`), a 3rd card `c3` is drawn, and the player wins if `min(c1, c2) < c3.value < max(c1, c2)` with official spread multipliers (`spread 1 -> 5:1`, `spread 2 -> 4:1`, `spread 3 -> 2:1`, `spread 4+ -> 1:1`)!
- **Legal Moves:** `double` (Raise) or `stand` (Call at base ante) when `spread >= 1`; `nextDeal` between deals.
- **Scoring:** Chip bankroll across 5 deals.
- **Round & Match Termination:** 5 deals per match.
- **Win/Loss/Draw Conditions:** Highest bankroll after 5 deals wins.
- **Multiplayer Behavior:** 1–4 player online/offline rooms; shoe order strictly hidden in `view()`.
- **AI Strategy:** Raises (`double`) when `spread >= 7` (where win probability > 53.8%) and stands (`stand`) on narrower spreads, matching exact optimal Red Dog strategy!
- **Unit & Integration Tests:** Consecutive push, pair 11:1 three-of-a-kind, spread payout multipliers (`5:1, 4:1, 2:1, 1:1`), optimal AI threshold (`spread >= 7`).
- **Variant Rules:** Standard Casino Red Dog payout schedule.

---

## Batch 6 (Games 36–40): Patience, Memory & Tactical Duel Games

### 36. `pyramid` — Pyramid Solitaire (`پاسور هرمی (جمع ۱۳)`)
- **Category:** Solo Sum-to-13 Patience (`teamPlay: false`, `online: false`, `offline: true`)
- **Player Count:** 1 player (Solo)
- **Deck Type & Card Count:** Standard 52-card deck (`A=1, 2..10=face, J=11, Q=12, K=13`)
- **Setup & Dealing Rules:** 28 cards dealt face-up into a 7-row triangular pyramid (`Row r` has `r+1` cards; a card at `(r, c)` is exposed when both children `(r+1, c)` and `(r+1, c+1)` have been removed), plus 24 cards in Stock/Waste.
- **Turn Order:** Solo player acts continuously.
- **Legal Moves:**
  - `pair` (`cardIds: [kingId]` for an exposed King `value === 13` from pyramid or waste top — removed singly!).
  - `pair` (`cardIds: [id1, id2]` for two exposed cards where `value(id1) + value(id2) === 13`, e.g. `Q+A`, `J+2`, `10+3`, `9+4`, `8+5`, `7+6`).
  - `drawStock` (advance stock to waste) or `recycle` (recycle waste back to stock).
  - `pass` (finish deal when no further moves are available).
- **Scoring:** `+10` points per removal (`+100` completion bonus for clearing all 28 pyramid cards).
- **Round & Match Termination:** Win when all 28 pyramid cards are removed; ends when no legal pair/King/stock/recycle move remains or player passes.
- **Win/Loss/Draw Conditions:** Solo completion summary with cleared count and score.
- **Multiplayer Behavior:** Solo offline game (`online: false`).
- **AI Strategy:** Hint AI prioritizes clearing Kings and sum-13 pairs before drawing from stock.
- **Unit & Integration Tests:** Child-blocking pyramid exposure rules (`isPyramidCardExposed`), single-card King (`13`) removal, 2-card sum-to-13 pairing, full deal completion.
- **Variant Rules:** Classic 28-card Giza Pyramid Solitaire.

### 37. `tripeaks` — TriPeaks Solitaire (`پاسور سه‌قله (ترای‌پیکس)`)
- **Category:** Solo Golf-Style Run-Chaining Patience (`teamPlay: false`, `online: false`, `offline: true`)
- **Player Count:** 1 player (Solo)
- **Deck Type & Card Count:** Standard 52-card deck
- **Setup & Dealing Rules:** 18 cards dealt into the **Three-Peaks Pyramid** (Row 0: 3 peaks; Row 1: 6 middle cards; Row 2: 9 face-up base cards), 33 cards in Stock, 1 card face-up in Waste.
- **Turn Order:** Solo player acts continuously until all 18 tableau cards are cleared (`matchOver` win) or Stock is empty and no exposed tableau card is `±1` from Waste top (`pass` to finish).
- **Legal Moves:** `play` (`cardId` of any uncovered tableau card whose rank is adjacent `±1` to `discardTop`, wrapping `K ↔ A ↔ 2`), `drawStock` (flip next stock card to waste, resetting streak to `0`), `pass` (end deal when stock is empty).
- **Scoring:** Clearing a card awards `10 × streak` points; clearing all 18 cards across the 3 peaks awards `+100` Peak Sweep completion bonus.
- **Round & Match Termination:** Ends when all 18 peak cards are cleared or no moves remain.
- **Win/Loss/Draw Conditions:** Solo completion summary (`winners: [0]`).
- **Multiplayer Behavior:** Solo offline game (`online: false`, truthfully labeled in UI).
- **AI Strategy:** Hint AI (`ai(state, 0, 'hard')`) prioritizes extending the current `±1` streak before drawing from stock.
- **Unit & Integration Tests:** `±1` rank adjacency with `K ↔ A ↔ 2` wraparound (`isTriPeaksAdjacent`), parent-card uncovering geometry (`isTriPeaksSlotExposed`), streak multiplier scoring, full deal simulation.
- **Variant Rules:** Classic Three-Peaks Solitaire with `K ↔ A ↔ 2` wraparound.

### 38. `memory` — Concentration / Memory Pairs (`حافظه (جفت‌یابی کارت‌ها)`)
- **Category:** Spatial Memory & Pair-Matching Game (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** 16-card pair subset (8 matching rank pairs from `A, K, Q, J, 10, 9, 8, 7` in Spades & Hearts) shuffled face-down into slots `0..15`.
- **Setup & Dealing Rules:** All 16 cards are placed face-down in a 16-slot grid (`slots[0..15]`).
- **Turn Order:**
  1. **First Flip:** Active player flips 1 uncollected slot (`swap` with `slotIndex: i`), revealing `firstFlipCard` to all players and recording `(i, rank)` in `revealedRanks`.
  2. **Second Flip:** Active player flips a 2nd uncollected slot (`swap` with `slotIndex: j`, `j !== i`):
     - If `slots[i].rank === slots[j].rank`, the player captures the pair (`+1` point) and **keeps their turn**!
     - If the ranks differ, `(j, rank)` is recorded in `revealedRanks`, both cards turn back face-down, and the turn passes clockwise.
- **Legal Moves:** `swap` (`slotIndex: 0..15` for any remaining unflipped slot).
- **Scoring:** `1` point per matched pair (`8` pairs total).
- **Round & Match Termination:** Match ends (`matchOver`) when all 8 pairs (16 cards) have been matched.
- **Win/Loss/Draw Conditions:** Player(s) with the most captured pairs win.
- **Multiplayer Behavior:** 2–4 player online/offline rooms; unrevealed slots are strictly hidden from `view(state, seat)`.
- **AI Strategy:** Easy flips random legal slots; Medium/Hard consults only the public `view.revealedRanks` history to complete known pairs and otherwise flips previously unseen slots.
- **Unit & Integration Tests:** Unrevealed card privacy in `view()`, bonus turn on match, `revealedRanks`-only AI memory, full 8-pair match completion.
- **Variant Rules:** Pelmanism / Concentration with bonus turns on every matched pair.

### 39. `cribbage` — Cribbage (`کریباج (شمارش ۱۵ و ۳۱)`)
- **Category:** 2-Player Crib, Pegging & Hand-Combination Game (`teamPlay: false`)
- **Player Count:** 2 players
- **Deck Type & Card Count:** Standard 52-card deck (`A=1, 2..10=face, J/Q/K=10` for counting)
- **Setup & Dealing Rules:** 6 cards dealt to each player plus 1 Starter card (`starter`).
- **Turn Order:**
  1. **Crib Phase (`discardCrib`):** Each player discards 2 cards (`discard` with `cardId`) into the 4-card **Crib** belonging to the dealer. Once all 4 crib cards are discarded, the Starter card is revealed; if `starter.rank === 'J'`, the dealer immediately pegs `+2` for **His Heels** (if that reaches `targetScore`, the match ends immediately!).
  2. **Pegging Phase (`pegging`):** Non-dealer leads; players alternate playing cards (`playCard`) without exceeding a running count of `31`. Scoring during pegging (`scoreCribbagePegPlay`): count `== 15` (`+2`), count `== 31` (`+2`), consecutive same-rank pairs/triples/quadruples (`+2` / `+6` / `+12`), trailing pegging runs of `3..7` cards (`+length` when the trailing window forms a contiguous rank sequence in any order), and Last card / Go (`+1` when count `< 31`). If any pegging or Go award reaches `targetScore`, the match ends immediately!
  3. **Show Scoring (`scoreCribbageShow`):** Scored in strict chronological order — **(1) Non-dealer hand**, **(2) Dealer hand**, **(3) Dealer's Crib** — checking `>= targetScore` after each step so an earlier peg-out wins immediately. Scores all 15-combinations (`+2` each), pairs/triples/quadruples (`+2`/`+6`/`+12`), runs of 3+ (`+1` per card), 4-card hand flush (`+4`) / 5-card hand or crib flush (`+5`, crib flush requires all 5 cards including starter), and His Nobs (`J` of starter suit in hand/crib = `+1`).
  4. **Round End (`roundEnd`):** If neither player has reached `targetScore` (default `121`), dealer rotates (`nextRound`) and the next 6-card hand is dealt.
- **Legal Moves:** `discard` (`cardId`) during Crib phase; `playCard` (`cardId` with `pegCount + val <= 31`) or `pass` (`Go`) during Pegging; `nextRound` between hands.
- **Scoring:** His Heels (`+2`) + Pegging points + Show points across Non-dealer hand, Dealer hand, and Dealer Crib.
- **Round & Match Termination:** First player to peg `>= targetScore` (`121` default) wins immediately (or multi-hand progression via `nextRound`).
- **Win/Loss/Draw Conditions:** First player to reach `targetScore` wins.
- **Multiplayer Behavior:** 2-player online room (`starter` and `crib` cards remain hidden in `view()` during `discardCrib`).
- **AI Strategy:** Prioritizes pegging plays that reach exact `15`, exact `31`, extend pegging runs, or pair the previous card.
- **Unit & Integration Tests:** Classic 29-point hand verification (`scoreCribbageShow([5♠, 5♥, 5♦, J♣], 5♣) === 29`), 4-card/5-card hand vs crib flush rules, His Heels (`+2`), pegging triples/quadruples/runs/`Go`, strict Non-Dealer → Dealer → Crib peg-out order, and multi-hand `nextRound` progression to `121`.
- **Variant Rules:** Full 121-point competitive Cribbage with His Heels, full Pegging & Show scoring, chronological peg-out, and dealer rotation.

### 40. `pinochle` — Pinochle (`پینوکل (ماریاژ و بی‌بی پیک)`)
- **Category:** Marriage, Meld & Trick-Taking Classic (`teamPlay: false`)
- **Player Count:** 2–4 players
- **Deck Type & Card Count:** Authentic **48-card Pinochle deck** (`createPinochleDeck()`: 2 copies of `9, 10, J, Q, K, A` in each of the 4 suits = 48 cards, with unique physical IDs `S-A` and `S-A_2`); Pinochle rank order `A > 10 > K > Q > J > 9`; trick values `A=11, 10=10, K=4, Q=3, J=2, 9=0`.
- **Setup & Dealing Rules:** 12 cards dealt to each player (4P: all 48 cards; 3P: 36 cards + 12 stock; 2P: 24 cards + 24 stock).
- **Turn Order:**
  1. **Bidding Phase (`bidding`):** Players bid (`contractBid` >= `minNextBid`, starting at `150`, or `pass`). High bidder wins the contract (or dealer takes minimum `150` if all pass).
  2. **Trump Declaration (`declareTrump`):** Contract winner selects `trumpSuit`, and all hands are scored for **Class A** (Run `150` / Double Run `1500`, Royal Marriage `40` / Double `80`, Common Marriage `20` / Double `40`, Dix `9` of trump `10` each), **Class B** (Around Aces `100`/`1000`, Kings `80`/`800`, Queens `60`/`600`, Jacks `40`/`400`), and **Class C** (Pinochle `Q♠+J♦ = 40`, Double Pinochle `= 300`).
  3. **Trick Play (`playing`):** Contract winner leads trick 1; players play 12 tricks (`+10` Last Trick bonus). Must follow `ledSuit`; if void in `ledSuit` and holding `trumpSuit`, must trump. When two identical cards (`rank` and `suit`) are played in the same trick, the **first played** wins ties!
  4. **Contract Settlement & Next Round (`roundEnd`):** A player saves their meld only if they win at least 1 trick (`tricksWon > 0`). If the bidder's `roundMeld + roundTrickPoints >= highBid`, the bidder scores `roundMeld + roundTrickPoints`; otherwise the bidder goes **set** (`-highBid`), and play continues across rounds (`nextRound`) until `targetScore` (default `300`).
- **Legal Moves:** `contractBid` / `pass` during bidding; `declareTrump` (`suit`) during trump selection; `playCard` (`cardId`) during tricks; `nextRound` between rounds.
- **Scoring:** Class A + B + C Meld points + Trick card points (`250` total per 48-card deck including `+10` final trick) with bidder contract make/set settlement.
- **Round & Match Termination:** Multi-round match to `targetScore` (`300` default).
- **Win/Loss/Draw Conditions:** Highest cumulative score at match end wins.
- **Multiplayer Behavior:** 2–4 player online rooms with verifiable 48-card Pinochle deal commitments (`getCanonicalBaseDeckForGame('pinochle')`).
- **AI Strategy:** Evaluates hand meld + trump length for bidding/trump selection, leads high `A`/`10` counters, and follows suit/trumps legally.
- **Unit & Integration Tests:** 48-card Pinochle deck composition (2 copies of `9..A` per suit, unique IDs), Class A/B/C single & double melds, duplicate-card first-played trick winner rule, bidding & set penalty, and full multi-round match simulation.
- **Variant Rules:** Authentic 48-card Auction Pinochle with Class A/B/C melds, duplicate-card tie rule, and multi-round contract scoring.
