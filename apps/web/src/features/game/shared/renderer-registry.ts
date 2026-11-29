import { renderPatience } from './patience-renderer.js';
import type { BaseView, GameId } from '@cardarena/games';
import type { GameRendererContext } from './renderer-context.js';
import { renderUniversalArenaSurface } from './universal-renderer.js';
import { renderPasur } from '../pasur/renderer.js';
import { renderRummy } from '../rummy/renderer.js';
import { renderSpades } from '../spades/renderer.js';
import { renderHearts } from '../hearts/renderer.js';
import { renderCrazyEights } from '../crazy-eights/renderer.js';
import { renderGoFish } from '../go-fish/renderer.js';
import { renderSevens } from '../sevens/renderer.js';
import { renderSolitaire } from '../solitaire/renderer.js';
import { renderBlackjack } from '../blackjack/renderer.js';
import { renderDurak } from '../durak/renderer.js';
import { renderPalace } from '../palace/renderer.js';
import { renderMauMau } from '../mau-mau/renderer.js';
import { renderFishingTable } from './fishing-table-renderer.js';
import { renderGinRummy } from '../gin-rummy/renderer.js';
import { renderThirtyOne } from '../thirty-one/renderer.js';
import { renderGolf } from '../golf/renderer.js';
import { renderOldMaid } from '../old-maid/renderer.js';
import { renderCheat } from '../cheat/renderer.js';
import { renderBaccarat } from '../baccarat/renderer.js';
import { renderRedDog } from '../red-dog/renderer.js';
import { renderPyramid } from '../pyramid/renderer.js';
import { renderTriPeaks } from '../tripeaks/renderer.js';
import { renderMemory } from '../memory/renderer.js';
import { renderCribbage } from '../cribbage/renderer.js';
import { renderTexasHoldem } from '../texas-holdem/renderer.js';
import { renderBridge } from '../bridge/renderer.js';
import { renderCanasta } from '../canasta/renderer.js';
import { renderRummy500 } from '../rummy-500/renderer.js';
import { renderSlapjack } from '../slapjack/renderer.js';
import { renderSnap } from '../snap/renderer.js';
import { renderFreeCell } from '../freecell/renderer.js';
import { renderSpiderSolitaire } from '../spider-solitaire/renderer.js';
import { renderUno } from '../uno/renderer.js';

type GameRenderer = (view: BaseView, context: GameRendererContext) => HTMLElement;

function adaptRenderer<TView extends BaseView>(
  renderer: (view: TView, context: GameRendererContext) => HTMLElement,
): GameRenderer {
  return (view, context) => renderer(view as TView, context);
}

const renderers: Partial<Record<GameId, GameRenderer>> = {
  'pasur': adaptRenderer(renderPasur),
  'rummy': adaptRenderer(renderRummy),
  'spades': adaptRenderer(renderSpades),
  'hearts': adaptRenderer(renderHearts),
  'crazy-eights': adaptRenderer(renderCrazyEights),
  'go-fish': adaptRenderer(renderGoFish),
  'sevens': adaptRenderer(renderSevens),
  'solitaire': adaptRenderer(renderSolitaire),
  'blackjack': adaptRenderer(renderBlackjack),
  'durak': adaptRenderer(renderDurak),
  'palace': adaptRenderer(renderPalace),
  'mau-mau': adaptRenderer(renderMauMau),
  'scopa': adaptRenderer(renderFishingTable),
  'cassino': adaptRenderer(renderFishingTable),
  'gin-rummy': adaptRenderer(renderGinRummy),
  'thirty-one': adaptRenderer(renderThirtyOne),
  'golf': adaptRenderer(renderGolf),
  'old-maid': adaptRenderer(renderOldMaid),
  'cheat': adaptRenderer(renderCheat),
  'baccarat': adaptRenderer(renderBaccarat),
  'red-dog': adaptRenderer(renderRedDog),
  'pyramid': adaptRenderer(renderPyramid),
  'tripeaks': adaptRenderer(renderTriPeaks),
  'memory': adaptRenderer(renderMemory),
  'cribbage': adaptRenderer(renderCribbage),
  'texas-holdem': adaptRenderer(renderTexasHoldem),
  'bridge': adaptRenderer(renderBridge),
  'canasta': adaptRenderer(renderCanasta),
  'rummy-500': adaptRenderer(renderRummy500),
  'slapjack': adaptRenderer(renderSlapjack),
  'snap': adaptRenderer(renderSnap),
  'freecell': adaptRenderer(renderFreeCell),
  'spider-solitaire': adaptRenderer(renderSpiderSolitaire),
  'uno': adaptRenderer(renderUno),
  'aces-up': adaptRenderer(renderPatience),
  'accordion': adaptRenderer(renderPatience),
  'monte-carlo': adaptRenderer(renderPatience),
  'golf-solitaire': adaptRenderer(renderPatience),
  'simple-pairs': adaptRenderer(renderPatience),
  'block-ten': adaptRenderer(renderPatience),
  'take-fourteen': adaptRenderer(renderPatience),
  'doublets': adaptRenderer(renderPatience),
  'the-wish': adaptRenderer(renderPatience),
  'nestor': adaptRenderer(renderPatience),
};

/** Select a bespoke renderer when one exists; otherwise use the generic board. */
export function renderArenaGame(view: BaseView, context: GameRendererContext): HTMLElement {
  return renderers[view.gameId]?.(view, context) ?? renderUniversalArenaSurface(view, context);
}
