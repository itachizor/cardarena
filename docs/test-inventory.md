# CardArena 2.2.0 — Test Inventory & Execution Boundaries

**Updated:** 2026-10-27. This is a file inventory and current workspace result summary, not a release-readiness verdict.

## Test files

| Package / area | Test file | Cases | Coverage summary | Current command scope |
| --- | --- | ---: | --- | --- |
| `@cardarena/rules-engine` | `packages/rules-engine/test/cards.test.ts` | 17 | Deck invariants, shuffle distribution, cryptographic deal commitments. | `npm run test:unit` |
| `@cardarena/rules-engine` | `packages/rules-engine/test/engine.test.ts` | 35 | Hokm lifecycle, move validation, scoring, deterministic/full-match simulations. | `npm run test:unit` |
| `@cardarena/rules-engine` | `packages/rules-engine/test/projection.test.ts` | 6 | Per-seat projection and hidden-hand privacy. | `npm run test:unit` |
| `@cardarena/ai` | `packages/ai/test/ai.test.ts` | 14 | Legal AI decisions, difficulty ordering, deterministic seeds, full-match simulations. | `npm run test:unit` |
| `@cardarena/games` | `packages/games/test/games.test.ts` | 64 | Registered game rules, legal actions, serialization and simulations. | `npm run test:unit` |
| `@cardarena/games` | `packages/games/test/edge-cases.test.ts` | 19 | Cross-game edge cases, seat validation and invariant checks. | `npm run test:unit` |
| `@cardarena/web` | `apps/web/test/client.test.ts` | 70 | Client screens, router, localization, lifecycle, bfcache JSDOM cycles, audio gating and offline persistence. | `npm run test:unit` |
| `@cardarena/web` | `apps/web/test/admin-screen.test.ts` | 2 | Admin screen rendering and interactions. | `npm run test:unit` |
| `@cardarena/server` | `apps/server/test/config.test.ts` | 27 | Config parsing, production DB password quality, and `SUPPORT_CONTACT` validation. | `npm test` |
| `@cardarena/server` | `apps/server/test/admin-user-service.test.ts` | 4 | Admin user queries, literal `ILIKE` escaping, account status and audit behavior. | `npm test` |
| `@cardarena/server` | `apps/server/test/auth-service.test.ts` | 1 | Optional support contact appears only in suspended-account error details. | `npm test` |
| `@cardarena/server` | `apps/server/test/http.test.ts` | 39 | HTTP/auth/admin/health/config behavior; requires PostgreSQL. | `npm test` — **NOT RUN to assertions** |
| `@cardarena/server` | `apps/server/test/realtime.test.ts` | 18 | PostgreSQL-backed WebSocket lifecycle, recovery and match persistence. | `npm test` — **NOT RUN to assertions** |
| `@cardarena/server` | `apps/server/test/multigame.test.ts` | 21 | PostgreSQL-backed online rooms, multi-game lifecycle and persistence. | `npm test` — **NOT RUN to assertions** |

## Latest run totals

- `npm run test:unit`: **8 files, 227 passed**.
- Focused config/admin/auth unit run: **3 files, 32 passed**.
- `npm test`: **14 files discovered, 259 passed, 78 skipped, 3 suite setup failures**. The three PostgreSQL suites failed before their assertions because the connection to `127.0.0.1:5432` was refused. The 78 skipped cases are not passes.

## Verification commands

```bash
npm run typecheck
npm run lint
npm run test:unit
npm test
npm run build
npm run package:check
```

Live PostgreSQL migrations and server suites, Docker builds, browser QA, mobile/bfcache checks, online E2E, and load tests were **NOT RUN** in the current workspace. See [`release-readiness-audit.md`](release-readiness-audit.md) for the exact environment limitations and [`pre-release-checklist.fa.md`](pre-release-checklist.fa.md) for real-phone manual steps.
