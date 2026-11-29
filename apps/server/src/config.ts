import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PRIMARY_RELEASE_GAME_IDS,
  parseEnabledGameIds,
  type GameId,
} from '@cardarena/games';

export { PRIMARY_RELEASE_GAME_IDS };

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '../../..');

export const DEFAULT_DATABASE_URL = 'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena';
export const DEFAULT_TEST_DATABASE_URL = 'postgresql://cardarena:cardarena@127.0.0.1:5432/cardarena_test';

/**
 * Parse `.env` file content into key/value pairs without external dependencies.
 */
export function parseDotEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = cleaned.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = cleaned.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(' #');
      if (commentIdx >= 0) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    result[key] = value;
  }
  return result;
}

/**
 * Load `.env` files from the repository root into `targetEnv` without
 * overwriting variables already present in `targetEnv`.
 */
export function loadDotEnvFiles(
  repoRoot: string = REPO_ROOT,
  targetEnv: NodeJS.ProcessEnv = process.env,
): void {
  const isTest = targetEnv.NODE_ENV === 'test' || Boolean(targetEnv.VITEST);
  const candidates = isTest
    ? ['.env.test.local', '.env.test', '.env.local', '.env']
    : ['.env.local', '.env'];

  for (const fileName of candidates) {
    const fullPath = path.join(repoRoot, fileName);
    try {
      if (!fs.existsSync(fullPath)) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      const parsed = parseDotEnvContent(content);
      for (const [key, value] of Object.entries(parsed)) {
        if (targetEnv[key] === undefined) {
          targetEnv[key] = value;
        }
      }
    } catch {
      // Ignore unreadable optional .env files
    }
  }
}

// Automatically populate process.env from repo-root .env files at import time.
loadDotEnvFiles();

/**
 * Resolve a dedicated PostgreSQL connection URL for automated test suites.
 *
 * - Never returns the primary `cardarena` database path; any `/cardarena` path
 *   is rewritten to `/cardarena_test` so tests never touch production data.
 * - If `DATABASE_URL` has custom credentials (e.g., user/password/host/port configured
 *   in `.env`) while `TEST_DATABASE_URL` is unset or still matches the unmodified
 *   `.env.example` placeholder, inherits the credentials from `DATABASE_URL` and
 *   targets `/cardarena_test`.
 * - Applies standard `PGUSER`, `PGPASSWORD`, `PGHOST`, `PGPORT` environment variables
 *   when neither `TEST_DATABASE_URL` nor `DATABASE_URL` overrides the default.
 */
export function resolveTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const rawTestUrl = env.TEST_DATABASE_URL?.trim();
  const rawMainUrl = env.DATABASE_URL?.trim();

  let chosenUrl: string;
  if (
    rawTestUrl &&
    (rawTestUrl !== DEFAULT_TEST_DATABASE_URL || !rawMainUrl || rawMainUrl === DEFAULT_DATABASE_URL)
  ) {
    chosenUrl = validateDatabaseUrl(rawTestUrl);
  } else if (rawMainUrl) {
    chosenUrl = validateDatabaseUrl(rawMainUrl);
  } else {
    chosenUrl = DEFAULT_TEST_DATABASE_URL;
  }

  const parsed = new URL(chosenUrl);

  // If using default credentials, allow standard libpq PG* environment variables to supply local auth.
  if (!rawTestUrl && !rawMainUrl) {
    if (env.PGUSER?.trim()) parsed.username = encodeURIComponent(env.PGUSER.trim());
    if (env.PGPASSWORD !== undefined && env.PGPASSWORD !== '') {
      parsed.password = encodeURIComponent(env.PGPASSWORD);
    }
    if (env.PGHOST?.trim()) parsed.hostname = env.PGHOST.trim();
    if (env.PGPORT?.trim()) parsed.port = env.PGPORT.trim();
  }

  // Safety guarantee: never point automated tests at the primary `cardarena` database.
  const dbName = parsed.pathname.replace(/^\/+/, '');
  if (!dbName || dbName === 'cardarena') {
    parsed.pathname = '/cardarena_test';
  }

  return parsed.toString();
}

