/**
 * Asynchronous password hashing with Node's built-in `crypto.scrypt`
 * (memory-hard KDF executed off the main event loop on libuv worker threads).
 *
 * Format: scrypt$<N>$<r>$<p>$<salt-b64>$<hash-b64>. Parameters are stored with
 * each hash so they can be raised later without invalidating existing passwords.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

export const SCRYPT_N = 32768;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
const N = SCRYPT_N;
const R = SCRYPT_R;
const P = SCRYPT_P;
const KEY_LEN = 64;
const SALT_LEN = 16;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_BYTES = 1024;
const MAX_MEM = 64 * 1024 * 1024;
const MAX_CONCURRENT_SCRYPT = 4;

const COMMON_PASSWORDS = new Set([
  'password',
  'password12',
  'password123',
  'password1234',
  '1234567890',
  '12345678901',
  '123456789012',
  '0987654321',
  'qwertyuiop',
  'qwerty1234',
  'qwerty12345',
  'admin12345',
  'letmein123',
  'letmein1234',
  'welcome123',
  'welcome1234',
  'cardarena1',
  'cardarena12',
  'cardarena123',
  'abcdefghij',
  'iloveyou12',
]);

export function validatePasswordStrength(
  password: string,
  username?: string,
): { valid: boolean; reason?: string } {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, reason: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return { valid: false, reason: 'Password is too long' };
  }
  const normalized = password.trim().toLowerCase();
  if (normalized.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, reason: `Password must be at least ${MIN_PASSWORD_LENGTH} non-whitespace characters` };
  }
  if (username && normalized === username.trim().toLowerCase()) {
    return { valid: false, reason: 'Password must not match your username' };
  }
  if (COMMON_PASSWORDS.has(normalized)) {
    return { valid: false, reason: 'Password is too common; please choose a stronger passphrase' };
  }
  if (/^(.)\1+$/.test(normalized)) {
    return { valid: false, reason: 'Password must not consist of a single repeated character' };
  }
  return { valid: true };
}

export function needsRehash(stored: string): boolean {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return true;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  return n < SCRYPT_N || r < SCRYPT_R || p < SCRYPT_P;
}

let activeScryptCount = 0;
const waitQueue: Array<() => void> = [];

async function withScryptSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeScryptCount >= MAX_CONCURRENT_SCRYPT) {
    await new Promise<void>((resolve) => waitQueue.push(resolve));
  }
  activeScryptCount += 1;
  try {
    return await fn();
  } finally {
    activeScryptCount -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}

/**
 * Precomputed valid-format dummy hash (16-byte salt, 64-byte key, N=16384, r=8, p=1)
 * used when verifying login attempts for non-existent usernames so KDF work and
 * output length match real accounts.
 */
export const DUMMY_PASSWORD_HASH = `scrypt$${N}$${R}$${P}$${Buffer.alloc(SALT_LEN, 0x5a).toString('base64')}$${Buffer.alloc(KEY_LEN, 0xa5).toString('base64')}`;

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('password too short');
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new Error('password too long');
  }
  const salt = randomBytes(SALT_LEN);
  const derived = await withScryptSlot(() =>
    scryptAsync(password, salt, KEY_LEN, { N, r: R, p: P, maxmem: MAX_MEM }),
  );
  return ['scrypt', N, R, P, salt.toString('base64'), derived.toString('base64')].join('$');
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value >= 2 && (value & (value - 1)) === 0;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) return false;

  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  if (!nRaw || !rRaw || !pRaw || !saltRaw || !hashRaw) return false;

  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!isPowerOfTwo(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (n > 1 << 18 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  if (128 * n * r + 128 * r * p > MAX_MEM) return false;

  const salt = Buffer.from(saltRaw, 'base64');
  const expected = Buffer.from(hashRaw, 'base64');
  if (salt.length < 8 || salt.length > 64 || expected.length < 16 || expected.length > 128) {
    return false;
  }

  try {
    const derived = await withScryptSlot(() =>
      scryptAsync(password, salt, expected.length, { N: n, r, p, maxmem: MAX_MEM }),
    );
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
