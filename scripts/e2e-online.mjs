/**
 * End-to-end browser test: four independent browser contexts.
 *
 * Each player registers through the real UI, one creates a private room, the
 * others join with the code, everyone readies, the host starts, and the four
 * clients play a complete match only through visible UI controls. Any console
 * error, page error or failed request in any context fails the run.
 *
 * Requires a running API server and web dev server:
 *   node scripts/e2e-online.mjs http://127.0.0.1:5173
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:8090';
const outDir = path.resolve('screenshots/desktop');
fs.mkdirSync(outDir, { recursive: true });

const problems = [];
const stamp = Date.now().toString(36).slice(-4);

const browser = await chromium.launch();

async function makePlayer(name, index) {
  const context = await browser.newContext({
    viewport: index % 2 === 0 ? { width: 1280, height: 800 } : { width: 420, height: 880 },
    locale: 'en-US',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`[${name}] console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`[${name}] pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    if (!request.url().includes('favicon')) {
      problems.push(`[${name}] request failed: ${request.url()} ${request.failure()?.errorText ?? ''}`);
    }
  });
  page.on('response', (response) => {
    const status = response.status();
    // 501 is the documented "not configured" answer for payments/matchmaking.
    if (status >= 400 && status !== 501) {
      problems.push(`[${name}] HTTP ${status}: ${response.url()}`);
    }
  });
  return { name, context, page };
}

async function register(player) {
  const username = `e2e${stamp}${player.name.toLowerCase()}`.slice(0, 20);
  await player.page.goto(`${base}/#/online`, { waitUntil: 'domcontentloaded' });
  await player.page.waitForSelector('[data-testid="auth-form"]');
  await player.page.click('[data-testid="auth-tab-register"]');
  await player.page.fill('[data-testid="auth-username"]', username);
  await player.page.fill('[data-testid="auth-display-name"]', `E2E ${player.name}`);
  await player.page.fill('[data-testid="auth-password"]', 'correct horse battery');
  await player.page.click('[data-testid="auth-submit"]');
  try {
    await player.page.waitForSelector('[data-testid="create-room"]', { timeout: 15000 });
  } catch {
    const error = await player.page.textContent('[data-testid="auth-error"]').catch(() => '');
    throw new Error(`registration failed for ${username}: ${(error ?? '').trim() || 'no error text'}`);
  }
  player.username = username;
}

async function waitForTable(page, timeout = 20000) {
  await page.waitForSelector('[data-testid="game-screen"]', { timeout });
  await page.waitForFunction(
    () => {
      const hint = document.querySelector('[data-testid="turn-hint"]');
      return hint !== null;
    },
    { timeout },
  );
}

const players = [];
for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta']) {
  players.push(await makePlayer(name, players.length));
}

console.log('Registering four players through the UI…');
for (const player of players) await register(player);

console.log('Creating a private room…');
await players[0].page.click('[data-testid="create-room"]');
await players[0].page.waitForSelector('[data-testid="copy-code"]');
const code = await players[0].page.textContent('.room-code span');
if (!code || !/^[A-Z0-9]{6}$/.test(code.trim())) {
  problems.push(`Room code not rendered correctly: ${JSON.stringify(code)}`);
}
const roomCode = (code ?? '').trim();
console.log(`Room code: ${roomCode}`);

for (const player of players.slice(1)) {
  await player.page.fill('[data-testid="join-code-input"]', roomCode);
  await player.page.click('[data-testid="join-room-submit"]');
  await player.page.waitForSelector('[data-testid="ready-toggle"]', { timeout: 15000 });
}

// Every player sees four occupied seats.
for (const player of players) {
  await player.page.waitForFunction(
    () => document.querySelectorAll('[data-testid^="room-seat-"]').length === 4,
    { timeout: 15000 },
  );
}
await players[0].page.evaluate(() => document.querySelector('.toast-host')?.replaceChildren());
await players[0].page.screenshot({ path: path.join(outDir, 'private-room-en.png') });

console.log('Readying up…');
for (const player of players) {
  await player.page.click('[data-testid="ready-toggle"]');
  await player.page.waitForTimeout(150);
}

await players[0].page.waitForFunction(
  () => {
    const button = document.querySelector('[data-testid="start-match"]');
    return button !== null && !button.disabled;
  },
  { timeout: 15000 },
);
console.log('Starting the match…');
await players[0].page.click('[data-testid="start-match"]');
for (const player of players) await waitForTable(player.page);
await players[0].page.waitForTimeout(800);

/** Read the local seat's own hand ids plus whose turn it is from the DOM. */
async function localState(page) {
  return page.evaluate(() => {
    const screen = document.querySelector('[data-testid="game-screen"]');
    const hand = [...document.querySelectorAll('[data-testid="hand"] .card')].map((card) => card.getAttribute('data-card-id'));
    const legal = [...document.querySelectorAll('[data-testid="hand"] .card[data-legal="true"]')].map((card) =>
      card.getAttribute('data-card-id'),
    );
    const overlay = document.querySelector('[data-testid="match-overlay"]') !== null;
    const trumpChooser = document.querySelector('[data-testid="trump-chooser"]') !== null;
    const nextRound = document.querySelector('[data-testid="round-overlay"]') !== null;
    return {
      phase: screen?.getAttribute('data-phase'),
      yourSeat: Number(screen?.getAttribute('data-you')),
      hand,
      legal,
      overlay,
      trumpChooser,
      nextRound,
    };
  });
}

