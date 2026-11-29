#!/usr/bin/env node
/**
 * Release Archive & Packaging Hygiene Verifier (`npm run package:check`).
 *
 * Ensures that:
 *  1. `.gitignore` and `.dockerignore` exclude local Docker Buildx metadata
 *     (`.docker`, `.token_seed*`), sudo markers (`.sudo_as_admin_successful`),
 *     local databases and private backups (`data/`, especially `data/backups/`,
 *     `*.sqlite*`, `*.db`), and secrets (`.env`, `*.pem`, `*.key`).
 *  2. No tracked files in Git (`git ls-files`) match forbidden patterns.
 *  3. Neither the repository root nor its parent workspace directory contains
 *     stray `.docker/`, `.token_seed*`, or `.sudo_as_admin_successful` artifacts.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const parentDir = path.resolve(repoRoot, '..');

const FORBIDDEN_PATTERNS = [
  /(^|\/)data\/backups(\/|$)/,
  /(^|\/)\.docker(\/|$)/,
  /(^|\/)\.token_seed/,
  /(^|\/)\.sudo_as_admin_successful$/,
  /(^|\/)\.env(\..+)?$/,
  /\.(sqlite|sqlite-wal|sqlite-shm|db|pem|key)$/i,
];

export function verifyPackagingHygiene() {
  const problems = [];

  // 1. Check .gitignore and .dockerignore rules
  for (const ignoreFile of ['.gitignore', '.dockerignore']) {
    const fullPath = path.join(repoRoot, ignoreFile);
    if (!fs.existsSync(fullPath)) {
      problems.push(`Missing ${ignoreFile}`);
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const token of ['.docker', '.token_seed', '.sudo_as_admin_successful', '.env', 'data/backups']) {
      if (!content.includes(token)) {
        problems.push(`${ignoreFile} is missing exclusion for ${token}`);
      }
    }
  }

  // 2. Check tracked files via git ls-files
  const tracked = execSync('git ls-files', { cwd: repoRoot, encoding: 'utf8' })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const file of tracked) {
    if (file === '.env.example') continue;
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.test(file)) {
        problems.push(`Tracked file violates packaging hygiene: ${file}`);
      }
    }
  }

  // 3. Check repo root and parent workspace directory for stray metadata
  for (const dir of [repoRoot, parentDir]) {
    for (const forbiddenName of ['.docker', '.token_seed', '.token_seed.lock', '.sudo_as_admin_successful']) {
      const candidate = path.join(dir, forbiddenName);
      if (fs.existsSync(candidate)) {
        problems.push(`Stray local artifact present at ${candidate}`);
      }
    }
  }

  return { ok: problems.length === 0, problems, trackedCount: tracked.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = verifyPackagingHygiene();
  if (!result.ok) {
    console.error('Packaging hygiene check FAILED:');
    for (const p of result.problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`Packaging hygiene verified (${result.trackedCount} tracked files, 0 forbidden artifacts).`);
}
