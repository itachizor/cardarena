# CardArena — Historical UI/UX Redesign, Bug Fixes & Stability Report

Date: 2026-10-22 · Version: `2.0.1` · Runtime: Node.js `v20.20.2`, TypeScript `5.7`, Vitest `2.1.9`, Playwright Chromium `156.0.8078.4`

> **Historical snapshot only:** The PASS/verified results below describe UI, browser, and test runs recorded on 2026-10-22; they are not current verification. Current workspace results and outstanding browser/database checks are documented in [`release-readiness-audit.md`](release-readiness-audit.md).

---

## 1. Executive Summary

This report documents the comprehensive **UI/UX Redesign, Bug-Fix Pass, and Responsive/RTL Stabilization** completed across the **CardArena** 10-game platform (`Hokm`, `Pasur`, `Rummy`, `Spades`, `Hearts`, `Crazy Eights`, `Go Fish`, `Sevens`, `Solitaire Klondike`, and `Blackjack`).

### Key Accomplishments
1. **Unified Tabletop Design System (`tokens.css`, `base.css`, `dom.ts`, `shell.ts`, `screens.css`):**
   - Standardized color, surface, walnut-rail, gold-trim, warm-ivory card, shadow, spacing, and typography tokens across both the Hokm engine styles and the 9 multi-game arena styles.
   - Added `'mute'`, `'search'`, and `'grid'` SVG icons, tagged directional icons (`back`, `arrow`, `leave`) with `.icon--dir` for automatic `scaleX(-1)` horizontal mirroring in Persian RTL (`:root[dir='rtl']`), and expanded the mobile bottom tab bar to 5 tabs (`Home`, `Games`, `Online`, `Shop`, `Settings`).
2. **Main Lobby & Game Collection Redesign (`game-tile.ts`, `home.ts`, `collection.ts`, `game-details.ts`):**
   - Created `GAME_BANNER_SVG` with bespoke inline SVG tabletop artwork for all 10 games (zero external network requests).
   - Added real-time inline search (`[data-testid="home-search-input"]`, `[data-testid="collection-search-input"]`), category filter pills (`all`, `favorites`, `online`, `teams`, `solo`), empty-state clear buttons (`[data-testid="home-clear-search"]`, `[data-testid="collection-clear-search"]`), and a localStorage-backed **Continue / Recently Played** strip without any fake player counts or fabricated popularity metrics.
3. **Premium Playing Cards & Game Table Polish (`card.ts`, `table-view.ts`, `game-tables.ts`, `table.css`):**
   - Redesigned both card components (`.card` and `.ca-card`) with warm ivory gradients (`#fcf9f0` → `#efe5ce`), gold inner frames and royal crowns (`♔`/`♕`/`♗`) on court cards (`J`/`Q`/`K`), drop-shadowed center pips on Aces, ornate crosshatch SVG card backs (`CARD_BACK_SVG`), localized Persian `aria-label` descriptions, and `aria-hidden="true"` on decorative corner/center pips so screen readers never double-announce cards.
   - Upgraded multi-game table boards (`.arena-board`) with walnut borders, inner dashed gold trim lines, opponent hand-count badges (`.arena-seat__count`), live sound/mute icon and `aria-pressed` synchronization (`[data-testid="toggle-sound"]`), and stacked face-down cards (`.sol-col__backs`) in Solitaire Klondike.
4. **Functional Bug Fixes, Persian Numeral Localization & Responsive Layout Fixes:**
   - Replaced the blocking `window.confirm()` in `settings.ts` (`[data-testid="reset-settings"]`) with the accessible, focus-trapped `confirmModal()`.
   - Eliminated hardcoded English digits in Persian mode by routing all player counts, target scores, match counts, wins, ranks, win rates, steps, and table HUD counters through `n(...)` across `home.ts`, `collection.ts`, `game-tile.ts`, `game-details.ts`, `offline-setup.ts`, `lobby.ts`, `room.ts`, `onboarding.ts`, `history.ts`, `leaderboard.ts`, and `game-tables.ts`.
   - Fixed mobile hero felt overflow onto eyebrow text (`screens.css`), mobile court-card corner clipping on 76px cards (`table.css`), mobile Solitaire tableau card width shrinkage (`table.css`), and RTL seat nameplate padding (`table.css`).

