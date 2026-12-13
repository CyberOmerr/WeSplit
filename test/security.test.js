'use strict';
// End-to-end checks for the post-quantum API channel, admin sign-in and protected routes.
// Runs the real server against a throwaway database:  npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wesplit-test-'));
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.PQ_REQUIRED = '1';
process.env.WESPLIT_ENV_FILE = path.join(process.env.DATA_DIR, '.env'); // never create the project's real .env
process.env.TRUST_PROXY = '1'; // lets a test pretend to be on another network with X-Forwarded-For
process.env.PSX_OFFLINE = '1';

let base, server, PQ;
const realFetch = globalThis.fetch;
const app = require('../server/index.js');

/** A tiny browser: keeps cookies, speaks the PQ channel through the real client code. */
function browser(ip) {
  const jar = {};
  const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = async (url, init = {}) => {
    const net = ip ? { 'x-forwarded-for': ip } : {};
    const res = await realFetch(base + url, { ...init, redirect: 'manual', headers: { ...(init.headers || {}), ...net, cookie: cookieHeader() } });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return res;
  };
  const csrf = async () => { if (!jar.ws_csrf) await raw('/api/auth/csrf'); return jar.ws_csrf; };
  let ch;
  async function api(p, { method = 'GET', body, seal = true, sessionHeader = true } = {}) {
    if (!ch) {
      globalThis.fetch = (u, init) => raw(u, init); // the client code uses relative URLs
      try { ch = await PQ.ready(csrf, { fresh: true }); } finally { globalThis.fetch = realFetch; }
    }
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') headers['X-CSRF-Token'] = await csrf();
    if (sessionHeader) headers['X-PQ-Session'] = ch.sid;
    let payload;
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(seal ? PQ.seal(ch, method, p, body) : body); }
    const res = await raw('/api' + p, { method, headers, body: payload });
    let data = await res.json().catch(() => ({}));
    const sealed = res.headers.get('x-pq') === '1';
    if (sealed) data = PQ.open(ch, method, p, data.pq);
    return { status: res.status, data, sealed, payload };
  }
  return { api, raw, jar, channel: () => ch };
}

before(async () => {
  PQ = await import('../client/pq-client.js');
  await new Promise(r => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  require('../server/db').db.close(); // Windows can't delete an open database file
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* temp dir: the OS cleans it */ }
});

test('PQ handshake works and replies are sealed', async () => {
  const b = browser();
  const r = await b.api('/auth/status');
  assert.equal(r.status, 200);
  assert.equal(r.sealed, true, 'reply should be PQ-sealed');
  assert.deepEqual(r.data, { signedIn: false, admin: false });
  const key = await (await fetch(base + '/api/pq/key')).json();
  assert.match(key.alg, /ML-KEM-768/);
  assert.equal(Buffer.from(key.publicKey, 'base64url').length, 1216);
});

test('plain-text form posts are refused when PQ is required', async () => {
  const b = browser();
  const r = await b.api('/auth/login', { method: 'POST', body: { email: 'a@b.co', password: 'x' }, seal: false, sessionHeader: false });
  assert.equal(r.status, 428);
});

test('tampered and replayed sealed requests are rejected', async () => {
  const b = browser();
  const first = await b.api('/contact', { method: 'POST', body: { name: 'Test Person', email: 't@example.test', subject: 'Hello there', message: 'A message long enough.' } });
  assert.equal(first.status, 201);
  const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': b.jar.ws_csrf, 'X-PQ-Session': b.channel().sid };
  const replay = await b.raw('/api/contact', { method: 'POST', headers, body: first.payload });
  assert.equal(replay.status, 409);
  const box = JSON.parse(first.payload).pq;
  const bad = box.slice(0, 40) + (box[40] === 'A' ? 'B' : 'A') + box.slice(41);
  const tampered = await b.raw('/api/contact', { method: 'POST', headers, body: JSON.stringify({ pq: bad }) });
  assert.equal(tampered.status, 400);
  // A box sealed for one endpoint can't be used on another
  const moved = await b.raw('/api/auth/login', { method: 'POST', headers, body: first.payload });
  assert.equal(moved.status, 400);
});

