import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig, validateDatabaseUrl } from '../src/config.js';

const databaseUrlFor = (password: string, database = 'cardarena') =>
  `postgresql://cardarena:${encodeURIComponent(password)}@127.0.0.1:5432/${database}`;

const rejectedProductionPasswords = [
  ['empty', ''],
  ['short', 'aB3dE5gH7jK9mN'],
  ['default cardarena, case-insensitive', 'CARDARENA'],
  ['default password, case-insensitive', 'PASSWORD'],
  ['default changeme, case-insensitive', 'ChangeMe'],
  ['default postgres, case-insensitive', 'POSTGRES'],
  ['default admin, case-insensitive', 'ADMIN'],
  ['12345678', '12345678'],
  ['qwerty', 'QWERTY'],
  ['letmein', 'LetMeIn'],
  ['cardarena123', 'CardArena123'],
  ['postgres123', 'Postgres123'],
  ['long common default', 'PASSWORD12345678'],
  ['fewer than six distinct characters', 'a'.repeat(16)],
  ['repeated cycle', '7272727272727272'],
  ['ascending alphabet sequence', 'abcdefghijklmnop'],
  ['descending alphabet sequence', 'ponmlkjihgfedcba'],
  ['sequential digits with wrap', '1234567890123456'],
  ['descending sequential digits with wrap', '9876543210987654'],
] as const;

describe('optional support contact configuration', () => {
  it('defaults to empty and accepts a trimmed contact up to 200 characters', () => {
    expect(loadConfig({ NODE_ENV: 'test' }).supportContact).toBe('');
    expect(loadConfig({ NODE_ENV: 'test', SUPPORT_CONTACT: ' help@example.test ' }).supportContact).toBe(
      'help@example.test',
    );
    expect(loadConfig({ NODE_ENV: 'test', SUPPORT_CONTACT: 'x'.repeat(200) }).supportContact).toHaveLength(200);
  });

  it.each([
    ['over 200 characters', 'x'.repeat(201)],
    ['control characters', 'support\n@example.test'],
  ])('rejects %s', (_label, contact) => {
    expect(() => loadConfig({ NODE_ENV: 'test', SUPPORT_CONTACT: contact })).toThrow(/Invalid SUPPORT_CONTACT/);
  });
});

describe('production DATABASE_URL password quality', () => {
  it.each(rejectedProductionPasswords)('rejects %s without echoing the password', (_label, password) => {
    let thrown: unknown;
    try {
      loadConfig({ NODE_ENV: 'production', DATABASE_URL: databaseUrlFor(password) });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const message = (thrown as Error).message;
    expect(message).toMatch(/Production configuration error: .*DATABASE_URL/);
    if (password) expect(message).not.toContain(password);
  });

  it('accepts a random 32-character hexadecimal password', () => {
    const password = randomBytes(16).toString('hex');
    expect(password).toHaveLength(32);
    expect(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: databaseUrlFor(password) })).not.toThrow();
  });

  it('URL-decodes the password before applying the quality rules', () => {
    const decodedPassword = `${randomBytes(16).toString('hex')}@`;
    const encodedPassword = encodeURIComponent(decodedPassword);
    expect(encodedPassword).toContain('%40');
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: `postgresql://cardarena:${encodedPassword}@127.0.0.1:5432/cardarena`,
      }),
    ).not.toThrow();
  });

  it.each(['development', 'test'] as const)('keeps the gate bypassed in %s', (nodeEnv) => {
    const database = nodeEnv === 'test' ? 'cardarena_test' : 'cardarena';
    expect(() =>
      loadConfig({ NODE_ENV: nodeEnv, DATABASE_URL: databaseUrlFor('72727272', database) }),
    ).not.toThrow();
  });

  it('does not echo credentials for a malformed DATABASE_URL scheme', () => {
    const secret = 'never-print-this-value';
    let thrown: unknown;
    try {
      validateDatabaseUrl(`https://user:${secret}@example.test/db`);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error).message).toContain('expected a PostgreSQL connection URI');
    expect((thrown as Error).message).not.toContain(secret);
  });
});
