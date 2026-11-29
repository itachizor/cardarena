import { patienceGames } from './patience/index.js';
/**
 * Per-game modules and the canonical game catalog.
 *
 * Add each new game under its own directory (`game/<id>/index.ts`), then
 * export it here and include its definition in `GAME_DEFINITIONS`.
 */
import { hokmGame } from './hokm/index.js';
import { pasurGame } from './pasur/index.js';
import { rummyGame } from './rummy/index.js';
import { spadesGame } from './spades/index.js';
import { heartsGame } from './hearts/index.js';
import { crazyEightsGame } from './crazy-eights/index.js';
import { goFishGame } from './go-fish/index.js';
import { sevensGame } from './sevens/index.js';
import { solitaireGame } from './solitaire/index.js';
import { blackjackGame } from './blackjack/index.js';
import { whistGame } from './whist/index.js';
import { ohHellGame } from './oh-hell/index.js';
import { euchreGame } from './euchre/index.js';
import { sixtySixGame } from './sixty-six/index.js';
import { briscolaGame } from './briscola/index.js';
import { shelemGame } from './shelem/index.js';
import { beloteGame } from './belote/index.js';
import { skatGame } from './skat/index.js';
import { whistBidGame } from './whist-bid/index.js';
import { tressetteGame } from './tressette/index.js';
import { durakGame } from './durak/index.js';
import { presidentGame } from './president/index.js';
import { bigTwoGame } from './big-two/index.js';
import { palaceGame } from './palace/index.js';
import { mauMauGame } from './mau-mau/index.js';
import { scopaGame } from './scopa/index.js';
import { cassinoGame } from './cassino/index.js';
import { ginRummyGame } from './gin-rummy/index.js';
import { thirtyOneGame } from './thirty-one/index.js';
import { golfGame } from './golf/index.js';
import { oldMaidGame } from './old-maid/index.js';
import { warGame } from './war/index.js';
import { cheatGame } from './cheat/index.js';
import { baccaratGame } from './baccarat/index.js';
import { redDogGame } from './red-dog/index.js';
import { pyramidGame } from './pyramid/index.js';
import { tripeaksGame } from './tripeaks/index.js';
import { memoryGame } from './memory/index.js';
import { cribbageGame } from './cribbage/index.js';
import { pinochleGame } from './pinochle/index.js';
import { texasHoldemGame } from './texas-holdem/index.js';
import { bridgeGame } from './bridge/index.js';
import { canastaGame } from './canasta/index.js';
import { rummy500Game } from './rummy-500/index.js';
import { slapjackGame } from './slapjack/index.js';
import { snapGame } from './snap/index.js';
import { freecellGame } from './freecell/index.js';
import { spiderSolitaireGame } from './spider-solitaire/index.js';
import { unoGame } from './uno/index.js';

export * from './hokm/index.js';
export * from './pasur/index.js';
export * from './rummy/index.js';
export * from './spades/index.js';
export * from './hearts/index.js';
export * from './crazy-eights/index.js';
export * from './go-fish/index.js';
export * from './sevens/index.js';
export * from './solitaire/index.js';
export * from './blackjack/index.js';
export * from './whist/index.js';
export * from './oh-hell/index.js';
export * from './euchre/index.js';
export * from './sixty-six/index.js';
export * from './briscola/index.js';
export * from './shelem/index.js';
export * from './belote/index.js';
export * from './skat/index.js';
export * from './whist-bid/index.js';
export * from './tressette/index.js';
export * from './durak/index.js';
export * from './president/index.js';
export * from './big-two/index.js';
export * from './palace/index.js';
export * from './mau-mau/index.js';
export * from './scopa/index.js';
export * from './cassino/index.js';
export * from './gin-rummy/index.js';
export * from './thirty-one/index.js';
export * from './golf/index.js';
export * from './old-maid/index.js';
export * from './war/index.js';
export * from './cheat/index.js';
export * from './baccarat/index.js';
export * from './red-dog/index.js';
export * from './pyramid/index.js';
export * from './tripeaks/index.js';
export * from './memory/index.js';
export * from './cribbage/index.js';
export * from './pinochle/index.js';
export * from './texas-holdem/index.js';
export * from './bridge/index.js';
export * from './canasta/index.js';
export * from './rummy-500/index.js';
export * from './slapjack/index.js';
export * from './snap/index.js';
export * from './freecell/index.js';
export * from './spider-solitaire/index.js';
export * from './uno/index.js';

/** All game definitions, in stable registration order. */
export type { PatienceView } from './patience/index.js';

export const GAME_DEFINITIONS = [
  hokmGame,
  pasurGame,
  rummyGame,
  spadesGame,
  heartsGame,
  crazyEightsGame,
  goFishGame,
  sevensGame,
  solitaireGame,
  blackjackGame,
  whistGame,
  ohHellGame,
  euchreGame,
  sixtySixGame,
  briscolaGame,
  shelemGame,
  beloteGame,
  skatGame,
  whistBidGame,
  tressetteGame,
  durakGame,
  presidentGame,
  bigTwoGame,
  palaceGame,
  mauMauGame,
  scopaGame,
  cassinoGame,
  ginRummyGame,
  thirtyOneGame,
  golfGame,
  oldMaidGame,
  warGame,
  cheatGame,
  baccaratGame,
  redDogGame,
  pyramidGame,
  tripeaksGame,
  memoryGame,
  cribbageGame,
  pinochleGame,
  texasHoldemGame,
  bridgeGame,
  canastaGame,
  rummy500Game,
  slapjackGame,
  snapGame,
  freecellGame,
  spiderSolitaireGame,
  unoGame,
  ...patienceGames,
] as const;