test('admin must use Admin sign-in; members cannot use it', async () => {
  const m = browser();
  const reg = await m.api('/auth/register', { method: 'POST', body: { name: 'Member One', email: 'member@test.local', password: 'member-pass-1', terms: true } });
  assert.equal(reg.status, 201);
  const m2 = browser();
  const denied = await m2.api('/auth/admin-login', { method: 'POST', body: { email: 'member@test.local', password: 'member-pass-1' } });
  assert.equal(denied.status, 403);
  assert.equal(m2.jar.ws_session, undefined, 'no session for a refused admin sign-in');

  const a = browser();
  const wrongForm = await a.api('/auth/login', { method: 'POST', body: { email: 'admin@test.local', password: 'admin-pass-123' } });
  assert.equal(wrongForm.status, 403);
  assert.equal(wrongForm.data.useAdmin, true);
  assert.equal(a.jar.ws_session, undefined);
  const ok = await a.api('/auth/admin-login', { method: 'POST', body: { email: 'admin@test.local', password: 'admin-pass-123' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.redirect, '/admin');
  const viaApp = await browser().api('/auth/admin-login', { method: 'POST', body: { email: 'admin@test.local', password: 'admin-pass-123', next: '/app' } });
  assert.equal(viaApp.data.redirect, '/admin', 'admins land on the console, not the member dashboard');
  assert.ok(a.jar.ws_session);
});

test('protected pages and APIs', async () => {
  const anon = browser();
  let r = await anon.raw('/admin');
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /^\/auth\?mode=admin&next=%2Fadmin/);
  r = await anon.raw('/app');
  assert.equal(r.status, 302);
  assert.equal((await anon.raw('/assets/js/pages/admin.js')).status, 404);
  assert.equal((await anon.api('/portfolio')).status, 401);

  const m = browser();
  await m.api('/auth/login', { method: 'POST', body: { email: 'member@test.local', password: 'member-pass-1' } });
  assert.equal((await m.raw('/app')).status, 200);
  assert.equal((await m.raw('/admin')).status, 404, 'members get a 404 for the admin page');
  assert.equal((await m.api('/admin/stats')).status, 403);
  assert.equal((await m.raw('/assets/js/pages/admin.js')).status, 404);

  const a = browser();
  await a.api('/auth/admin-login', { method: 'POST', body: { email: 'admin@test.local', password: 'admin-pass-123' } });
  r = await a.raw('/admin');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/app#/admin');
  assert.equal((await a.api('/admin/stats')).status, 200);
});

test('responses only carry the data that is needed', async () => {
  const m = browser();
  await m.api('/auth/login', { method: 'POST', body: { email: 'member@test.local', password: 'member-pass-1' } });
  const me = (await m.api('/auth/me')).data.user;
  assert.deepEqual(Object.keys(me).sort(), ['avatarUrl', 'birthYear', 'email', 'handle', 'mode', 'name', 'role', 'theme']);
  await m.api('/rentals', { method: 'POST', body: { title: 'Flat 2', city: 'Lahore', type: 'Apartment', monthlyRent: 50000, status: 'vacant' } });
  const rental = (await m.api('/rentals')).data.rentals[0];
  assert.equal(rental.user_id, undefined);
  assert.equal(rental.created_at, undefined);

  const a = browser();
  await a.api('/auth/admin-login', { method: 'POST', body: { email: 'admin@test.local', password: 'admin-pass-123' } });
  const users = (await a.api('/admin/users')).data.users;
  const member = users.find(u => u.name === 'Member One');
  assert.equal(member.email, 'me••••@test.local', 'emails are masked in the admin user list');
  assert.equal(member.locked_until, undefined);
});

// ---------------------------------------------------------------------------------------------
// Fixes from the December 2026 security review
// ---------------------------------------------------------------------------------------------
const clerk = require('../server/clerk');
const { db } = require('../server/db');
const C = require('../server/crypto');

/** Pretend Clerk is set up: the "token" is just the identity Clerk would have verified. */
function socialSignIn(b, who) {
  return b.api('/auth/clerk', { method: 'POST', body: { token: JSON.stringify(who) } });
}

test('social sign-in can not be hijacked by signing up first with someone else\'s email', async () => {
  const saved = { enabled: clerk.ENABLED, identify: clerk.identify };
  clerk.ENABLED = true;
  clerk.identify = async token => ({ provider: 'google', name: 'Someone', ...JSON.parse(token) });
  try {
    // 1. An attacker signs up with the victim's email and a password they know
    const attacker = browser('10.0.1.1');
    const reg = await attacker.api('/auth/register', { method: 'POST', body: { name: 'Not Sara', email: 'sara@victim.test', password: 'attacker-pass-1', terms: true } });
    assert.equal(reg.status, 201);
    assert.equal((await attacker.api('/auth/me')).data.user.email, 'sara@victim.test');

    // 2. The real owner signs in with Google, which has verified the address
    const sara = browser('10.0.1.2');
    const first = await socialSignIn(sara, { email: 'sara@victim.test', clerkId: 'user_sara' });
    assert.equal(first.status, 200);
    assert.equal(first.data.claimed, true);
    assert.equal(first.data.redirect, '/app#/settings/account', 'sent to Settings to choose a password');
    const profile = (await sara.api('/me/profile')).data.profile;
    assert.equal(profile.hasPassword, false);

    // 3. The attacker is out: their session is dead and their password no longer works
    assert.equal((await attacker.api('/portfolio')).status, 401);
    const again = await browser('10.0.1.1').api('/auth/login', { method: 'POST', body: { email: 'sara@victim.test', password: 'attacker-pass-1' } });
    assert.equal(again.status, 401);

    // 4. Sara signs in again with the same Google account: same account, no second takeover
    const second = await socialSignIn(browser('10.0.1.2'), { email: 'sara@victim.test', clerkId: 'user_sara' });
    assert.equal(second.status, 200);
    assert.equal(second.data.claimed, false);

    // 5. A different Google account for the same address (reassigned mailbox, re-registered domain) is refused
    const other = await socialSignIn(browser('10.0.1.3'), { email: 'sara@victim.test', clerkId: 'user_someone_else' });
    assert.equal(other.status, 409);

    // 6. Sara sets her first password without knowing the attacker's, then can sign in with it
    const set = await sara.api('/me/password', { method: 'PATCH', body: { newPassword: 'sara-own-pass-1' } });
    assert.equal(set.status, 200);
    const pw = await browser('10.0.1.2').api('/auth/login', { method: 'POST', body: { email: 'sara@victim.test', password: 'sara-own-pass-1' } });
    assert.equal(pw.status, 200);
    // ...and from now on changing it needs the current one
    const noCurrent = await sara.api('/me/password', { method: 'PATCH', body: { newPassword: 'another-pass-2' } });
    assert.equal(noCurrent.status, 403);

    // New members through Google get a verified, linked account without a password
    const fresh = await socialSignIn(browser('10.0.1.4'), { email: 'new@social.test', clerkId: 'user_new' });
    assert.equal(fresh.status, 201);
    const row = db.prepare('SELECT email_verified, clerk_id, has_password FROM users WHERE email_hash=?').get(C.blind('new@social.test'));
    assert.deepEqual({ ...row }, { email_verified: 1, clerk_id: 'user_new', has_password: 0 });

    // Team accounts still can't use social sign-in
    const adm = await socialSignIn(browser('10.0.1.5'), { email: 'admin@test.local', clerkId: 'user_admin' });
    assert.equal(adm.status, 403);
  } finally {
    clerk.ENABLED = saved.enabled;
    clerk.identify = saved.identify;
  }
});

test('failed sign-ins lock only the guessing network and never reveal whether an email exists', async () => {
  const owner = browser('10.0.2.1');
  assert.equal((await owner.api('/auth/register', { method: 'POST', body: { name: 'Lock Owner', email: 'owner@lock.test', password: 'owner-pass-1', terms: true } })).status, 201);

  const attacker = browser('10.0.2.66');
  const tries = async email => { let r; for (let i = 0; i < 6; i++) r = await attacker.api('/auth/login', { method: 'POST', body: { email, password: 'wrong-guess-1' } }); return r; };
  const real = await tries('owner@lock.test');
  const fake = await tries('nobody@lock.test');
  assert.equal(real.status, 423);
  assert.equal(fake.status, 423, 'unknown emails are locked the same way');
  assert.equal(real.data.error, fake.data.error, 'same message either way');

  // The owner, on their own network, is not locked out
  const ok = await browser('10.0.2.1').api('/auth/login', { method: 'POST', body: { email: 'owner@lock.test', password: 'owner-pass-1' } });
  assert.equal(ok.status, 200);
});

test('dashboard code can not be fetched through path tricks', async () => {
  const anon = browser();
  for (const u of ['/assets/js//app.js', '/assets/js//pages/admin.js', '/assets/js/pages//admin.js', '/assets/js/./app.js',
    '/assets/js/pages/admin%2ejs', '/assets/js/pages/ADMIN.js', '/assets/js/pages/admin.js.', '/assets/js/pages%5cadmin.js', '/assets/js/%2e%2e/js/app.js']) {
    assert.equal((await anon.raw(u)).status, 404, `anonymous ${u}`);
  }
  assert.equal((await anon.raw('/assets/js/landing.js')).status, 200, 'public scripts still load');

  const m = browser();
  await m.api('/auth/login', { method: 'POST', body: { email: 'member@test.local', password: 'member-pass-1' } });
  for (const u of ['/assets/js/pages/admin%2ejs', '/assets/js/pages//admin.js', '/assets/js/pages/Admin.js', '/assets/js/pages/admin.js.']) {
    assert.equal((await m.raw(u)).status, 404, `member ${u}`);
  }
  assert.equal((await m.raw('/assets/js/pages/dashboard.js')).status, 200);
});

test('simultaneous sign-ups with one email give a clean "already exists"', async () => {
  // Open each browser's secure channel first (the test helper's handshake isn't safe to run in parallel)
  const browsers = [1, 2, 3].map(i => browser(`10.0.3.${i}`));
  for (const b of browsers) await b.api('/auth/status');
  const statuses = await Promise.all(browsers.map(b => b.api('/auth/register', {
    method: 'POST', body: { name: 'Race Person', email: 'race@test.local', password: 'race-pass-1', terms: true } }).then(r => r.status)));
  assert.deepEqual(statuses.sort(), [201, 409, 409]);
});

test('a malformed secure-channel handshake is refused, not a server error', async () => {
  const b = browser();
  await b.raw('/api/auth/csrf');
  const { kid } = await (await realFetch(base + '/api/pq/key')).json();
  const res = await b.raw('/api/pq/handshake', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': b.jar.ws_csrf },
    body: JSON.stringify({ kid, cipherText: Buffer.alloc(1120).toString('base64url') }) });
  assert.equal(res.status, 400);
});

test('the simulated payment gateway is closed when payments are off', async () => {
  const m = browser('10.0.4.1');
  await m.api('/auth/login', { method: 'POST', body: { email: 'member@test.local', password: 'member-pass-1' } });
  const prop = (await m.api('/properties')).data.properties[0];
  process.env.PAYMENTS_MODE = 'off';
  try {
    const r = await m.api('/payments', { method: 'POST', body: { idempotencyKey: 'test-payments-off-0001', propertyId: prop.id, shares: 1, method: 'bank' } });
    assert.equal(r.status, 503);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM orders WHERE idempotency_key='test-payments-off-0001'").get().n, 0);
  } finally { delete process.env.PAYMENTS_MODE; }
});