---

## 2. Scope & Constraint Compliance

1. **Account System Untouched (Strict Scope Restriction):**
   - Verified via `git diff HEAD -- apps/server/src/auth.ts apps/web/src/screens/auth.ts apps/web/src/core/session.ts apps/web/src/screens/profile.ts` (`0` lines changed).
   - Registration, login, logout, session management, auth middleware, password hashing, account APIs, and account schemas were not modified.
2. **Monetization Excluded (Strict Scope Restriction):**
   - No payment providers, real-money checkout flows, subscriptions, ads, paid matchmaking, or monetization analytics were added or worked on.
3. **User Data & Existing Functionality Preserved:**
   - `data/cardarena.sqlite` was not deleted, reset, or overwritten (`git status` confirms `data/cardarena.sqlite` is unmodified).
   - All 10 games, AI difficulty levels, private online rooms, friends, leaderboards, match history, and settings remain intact and verified.

---

## 3. Complete Ledger of UI/UX Issues & Functional Bugs Fixed

| ID | Area | Issue / Defect Discovered | Root Cause | Exact Fix Implemented |
| --- | --- | --- | --- | --- |
| **UI-01** | Design Tokens (`tokens.css`, `table.css`, `screens.css`) | Multi-game stylesheets referenced undefined CSS custom properties (`--text-primary`, `--text-muted`, `--radius-md`, `--radius-lg`, `--gold-500`, `--surface-card`), causing silent fallback to browser defaults on `.arena-pool`, `.arena-hud`, `.arena-seat__sub`, and `.game-details`. | Token aliases were not bridged in `tokens.css` when the 9 multi-game views were introduced. | Bridged all token aliases in `apps/web/src/styles/tokens.css` and unified the emerald felt, walnut border, warm ivory, and brushed gold palette. |
| **UI-02** | Settings Reset (`apps/web/src/screens/settings.ts`) | Clicking **Reset defaults** (`[data-testid="reset-settings"]`) invoked the native browser `window.confirm()`, breaking the custom modal design language, focus trapping, and headless browser consistency. | `settings.ts` had not been migrated to `confirmModal()` from `core/modal.ts`. | Replaced `window.confirm()` with `await confirmModal({...})` using `danger: true` and localized English/Persian labels. |
| **UI-03** | Sound Toggle State (`table-view.ts`, `game-tables.ts`, `dom.ts`) | Clicking `[data-testid="toggle-sound"]` during Hokm or multi-game matches toggled `settings.get().sound` in storage and showed a toast, but the button icon stayed `'sound'` and had no `aria-pressed` state. | Missing `'mute'` icon in `dom.ts` and missing button DOM refresh in the click handlers. | Added `'mute'` SVG icon to `dom.ts` and updated `[data-testid="toggle-sound"]` in both `table-view.ts` and `game-tables.ts` to swap between `icon('sound')` and `icon('mute')` and update `aria-pressed` and `aria-label` immediately. |
| **UI-04** | Card Accessibility (`card.ts`, `game-tables.ts`) | Interactive cards in `.ca-card` lacked `aria-label` attributes, and decorative corner/center rank/suit nodes in `.card` and `.ca-card` were exposed to assistive technologies, causing screen readers to announce raw symbols three times per card. | Missing `aria-label` on `renderCardFace` in `game-tables.ts` and missing `aria-hidden="true"` on internal visual children. | Added localized English & Persian `aria-label` (e.g., `King of Spades` / `شاه پیک`) on both `renderCard` and `renderCardFace`, and marked `.card__corner`, `.card__center`, `.ca-card__corner`, and `.ca-card__pip` with `aria-hidden="true"`. |
| **UI-05** | Playing Card Visual Hierarchy (`card.ts`, `game-tables.ts`, `table.css`) | Face cards (`J`, `Q`, `K`) and Aces looked identical to number cards (`2`–`10`), and `.ca-card--back` used a plain CSS repeating stripe instead of an ornate card back. | No court/ace modifiers or SVG back pattern in `game-tables.ts`. | Added `.card--court`/`.ca-card--court` inner gold frames and royal crown glyphs (`♔`/`♕`/`♗`), `.card--ace`/`.ca-card--ace` center pip elevation, and ornate crosshatch `CARD_BACK_SVG` on face-down cards. |
| **UI-06** | Mobile Court Card Corner Clipping (`table.css`) | On mobile (`390×844`), 76px-tall `.ca-card` cards with court crowns (`♔`/`♕`/`♗`) pushed the rotated bottom-right corner index outside the bottom border of the card. | `.ca-card` used `justify-content: space-between` with `.ca-card__pip` (`1.35rem` + crown) in normal flex flow, exceeding `76px` total content height. | Positioned `.ca-card__pip` absolutely (`position: absolute; inset: 0; pointer-events: none`) inside `.ca-card` so top-left and bottom-right corner indices always remain pinned to the card corners without vertical overflow. |
| **UI-07** | Solitaire Klondike Tableau & Hidden Cards (`game-tables.ts`, `table.css`) | (1) Hidden tableau cards were only shown as a plain text badge (`3 down`) with no visual card-back stack. (2) After making `.ca-card__pip` absolute, `<button class="ca-card">` inside `.sol-col__stack` shrank to ~20px width on mobile because `.sol-col` and `.sol-col__stack` used `align-items: center`. | Flex column containers with `align-items: center` shrink-wrapped buttons whose center pip was out-of-flow. | Added `.sol-col__backs` with up to 3 stacked `.sol-col__back-slice` strips above `.sol-col__hidden`, and set `.sol-col` and `.sol-col__stack` to `align-items: stretch; width: 100%` so mobile tableau cards fill their `46px` columns uniformly. |
| **UI-08** | Mobile Hero Felt Overlap (`screens.css`) | On mobile viewports (`<= 640px`), `.hero__felt` (`aspect-ratio: 1.55`) overflowed `.hero__art` (`min-height: 220px`) by ~10px, overlapping the eyebrow label (`پلتفرم ده بازی ورق`) right below it. | `.hero__art` height was smaller than the aspect-ratio height of `.hero__felt` at 360–390px viewport widths. | Constrained `.hero__felt` (`max-inline-size: 320px; aspect-ratio: 1.38`) and `.hero__art` (`min-block-size: 228px`) at `<= 640px` so the decorative felt oval stays cleanly inside its container. |
| **UI-09** | Lobby Discovery, Search & Artwork (`home.ts`, `collection.ts`, `game-tile.ts`, `game-details.ts`) | Game tiles used a small text monogram instead of game artwork, the Home lobby had no search input or empty-state reset button, and `game-details.ts` had no visual banner. | Game tiles only rendered a `44×44` text badge (`HK`, `PS`, etc.) and `home.ts` only had 5 filter pills. | Created `GAME_BANNER_SVG` with bespoke inline SVG illustrations for all 10 games, added inline search (`[data-testid="home-search-input"]`, `[data-testid="collection-search-input"]`) and empty-state reset buttons (`[data-testid="home-clear-search"]`, `[data-testid="collection-clear-search"]`), and added the SVG banner to `game-details.ts`. |
| **UI-10** | Persian RTL Numerals & Directional Icons (`dom.ts`, `base.css`, `table.css`, 11 screens) | Directional icons (`back`, `arrow`, `leave`) pointed the wrong way in RTL, `.seat--left`/`.seat--right` used physical `padding: 6px 22px 6px 6px` (causing the card count pill in RTL to overlap the player name), and multiple screens displayed Latin digits (`2–4 نفر`, `1/4`, `Step 1/4`) in Persian mode. | Physical padding properties and unformatted template literals (`${def.minPlayers}–${def.maxPlayers}`). | Tagged directional icons with `.icon--dir` (`:root[dir='rtl'] .icon--dir svg { transform: scaleX(-1); }`), converted `.seat__plate` to logical `padding-inline-start`/`padding-inline-end`, and localized all numbers via `n(...)` across 11 screen modules and `game-tables.ts`. |