export interface ServerConfig {
  host: string;
  port: number;
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  databaseSchema?: string;
  databaseSsl: boolean | 'require' | 'verify-full';
  databaseSslCaFile?: string;
  databasePoolMax: number;
  migrationsDir: string;
  webDistDir: string;
  sessionTtlDays: number;
  supportContact: string;
  /** Express `trust proxy` setting (hops count or boolean). */
  trustProxy: boolean | number;
  /** Explicit allowlist; when empty, same-host origins are accepted. */
  allowedOrigins: string[];
  /** Public flags surfaced to clients; never claims a feature exists when it does not. */
  paymentsEnabled: boolean;
  matchmakingEnabled: boolean;
  adsEnabled: boolean;
  /** Enabled game IDs for online room creation and the release catalog (`ENABLED_GAMES`). */
  enabledGames: readonly GameId[];
  roomIdleMinutes: number;
  minValidMatchMoves: number;
  minValidMatchSeconds: number;
  turnTimeoutSeconds: number;
  afkTurnTimeoutSeconds: number;
  maxConsecutiveAfkTurns: number;
  reconnectGraceSeconds: number;
  invitationTtlMinutes: number;
  maxPendingInvitesPerUser: number;
  logMatchMoves: boolean;
  rateLimits: {
    registerPerHour: number;
    loginPer15Minutes: number;
    loginPerUser15Minutes?: number;
    roomCreatesPerMinute: number;
    roomJoinsPerMinute?: number;
    invitesPerMinute?: number;
    friendRequestsPerMinute?: number;
    publicApiPerMinute?: number;
    wsEventsPerWindow: number;
    wsUnauthPerIp?: number;
    wsAuthTimeoutMs?: number;
  };
}

