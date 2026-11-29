import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@cardarena/rules-engine': path.resolve(root, 'packages/rules-engine/src/index.ts'),
      '@cardarena/ai': path.resolve(root, 'packages/ai/src/index.ts'),
      '@cardarena/protocol': path.resolve(root, 'packages/protocol/src/index.ts'),
      '@cardarena/games/ids': path.resolve(root, 'packages/games/src/shared/game-ids.ts'),
      '@cardarena/games/shared': path.resolve(root, 'packages/games/src/shared/index.ts'),
      '@cardarena/games': path.resolve(root, 'packages/games/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/server/test/**/*.test.ts', 'apps/web/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: 'forks',
  },
});
