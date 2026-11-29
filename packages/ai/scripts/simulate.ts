/**
 * Measured AI simulation report. Run with: npm run sim
 *
 * Reports legality, completion rate, and head-to-head win shares. The numbers
 * printed here are what docs/testing.md records; nothing is estimated.
 */
import { playAiMatch } from '../test/harness.js';
import type { Difficulty } from '../src/index.js';

interface Matchup {
  readonly label: string;
  readonly difficulties: readonly [Difficulty, Difficulty, Difficulty, Difficulty];
  readonly matches: number;
}

const matchups: Matchup[] = [
  { label: 'easy   vs easy', difficulties: ['easy', 'easy', 'easy', 'easy'], matches: 100 },
  { label: 'medium vs medium', difficulties: ['medium', 'medium', 'medium', 'medium'], matches: 100 },
  { label: 'hard   vs hard', difficulties: ['hard', 'hard', 'hard', 'hard'], matches: 100 },
  { label: 'team MEDIUM vs team EASY', difficulties: ['medium', 'easy', 'medium', 'easy'], matches: 200 },
  { label: 'team HARD vs team MEDIUM', difficulties: ['hard', 'medium', 'hard', 'medium'], matches: 200 },
  { label: 'team HARD vs team EASY', difficulties: ['hard', 'easy', 'hard', 'easy'], matches: 200 },
  { label: 'mixed table (E/M/H/M)', difficulties: ['easy', 'medium', 'hard', 'medium'], matches: 100 },
];

function pct(n: number, d: number): string {
  return d === 0 ? '—' : `${((100 * n) / d).toFixed(1)}%`;
}

let totalIllegal = 0;
const started = Date.now();

console.log('CardArena Hokm AI simulation');
console.log('============================');

for (const matchup of matchups) {
  let completed = 0;
  let team0 = 0;
  let team1 = 0;
  let illegal = 0;
  let rounds = 0;
  let sweeps = 0;
  const t0 = Date.now();
  for (let seed = 1; seed <= matchup.matches; seed += 1) {
    const result = playAiMatch({
      seed: seed * 104729 + matchup.label.length * 37,
      difficulties: matchup.difficulties,
    });
    if (result.completed) completed += 1;
    illegal += result.illegalMoves;
    rounds += result.state.roundHistory.length;
    sweeps += result.state.roundHistory.filter((r) => r.sweep).length;
    if (result.state.result?.winnerTeam === 0) team0 += 1;
    else if (result.state.result?.winnerTeam === 1) team1 += 1;
  }
  totalIllegal += illegal;
  const ms = Date.now() - t0;
  console.log(
    [
      matchup.label.padEnd(28),
      `matches=${String(matchup.matches).padStart(4)}`,
      `complete=${pct(completed, matchup.matches).padStart(6)}`,
      `illegal=${illegal}`,
      `team0=${pct(team0, completed).padStart(6)}`,
      `team1=${pct(team1, completed).padStart(6)}`,
      `avgRounds=${(rounds / Math.max(completed, 1)).toFixed(2)}`,
      `sweeps=${sweeps}`,
      `${ms}ms`,
    ].join('  '),
  );
}

console.log('----------------------------');
console.log(`total illegal moves: ${totalIllegal}`);
console.log(`wall time: ${(Date.now() - started) / 1000}s`);
if (totalIllegal > 0) {
  console.error('FAIL: AI produced illegal moves');
  process.exitCode = 1;
}
