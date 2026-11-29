#!/usr/bin/env node
/**
 * One-command verification against a running server (default http://127.0.0.1:8080).
 * Checks health, registration, room creation/join, the shop boundary and the
 * documented "payments not configured" refusal. Creates throwaway accounts.
 *
 *   node scripts/smoke.mjs [baseUrl]
 */
const base = process.argv[2] ?? 'http://127.0.0.1:8080';
const suffix = Math.random().toString(36).slice(2, 8);
let failures = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name} ${detail}`);
  }
}

async function call(method, path, { token, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function register(name) {
  const result = await call('POST', '/auth/register', {
    body: { username: `smoke${suffix}${name}`.slice(0, 20), password: 'smoke test password', displayName: `Smoke ${name}` },
  });
  if (result.status !== 201) throw new Error(`register ${name}: ${result.status} ${JSON.stringify(result.body)}`);
  return result.body;
}

console.log(`CardArena smoke test against ${base}`);
const health = await call('GET', '/health');
check('health is ok', health.status === 200 && health.body.status === 'ok');

const config = await call('GET', '/config');
check('payments reported disabled', config.body.paymentsEnabled === false);
check('matchmaking reported disabled', config.body.matchmakingEnabled === false);

const host = await register('host');
check('registration returns a token', typeof host.token === 'string' && host.token.length > 30);

const me = await call('GET', '/me', { token: host.token });
check('profile requires and accepts the token', me.status === 200 && me.body.user.username.startsWith('smoke'));

const room = await call('POST', '/rooms', { token: host.token, body: { visibility: 'private' } });
check('room created with a six-character code', room.status === 201 && /^[A-Z0-9]{6}$/.test(room.body.room.code));

const guest = await register('guest');
const join = await call('POST', '/rooms/join', { token: guest.token, body: { code: room.body.room.code } });
check('second player joins the room', join.status === 200 && join.body.room.seats.filter(Boolean).length === 2);

const catalog = await call('GET', '/shop/catalog');
check('catalog lists cosmetics in both languages', catalog.body.items.length > 4 && catalog.body.items[0].name.fa.length > 0);

const purchase = await call('POST', '/shop/purchase', {
  token: host.token,
  body: { itemId: 'cb_midnight', receipt: { provider: 'google_play', payload: 'not-a-real-receipt' } },
});
check('purchases are refused with PAYMENTS_NOT_CONFIGURED', purchase.status === 501 && purchase.body.error.code === 'PAYMENTS_NOT_CONFIGURED');

const matchmaking = await call('POST', '/matchmaking/queue', { token: host.token });
check('matchmaking refuses instead of faking a queue', matchmaking.status === 501);

const unauth = await call('GET', '/me');
check('unauthenticated profile access is rejected', unauth.status === 401);

await call('POST', `/rooms/${room.body.room.code}/leave`, { token: guest.token });
await call('POST', `/rooms/${room.body.room.code}/leave`, { token: host.token });

if (failures > 0) {
  console.error(`Smoke test finished with ${failures} failure(s).`);
  process.exit(1);
}
console.log('Smoke test passed.');
