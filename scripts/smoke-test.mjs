#!/usr/bin/env node
/**
 * Super Admin app smoke + attack tests.
 *
 *   node scripts/smoke-test.mjs [http://127.0.0.1:3101]
 *
 * Expects a local admin-app server with DEMO_MODE=on (embedded PGlite,
 * seeded from the same migrations + seed as the main app). Covers:
 *   - login page + panel render, auth redirects
 *   - login (wrong password 401, correct 200 + tt_super cookie)
 *   - list / create / get / set-status / extend (happy path + validation)
 *   - cancel needs confirm; cancel blocks; reactivate restores; expiry works
 *   - auth bypass (no cookie 401), cookie tampering (forged / edited /
 *     wrong-secret signed → 401), CSRF foreign Origin → 403
 *   - SQLi payloads → 422 / no 500, rate limit → 429 after 10 wrong logins
 *   - logout clears the session
 *
 * Exit code 1 on any failure.
 */
import { createHmac } from 'node:crypto';

const BASE = process.argv[2] ?? 'http://127.0.0.1:3101';
const SUPER_EMAIL = 'superadmin@test.local';
const SUPER_PASSWORD = process.env.TEST_SUPERADMIN_PASSWORD ?? 'Test@1234';
const RUN = Date.now().toString(36);

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, extra = '') {
  pass++;
  console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`);
}
function bad(name, detail) {
  fail++;
  failures.push(`${name}: ${detail}`);
  console.log(`  ✗ ${name} — ${detail}`);
}
function check(name, condition, detail = '') {
  condition ? ok(name, detail) : bad(name, detail || 'assertion failed');
}

function jar() {
  const store = new Map();
  return {
    header: () => [...store.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
    absorb(res) {
      for (const cookie of res.headers.getSetCookie?.() ?? []) {
        const [pair] = cookie.split(';');
        const i = pair.indexOf('=');
        store.set(pair.slice(0, i), pair.slice(i + 1));
      }
    },
    get: (k) => store.get(k),
    set: (k, v) => store.set(k, v),
    delete: (k) => store.delete(k),
  };
}

async function call(method, path, { body, cookies, headers } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      ...(cookies ? { cookie: cookies.header() } : {}),
      origin: BASE,
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  cookies?.absorb(res);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** Signs a super-admin-shaped cookie payload with a WRONG secret. */
function wrongSecretCookie() {
  const payload = { sub: '00000000-0000-4000-8000-000000000001', email: SUPER_EMAIL, name: 'Fake', sa: true, exp: Date.now() + 3600_000 };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', 'definitely-not-the-real-secret').update(body).digest('base64url');
  return `${body}.${sig}`;
}

async function main() {
  console.log(`\nTableTap Super Admin smoke tests → ${BASE}\n`);

  const health = await call('GET', '/api/health');
  check('health is ok', health.status === 200 && health.json.ok === true, `status ${health.status}`);

  const seed = await call('POST', '/api/demo/seed-superadmin');
  check('demo super admin seed works', seed.status === 200, `status ${seed.status} ${seed.json.error ?? ''}`);

  // ---------------------------------------------------------------- pages + auth
  console.log('1. Pages + auth');
  const loginPage = await call('GET', '/login');
  check('login page loads', loginPage.status === 200 && loginPage.text.includes('Super Admin'), `status ${loginPage.status}`);
  const panelNoAuth = await call('GET', '/');
  check('panel without a cookie redirects to /login', [303, 307].includes(panelNoAuth.status), `status ${panelNoAuth.status}`);
  const noAuth = await call('GET', '/api/superadmin/list');
  check('list without a cookie is 401', noAuth.status === 401, `status ${noAuth.status}`);
  const wrongPw = await call('POST', '/api/superadmin/login', {
    body: { email: SUPER_EMAIL, password: 'Wrong@1234' },
  });
  check('wrong super admin password is 401', wrongPw.status === 401, `status ${wrongPw.status}`);

  const superJar = jar();
  const superLogin = await call('POST', '/api/superadmin/login', {
    body: { email: SUPER_EMAIL, password: SUPER_PASSWORD },
    cookies: superJar,
  });
  check('super admin signs in', superLogin.status === 200, `status ${superLogin.status} ${superLogin.json.error ?? ''}`);
  check('super admin cookie is set', Boolean(superJar.get('tt_super')));
  const panelAuth = await call('GET', '/', { cookies: superJar });
  check('panel loads with a cookie', panelAuth.status === 200, `status ${panelAuth.status}`);
  const loginAuthed = await call('GET', '/login', { cookies: superJar });
  check('login page redirects to panel when signed in', [303, 307].includes(loginAuthed.status), `status ${loginAuthed.status}`);

  // ---------------------------------------------------------------- list + create
  console.log('2. List + create');
  const list = await call('GET', '/api/superadmin/list', { cookies: superJar });
  const spice = (list.json.data?.restaurants ?? []).find((r) => r.slug === 'spice-route');
  check('list shows the seeded Spice Route', list.status === 200 && Boolean(spice), `status ${list.status}`);
  check('Spice Route is active', spice?.status === 'active', spice?.status);

  const slugB = `test-dhaba-${RUN}`;
  const created = await call('POST', '/api/superadmin/create', {
    body: {
      name: 'Test Dhaba',
      slug: slugB,
      phone: '+91 90000 00000',
      ownerName: 'Test Owner',
      ownerEmail: `owner-${RUN}@test.local`,
      ownerPassword: 'Test@1234',
      planMonths: 12,
    },
    cookies: superJar,
  });
  check('super admin creates restaurant B', created.status === 200, `status ${created.status} ${created.json.error ?? ''}`);
  const restaurantB = created.json.data?.restaurantId;
  check('create returns the restaurant id', Boolean(restaurantB));

  const dup = await call('POST', '/api/superadmin/create', {
    body: {
      name: 'Dup Dhaba',
      slug: slugB,
      ownerName: 'Dup',
      ownerEmail: `dup-${RUN}@test.local`,
      ownerPassword: 'Test@1234',
      planMonths: 12,
    },
    cookies: superJar,
  });
  check('duplicate slug is 409', dup.status === 409, `status ${dup.status}`);

  const getB = await call('GET', `/api/superadmin/restaurant?id=${restaurantB}`, { cookies: superJar });
  check('get restaurant B works', getB.status === 200 && getB.json.data?.restaurant?.slug === slugB, `status ${getB.status}`);
  const getUnknown = await call('GET', '/api/superadmin/restaurant?id=00000000-0000-4000-8000-000000000099', { cookies: superJar });
  check('get unknown restaurant is 404', getUnknown.status === 404, `status ${getUnknown.status}`);
  const getSqli = await call('GET', `/api/superadmin/restaurant?id=' OR '1'='1`, { cookies: superJar });
  check('SQLi in restaurant id is rejected (422)', getSqli.status === 422, `status ${getSqli.status}`);

  // ---------------------------------------------------------------- set-status / extend
  console.log('3. Cancel / reactivate / extend');
  const noConfirm = await call('POST', '/api/superadmin/set-status', {
    body: { restaurantId: restaurantB, status: 'cancelled' },
    cookies: superJar,
  });
  check('cancel without confirm is refused (400)', noConfirm.status === 400, `status ${noConfirm.status}`);
  const badStatus = await call('POST', '/api/superadmin/set-status', {
    body: { restaurantId: restaurantB, status: 'hacked' },
    cookies: superJar,
  });
  check('invalid status value is rejected (422)', badStatus.status === 422, `status ${badStatus.status}`);
  const unknownStatus = await call('POST', '/api/superadmin/set-status', {
    body: { restaurantId: '00000000-0000-4000-8000-000000000099', status: 'cancelled', confirm: true },
    cookies: superJar,
  });
  check('set-status on unknown restaurant is 404', unknownStatus.status === 404, `status ${unknownStatus.status}`);

  const cancelled = await call('POST', '/api/superadmin/set-status', {
    body: { restaurantId: restaurantB, status: 'cancelled', confirm: true, reason: 'non-payment (test)' },
    cookies: superJar,
  });
  check('cancel with confirm works', cancelled.status === 200, `status ${cancelled.status} ${cancelled.json.error ?? ''}`);
  const listCancelled = await call('GET', '/api/superadmin/list', { cookies: superJar });
  const rowCancelled = (listCancelled.json.data?.restaurants ?? []).find((r) => r.id === restaurantB);
  check('list shows B as cancelled', rowCancelled?.status === 'cancelled', rowCancelled?.status);

  const yesterday = new Date(Date.now() - 86400_000).toISOString();
  const expired = await call('POST', '/api/superadmin/extend', {
    body: { restaurantId: restaurantB, planEndsAt: yesterday },
    cookies: superJar,
  });
  check('extend accepts a past end date (expiry)', expired.status === 200, `status ${expired.status}`);
  const listExpired = await call('GET', '/api/superadmin/list', { cookies: superJar });
  const rowExpired = (listExpired.json.data?.restaurants ?? []).find((r) => r.id === restaurantB);
  check('cancelled B stays cancelled (not flipped to expired)', rowExpired?.status === 'cancelled', rowExpired?.status);

  const reactivated = await call('POST', '/api/superadmin/set-status', {
    body: { restaurantId: restaurantB, status: 'active', extendMonths: 12 },
    cookies: superJar,
  });
  check('reactivate with extension works', reactivated.status === 200, `status ${reactivated.status} ${reactivated.json.error ?? ''}`);
  const listActive = await call('GET', '/api/superadmin/list', { cookies: superJar });
  const rowActive = (listActive.json.data?.restaurants ?? []).find((r) => r.id === restaurantB);
  check('list shows B active again', rowActive?.status === 'active', rowActive?.status);

  const nextYear = new Date(Date.now() + 365 * 86400_000).toISOString();
  const renewed = await call('POST', '/api/superadmin/extend', {
    body: { restaurantId: restaurantB, planEndsAt: nextYear },
    cookies: superJar,
  });
  check('extend to next year works', renewed.status === 200, `status ${renewed.status}`);

  // ---------------------------------------------------------------- SQLi in create
  console.log('4. SQL injection in create');
  for (const payload of [`' OR '1'='1`, `'; DROP TABLE restaurants; --`]) {
    const r = await call('POST', '/api/superadmin/create', {
      body: { name: payload, slug: `sqli-${RUN}-${payload.length}`, ownerName: 'Test Owner', ownerEmail: `sq${RUN}${payload.length}@t.local`, ownerPassword: 'Test@1234', planMonths: 12 },
      cookies: superJar,
    });
    check(`restaurant name ${JSON.stringify(payload.slice(0, 14))} → no SQL error`, r.status !== 500 && !/syntax error/i.test(r.json.error ?? ''), `status ${r.status}`);
  }

  // ---------------------------------------------------------------- auth bypass / tampering / CSRF
  console.log('5. Auth bypass, tampering, CSRF');
  const staffLike = jar();
  staffLike.set('tt_staff', 'forged.payload.here');
  const esc = await call('GET', '/api/superadmin/list', { cookies: staffLike });
  check('a staff-shaped cookie cannot list restaurants (401)', esc.status === 401, `status ${esc.status}`);

  const forged = jar();
  forged.set('tt_super', 'forged.payload.here');
  const f1 = await call('GET', '/api/superadmin/list', { cookies: forged });
  check('forged super cookie is rejected', f1.status === 401, `status ${f1.status}`);
  const tampered = jar();
  const realCookie = superJar.get('tt_super') ?? '';
  const flipped = realCookie.slice(0, 10) + (realCookie[10] === 'A' ? 'B' : 'A') + realCookie.slice(11);
  tampered.set('tt_super', flipped);
  const f2 = await call('GET', '/api/superadmin/list', { cookies: tampered });
  check('edited super cookie (bad signature) is rejected', f2.status === 401, `status ${f2.status}`);
  const wrongSecret = jar();
  wrongSecret.set('tt_super', wrongSecretCookie());
  const f3 = await call('GET', '/api/superadmin/list', { cookies: wrongSecret });
  check('cookie signed with a wrong secret is rejected', f3.status === 401, `status ${f3.status}`);

  const evil = { origin: 'https://evil.example' };
  const c1 = await call('POST', '/api/superadmin/set-status', {
    body: { restaurantId: restaurantB, status: 'cancelled', confirm: true },
    cookies: superJar,
    headers: evil,
  });
  check('cancel with foreign Origin is blocked (403)', c1.status === 403, `status ${c1.status}`);
  const c2 = await call('POST', '/api/superadmin/login', {
    body: { email: SUPER_EMAIL, password: SUPER_PASSWORD },
    headers: evil,
  });
  check('login with foreign Origin is blocked (403)', c2.status === 403, `status ${c2.status}`);

  // ---------------------------------------------------------------- rate limit + logout
  console.log('6. Rate limit + logout');
  const bruteEmail = `brute-${RUN}@test.local`;
  let lastStatus = 0;
  for (let i = 0; i < 10; i++) {
    const r = await call('POST', '/api/superadmin/login', { body: { email: bruteEmail, password: 'Wrong@1234' } });
    lastStatus = r.status;
  }
  check('10 wrong logins → rate limited (429)', lastStatus === 429, `last status ${lastStatus}`);

  const loggedOut = await call('POST', '/api/superadmin/logout', { cookies: superJar });
  check('logout works', loggedOut.status === 200, `status ${loggedOut.status}`);
  const afterLogout = await call('GET', '/api/superadmin/list', { cookies: superJar });
  check('list after logout is 401 (cookie cleared)', afterLogout.status === 401, `status ${afterLogout.status}`);

  console.log('\n────────────────────────────────────────────────────');
  console.log(`  ${pass} passed · ${fail} failed`);
  if (fail) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  • ${f}`);
  }
  console.log('');
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error('Super Admin smoke test crashed:', err);
  process.exit(1);
});