function bool(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function int(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseSslMode(value: string | undefined): boolean | 'require' | 'verify-full' {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'verify-full') return 'verify-full';
  if (normalized === 'require' || normalized === 'no-verify') return 'require';
  return bool(normalized, false);
}

export function validateAllowedOrigins(raw: string | undefined): string[] {
  const entries = (raw ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  for (const origin of entries) {
    if (origin === '*' || origin.includes('*')) {
      throw new Error(
        `Invalid ALLOWED_ORIGINS entry "${origin}": wildcard origins are not permitted`,
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(
        `Invalid ALLOWED_ORIGINS entry "${origin}": must be a valid http:// or https:// origin`,
      );
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin !== origin) {
      throw new Error(
        `Invalid ALLOWED_ORIGINS entry "${origin}": must be an exact origin (e.g. https://play.example.com) without path or trailing slash`,
      );
    }
  }
  return entries;
}

function parseTrustProxy(value: string | undefined, nodeEnv: ServerConfig['nodeEnv']): boolean | number {
  if (value === undefined || value.trim() === '') {
    return nodeEnv === 'production' ? 1 : false;
  }
  const normalized = value.trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['true', 'yes', 'on'].includes(normalized)) return 1;
  const hops = Number.parseInt(normalized, 10);
  return Number.isFinite(hops) && hops >= 0 ? (hops === 0 ? false : hops) : false;
}

function parseSupportContact(value: string | undefined): string {
  const contact = (value ?? '').trim();
  if (Array.from(contact).length > 200) {
    throw new Error('Invalid SUPPORT_CONTACT: must be at most 200 characters');
  }
  if (/[\u0000-\u001f\u007f]/u.test(contact)) {
    throw new Error('Invalid SUPPORT_CONTACT: control characters are not allowed');
  }
  return contact;
}

export function resolveRepoPath(
  rawPath: string | undefined,
  defaultRelative: string,
  repoRoot: string = REPO_ROOT,
  cwd: string = process.cwd(),
): string {
  const trimmed = rawPath?.trim();
  if (!trimmed) {
    return path.resolve(repoRoot, defaultRelative);
  }
  if (path.isAbsolute(trimmed)) {
    return path.normalize(trimmed);
  }
  const fromRepoRoot = path.resolve(repoRoot, trimmed);
  if (fs.existsSync(fromRepoRoot)) {
    return fromRepoRoot;
  }
  const fromCwd = path.resolve(cwd, trimmed);
  if (fs.existsSync(fromCwd)) {
    return fromCwd;
  }
  return fromRepoRoot;
}
export function validateDatabaseUrl(url: string): string {
  const trimmed = url.trim();
  if (!/^postgres(?:ql)?:\/\//i.test(trimmed)) {
    // Never include the URL in diagnostics: it may contain credentials.
    throw new Error(
      'Invalid DATABASE_URL: expected a PostgreSQL connection URI starting with postgresql:// or postgres://',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid DATABASE_URL: malformed URL`);
  }
  if (!parsed.hostname) {
    throw new Error('Invalid DATABASE_URL: hostname is required');
  }
  const dbName = parsed.pathname.replace(/^\/+/, '');
  if (!dbName) {
    throw new Error('Invalid DATABASE_URL: database name is required in URL path');
  }
  return trimmed;
}

const COMMON_PRODUCTION_DATABASE_PASSWORDS = new Set([
  'cardarena',
  'password',
  'changeme',
  'postgres',
  'admin',
  '12345678',
  'qwerty',
  'letmein',
  'cardarena123',
  'postgres123',
  'password12345678',
  'cardarena12345678',
  'postgres12345678',
]);

const MIN_PRODUCTION_DATABASE_PASSWORD_LENGTH = 16;
const MIN_PRODUCTION_DATABASE_PASSWORD_DISTINCT_CHARACTERS = 6;

function isPureRepeatedPattern(value: string): boolean {
  if (value.length < 2) return false;
  const doubled = `${value}${value}`.slice(1, -1);
  return doubled.includes(value);
}

function isPureSequentialPattern(value: string): boolean {
  const characters = Array.from(value.toLowerCase());
  if (characters.length < MIN_PRODUCTION_DATABASE_PASSWORD_DISTINCT_CHARACTERS) return false;

  const isDigitSequence = characters.every((character) => /^[0-9]$/.test(character));
  if (isDigitSequence) {
    const digits = characters.map(Number);
    const ascending = digits.every((digit, index) => index === 0 || digit === (digits[index - 1]! + 1) % 10);
    const descending = digits.every((digit, index) => index === 0 || digit === (digits[index - 1]! + 9) % 10);
    return ascending || descending;
  }

  const isLetterSequence = characters.every((character) => /^[a-z]$/.test(character));
  if (isLetterSequence) {
    const letters = characters.map((character) => character.codePointAt(0)! - 97);
    const ascending = letters.every((letter, index) => index === 0 || letter === (letters[index - 1]! + 1) % 26);
    const descending = letters.every((letter, index) => index === 0 || letter === (letters[index - 1]! + 25) % 26);
    return ascending || descending;
  }

  return false;
}

function assertProductionDatabasePassword(encodedPassword: string): void {
  let password: string;
  try {
    password = decodeURIComponent(encodedPassword);
  } catch {
    throw new Error(
      'Production configuration error: DATABASE_URL password must be valid URL-encoded text',
    );
  }

  if (!password) {
    throw new Error(
      'Production configuration error: DATABASE_URL must contain a non-empty password when NODE_ENV=production',
    );
  }

  const characters = Array.from(password);
  if (characters.length < MIN_PRODUCTION_DATABASE_PASSWORD_LENGTH) {
    throw new Error(
      'Production configuration error: refusing to start with a default or weak database password in DATABASE_URL; password must be at least 16 characters',
    );
  }

  const normalized = password.toLowerCase();
  const distinctCharacterCount = new Set(characters).size;
  if (
    COMMON_PRODUCTION_DATABASE_PASSWORDS.has(normalized) ||
    distinctCharacterCount < MIN_PRODUCTION_DATABASE_PASSWORD_DISTINCT_CHARACTERS ||
    isPureRepeatedPattern(normalized) ||
    isPureSequentialPattern(normalized)
  ) {
    throw new Error(
      'Production configuration error: refusing to start with a default or weak database password in DATABASE_URL; use at least 6 distinct characters and avoid common, repeated, or sequential values',
    );
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = (
    env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development'
  ) as ServerConfig['nodeEnv'];

  const port = int(env.PORT, 8080);
  if (port < 0 || port > 65535) {
    throw new Error(`Invalid PORT "${env.PORT}": must be an integer between 0 and 65535`);
  }

  if (nodeEnv === 'production' && (!env.DATABASE_URL || !env.DATABASE_URL.trim())) {
    throw new Error(
      'Production configuration error: DATABASE_URL must be explicitly set when NODE_ENV=production',
    );
  }

  const rawDatabaseUrl =
    nodeEnv === 'test'
      ? env.TEST_DATABASE_URL?.trim() || env.DATABASE_URL?.trim() || DEFAULT_TEST_DATABASE_URL
      : env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const databaseUrl = validateDatabaseUrl(rawDatabaseUrl);
  const databaseSchema = env.DATABASE_SCHEMA?.trim() || undefined;

  if (nodeEnv === 'production') {
    const parsedDbUrl = new URL(databaseUrl);
    assertProductionDatabasePassword(parsedDbUrl.password);
  }

  if (nodeEnv === 'test' && !databaseSchema && !bool(env.ALLOW_TEST_ON_MAIN_DB, false)) {
    const dbName = new URL(databaseUrl).pathname.replace(/^\/+/, '');
    if (dbName === 'cardarena') {
      throw new Error(
        'Refusing to run test suite against primary "cardarena" database without DATABASE_SCHEMA isolation orTEST_DATABASE_URL',
      );
    }
  }

  const allowedOrigins = validateAllowedOrigins(env.ALLOWED_ORIGINS);
  const databaseSslCaFile = env.DATABASE_SSL_CA_FILE?.trim()
    ? resolveRepoPath(env.DATABASE_SSL_CA_FILE, env.DATABASE_SSL_CA_FILE.trim())
    : undefined;

  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    nodeEnv,
    databaseUrl,
    databaseSchema,
    databaseSsl: parseSslMode(env.DATABASE_SSL),
    databaseSslCaFile,
    databasePoolMax: Math.max(2, int(env.DATABASE_POOL_MAX, nodeEnv === 'test' ? 10 : 20)),
    migrationsDir: resolveRepoPath(env.MIGRATIONS_DIR, path.join('infra', 'migrations')),
    webDistDir: resolveRepoPath(env.WEB_DIST_DIR, path.join('apps', 'web', 'dist')),
    sessionTtlDays: Math.max(1, int(env.SESSION_TTL_DAYS, 7)),
    supportContact: parseSupportContact(env.SUPPORT_CONTACT),
    trustProxy: parseTrustProxy(env.TRUST_PROXY, nodeEnv),
    allowedOrigins,
    // No payment provider is implemented in this build, so these stay off even
    // if an operator sets the flags. This avoids fake purchases in the UI.
    paymentsEnabled: false,
    matchmakingEnabled: false,
    adsEnabled: bool(env.ADS_ENABLED, false) && false,
    enabledGames: parseEnabledGameIds(env.ENABLED_GAMES, 'primary'),
    roomIdleMinutes: Math.max(1, int(env.ROOM_IDLE_MINUTES, 30)),
    minValidMatchMoves: Math.max(0, int(env.MIN_VALID_MATCH_MOVES, 4)),
    minValidMatchSeconds: Math.max(0, int(env.MIN_VALID_MATCH_SECONDS, 30)),
    turnTimeoutSeconds: Math.max(0, num(env.TURN_TIMEOUT_SECONDS, 35)),
    afkTurnTimeoutSeconds: Math.max(0, num(env.AFK_TURN_TIMEOUT_SECONDS, 5)),
    maxConsecutiveAfkTurns: Math.max(1, int(env.MAX_CONSECUTIVE_AFK_TURNS, 3)),
    reconnectGraceSeconds: Math.max(0, num(env.RECONNECT_GRACE_SECONDS, 60)),
    invitationTtlMinutes: Math.max(1, int(env.INVITATION_TTL_MINUTES, 10)),
    maxPendingInvitesPerUser: Math.max(1, int(env.MAX_PENDING_INVITES_PER_USER, 20)),
    logMatchMoves: bool(env.LOG_MATCH_MOVES, false),
    rateLimits: {
      // Per-IP registration cap (conservative default 10/hr; configurable via RATE_LIMIT_REGISTER_PER_HOUR).
      registerPerHour: Math.max(1, int(env.RATE_LIMIT_REGISTER_PER_HOUR, 10)),
      loginPer15Minutes: int(env.RATE_LIMIT_LOGIN_PER_15_MIN, 40),
      loginPerUser15Minutes: Math.max(1, int(env.RATE_LIMIT_LOGIN_PER_USER_15_MIN, 12)),
      roomCreatesPerMinute: int(env.RATE_LIMIT_ROOM_CREATES_PER_MIN, 10),
      roomJoinsPerMinute: Math.max(1, int(env.RATE_LIMIT_ROOM_JOINS_PER_MIN, 15)),
      invitesPerMinute: Math.max(1, int(env.RATE_LIMIT_INVITES_PER_MIN, 10)),
      friendRequestsPerMinute: Math.max(1, int(env.RATE_LIMIT_FRIEND_REQUESTS_PER_MIN, 20)),
      publicApiPerMinute: Math.max(1, int(env.RATE_LIMIT_PUBLIC_API_PER_MIN, 120)),
      wsEventsPerWindow: int(env.RATE_LIMIT_WS_EVENTS, 60),
      wsUnauthPerIp: Math.max(1, int(env.RATE_LIMIT_WS_UNAUTH_PER_IP, 10)),
      wsAuthTimeoutMs: Math.max(250, int(env.WS_AUTH_TIMEOUT_MS, 5_000)),
    },
  };
}
