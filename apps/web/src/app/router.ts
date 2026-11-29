import { closeModal } from '../core/modal.js';
import { beginBfCacheRestoreRender, finishBfCacheRestoreRender } from '../core/sound.js';

type Cleanup = (() => void) | null | void;

export interface RouteContext {
  params: Record<string, string>;
  query: URLSearchParams;
  path: string;
}

export type Screen = (host: HTMLElement, ctx: RouteContext) => Cleanup;

interface RouteDef {
  rawPath: string;
  pattern: RegExp;
  keys: string[];
  screen: Screen;
}

const routes: RouteDef[] = [];
let currentCleanup: Cleanup = null;
let notFoundScreen: Screen | null = null;

function compile(path: string): RouteDef['pattern'] {
  const keys: string[] = [];
  const source = path
    .split('/')
    .map((part) => {
      if (part.startsWith(':')) {
        keys.push(part.slice(1));
        return '([^/]+)';
      }
      return part.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    })
    .join('/');
  void keys;
  return new RegExp(`^${source}/?$`);
}

export function registerRoute(path: string, screen: Screen): void {
  const keys = path
    .split('/')
    .filter((part) => part.startsWith(':'))
    .map((part) => part.slice(1));
  const def: RouteDef = { rawPath: path, pattern: compile(path), keys, screen };
  const existingIdx = routes.findIndex((r) => r.rawPath === path);
  if (existingIdx >= 0) {
    routes[existingIdx] = def;
  } else {
    routes.push(def);
  }
}

export function getRegisteredRouteCount(): number {
  return routes.length;
}

export function setNotFound(screen: Screen): void {
  notFoundScreen = screen;
}

export function currentPath(): string {
  const raw = window.location.hash.replace(/^#/, '');
  const pathname = raw.split('?')[0] ?? '';
  return pathname === '' ? '/' : pathname;
}

export function currentQuery(): URLSearchParams {
  const raw = window.location.hash.replace(/^#/, '');
  const idx = raw.indexOf('?');
  return new URLSearchParams(idx >= 0 ? raw.slice(idx + 1) : '');
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const target = `#${path.startsWith('/') ? path : `/${path}`}`;
  if (options.replace) {
    window.location.replace(target);
  } else if (window.location.hash === target) {
    render();
  } else {
    window.location.hash = target;
  }
}

export function teardownCurrentRoute(): void {
  closeModal();
  if (typeof currentCleanup === 'function') {
    const fn = currentCleanup;
    currentCleanup = null;
    try {
      fn();
    } catch (error) {
      console.error('route cleanup failed', error);
    }
  } else {
    currentCleanup = null;
  }
}

function render(): void {
  const host = document.getElementById('app');
  if (!host) return;
  teardownCurrentRoute();
  const path = currentPath();
  const query = currentQuery();

  for (const route of routes) {
    const match = path.match(route.pattern);
    if (!match) continue;
    const params: Record<string, string> = {};
    try {
      route.keys.forEach((key, index) => {
        params[key] = decodeURIComponent(match[index + 1] ?? '');
      });
    } catch (error) {
      if (error instanceof URIError) break;
      throw error;
    }
    try {
      currentCleanup = route.screen(host, { params, query, path });
    } catch (error) {
      console.error('screen failed to render', error);
      host.replaceChildren(
        (() => {
          const div = document.createElement('div');
          div.className = 'page-inner';
          div.textContent = 'Something went wrong while rendering this screen.';
          return div;
        })(),
      );
    }
    if (typeof window.scrollTo === 'function' && !navigator.userAgent.includes('jsdom')) {
      window.scrollTo({ top: 0 });
    }
    return;
  }

  if (notFoundScreen) currentCleanup = notFoundScreen(host, { params: {}, query, path });
}

const onHashChange = (): void => {
  render();
};

const onPageHide = (): void => {
  teardownCurrentRoute();
};

const onPageShow = (event: PageTransitionEvent): void => {
  if (!event.persisted) return;
  beginBfCacheRestoreRender();
  try {
    // Recreate the active screen from the current URL; screen mount owns its
    // sockets, timers, and persisted offline-game restoration.
    render();
  } finally {
    finishBfCacheRestoreRender();
  }
};

export function startRouter(): void {
  window.removeEventListener('hashchange', onHashChange);
  window.addEventListener('hashchange', onHashChange);
  window.removeEventListener('pagehide', onPageHide);
  window.addEventListener('pagehide', onPageHide);
  window.removeEventListener('pageshow', onPageShow);
  window.addEventListener('pageshow', onPageShow);
  render();
}

export function stopRouter(): void {
  window.removeEventListener('hashchange', onHashChange);
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('pageshow', onPageShow);
  teardownCurrentRoute();
}

/** Test hook: re-render the current route without changing the URL. */
export function refreshRoute(): void {
  render();
}
