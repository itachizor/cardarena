/**
 * CardArena 2.1 Browser QA & Screenshot Suite.
 *
 * Loads the live application in real Chromium, exercises all registered games
 * dynamically from `/api/games`, checks for console errors, page errors, failed
 * network requests, horizontal overflow, and card/seat clipping, and captures
 * deterministic screenshots into `screenshots/{desktop,mobile,responsive}/`.
 *
 * Usage: node scripts/browser-smoke.mjs [baseUrl]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:8090';
const rootDir = path.resolve('screenshots');
const desktopDir = path.join(rootDir, 'desktop');
const mobileDir = path.join(rootDir, 'mobile');
const responsiveDir = path.join(rootDir, 'responsive');

for (const dir of [desktopDir, mobileDir, responsiveDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

const browser = await chromium.launch();
const problems = [];

async function newPage(viewport, label) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'en-US' });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`[${label}] console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`[${label}] pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    if (!request.url().includes('favicon')) {
      problems.push(`[${label}] request failed: ${request.url()} ${request.failure()?.errorText ?? ''}`);
    }
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 501) {
      problems.push(`[${label}] HTTP ${response.status()}: ${response.url()}`);
    }
  });
  return { context, page };
}

async function settle(page, ms = 1100) {
  await page.waitForTimeout(ms);
  await page.evaluate(() => {
    document.querySelector('.toast-host')?.replaceChildren();
  });
}

async function checkOverflow(page, label) {
  const box = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (box.scrollWidth > box.innerWidth + 1) {
    problems.push(`[${label}] horizontal overflow ${JSON.stringify(box)}`);
  }
}

// ==================================================== 1. DESKTOP — ENGLISH
{
  const { context, page } = await newPage({ width: 1440, height: 900 }, 'desktop-en');

  // Seed deterministic local stats and favorites so Home & Profile look realistic.
  await page.goto(`${base}/#/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    localStorage.setItem(
      'cardarena.offline.stats.v1',
      JSON.stringify({
        matches: 14,
        wins: 9,
        byGame: {
          hokm: { matches: 5, wins: 4 },
          pasur: { matches: 3, wins: 2 },
          spades: { matches: 2, wins: 1 },
          solitaire: { matches: 2, wins: 1 },
          blackjack: { matches: 2, wins: 1 },
        },
      }),
    );
    localStorage.setItem('cardarena.favorites.v1', JSON.stringify(['hokm', 'pasur', 'spades', 'solitaire']));
    localStorage.setItem('cardarena.recent.v1', JSON.stringify(['hokm', 'pasur', 'blackjack']));
    localStorage.setItem(
      'cardarena.settings.v1',
      JSON.stringify({
        lang: 'en',
        difficulty: 'medium',
        sound: false,
        music: false,
        haptics: false,
        animationIntensity: 'minimal',
        motion: 'reduced',
        theme: 'classic',
        playerName: 'Aria Rostami',
      }),
    );
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="home-game-grid"]');
  await checkOverflow(page, 'desktop home-en');
  await page.screenshot({ path: path.join(desktopDir, 'home-en.png'), fullPage: false });

  // Game Collection screen — verify all registered games appear and filters work.
  const apiGamesInfo = await page.evaluate(async () => {
    const res = await fetch('/api/games');
    const data = await res.json();
    const games = data.games ?? [];
    return {
      total: games.length,
      online: games.filter((g) => g.online).length,
      games,
    };
  });
  await page.click('[data-testid="nav-collection"]');
  await page.waitForSelector('[data-testid="collection-grid"]');
  const tileCount = await page.locator('[data-testid="collection-grid"] .game-tile').count();
  if (tileCount !== apiGamesInfo.total) {
    problems.push(`[desktop-en] expected ${apiGamesInfo.total} games in collection, got ${tileCount}`);
  }
  for (const g of apiGamesInfo.games) {
    const tile = page.locator(`[data-testid="game-${g.id}"]`);
    if ((await tile.count()) !== 1) {
      problems.push(`[desktop-en] missing collection tile for ${g.id}`);
    } else {
      const text = await tile.innerText();
      if (!text.includes(g.name.en)) {
        problems.push(`[desktop-en] collection tile for ${g.id} missing English title "${g.name.en}"`);
      }
    }
  }
  await checkOverflow(page, 'desktop game-collection-en');
  await page.screenshot({ path: path.join(desktopDir, 'game-collection-en.png'), fullPage: false });

  // Verify query-string route `/#/online?game=pasur` resolves cleanly (no 404).
  await page.click('[data-testid="play-online-pasur"]');
  await page.waitForSelector('[data-testid="auth-form"]');

  // Register a deterministic QA user to capture authenticated Profile & Shop on desktop.
  const username = `salon_${Date.now().toString(36).slice(-5)}`;
  await page.click('[data-testid="auth-tab-register"]');
  await page.fill('[data-testid="auth-username"]', username);
  await page.fill('[data-testid="auth-display-name"]', 'Aria Rostami');
  await page.fill('[data-testid="auth-password"]', 'correct horse battery');
  await page.click('[data-testid="auth-submit"]');
  await page.waitForSelector('[data-testid="create-room"]', { timeout: 15000 });
  const selectedRoomGame = await page.locator('[data-testid="room-game-select"]').inputValue();
  if (selectedRoomGame !== 'pasur') {
    problems.push(`[desktop-en] expected room-game-select to preselect pasur from query, got ${selectedRoomGame}`);
  }
  const onlineOptionCount = await page.locator('[data-testid="room-game-select"] option').count();
  if (onlineOptionCount !== apiGamesInfo.online) {
    problems.push(`[desktop-en] expected ${apiGamesInfo.online} online options in lobby select, got ${onlineOptionCount}`);
  }

  // Desktop Hokm Gameplay
  await page.goto(`${base}/#/play/offline`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="offline-setup-form"]');
  await page.fill('[data-testid="offline-name"]', 'Aria Rostami');
  await page.click('[data-testid="difficulty-hard"]');
  await page.click('[data-testid="start-offline"]');
  await page.waitForSelector('[data-testid="game-screen"]');
  if ((await page.locator('[data-testid="trump-chooser"]').count()) > 0) {
    await page.click('[data-testid="choose-trump-hearts"]');
  }
  await page
    .waitForFunction(() => document.querySelectorAll('[data-testid="hand"] .card').length === 13, { timeout: 8000 })
    .catch(() => undefined);
  await settle(page, 1400);
  // Play one legal card if it is our turn so the trick area has cards on the felt.
  const legal = page.locator('[data-testid="hand"] .card[data-legal="true"]');
  if ((await legal.count()) > 0) {
    await legal.first().click();
    await legal.first().click();
    await settle(page, 700);
  }
  await checkOverflow(page, 'desktop hokm-gameplay-en');
  await page.screenshot({ path: path.join(desktopDir, 'hokm-gameplay-en.png'), fullPage: false });

  // Registry-driven browser gameplay verification across all registered games (all 40 games: Hokm above + all 39 multi-arena games).
  async function performOneBrowserAction(gid) {
    for (let attempt = 0; attempt < 35; attempt += 1) {
      const acted = await page.evaluate((gameId) => {
        function getScreenHtml() {
          return document.querySelector('[data-testid="game-screen"]')?.innerHTML ?? '';
        }
        function clickAndCheck(el, label) {
          const before = getScreenHtml();
          el.click();
          const after = getScreenHtml();
          return before !== after ? label : `${label}:unchanged`;
        }
        function doubleClickAndCheck(el, label) {
          const before = getScreenHtml();
          el.click();
          el.click();
          const after = getScreenHtml();
          return before !== after ? label : `${label}:unchanged`;
        }
        if (gameId === 'pasur') {
          const btn = document.querySelector(
            '[data-testid="pasur-capture-btn"], [data-testid="pasur-trail-btn"]',
          );
          if (btn instanceof HTMLElement) {
            return clickAndCheck(btn, 'pasur-play');
          }
          return null;
        }
        if (gameId === 'rummy') {
          const btn = document.querySelector(
            '[data-testid="rummy-draw-stock"], [data-testid="rummy-draw-discard"], [data-testid="rummy-discard-btn"]',
          );
          if (btn instanceof HTMLElement && !btn.hasAttribute('disabled')) {
            return clickAndCheck(btn, 'rummy-act');
          }
          return null;
        }
        if (gameId === 'spades') {
          const bidBtn = document.querySelector('[data-testid="spades-bid-bar"] button');
          if (bidBtn instanceof HTMLElement) {
            return clickAndCheck(bidBtn, 'spades-bid');
          }
          const legalCard = document.querySelector('[data-testid="player-hand"] .ca-card--legal');
          if (legalCard instanceof HTMLElement) {
            return doubleClickAndCheck(legalCard, 'spades-card');
          }
          return null;
        }
        if (gameId === 'hearts') {
          const autoPassBtn = document.querySelector('[data-testid="hearts-auto-pass"]:not([disabled])');
          if (autoPassBtn instanceof HTMLElement) {
            return clickAndCheck(autoPassBtn, 'hearts-pass');
          }
          const legalCard = document.querySelector('[data-testid="player-hand"] .ca-card--legal');
          if (legalCard instanceof HTMLElement) {
            return doubleClickAndCheck(legalCard, 'hearts-card');
          }
          return null;
        }
        if (gameId === 'crazy-eights') {
          const legalCard = document.querySelector('[data-testid="player-hand"] .ca-card--legal');
          if (legalCard instanceof HTMLElement) {
            const res = doubleClickAndCheck(legalCard, 'crazy-eights-card');
            const suitBtn = document.querySelector('[data-testid^="wild-suit-"]');
            if (suitBtn instanceof HTMLElement) suitBtn.click();
            return res;
          }
          const drawOrPass = document.querySelector(
            '[data-testid="crazy-draw-btn"]:not([disabled]), [data-testid="crazy-pass-btn"]:not([disabled])',
          );
          if (drawOrPass instanceof HTMLElement) {
            return clickAndCheck(drawOrPass, 'crazy-eights-draw');
          }
          return null;
        }
        if (gameId === 'go-fish') {
          const askBtn = document.querySelector(
            '[data-testid^="gofish-rank-"]:not([disabled]), .arena-controls button:not([disabled])',
          );
          if (askBtn instanceof HTMLElement) {
            return clickAndCheck(askBtn, 'go-fish-ask');
          }
          const legalCard = document.querySelector('[data-testid="player-hand"] .ca-card--legal');
          if (legalCard instanceof HTMLElement) {
            return doubleClickAndCheck(legalCard, 'go-fish-card');
          }
          return null;
        }
        if (gameId === 'sevens') {
          const legalCard = document.querySelector('[data-testid="player-hand"] .ca-card--legal');
          if (legalCard instanceof HTMLElement) {
            return doubleClickAndCheck(legalCard, 'sevens-card');
          }
          const passBtn = document.querySelector('[data-testid="sevens-pass-btn"]:not([disabled])');
          if (passBtn instanceof HTMLElement) {
            return clickAndCheck(passBtn, 'sevens-pass');
          }
          return null;
        }
        if (gameId === 'solitaire') {
          const stock = document.querySelector(
            '[data-testid="solitaire-stock"] button, [data-testid="solitaire-hint"]',
          );
          if (stock instanceof HTMLElement) {
            return clickAndCheck(stock, 'solitaire-act');
          }
          return null;
        }
        if (gameId === 'blackjack') {
          const btn = document.querySelector(
            '[data-testid="bj-stand"], [data-testid="bj-hit"], [data-testid="next-round-btn"]',
          );
          if (btn instanceof HTMLElement) {
            return clickAndCheck(btn, 'blackjack-act');
          }
          return null;
        }
        if (document.querySelector('[data-testid="match-over-overlay"]')) return 'already-finished';
        // Dedicated table controls.
        const customBtn = document.querySelector(
          [
            '[data-testid="gin-draw-stock"]:not([disabled])',
            '[data-testid="thirtyone-draw-stock"]:not([disabled])',
            '[data-testid^="golf-swap-discard-"]:not([disabled])',
            '[data-testid^="old-maid-slot-"]:not([disabled])',
            '[data-testid="baccarat-controls"] button:not([disabled]), [data-testid="red-dog-controls"] button:not([disabled])',
            '[data-testid="pyramid-draw-stock"]:not([disabled])',
            '[data-testid="tripeaks-draw-stock"]:not([disabled])',
            '[data-testid^="memory-slot-"]:not([disabled])',
            '[data-testid="patience-help-move"]:not([disabled])',
            '[data-testid="action-draw"]:not([disabled])',
            '[data-testid="maumau-draw-btn"]:not([disabled]), [data-testid="maumau-pass-btn"]:not([disabled])',
            '[data-testid="holdem-check"]:not([disabled])',
            '[data-testid="holdem-call"]:not([disabled])',
            '[data-testid="holdem-fold"]:not([disabled])',
            '[data-testid="holdem-all-in"]:not([disabled])',
            '[data-testid="bridge-pass"]:not([disabled])',
            '[data-testid^="bridge-bid-"]:not([disabled])',
            '[data-testid="canasta-draw-stock"]:not([disabled])',
            '[data-testid="canasta-discard-btn"]:not([disabled])',
            '[data-testid="rummy500-draw-stock"]:not([disabled])',
            '[data-testid="rummy500-discard-btn"]:not([disabled])',
            '[data-testid="slapjack-flip-btn"]:not([disabled])',
            '[data-testid="slapjack-slap-btn"]:not([disabled])',
            '[data-testid="snap-flip-btn"]:not([disabled])',
            '[data-testid="snap-btn"]:not([disabled])',
            '[data-testid="freecell-hint"]:not([disabled])',
            '[data-testid="spider-deal-row"]:not([disabled])',
            '[data-testid="spider-hint"]:not([disabled])',
            '[data-testid="uno-take-w4"]:not([disabled])',
            '[data-testid="uno-draw-btn"]:not([disabled])',
            '[data-testid="uno-pass-btn"]:not([disabled])',
          ].join(', '),
        );
        if (customBtn instanceof HTMLElement) {
          return clickAndCheck(customBtn, `${gameId}-custom-btn`);
        }
        if (gameId === 'red-dog') {
          const play = document.querySelector('.arena-board button.btn--primary:not([disabled])');
          if (play instanceof HTMLElement) return clickAndCheck(play, 'red-dog-action');
        }
        const customLegalCard = document.querySelector('[data-testid="player-hand"] .ca-card--legal');
        if (customLegalCard instanceof HTMLElement) {
          const res = doubleClickAndCheck(customLegalCard, `${gameId}-legal-card`);
          const unoWildSuit = document.querySelector('[data-testid^="uno-wild-suit-"]');
          if (unoWildSuit instanceof HTMLElement) unoWildSuit.click();
          return res;
        }
        // Universal Arena games (Games 11..40):
        const actionBtn = document.querySelector(
          '[data-testid="universal-action-bar"] button:not([disabled]), [data-testid="next-round-btn"], [data-testid^="exposed-card-"].ca-card--legal',
        );
        if (actionBtn instanceof HTMLElement) {
          return clickAndCheck(actionBtn, 'universal-action');
        }
        return null;
      }, gid);
      if (acted) return acted;
      await page.waitForTimeout(75);
    }
    return null;
  }

  let verifiedBrowserGamesCount = 1; // Hokm verified above
  for (const gameMeta of apiGamesInfo.games) {
    const gid = gameMeta.id;
    if (gid === 'hokm') continue;
    await page.goto(`${base}/#/games/${gid}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="game-setup-panel"]');
    const minCountBtn = page.locator(`[data-testid="player-count-${gameMeta.minPlayers}"]`);
    if ((await minCountBtn.count()) > 0) {
      await minCountBtn.click();
    }
    await page.waitForSelector('[data-testid="launch-game-btn"]');
    await page.click('[data-testid="launch-game-btn"]');
    await page.waitForSelector(`[data-testid="game-screen"][data-game-id="${gid}"]`);
    await page.waitForSelector('[data-testid="arena-hud"]');
    await page.waitForSelector('[data-testid="arena-status"]');

    // Verify opponent seats never leak card IDs into the DOM
    const leakedOpponentCards = await page
      .locator('[data-testid^="seat-"]:not([data-testid="seat-0"]) [data-card-id]')
      .count();
    if (leakedOpponentCards > 0) {
      problems.push(`[desktop-en] ${gid} leaked ${leakedOpponentCards} opponent card IDs in DOM`);
    }

    const actionTaken = await performOneBrowserAction(gid);
    if (!actionTaken) {
      problems.push(`[desktop-en] ${gid} did not expose a playable browser action within timeout`);
    } else if (actionTaken.endsWith(':unchanged')) {
      problems.push(`[desktop-en] ${gid} action (${actionTaken}) did not update rendered table state`);
    }
    await page.waitForTimeout(80);
    await checkOverflow(page, `desktop table ${gid}`);
    if (gid === 'spades') {
      await settle(page, 200);
      await page.screenshot({ path: path.join(desktopDir, 'spades-gameplay-en.png'), fullPage: false });
    }
    if (gid === 'blackjack') {
      await settle(page, 200);
      await page.screenshot({ path: path.join(desktopDir, 'blackjack-gameplay-en.png'), fullPage: false });
    }
    verifiedBrowserGamesCount += 1;
  }
  if (verifiedBrowserGamesCount !== apiGamesInfo.total) {
    problems.push(
      `[desktop-en] expected browser gameplay verification for ${apiGamesInfo.total} games, got ${verifiedBrowserGamesCount}`,
    );
  }

  // Desktop Shop & Cosmetic Inventory
  await page.goto(`${base}/#/shop`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="shop-grid"] [data-testid^="shop-item-"]', { timeout: 10000 });
  const claim = page.locator('[data-testid^="claim-"]').first();
  if ((await claim.count()) > 0) {
    await claim.click();
    await page.waitForTimeout(500);
  }
  await settle(page, 100);
  await checkOverflow(page, 'desktop shop-en');
  await page.screenshot({ path: path.join(desktopDir, 'shop-en.png'), fullPage: false });

  // Desktop Profile + Sign-Out verification
  await page.goto(`${base}/#/profile`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="sign-out"]', { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector('.skeleton'), { timeout: 10000 }).catch(() => undefined);
  await settle(page, 100);
  await checkOverflow(page, 'desktop profile-en');
  await page.screenshot({ path: path.join(desktopDir, 'profile-en.png'), fullPage: false });

  // Click Sign Out on Profile and verify clean session revocation and navigation to Home
  await page.click('[data-testid="sign-out"]');
  await page.waitForSelector('[data-testid="home-game-grid"]', { timeout: 5000 });
  await page.waitForSelector('[data-testid="nav-signin"]', { timeout: 5000 });
  const postLogoutSession = await page.evaluate(() => localStorage.getItem('cardarena.session.v1'));
  if (postLogoutSession !== null) {
    problems.push(`[desktop-en] expected session to be cleared after sign-out, got ${postLogoutSession}`);
  }

  await context.close();
}

// =============================================== 2. RESPONSIVE — ENGLISH
{
  // Tablet (820x1180)
  const { context: tabCtx, page: tabPage } = await newPage({ width: 820, height: 1180 }, 'tablet-en');
  await tabPage.goto(`${base}/#/`, { waitUntil: 'networkidle' });
  await tabPage.waitForSelector('[data-testid="home-game-grid"]');
  await checkOverflow(tabPage, 'tablet home-tablet-en');
  await tabPage.screenshot({ path: path.join(responsiveDir, 'home-tablet-en.png'), fullPage: false });
  await tabCtx.close();

  // Mobile English (390x844)
  const { context: mobEnCtx, page: mobEnPage } = await newPage({ width: 390, height: 844 }, 'mobile-en');
  await mobEnPage.goto(`${base}/#/`, { waitUntil: 'networkidle' });
  await mobEnPage.waitForSelector('[data-testid="home-game-grid"]');
  await checkOverflow(mobEnPage, 'mobile home-mobile-en');
  await mobEnPage.screenshot({ path: path.join(responsiveDir, 'home-mobile-en.png'), fullPage: false });
  await mobEnCtx.close();

  // Full 6-viewport responsive matrix (360x800, 390x844, 768x1024, 1024x768, 1366x768, 1920x1080)
  const matrixViewports = [
    { width: 360, height: 800, label: '360x800' },
    { width: 390, height: 844, label: '390x844' },
    { width: 768, height: 1024, label: '768x1024' },
    { width: 1024, height: 768, label: '1024x768' },
    { width: 1366, height: 768, label: '1366x768' },
    { width: 1920, height: 1080, label: '1920x1080' },
  ];
  for (const vp of matrixViewports) {
    const { context: vpCtx, page: vpPage } = await newPage({ width: vp.width, height: vp.height }, `matrix-${vp.label}`);
    await vpPage.goto(`${base}/#/`, { waitUntil: 'networkidle' });
    await vpPage.waitForSelector('[data-testid="home-game-grid"]');
    await checkOverflow(vpPage, `matrix-${vp.label} home`);
    await vpPage.goto(`${base}/#/games/solitaire`, { waitUntil: 'networkidle' });
    await vpPage.waitForSelector('[data-testid="launch-game-btn"]');
    await vpPage.click('[data-testid="launch-game-btn"]');
    await vpPage.waitForSelector('[data-testid="game-screen"][data-game-id="solitaire"]');
    await checkOverflow(vpPage, `matrix-${vp.label} solitaire`);
    await vpCtx.close();
  }
}

// =================================================== 3. MOBILE — PERSIAN
{
  const { context, page } = await newPage({ width: 390, height: 844 }, 'mobile-fa');
  await page.goto(`${base}/#/settings`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="lang-fa"]');
  await page.click('[data-testid="lang-fa"]');
  await page.click('[data-testid="motion-reduced"]');
  await page.waitForTimeout(300);
  const dir = await page.getAttribute('html', 'dir');
  if (dir !== 'rtl') problems.push(`[mobile-fa] expected dir=rtl after switching to Persian, got ${dir}`);
  await checkOverflow(page, 'mobile settings-fa');
  await page.screenshot({ path: path.join(mobileDir, 'settings-fa.png'), fullPage: false });

  // Mobile Persian Home
  await page.goto(`${base}/#/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="home-game-grid"]');
  await checkOverflow(page, 'mobile home-fa');
  await page.screenshot({ path: path.join(mobileDir, 'home-fa.png'), fullPage: false });

  // Mobile Persian Game Collection
  await page.goto(`${base}/#/collection`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="collection-grid"]');
  await checkOverflow(page, 'mobile game-collection-fa');
  await page.screenshot({ path: path.join(mobileDir, 'game-collection-fa.png'), fullPage: false });

  // Mobile Persian Hokm Gameplay
  await page.goto(`${base}/#/play/offline`, { waitUntil: 'networkidle' });
  await page.fill('[data-testid="offline-name"]', 'آریا رستمی');
  await page.click('[data-testid="start-offline"]');
  await page.waitForSelector('[data-testid="game-screen"]');
  if ((await page.locator('[data-testid="trump-chooser"]').count()) > 0) {
    await page.click('[data-testid="choose-trump-spades"]');
  }
  await page
    .waitForFunction(() => document.querySelectorAll('[data-testid="hand"] .card').length === 13, { timeout: 8000 })
    .catch(() => undefined);
  await settle(page, 1200);
  const handBox = await page.locator('[data-testid="hand"]').boundingBox();
  const viewport = page.viewportSize();
  if (handBox && viewport && handBox.y + handBox.height > viewport.height + 1) {
    problems.push(`[mobile-fa] hand clipped: ${handBox.y + handBox.height} > ${viewport.height}`);
  }
  await checkOverflow(page, 'mobile hokm-gameplay-fa');
  await page.screenshot({ path: path.join(mobileDir, 'hokm-gameplay-fa.png'), fullPage: false });

  // Mobile Persian Pasur Gameplay
  await page.goto(`${base}/#/games/pasur`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="launch-game-btn"]');
  if ((await page.locator('[data-testid="player-count-2"]').count()) > 0) {
    await page.click('[data-testid="player-count-2"]');
  }
  await page.click('[data-testid="launch-game-btn"]');
  await page.waitForSelector('[data-testid="game-screen"][data-game-id="pasur"]');
  await page
    .waitForSelector('[data-testid="pasur-trail-btn"], [data-testid="pasur-capture-btn"]', { timeout: 3000 })
    .catch(() => undefined);
  await settle(page, 250);
  await checkOverflow(page, 'mobile pasur-gameplay-fa');
  await page.screenshot({ path: path.join(mobileDir, 'pasur-gameplay-fa.png'), fullPage: false });

  // Mobile Persian Solitaire Gameplay
  await page.goto(`${base}/#/games/solitaire`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="launch-game-btn"]');
  await page.click('[data-testid="launch-game-btn"]');
  await page.waitForSelector('[data-testid="game-screen"][data-game-id="solitaire"]');
  const stockBtn = page.locator('.sol-stock-waste .ca-card--back').first();
  if ((await stockBtn.count()) > 0) {
    await stockBtn.click();
  }
  await settle(page, 250);
  await checkOverflow(page, 'mobile solitaire-fa');
  await page.screenshot({ path: path.join(mobileDir, 'solitaire-fa.png'), fullPage: false });

  // Mobile Persian Match Result (complete a real 5-deal Blackjack match in Persian RTL)
  await page.goto(`${base}/#/games/blackjack`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="launch-game-btn"]');
  if ((await page.locator('[data-testid="player-count-1"]').count()) > 0) {
    await page.click('[data-testid="player-count-1"]');
  }
  await page.click('[data-testid="launch-game-btn"]');
  await page.waitForSelector('[data-testid="game-screen"][data-game-id="blackjack"]');
  for (let step = 0; step < 50; step += 1) {
    if ((await page.locator('[data-testid="match-over-overlay"]').count()) > 0) break;
    if ((await page.locator('[data-testid="next-round-btn"]').count()) > 0) {
      await page.click('[data-testid="next-round-btn"]');
      await page.waitForTimeout(150);
      continue;
    }
    if ((await page.locator('[data-testid="bj-stand"]').count()) > 0) {
      await page.click('[data-testid="bj-stand"]');
      await page.waitForTimeout(150);
      continue;
    }
    await page.waitForTimeout(150);
  }
  await page.waitForSelector('[data-testid="match-over-overlay"]', { timeout: 8000 });
  await checkOverflow(page, 'mobile match-result-fa');
  await page.screenshot({ path: path.join(mobileDir, 'match-result-fa.png'), fullPage: false });

  await page.evaluate(() => localStorage.removeItem('cardarena.settings.v1'));
  await context.close();
}

await browser.close();

if (problems.length > 0) {
  console.error('BROWSER QA PROBLEMS:');
  for (const problem of problems) console.error(` - ${problem}`);
  process.exitCode = 1;
} else {
  console.log('Browser QA: all registered games (launch + live gameplay action + DOM privacy), profile sign-out flow, and responsive English/Persian screens verified with 0 errors.');
}
console.log(`Screenshots written to ${rootDir}`);
