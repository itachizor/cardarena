/**
 * Game registry. The single list of games the product ships.
 *
 * The registry is what the UI, the offline runner and the online server read.
 * A game only appears here once its rules module exists; `meta.online` is true
 * only when the authoritative server can host it, so the interface can never
 * advertise a capability the backend does not have.
 */
import type { GameDefinition, GameId, GameMeta } from './types.js';

type AnyDefinition = GameDefinition<any, any>;

const definitions = new Map<GameId, AnyDefinition>();

export function registerGame(definition: AnyDefinition): AnyDefinition {
  if (definitions.has(definition.meta.id)) {
    throw new Error(`Game "${definition.meta.id}" is already registered`);
  }
  definitions.set(definition.meta.id, definition);
  return definition;
}

export function getGame(id: string): AnyDefinition {
  const game = definitions.get(id as GameId);
  if (!game) throw new Error(`Unknown game "${id}"`);
  return game;
}

export function tryGetGame(id: string): AnyDefinition | null {
  return definitions.get(id as GameId) ?? null;
}

export function hasGame(id: string): boolean {
  return definitions.has(id as GameId);
}

export const PRIMARY_RELEASE_GAME_IDS: readonly GameId[] = [
  'hokm',
  'pasur',
  'rummy',
  'spades',
  'hearts',
  'crazy-eights',
  'go-fish',
  'sevens',
  'solitaire',
  'blackjack',
];

let configuredEnabledIds: ReadonlySet<GameId> | null = null;

export function registeredGames(): AnyDefinition[] {
  return [...definitions.values()].sort((a, b) => a.meta.order - b.meta.order);
}

export function registeredMeta(): GameMeta[] {
  return registeredGames().map((game) => game.meta);
}

export function parseEnabledGameIds(
  raw: string | readonly string[] | undefined,
  defaultMode: 'primary' | 'all' = 'primary',
): readonly GameId[] {
  if (raw === undefined) {
    return defaultMode === 'all' ? registeredGames().map((g) => g.meta.id) : PRIMARY_RELEASE_GAME_IDS;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toLowerCase() === 'primary' || trimmed.toLowerCase() === 'default') {
      return defaultMode === 'all' && !trimmed
        ? registeredGames().map((g) => g.meta.id)
        : PRIMARY_RELEASE_GAME_IDS;
    }
    if (trimmed.toLowerCase() === 'all' || trimmed === '*') {
      return registeredGames().map((g) => g.meta.id);
    }
    const parts = trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      throw new Error('Invalid ENABLED_GAMES: at least one game ID must be specified');
    }
    const unique: GameId[] = [];
    const seen = new Set<GameId>();
    for (const part of parts) {
      if (!definitions.has(part as GameId)) {
        throw new Error(`Invalid ENABLED_GAMES: unknown game ID "${part}"`);
      }
      const gid = part as GameId;
      if (!seen.has(gid)) {
        seen.add(gid);
        unique.push(gid);
      }
    }
    return unique;
  }
  if (raw.length === 0) {
    throw new Error('Invalid ENABLED_GAMES: at least one game ID must be specified');
  }
  const unique: GameId[] = [];
  const seen = new Set<GameId>();
  for (const part of raw) {
    const cleaned = String(part).trim();
    if (!definitions.has(cleaned as GameId)) {
      throw new Error(`Invalid ENABLED_GAMES: unknown game ID "${cleaned}"`);
    }
    const gid = cleaned as GameId;
    if (!seen.has(gid)) {
      seen.add(gid);
      unique.push(gid);
    }
  }
  return unique;
}

export function getEnabledGameIds(): readonly GameId[] {
  if (configuredEnabledIds === null) {
    return registeredGames().map((g) => g.meta.id);
  }
  return [...configuredEnabledIds];
}

export function setEnabledGameIds(
  ids: readonly GameId[] | 'all' | 'primary' | null,
): readonly GameId[] {
  if (ids === null || ids === 'all') {
    configuredEnabledIds = null;
    return getEnabledGameIds();
  }
  if (ids === 'primary') {
    configuredEnabledIds = new Set(PRIMARY_RELEASE_GAME_IDS);
    return [...configuredEnabledIds];
  }
  const validated = parseEnabledGameIds(ids);
  configuredEnabledIds = new Set(validated);
  return validated;
}

export function resetEnabledGameIds(): void {
  configuredEnabledIds = null;
}

export function isGameEnabled(id: string): boolean {
  if (!definitions.has(id as GameId)) return false;
  if (configuredEnabledIds === null) return true;
  return configuredEnabledIds.has(id as GameId);
}

export function allGames(): AnyDefinition[] {
  const all = registeredGames();
  if (configuredEnabledIds === null) return all;
  return all.filter((game) => configuredEnabledIds!.has(game.meta.id));
}

export function allMeta(): GameMeta[] {
  return allGames().map((game) => game.meta);
}

export function onlineGames(): AnyDefinition[] {
  return allGames().filter((game) => game.meta.online);
}

export function offlineGames(): AnyDefinition[] {
  return allGames().filter((game) => game.meta.offline);
}

/**
 * Centrally configured flagship & popular games list displayed at the top of
 * the Home screen, Game Collection, and Online Lobby.
 *
 * Starts with Texas Hold'em Poker, Blackjack, Solitaire, Rummy, Hearts,
 * Spades, Contract Bridge, Hokm, Pasur, Uno Clash, Canasta, and FreeCell.
 */
export const DEFAULT_POPULAR_GAME_IDS: readonly GameId[] = [
  'texas-holdem',
  'blackjack',
  'solitaire',
  'rummy',
  'hearts',
  'spades',
  'bridge',
  'hokm',
  'pasur',
  'uno',
  'canasta',
  'freecell',
];

let configuredPopularIds: readonly GameId[] = DEFAULT_POPULAR_GAME_IDS;

export function getPopularGameIds(): readonly GameId[] {
  return configuredPopularIds;
}

export function setPopularGameIds(ids: readonly GameId[]): void {
  const unique: GameId[] = [];
  const seen = new Set<GameId>();
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  configuredPopularIds = unique;
}

export function resetPopularGameIds(): void {
  configuredPopularIds = DEFAULT_POPULAR_GAME_IDS;
}

export function popularGames(): AnyDefinition[] {
  const result: AnyDefinition[] = [];
  const seen = new Set<GameId>();
  for (const id of configuredPopularIds) {
    if (seen.has(id) || !isGameEnabled(id)) continue;
    const def = tryGetGame(id);
    if (def && def.meta.offline) {
      seen.add(id);
      result.push(def);
    }
  }
  return result;
}

export function popularMeta(): GameMeta[] {
  return popularGames().map((game) => game.meta);
}

