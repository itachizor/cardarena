/**
 * Public facade for the CardArena game package.
 *
 * The shared contract/registry and all individual game modules are re-exported
 * here so application code can keep using the stable `@cardarena/games` entry.
 */
import { registerGame } from './shared/registry.js';
import { GAME_DEFINITIONS } from './game/index.js';

export * from './shared/index.js';
export * from './game/index.js';

for (const definition of GAME_DEFINITIONS) {
  registerGame(definition);
}
