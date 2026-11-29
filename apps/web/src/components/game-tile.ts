/**
 * Reusable game tile component for the Home Lobby and Game Collection.
 *
 * Truthfulness rules:
 *  - Only shows the "Online" badge and action when `meta.online === true`.
 *  - Single-player games (Solitaire) clearly display "Solo · Offline".
 *  - Every tile links to a real playable setup/table and a real rules page.
 */
import type { GameMeta } from '@cardarena/games';
import { h, icon } from '../core/dom.js';
import { n } from '../core/format.js';
import { getActiveLang } from '../core/i18n.js';
import { getSettings, isFavoriteGame, toggleFavoriteGame } from '../core/settings.js';
import { navigate } from '../app/router.js';
import { MultiOfflineSession, setActiveMultiSession } from '../features/arena/offline-runner.js';
import { OfflineGame, setActiveOfflineGame } from '../features/offline/controller.js';
import { playCue, unlockAudio } from '../core/sound.js';

export const GAME_BANNER_SVG: Record<string, string> = {
  hokm: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-hokm" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1e685b"/><stop offset="100%" stop-color="#071f1b"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-hokm)"/>
    <ellipse cx="120" cy="42" rx="92" ry="32" fill="none" stroke="rgba(232,194,122,0.22)" stroke-width="1"/>
    <g transform="translate(74,12) rotate(-10 20 30)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#16221f">A</text>
      <text x="19" y="36" text-anchor="middle" font-size="20" fill="#16221f">♠</text>
    </g>
    <g transform="translate(104,9) rotate(4 20 30)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.4"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#bc2f28">K</text>
      <text x="19" y="36" text-anchor="middle" font-size="20" fill="#bc2f28">♥</text>
    </g>
    <g transform="translate(148,22)">
      <circle cx="18" cy="18" r="16" fill="rgba(12,38,34,0.9)" stroke="#e8c27a" stroke-width="1.4"/>
      <path d="M9 23h18l-1.5-9-4.5 3.2L18 10l-3 7.2L10.5 14 9 23Z" fill="#f2dca8"/>
    </g>
  </svg>`,
  pasur: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-pasur" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#3c2618"/><stop offset="100%" stop-color="#140d08"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-pasur)"/>
    <ellipse cx="120" cy="42" rx="92" ry="32" fill="none" stroke="rgba(232,194,122,0.22)" stroke-width="1"/>
    <g transform="translate(68,14) rotate(-8 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#16221f">7</text>
      <text x="19" y="36" text-anchor="middle" font-size="20" fill="#16221f">♣</text>
    </g>
    <g transform="translate(99,11) rotate(5 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#bc2f28">4</text>
      <text x="19" y="36" text-anchor="middle" font-size="20" fill="#bc2f28">♦</text>
    </g>
    <g transform="translate(144,22)">
      <circle cx="20" cy="20" r="17" fill="#2a190e" stroke="#f0c05a" stroke-width="1.5"/>
      <text x="20" y="25" text-anchor="middle" font-size="14" font-weight="800" fill="#f8ebca">11</text>
    </g>
  </svg>`,
  rummy: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-rummy" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#185449"/><stop offset="100%" stop-color="#071d19"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-rummy)"/>
    <g transform="translate(66,15) rotate(-11 18 26)">
      <rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
      <text x="18" y="33" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">7♥</text>
    </g>
    <g transform="translate(98,11)">
      <rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.4"/>
      <text x="18" y="33" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">8♥</text>
    </g>
    <g transform="translate(130,15) rotate(11 18 26)">
      <rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
      <text x="18" y="33" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">9♥</text>
    </g>
  </svg>`,
  spades: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-spades" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#16304d"/><stop offset="100%" stop-color="#081320"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-spades)"/>
    <ellipse cx="120" cy="42" rx="92" ry="32" fill="none" stroke="rgba(127,199,232,0.22)" stroke-width="1"/>
    <g transform="translate(86,12) rotate(-6 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#16221f">A</text>
      <text x="19" y="37" text-anchor="middle" font-size="22" fill="#16221f">♠</text>
    </g>
    <g transform="translate(122,15) rotate(8 19 27)">
      <rect width="38" height="54" rx="5" fill="#10253c" stroke="#e8c27a" stroke-width="1.3"/>
      <text x="19" y="35" text-anchor="middle" font-size="12" font-weight="700" fill="#f2dca8">NIL</text>
    </g>
  </svg>`,
  hearts: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-hearts" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#471828"/><stop offset="100%" stop-color="#19080e"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-hearts)"/>
    <ellipse cx="120" cy="42" rx="92" ry="32" fill="none" stroke="rgba(239,123,107,0.22)" stroke-width="1"/>
    <g transform="translate(82,12) rotate(-8 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#ef7b6b" stroke-width="1.3"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#bc2f28">A</text>
      <text x="19" y="37" text-anchor="middle" font-size="21" fill="#bc2f28">♥</text>
    </g>
    <g transform="translate(116,13) rotate(7 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#16221f">Q</text>
      <text x="19" y="37" text-anchor="middle" font-size="21" fill="#16221f">♠</text>
    </g>
  </svg>`,
  'crazy-eights': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-c8" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#462d14"/><stop offset="100%" stop-color="#191006"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-c8)"/>
    <g transform="translate(78,13) rotate(-9 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/>
      <text x="19" y="37" text-anchor="middle" font-size="22" font-weight="800" fill="#bc2f28">8♥</text>
    </g>
    <g transform="translate(114,13) rotate(9 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/>
      <text x="19" y="37" text-anchor="middle" font-size="22" font-weight="800" fill="#16221f">8♠</text>
    </g>
  </svg>`,
  'go-fish': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-gf" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#133d4e"/><stop offset="100%" stop-color="#07171f"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-gf)"/>
    <g transform="translate(64,15) rotate(-8 18 26)">
      <rect width="34" height="48" rx="4" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.2"/>
      <text x="17" y="31" text-anchor="middle" font-size="14" font-weight="700" fill="#16221f">K♠</text>
    </g>
    <g transform="translate(92,12)">
      <rect width="34" height="48" rx="4" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.2"/>
      <text x="17" y="31" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">K♥</text>
    </g>
    <g transform="translate(120,15) rotate(8 18 26)">
      <rect width="34" height="48" rx="4" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.2"/>
      <text x="17" y="31" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">K♦</text>
    </g>
    <path d="M160 42c8-9 19-9 26 0-7 9-18 9-26 0Z" fill="#7fc7e8"/>
    <path d="M185 42l7-5v10l-7-5Z" fill="#7fc7e8"/>
  </svg>`,
  sevens: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-s7" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#2e1f47"/><stop offset="100%" stop-color="#110b1c"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-s7)"/>
    <g transform="translate(66,16)">
      <rect width="34" height="48" rx="4" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.1"/>
      <text x="17" y="31" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">6♦</text>
    </g>
    <g transform="translate(103,11)">
      <rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f2dca8" stroke-width="1.6"/>
      <text x="18" y="33" text-anchor="middle" font-size="16" font-weight="800" fill="#bc2f28">7♦</text>
    </g>
    <g transform="translate(142,16)">
      <rect width="34" height="48" rx="4" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.1"/>
      <text x="17" y="31" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">8♦</text>
    </g>
  </svg>`,
  solitaire: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-sol" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1b593c"/><stop offset="100%" stop-color="#071d13"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-sol)"/>
    <rect x="68" y="14" width="34" height="48" rx="4" fill="#123a2d" stroke="#d4a94f" stroke-width="1.1"/>
    <rect x="94" y="16" width="34" height="48" rx="4" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
    <text x="111" y="45" text-anchor="middle" font-size="14" font-weight="700" fill="#16221f">K♠</text>
    <rect x="122" y="20" width="34" height="48" rx="4" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.2"/>
    <text x="139" y="49" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">Q♥</text>
    <rect x="150" y="24" width="34" height="48" rx="4" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.4"/>
    <text x="167" y="53" text-anchor="middle" font-size="14" font-weight="700" fill="#16221f">J♣</text>
  </svg>`,
  blackjack: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs>
      <radialGradient id="bg-bj" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#3b2f14"/><stop offset="100%" stop-color="#141006"/></radialGradient>
    </defs>
    <rect width="240" height="84" fill="url(#bg-bj)"/>
    <g transform="translate(74,13) rotate(-8 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.4"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#16221f">A</text>
      <text x="19" y="37" text-anchor="middle" font-size="20" fill="#16221f">♠</text>
    </g>
    <g transform="translate(106,13) rotate(7 19 27)">
      <rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.4"/>
      <text x="8" y="14" font-size="10" font-weight="700" fill="#bc2f28">J</text>
      <text x="19" y="37" text-anchor="middle" font-size="20" fill="#bc2f28">♦</text>
    </g>
    <g transform="translate(152,24)">
      <circle cx="18" cy="18" r="16" fill="#211a0b" stroke="#f2dca8" stroke-width="1.5"/>
      <text x="18" y="23" text-anchor="middle" font-size="13" font-weight="800" fill="#f8ebca">21</text>
    </g>
  </svg>`,
  whist: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-whist" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1d4e68"/><stop offset="100%" stop-color="#071822"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-whist)"/>
    <g transform="translate(76,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="700" fill="#16221f">A♠</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="700" fill="#bc2f28">K♥</text></g>
  </svg>`,
  'oh-hell': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-ohhell" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5c2b22"/><stop offset="100%" stop-color="#1d0b08"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-ohhell)"/>
    <g transform="translate(76,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e07a5f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="16" font-weight="700" fill="#bc2f28">Q♦</text></g>
    <circle cx="146" cy="42" r="18" fill="#2c1410" stroke="#f2dca8" stroke-width="1.5"/>
    <text x="146" y="47" text-anchor="middle" font-size="12" font-weight="800" fill="#f8ebca">BID</text>
  </svg>`,
  euchre: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-euchre" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#581f24"/><stop offset="100%" stop-color="#1c080a"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-euchre)"/>
    <g transform="translate(76,13) rotate(-8 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">J♠</text></g>
    <g transform="translate(114,13) rotate(8 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">J♣</text></g>
  </svg>`,
  'sixty-six': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-66" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#4e3820"/><stop offset="100%" stop-color="#191108"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-66)"/>
    <g transform="translate(68,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a373" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="17" font-weight="700" fill="#bc2f28">K♥</text></g>
    <g transform="translate(102,13) rotate(6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a373" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="17" font-weight="700" fill="#bc2f28">Q♥</text></g>
    <circle cx="164" cy="42" r="17" fill="#291c0e" stroke="#f2dca8" stroke-width="1.5"/>
    <text x="164" y="47" text-anchor="middle" font-size="13" font-weight="800" fill="#f8ebca">66</text>
  </svg>`,
  briscola: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-briscola" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#224429"/><stop offset="100%" stop-color="#0b180e"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-briscola)"/>
    <g transform="translate(76,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♦</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">3♦</text></g>
  </svg>`,
  shelem: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-shelem" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5e4912"/><stop offset="100%" stop-color="#1d1605"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-shelem)"/>
    <g transform="translate(70,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">10♠</text></g>
    <circle cx="150" cy="42" r="20" fill="#2b2108" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="150" y="47" text-anchor="middle" font-size="12" font-weight="800" fill="#f8ebca">165</text>
  </svg>`,
  belote: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-belote" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#223b28"/><stop offset="100%" stop-color="#0b140d"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-belote)"/>
    <g transform="translate(76,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">J♥</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">9♥</text></g>
  </svg>`,
  skat: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-skat" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#3e322b"/><stop offset="100%" stop-color="#14100d"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-skat)"/>
    <g transform="translate(76,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">J♣</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">J♠</text></g>
  </svg>`,
  'whist-bid': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-whistbid" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#224158"/><stop offset="100%" stop-color="#0b161e"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-whistbid)"/>
    <g transform="translate(76,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">A♠</text></g>
    <circle cx="148" cy="42" r="18" fill="#112230" stroke="#7fc7e8" stroke-width="1.5"/>
    <text x="148" y="47" text-anchor="middle" font-size="13" font-weight="800" fill="#f8ebca">7★</text>
  </svg>`,
  tressette: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-tressette" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#2f472e"/><stop offset="100%" stop-color="#0e170e"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-tressette)"/>
    <g transform="translate(66,13) rotate(-8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="#16221f">3♣</text></g>
    <g transform="translate(102,13)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="#16221f">2♣</text></g>
    <g transform="translate(138,13) rotate(8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="#16221f">A♣</text></g>
  </svg>`,
  durak: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-durak" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#581b1c"/><stop offset="100%" stop-color="#1b0708"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-durak)"/>
    <g transform="translate(76,13) rotate(-10 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">10♠</text></g>
    <g transform="translate(110,13) rotate(10 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#ef7b6b" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♥</text></g>
  </svg>`,
  president: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-pres" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#69450a"/><stop offset="100%" stop-color="#1e1303"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-pres)"/>
    <g transform="translate(76,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">2♠</text></g>
    <circle cx="148" cy="42" r="18" fill="#2b1b04" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="148" y="47" text-anchor="middle" font-size="14" font-weight="800" fill="#f8ebca">♔</text>
  </svg>`,
  'big-two': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-bigtwo" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#152b47"/><stop offset="100%" stop-color="#060d17"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-bigtwo)"/>
    <g transform="translate(76,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">2♥</text></g>
    <g transform="translate(114,13) rotate(6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.5"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">2♠</text></g>
  </svg>`,
  palace: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-palace" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#583313"/><stop offset="100%" stop-color="#1c0f05"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-palace)"/>
    <g transform="translate(74,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">2♦</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="17" font-weight="800" fill="#16221f">10♠</text></g>
  </svg>`,
  'mau-mau': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-maumau" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5c1720"/><stop offset="100%" stop-color="#1d0609"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-maumau)"/>
    <g transform="translate(66,13) rotate(-8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#ef7b6b" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="#bc2f28">7♥</text></g>
    <g transform="translate(102,13)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="#16221f">8♠</text></g>
    <g transform="translate(138,13) rotate(8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="#16221f">J♣</text></g>
  </svg>`,
  scopa: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-scopa" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5c1a1a"/><stop offset="100%" stop-color="#1d0707"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-scopa)"/>
    <g transform="translate(76,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">7♦</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♦</text></g>
  </svg>`,
  cassino: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-cassino" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#2c2e43"/><stop offset="100%" stop-color="#0f101a"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-cassino)"/>
    <g transform="translate(74,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="17" font-weight="800" fill="#bc2f28">10♦</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">2♠</text></g>
  </svg>`,
  'gin-rummy': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-gin" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#19534d"/><stop offset="100%" stop-color="#061917"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-gin)"/>
    <g transform="translate(66,13) rotate(-8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">A♠</text></g>
    <g transform="translate(102,13)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">2♠</text></g>
    <g transform="translate(138,13) rotate(8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#e8c27a" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">3♠</text></g>
  </svg>`,
  'thirty-one': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-31" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#613d1c"/><stop offset="100%" stop-color="#1d1106"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-31)"/>
    <g transform="translate(72,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♥</text></g>
    <circle cx="148" cy="42" r="19" fill="#29190a" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="148" y="47" text-anchor="middle" font-size="14" font-weight="800" fill="#f8ebca">31</text>
  </svg>`,
  golf: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-golf" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1e4d38"/><stop offset="100%" stop-color="#081710"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-golf)"/>
    <g transform="translate(76,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">K♠</text></g>
    <g transform="translate(114,13) rotate(6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.3"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">2♥</text></g>
  </svg>`,
  'old-maid': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-oldmaid" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#4d2653"/><stop offset="100%" stop-color="#180a1b"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-oldmaid)"/>
    <g transform="translate(100,13)"><rect width="40" height="56" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.5"/><text x="20" y="37" text-anchor="middle" font-size="19" font-weight="800" fill="#16221f">Q♠</text></g>
  </svg>`,
  war: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-war" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5c1317"/><stop offset="100%" stop-color="#1d0507"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-war)"/>
    <g transform="translate(74,13) rotate(-9 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#ef7b6b" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♥</text></g>
    <g transform="translate(114,13) rotate(9 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">A♠</text></g>
  </svg>`,
  cheat: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-cheat" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#3c2a4d"/><stop offset="100%" stop-color="#120c18"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-cheat)"/>
    <g transform="translate(74,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#231630" stroke="#c792ea" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#f8ebca">?</text></g>
    <circle cx="148" cy="42" r="18" fill="#1f122b" stroke="#c792ea" stroke-width="1.5"/>
    <text x="148" y="47" text-anchor="middle" font-size="14" font-weight="800" fill="#f8ebca">!</text>
  </svg>`,
  baccarat: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-bacc" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#532b38"/><stop offset="100%" stop-color="#1a0c11"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-bacc)"/>
    <g transform="translate(72,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">9♦</text></g>
    <circle cx="148" cy="42" r="18" fill="#29121a" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="148" y="47" text-anchor="middle" font-size="14" font-weight="800" fill="#f8ebca">9</text>
  </svg>`,
  'red-dog': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-reddog" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5c2818"/><stop offset="100%" stop-color="#1d0b06"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-reddog)"/>
    <g transform="translate(64,13) rotate(-8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">2♠</text></g>
    <g transform="translate(102,13)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.5"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#bc2f28">8♥</text></g>
    <g transform="translate(140,13) rotate(8 19 27)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">A♣</text></g>
  </svg>`,
  pyramid: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-pyramid" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#614a19"/><stop offset="100%" stop-color="#1f1706"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-pyramid)"/>
    <polygon points="120,12 162,70 78,70" fill="rgba(240,192,90,0.18)" stroke="#f0c05a" stroke-width="1.6"/>
    <text x="120" y="54" text-anchor="middle" font-size="18" font-weight="800" fill="#f8ebca">13</text>
  </svg>`,
  tripeaks: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-tripeaks" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#164e48"/><stop offset="100%" stop-color="#061917"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-tripeaks)"/>
    <polygon points="75,20 100,66 50,66" fill="rgba(127,199,232,0.16)" stroke="#7fc7e8" stroke-width="1.4"/>
    <polygon points="120,16 145,66 95,66" fill="rgba(240,192,90,0.22)" stroke="#f0c05a" stroke-width="1.5"/>
    <polygon points="165,20 190,66 140,66" fill="rgba(127,199,232,0.16)" stroke="#7fc7e8" stroke-width="1.4"/>
  </svg>`,
  memory: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-memory" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#18495c"/><stop offset="100%" stop-color="#07171d"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-memory)"/>
    <g transform="translate(74,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">A♠</text></g>
    <g transform="translate(114,13) rotate(6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♥</text></g>
  </svg>`,
  cribbage: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-crib" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#583111"/><stop offset="100%" stop-color="#1c0f04"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-crib)"/>
    <g transform="translate(72,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">5♥</text></g>
    <circle cx="148" cy="42" r="18" fill="#281506" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="148" y="47" text-anchor="middle" font-size="13" font-weight="800" fill="#f8ebca">15</text>
  </svg>`,
  pinochle: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-pinochle" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#574128"/><stop offset="100%" stop-color="#1b140b"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-pinochle)"/>
    <g transform="translate(74,13) rotate(-7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">Q♠</text></g>
    <g transform="translate(114,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">J♦</text></g>
  </svg>`,
  'texas-holdem': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-holdem" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5a171c"/><stop offset="100%" stop-color="#1c0608"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-holdem)"/>
    <g transform="translate(66,13) rotate(-9 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">A♠</text></g>
    <g transform="translate(102,13) rotate(7 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">A♥</text></g>
    <circle cx="164" cy="42" r="18" fill="#290a0d" stroke="#f0c05a" stroke-width="1.8" stroke-dasharray="4 2"/>
    <text x="164" y="47" text-anchor="middle" font-size="11" font-weight="800" fill="#f8ebca">ALL IN</text>
  </svg>`,
  bridge: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-bridge" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1c355e"/><stop offset="100%" stop-color="#081121"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-bridge)"/>
    <g transform="translate(68,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">A♠</text></g>
    <circle cx="146" cy="42" r="19" fill="#0d1b33" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="146" y="47" text-anchor="middle" font-size="12" font-weight="800" fill="#f8ebca">3NT</text>
  </svg>`,
  canasta: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-canasta" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5c2c06"/><stop offset="100%" stop-color="#1d0d02"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-canasta)"/>
    <g transform="translate(62,14) rotate(-9 18 26)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#bc2f28">7♥</text></g>
    <g transform="translate(96,12)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.5"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">7♠</text></g>
    <circle cx="162" cy="42" r="18" fill="#2a1403" stroke="#f0c05a" stroke-width="1.5"/>
    <text x="162" y="47" text-anchor="middle" font-size="12" font-weight="800" fill="#f8ebca">500</text>
  </svg>`,
  'rummy-500': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-r500" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1b4332"/><stop offset="100%" stop-color="#081710"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-r500)"/>
    <g transform="translate(62,14) rotate(-8 18 26)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#d4a94f" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">Q♠</text></g>
    <g transform="translate(96,12)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">K♠</text></g>
    <g transform="translate(130,14) rotate(8 18 26)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">A♠</text></g>
  </svg>`,
  slapjack: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-slap" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5e2a04"/><stop offset="100%" stop-color="#1e0c01"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-slap)"/>
    <g transform="translate(76,13) rotate(-6 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.6"/><text x="19" y="36" text-anchor="middle" font-size="19" font-weight="800" fill="#16221f">J♠</text></g>
    <circle cx="152" cy="42" r="19" fill="#2e1402" stroke="#f77f00" stroke-width="1.8"/>
    <text x="152" y="47" text-anchor="middle" font-size="11" font-weight="800" fill="#f8ebca">SLAP!</text>
  </svg>`,
  snap: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-snap" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#4e145c"/><stop offset="100%" stop-color="#19051f"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-snap)"/>
    <g transform="translate(68,13) rotate(-8 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#bc2f28">9♥</text></g>
    <g transform="translate(106,13) rotate(8 19 27)"><rect width="38" height="54" rx="5" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.4"/><text x="19" y="36" text-anchor="middle" font-size="18" font-weight="800" fill="#16221f">9♣</text></g>
    <text x="172" y="47" text-anchor="middle" font-size="13" font-weight="800" fill="#f8ebca">SNAP!</text>
  </svg>`,
  freecell: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-freecell" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#144d52"/><stop offset="100%" stop-color="#06191b"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-freecell)"/>
    <rect x="60" y="16" width="34" height="48" rx="4" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/>
    <text x="77" y="45" text-anchor="middle" font-size="14" font-weight="700" fill="#16221f">K♠</text>
    <rect x="102" y="16" width="34" height="48" rx="4" fill="#fffdf8" stroke="#f0c05a" stroke-width="1.3"/>
    <text x="119" y="45" text-anchor="middle" font-size="14" font-weight="700" fill="#bc2f28">Q♦</text>
    <rect x="144" y="16" width="34" height="48" rx="4" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/>
    <text x="161" y="45" text-anchor="middle" font-size="14" font-weight="700" fill="#16221f">J♣</text>
  </svg>`,
  'spider-solitaire': `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-spider" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#1e324a"/><stop offset="100%" stop-color="#091019"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-spider)"/>
    <g transform="translate(66,13) rotate(-8 18 26)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">K♠</text></g>
    <g transform="translate(102,13)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.4"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">Q♠</text></g>
    <g transform="translate(138,13) rotate(8 18 26)"><rect width="36" height="52" rx="5" fill="#fffdf8" stroke="#7fc7e8" stroke-width="1.3"/><text x="18" y="34" text-anchor="middle" font-size="16" font-weight="800" fill="#16221f">J♠</text></g>
  </svg>`,
  uno: `<svg viewBox="0 0 240 84" aria-hidden="true">
    <defs><radialGradient id="bg-uno" cx="50%" cy="40%" r="70%"><stop offset="0%" stop-color="#5e1620"/><stop offset="100%" stop-color="#1d0609"/></radialGradient></defs>
    <rect width="240" height="84" fill="url(#bg-uno)"/>
    <g transform="translate(62,13) rotate(-10 18 26)"><rect width="36" height="52" rx="6" fill="#e63946" stroke="#fffdf8" stroke-width="1.6"/><text x="18" y="34" text-anchor="middle" font-size="15" font-weight="800" fill="#fffdf8">+2</text></g>
    <g transform="translate(100,11)"><rect width="36" height="52" rx="6" fill="#1d3557" stroke="#f0c05a" stroke-width="1.6"/><text x="18" y="34" text-anchor="middle" font-size="14" font-weight="800" fill="#f8ebca">+4</text></g>
    <g transform="translate(138,13) rotate(10 18 26)"><rect width="36" height="52" rx="6" fill="#2a9d8f" stroke="#fffdf8" stroke-width="1.6"/><text x="18" y="34" text-anchor="middle" font-size="13" font-weight="800" fill="#fffdf8">UNO</text></g>
  </svg>`,
};

for (const id of ['aces-up', 'accordion', 'monte-carlo', 'golf-solitaire', 'simple-pairs', 'block-ten', 'take-fourteen', 'doublets', 'the-wish', 'nestor']) {
  GAME_BANNER_SVG[id] = GAME_BANNER_SVG.solitaire;
}


export function quickLaunchOffline(meta: GameMeta): void {
  unlockAudio();
  playCue('deal');
  if (meta.id === 'hokm') {
    setActiveMultiSession(null);
    const settings = getSettings();
    const playerName = settings.playerName.trim() || (settings.lang === 'fa' ? 'بازیکن' : 'Player');
    const game = new OfflineGame({ playerName, difficulty: settings.difficulty, targetScore: 7 });
    setActiveOfflineGame(game);
    navigate('/game/offline');
    return;
  }
  setActiveOfflineGame(null);
  const session = new MultiOfflineSession({
    gameId: meta.id,
    playerCount: meta.maxPlayers,
    difficulty: getSettings().difficulty,
  });
  setActiveMultiSession(session);
  navigate(`/table/${meta.id}`);
}

export function renderPopularGameCard(meta: GameMeta): HTMLElement {
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
  const minP = n(meta.minPlayers);
  const maxP = n(meta.maxPlayers);
  const playerCountLabel =
    meta.minPlayers === 1 && meta.maxPlayers === 1
      ? tr('1P Solo', `${n(1)} نفره`)
      : meta.minPlayers === meta.maxPlayers
        ? tr(`${maxP}P`, `${maxP} نفر`)
        : tr(`${minP}–${maxP}P`, `${minP} تا ${maxP} نفر`);

  return h(
    'article',
    {
      class: 'popular-game-card panel',
      attrs: {
        'data-testid': `popular-game-${meta.id}`,
        'data-game-id': meta.id,
        style: `--tile-accent: ${meta.accent}`,
      },
    },
    [
      h('div', { class: 'popular-game-card__banner' }, [
        h('div', {
          class: 'popular-game-card__art',
          html: GAME_BANNER_SVG[meta.id] ?? GAME_BANNER_SVG.hokm,
        }),
        h('div', { class: 'popular-game-card__badges' }, [
          h('span', { class: 'badge badge--ok', text: tr('Popular', 'محبوب') }),
          meta.online
            ? h('span', { class: 'badge badge--online', text: tr('Online', 'آنلاین') })
            : h('span', { class: 'badge', text: tr('Solo', 'تک‌نفره') }),
          h('span', { class: 'badge', text: playerCountLabel }),
        ]),
      ]),
      h('div', { class: 'popular-game-card__body' }, [
        h('h3', {
          class: 'popular-game-card__title',
          text: lang === 'fa' ? meta.name.fa : meta.name.en,
        }),
        h('p', {
          class: 'popular-game-card__tagline muted small',
          text: lang === 'fa' ? meta.tagline.fa : meta.tagline.en,
        }),
      ]),
      h('div', { class: 'popular-game-card__actions row', style: { gap: '6px', flexWrap: 'wrap' } }, [
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: {
              type: 'button',
              'data-testid': `popular-play-offline-${meta.id}`,
            },
            on: { click: () => quickLaunchOffline(meta) },
          },
          [icon('bot', 14), tr('Play now', 'شروع بازی')],
        ),
        meta.online
          ? h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': `popular-play-online-${meta.id}` },
                on: { click: () => navigate(`/online?game=${meta.id}`) },
              },
              [icon('users', 14), tr('Online', 'آنلاین')],
            )
          : null,
        h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': `popular-details-${meta.id}` },
            on: { click: () => navigate(`/games/${meta.id}`) },
          },
          [tr('Rules', 'قوانین')],
        ),
      ]),
    ],
  );
}

export function renderGameTile(meta: GameMeta, onFavoriteChanged?: () => void): HTMLElement {
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
  const fav = isFavoriteGame(meta.id);
  const minP = n(meta.minPlayers);
  const maxP = n(meta.maxPlayers);
  const playerCountLabel =
    meta.minPlayers === 1 && meta.maxPlayers === 1
      ? tr('1 Player · Solo', `${n(1)} نفره · تک‌نفره`)
      : meta.minPlayers === meta.maxPlayers
        ? meta.teamPlay
          ? tr(`${maxP} Players · 2 Teams`, `${maxP} نفر · ${n(2)} تیم`)
          : tr(`${maxP} Players`, `${maxP} نفر`)
        : tr(`${minP}–${maxP} Players`, `${minP} تا ${maxP} نفر`);

  const favBtn = h(
    'button',
    {
      class: `game-tile__fav${fav ? ' game-tile__fav--active' : ''}`,
      attrs: {
        type: 'button',
        'aria-pressed': String(fav),
        'aria-label': tr('Toggle favorite', 'افزودن به علاقه‌مندی‌ها'),
        'data-testid': `fav-${meta.id}`,
      },
      on: {
        click: (e) => {
          e.stopPropagation();
          toggleFavoriteGame(meta.id);
          onFavoriteChanged?.();
        },
      },
    },
    [fav ? '★' : '☆'],
  );

  return h(
    'article',
    {
      class: 'game-tile',
      attrs: {
        'data-testid': `game-${meta.id}`,
        style: `--tile-accent: ${meta.accent}`,
      },
    },
    [
      h('div', { class: 'game-tile__banner' }, [
        h('div', { class: 'game-tile__art', html: GAME_BANNER_SVG[meta.id] ?? GAME_BANNER_SVG.hokm }),
        h('div', { class: 'game-tile__badges' }, [
          h('span', { class: 'badge badge--ok', text: tr('Offline AI', 'هوش مصنوعی') }),
          meta.online
            ? h('span', { class: 'badge badge--online', text: tr('Online', 'آنلاین') })
            : h('span', { class: 'badge', text: tr('Solo mode', 'تک‌نفره') }),
          favBtn,
        ]),
      ]),
      h('div', { class: 'game-tile__body' }, [
        h('h3', { class: 'game-tile__title', text: lang === 'fa' ? meta.name.fa : meta.name.en }),
        h('p', { class: 'game-tile__tagline', text: lang === 'fa' ? meta.tagline.fa : meta.tagline.en }),
        h('p', { class: 'game-tile__desc muted small', text: lang === 'fa' ? meta.description.fa : meta.description.en }),
      ]),
      h('div', { class: 'game-tile__meta' }, [
        h('span', { text: playerCountLabel }),
        h('span', { text: `~${n(meta.minutes)} ${tr('min', 'دقیقه')}` }),
      ]),
      h('div', { class: 'game-tile__actions' }, [
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            attrs: {
              type: 'button',
              'data-testid': meta.id === 'hokm' ? 'collection-play-offline' : `play-offline-${meta.id}`,
            },
            on: { click: () => quickLaunchOffline(meta) },
          },
          [icon('bot', 15), tr('Play now', 'شروع بازی')],
        ),
        meta.online
          ? h(
              'button',
              {
                class: 'btn btn--ghost btn--sm',
                attrs: { type: 'button', 'data-testid': `play-online-${meta.id}` },
                on: { click: () => navigate(`/online?game=${meta.id}`) },
              },
              [icon('users', 15), tr('Online room', 'اتاق آنلاین')],
            )
          : null,
        h(
          'button',
          {
            class: 'btn btn--ghost btn--sm',
            attrs: { type: 'button', 'data-testid': `details-${meta.id}` },
            on: { click: () => navigate(`/games/${meta.id}`) },
          },
          [tr('Rules & setup', 'قوانین و تنظیمات')],
        ),
      ]),
    ],
  );
}