---

## 4. Design System & Component Standardization (Stage B)

- **`apps/web/src/styles/tokens.css`:**
  - Defined rich emerald felt gradients (`--felt-950` `#04110e` through `--felt-600` `#1c6357`), walnut rail tones (`--wood-900` `#1c1008` through `--wood-600` `#6b4423`), warm ivory card faces (`--ivory` `#fcf9f0`, `--ivory-2` `#f3ebd9`, `--ivory-3` `#e5d9be`), and brushed gold accents (`--gold-200` through `--gold-600`).
  - Bridged legacy/multi-game variables (`--text-primary`, `--text-secondary`, `--text-muted`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--surface-card`) so every component shares a single source of truth.
- **`apps/web/src/core/dom.ts` & `apps/web/src/styles/base.css`:**
  - Added `'mute'`, `'search'`, and `'grid'` inline SVG icons.
  - Automatically applied `.icon--dir` to `'back'`, `'arrow'`, and `'leave'` icons and added `:root[dir='rtl'] .icon--dir svg { transform: scaleX(-1); }`.
  - Standardized `.search-box`, `.search-input`, `.btn`, `.badge`, `.panel`, `.modal`, and `.toast` focus rings and hover transitions.
- **`apps/web/src/components/shell.ts`:**
  - Expanded the mobile bottom navigation bar (`.tabbar`) to 5 balanced destinations: **Home**, **Games**, **Online**, **Shop**, and **Settings**.

---

## 5. Lobby & Game Table Redesign Details (Stage C)

### 5.1 Main Lobby & Game Collection (`game-tile.ts`, `home.ts`, `collection.ts`, `game-details.ts`)
- **Bespoke Inline SVG Banners (`GAME_BANNER_SVG`):** Every game card in the lobby, collection, and game-details screen renders a custom inline SVG banner tailored to the game (`Hokm` crown & Ace of Spades, `Pasur` 11-sum capture layout, `Rummy` suited run meld, `Spades` contract bid, `Hearts` Queen of Spades & heart pips, `Crazy Eights` wild 8 & four suits, `Go Fish` 4-of-a-kind book, `Sevens` 7♦ lane expansion, `Solitaire` 4 suit foundations, `Blackjack` 21 Ace + 10).
- **Search, Filter & Continue Strip:**
  - Both Home (`/#/`) and Collection (`/#/games`) provide instant search by title/tagline/description plus category filter pills (`All 10 Games`, `Favorites`, `Online Ready`, `Team Games`, `Solo / vs House`).
  - When a search query or filter yields zero matches, an empty state with a one-click **Reset filter** button (`[data-testid="home-clear-search"]` / `[data-testid="collection-clear-search"]`) restores the full catalog.

### 5.2 Game Table & Playing Cards (`card.ts`, `table-view.ts`, `game-tables.ts`, `table.css`)
- **Playing Cards (`.card` and `.ca-card`):**
  - High-contrast corner indices (`font-weight: 800`), subtle inner gold borders and crowns (`♔`/`♕`/`♗`) on court cards (`J`, `Q`, `K`), elevated center pips on Aces, ornate crosshatch `CARD_BACK_SVG` on face-down cards, and clear legal-move (`--legal`), selected (`--selected`), and disabled (`--disabled`) visual states.
- **Table Layout & HUD:**
  - Multi-game tables (`.arena-board`) feature walnut rail borders, inner dashed gold trim lines, opponent seat cards with turn highlights and hand-count badges (`.arena-seat__count`), and Solitaire Klondike stacked hidden card backs (`.sol-col__backs`).
  - Single-tap selection, configurable double-tap/double-click play (`DoubleTapTracker`), Pointer Events drag-to-play (`attachCardDragAndTap`), and source-to-destination card flight (`CardFlightAnimator`) work seamlessly across both Hokm and the 9 multi-game tables while honoring `prefers-reduced-motion` and `animationIntensity`.

---

## 6. Responsive, Accessibility & Bilingual RTL Verification (Stages D & E)

Verified via automated Playwright Chromium inspection (`scripts/browser-smoke.mjs`) across:
- **6 Responsive Viewports:**
  - `360×800` (small Android phone portrait)
  - `390×844` (modern phone portrait — English LTR & Persian RTL)
  - `768×1024` (tablet portrait)
  - `1024×768` (tablet landscape)
  - `1366×768` (standard laptop)
  - `1920×1080` (full HD desktop)
- **Zero Horizontal Overflow:** `documentElement.scrollWidth <= innerWidth + 1` verified programmatically across every screen and all 10 game tables.
- **Full Persian Numeral Localization (`n(...)`):** Verified across all 10 games and all non-account screens (`home.ts`, `collection.ts`, `game-tile.ts`, `game-details.ts`, `offline-setup.ts`, `lobby.ts`, `room.ts`, `onboarding.ts`, `history.ts`, `leaderboard.ts`, `game-tables.ts`).

---

## 7. Files Modified & Created

### Web Styles & Design System
- `apps/web/src/styles/tokens.css` — unified felt, wood, ivory, gold, and semantic CSS custom properties + multi-game variable aliases.
- `apps/web/src/styles/base.css` — directional icon RTL mirroring (`.icon--dir`), `.search-box`/`.search-input` primitives, 5-column mobile `.tabbar`.
- `apps/web/src/styles/screens.css` — `.game-tile__banner` SVG art styling, `.catalog-toolbar`, `.recent-strip`, `.game-details__banner`, mobile `.hero__felt` aspect-ratio fix.
- `apps/web/src/styles/table.css` — walnut rail & felt `.arena-board`, `.ca-card--court`/`.ca-card--ace`/`.ca-card__back-svg`, absolute `.ca-card__pip`, stretched `.sol-col`/`.sol-col__stack` mobile layout, RTL logical `.seat__plate` padding.

### Web Components, Table Views & Screens
- `apps/web/src/core/dom.ts` — added `'mute'`, `'search'`, `'grid'` SVG icons and automatic `.icon--dir` class on directional icons.
- `apps/web/src/components/shell.ts` — added 5th mobile tab bar item (`Settings`).
- `apps/web/src/components/card.ts` — court crowns (`♔`/`♕`/`♗`), `.card--court`/`.card--ace` classes, localized Persian `aria-label`, `aria-hidden="true"` on decorative card corners/centers.
- `apps/web/src/components/game-tile.ts` — exported `GAME_BANNER_SVG` for all 10 games, upgraded game card banner, localized player counts with `n(...)`.
- `apps/web/src/features/game/table-view.ts` — live sound/mute icon & `aria-pressed` updates on `[data-testid="toggle-sound"]`.
- `apps/web/src/features/arena/game-tables.ts` — ornate `CARD_BACK_SVG`, court crowns, localized `aria-label`, opponent `.arena-seat__count` badges, Solitaire `.sol-col__backs` stacked slices, live sound/mute toggle state, and `n(...)` Persian numeral localization across all 9 multi-game tables.
- `apps/web/src/screens/home.ts` & `apps/web/src/screens/collection.ts` — inline search inputs, category filter pills, empty-state clear buttons (`home-clear-search`, `collection-clear-search`), and `n(...)` numerals.
- `apps/web/src/screens/settings.ts` — replaced `window.confirm()` with `confirmModal()`.
- `apps/web/src/screens/game-details.ts`, `offline-setup.ts`, `lobby.ts`, `room.ts`, `onboarding.ts`, `history.ts`, `leaderboard.ts` — `GAME_BANNER_SVG` header art on game details and complete `n(...)` Persian numeral localization.

### Tests, QA Scripts & Visual Artifacts
- `apps/web/test/client.test.ts` — added 5 new UI/UX & bug-fix regression tests (**45 total client tests**, **190 total workspace tests**).
- `scripts/browser-smoke.mjs` — expanded Playwright visual & overflow verification to cover the 6-viewport responsive matrix (`360×800`, `390×844`, `768×1024`, `1024×768`, `1366×768`, `1920×1080`) plus all 10 games.
- `screenshots/` — refreshed all 18 desktop (`1440×900`), mobile Persian RTL (`390×844`), and responsive (`820×1180`, `390×844`) screenshots.
- `docs/ui-ux-and-bug-fix-report.md` — created this comprehensive report and synchronized `README.md`, `CHANGELOG.md`, `docs/bug-fix-report.md`, `docs/final-report.md`, `docs/maintenance-report.md`, and `docs/release-readiness-report.md`.

---

## 8. Executed Verification Commands & Results

Every verification step below was executed in the workspace and passed with **0 errors**:

| Command | Status | Verified Result |
| --- | --- | --- |
| `npm run typecheck` | **PASSED** | `tsc --noEmit -p tsconfig.json` → `0` errors |
| `npm run lint` | **PASSED** | `tsc --noEmit -p tsconfig.json` → `0` errors |
| `npm test` | **PASSED** | **10 test files, 190 passed, 0 failed, 0 skipped** (`apps/web` 45, `apps/server` 48, `packages/games` 34, `packages/rules-engine` 51, `packages/ai` 12) |
| `npm run build` | **PASSED** | Built in `1.30s` (`dist/index.html` `0.82 kB`, `dist/assets/index-Buuu5sIt.css` `65.18 kB` / `12.82 kB` gzip, `dist/assets/index-EHx7atWg.js` `310.25 kB` / `89.06 kB` gzip) |
| `npm run smoke -- http://127.0.0.1:8090` | **PASSED** | `11 / 11` HTTP/REST smoke checks passed |
| `npm run qa:browser` | **PASSED** | All 10 games + English LTR & Persian RTL screens + 6 responsive viewports (`360×800`, `390×844`, `768×1024`, `1024×768`, `1366×768`, `1920×1080`) verified in Chromium with `0` console, page, network, or overflow errors |
| `npm run qa:online` | **PASSED** | 4 independent Chromium browser contexts completed a full 12-round online match (`KJDRQJ`, score `5-7`, `636` UI actions, `11` round transitions, `0` errors) |
| `npm run test:load` | **PASSED** | 4 stages (`5`, `20`, `50`, and `75` concurrent rooms / up to `300` concurrent WS clients) passed with `0` errors and `0` leaked rooms |
| `npm audit --omit=dev` | **PASSED** | `0` vulnerabilities |

---

## 9. Remaining Environment Limitations

1. **No Native Android SDK / Flutter Toolchain in Sandbox:** The web client is mobile-responsive (`360×800` and `390×844` verified) and supports Web Vibration API haptics, but packaging a native `.apk`/`.aab` binary requires an external Android SDK / Gradle environment.
2. **Single-Node SQLite Runtime:** Active room state is held in process memory (`RoomService`) and persisted to SQLite (`better-sqlite3` in WAL mode) on match completion or forfeit; horizontal multi-node clustering requires external PostgreSQL (`infra/postgres/001_schema.sql`) and Redis pub/sub.
