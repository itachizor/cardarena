#!/usr/bin/env node
/**
 * Production server bundler (`npm run build -w @cardarena/server`).
 *
 * Compiles `apps/server/src/index.ts` and workspace packages (`@cardarena/*`)
 * into a self-contained ESM bundle at `apps/server/dist/index.js` so the
 * production runtime image runs directly on `node` without `tsx` or TypeScript.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const entryPoint = path.join(repoRoot, 'apps', 'server', 'src', 'index.ts');
const outfile = path.join(repoRoot, 'apps', 'server', 'dist', 'index.js');

fs.mkdirSync(path.dirname(outfile), { recursive: true });

await build({
  entryPoints: [entryPoint],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  external: ['express', 'pg', 'ws', 'zod'],
  logLevel: 'info',
});