console.log('Playing the match through the UI…');
let actions = 0;
let rounds = 0;
let capturedOnlineMatch = false;
const deadline = Date.now() + 420_000;

for (;;) {
  if (Date.now() > deadline) {
    problems.push('match did not finish within 420s');
    break;
  }
  const states = await Promise.all(players.map((player) => localState(player.page)));
  if (states.some((state) => state.overlay)) break;
  if (states.some((state) => state.nextRound)) {
    // Any seated player may deal the next round; the host clicks first.
    rounds += 1;
    const clicker = players[0];
    const nextButton = await clicker.page.$('[data-testid="next-round"]');
    if (nextButton) {
      await nextButton.click();
      await clicker.page.waitForTimeout(250);
    }
    continue;
  }
  if (states.some((state) => state.trumpChooser)) {
    const chooserIndex = states.findIndex((state) => state.trumpChooser);
    const suits = ['spades', 'hearts', 'diamonds', 'clubs'];
    const suit = suits[states[chooserIndex].yourSeat % 4];
    await players[chooserIndex].page.click(`[data-testid="choose-trump-${suit}"]`);
    await players[chooserIndex].page.waitForTimeout(250);
    actions += 1;
    continue;
  }
  const actor = states.findIndex((state) => state.legal.length > 0);
  if (actor >= 0) {
    const cardId = states[actor].legal[0];
    const page = players[actor].page;
    // Cards overlap on narrow tables; a real player taps the visible left strip.
    // Two taps: select, then confirm.
    const selector = `[data-testid="hand-card-${cardId}"] .card`;
    await page.locator(selector).click({ position: { x: 9, y: 40 } });
    await page.locator(selector).click({ position: { x: 9, y: 40 } });
    actions += 1;
    if (!capturedOnlineMatch && actions >= 3) {
      capturedOnlineMatch = true;
      await players[0].page.evaluate(() => document.querySelector('.toast-host')?.replaceChildren());
      await players[0].page.screenshot({ path: path.join(outDir, 'online-match-en.png') });
    }
    continue;
  }
  await players[0].page.waitForTimeout(60);
}

const finals = await Promise.all(players.map((player) => localState(player.page)));
const finished = finals.every((state) => state.overlay);
if (!finished) problems.push(`match did not reach the result screen: ${JSON.stringify(finals.map((s) => s.phase))}`);

const results = await Promise.all(
  players.map((player) => player.page.textContent('[data-testid="match-overlay"]').catch(() => null)),
);
if (results.some((text) => !text || text.trim().length < 5)) {
  problems.push('result screen missing text');
}

// Verify the result is persisted and visible in match history through the API.
const historyCheck = await players[0].page.evaluate(async () => {
  const raw = localStorage.getItem('cardarena.session.v1');
  const token = raw ? JSON.parse(raw).token : null;
  if (!token) return { ok: false, reason: 'no token' };
  const response = await fetch('/api/matches?limit=5', { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json();
  return { ok: response.ok, count: body.matches?.length ?? 0, first: body.matches?.[0] ?? null };
});
if (!historyCheck.ok || historyCheck.count < 1) {
  problems.push(`match history not persisted: ${JSON.stringify(historyCheck)}`);
} else {
  console.log(
    `Persisted match: score ${historyCheck.first.scores.join('-')}, winnerTeam=${historyCheck.first.winnerTeam}, rounds=${historyCheck.first.rounds}`,
  );
}

console.log(`UI actions: ${actions}, round transitions: ${rounds}`);
for (const player of players) await player.context.close();
await browser.close();

if (problems.length > 0) {
  console.error('E2E PROBLEMS:');
  for (const problem of problems) console.error(` - ${problem}`);
  process.exitCode = 1;
} else {
  console.log('E2E online: four independent browser clients completed a real match with no console/network errors.');
}
