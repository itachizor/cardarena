# Game Module Guide

A newcomer should be able to find a rule, renderer, test, or shared helper without searching the whole repository. This guide is the current source map for adding or changing a game.

## The short version

```text
packages/games/src/shared/game-ids.ts       one canonical list of game IDs
packages/games/src/game/<game-id>/index.ts  that game's rules and metadata
packages/games/src/game/index.ts            catalog and public per-game exports
packages/games/src/index.ts                 stable @cardarena/games entry point

apps/web/src/features/game/<game-id>/       game-specific browser renderer
apps/web/src/features/game/shared/          renderer context, registry, shared UI helpers
apps/web/src/features/game/hokm/            Hokm's dedicated table view
apps/web/src/features/arena/game-tables.ts  shared table host for non-Hokm games
```

## What belongs where?

| If you are changing… | Start here | Keep in mind |
| --- | --- | --- |
| Legal moves, scoring, turn order, state | `packages/games/src/game/<id>/index.ts` | Keep the engine pure. It must not import browser, server, DOM, timer, or network code. |
| A game's name, rules text, player limits, or capability flags | That game's `meta` in `index.ts` | The shared `GameMeta` type is in `packages/games/src/shared/types.ts`. |
| Which games exist | `packages/games/src/shared/game-ids.ts` | `GameId` is inferred from this tuple; the protocol's Zod enum imports the same list. |
| Which engine modules are in the package | `packages/games/src/game/index.ts` | Add the module and metadata to the catalog; keep the public `@cardarena/games` entry stable. |
| A game-specific arena/table surface | `apps/web/src/features/game/<id>/renderer.ts` | Use the typed `GameRendererContext`; dispatch is registered in `shared/renderer-registry.ts`. |
| A rule that multiple table renderers share | `apps/web/src/features/game/shared/` | Prefer a small shared helper over copying markup or interaction logic. |
| The common table shell, seats, hand actions, or animations | `apps/web/src/features/arena/game-tables.ts` and `features/game/shared/` | The host owns shared interaction/lifecycle behavior; individual renderers own the game surface. |
| Hokm table UI or offline Hokm presentation | `apps/web/src/features/game/hokm/table-view.ts` | Hokm keeps its dedicated table view; its interaction helper is in `features/game/shared/card-flight.ts`. |
| Rule or registry regressions | `packages/games/test/` | Test legal actions, state transitions, outcomes, views, and registry/catalog alignment. |
| Browser interaction or rendering regressions | `apps/web/test/client.test.ts` | Preserve established `data-testid` / `data-*` selectors and state-recovery behavior. |

## Adding a game

1. Add its slug once to `packages/games/src/shared/game-ids.ts`. This provides both the runtime ID list and the `GameId` type. The protocol schema consumes this list automatically.
2. Create `packages/games/src/game/<slug>/index.ts` and implement the game definition using the shared types. Keep state and rules local to that folder.
3. Add the module and its `GAME_DEFINITIONS` entry in `packages/games/src/game/index.ts`. The public package facade registers that catalog.
4. Add rule tests under `packages/games/test/`. Include the game in any relevant registry-wide invariants; avoid one-off production code when a generic contract already fits.
5. If the game needs a bespoke board, add `apps/web/src/features/game/<slug>/renderer.ts` and register it in `apps/web/src/features/game/shared/renderer-registry.ts`. If it fits the universal arena renderer, do not create an unnecessary wrapper. Scopa and Cassino intentionally share the fishing-table renderer.
6. Add or extend a client interaction test. Keep shared DOM and test selectors stable unless changing them is part of the request.
7. Run `npm run typecheck`, the focused game/client Vitest suites, `npm run lint`, and `npm run build`.

## Renderer boundary

The browser host passes a `BaseView`, shared callbacks, transient UI memory, and interaction helpers through `GameRendererContext`. Renderers may present state and submit typed `GameAction`s; they must not become a second rules engine. `renderArenaGame` chooses a bespoke renderer when registered and otherwise uses the universal board.

Current organization: 32 bespoke per-game renderer modules; Scopa and Cassino share a fishing-table surface; Hokm uses its own table view; other games use the universal arena surface. Shared card-flight, card rendering, localization, text formatting, and trick helpers live under `features/game/shared/`.
