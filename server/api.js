'use strict';
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, tx, audit } = require('./db');
const S = require('./security');
const { upload, avatarUpload, saveImages, saveAvatar, removeFile } = require('./uploads');
const C = require('./crypto');
const { CITIES, areaDetails } = require('./seed-data');
const psx = require('./psx');
const clerk = require('./clerk');
const pq = require('./pq');
const loginGuard = require('./login-guard');

const router = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isUnique = e => String(e?.message).includes('UNIQUE');

/**
 * 'test': the simulated gateway below (no money moves). 'off': checkout is closed.
 * Defaults to 'test' in development and 'off' in production, so the simulator can never take orders on
 * a live site by accident. Connect a real payment provider before setting anything else in production.
 */
function paymentsMode() {
  const v = String(process.env.PAYMENTS_MODE || '').trim().toLowerCase();
  if (v === 'test' || v === 'off') return v;
  return S.IS_PROD ? 'off' : 'test';
}

const PROPERTY_TYPES = ['Residential', 'Apartment', 'Commercial', 'Holiday Home', 'Plot'];
const PLATFORM_FEE = 0.015; // 1.5% on purchases
const MGMT_FEE = 0.10; // 10% of rent retained for property management
const CITY_IDS = CITIES.map(c => c.id);

function shapeProperty(p) {
  const sharePrice = Math.round(p.value / p.total_shares);
  const grossYield = p.value ? (p.monthly_rent * 12) / p.value * 100 : 0;
  return {
    id: p.id, title: p.title, description: p.description, city: p.city,
    cityName: CITIES.find(c => c.id === p.city)?.name || p.city, area: p.area, type: p.type,
    value: p.value, totalShares: p.total_shares, availableShares: p.available_shares,
    sharePrice, monthlyRent: p.monthly_rent, appreciation: p.appreciation,
    grossYield: Math.round(grossYield * 100) / 100,
    netYield: Math.round(grossYield * (1 - MGMT_FEE) * 100) / 100,
    fundedPct: Math.round((1 - p.available_shares / p.total_shares) * 1000) / 10,
    beds: p.beds, sizeSqft: p.size_sqft, images: JSON.parse(p.images || '[]'),
    status: p.status, featured: !!p.featured, createdAt: p.created_at,
  };
}

// ======================= AUTH =======================
router.get('/auth/csrf', (req, res) => {
  const t = req.cookies[S.CSRF_COOKIE] || S.issueCsrf(res);
  res.json({ ok: true, token: t });
});

// ---- Post-quantum channel (see server/pq.js) ----
router.get('/pq/key', S.limiters.pq, (_req, res) => {
  const { alg, kid, publicKey } = pq.info();
  res.set('Cache-Control', 'no-store').json({ alg, kid, publicKey });
});
router.post('/pq/handshake', S.limiters.pq, (req, res) => {
  const r = pq.handshake(String(req.body.kid || ''), String(req.body.cipherText || '').slice(0, 4096));
  if (!r) return res.status(400).json({ error: 'Secure channel could not be opened. Please refresh the page.' });
  res.json(r);
});

// Only what the dashboard shell needs about the signed-in member
router.get('/auth/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const { name, email, role, birth_year, handle, avatar, theme, mode } = req.user;
  res.json({ user: { name, email, role, birthYear: birth_year, handle, avatarUrl: avatarUrl(avatar), theme, mode } });
});

// Public pages only need to know whether someone is signed in, not who they are
router.get('/auth/status', (req, res) => {
  res.json({ signedIn: !!req.user, admin: req.user?.role === 'admin' });
});

const avatarUrl = a => (a ? `/media/${a}` : null);

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 128) throw new S.ValidationError('Password must be 8–128 characters');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new S.ValidationError('Password must contain letters and numbers');
}

router.post('/auth/register', S.limiters.auth, wrap(async (req, res) => {
  const name = S.str(req.body, 'name', { min: 2, max: 80, label: 'Name' });
  const email = S.email(req.body);
  checkPassword(req.body.password);
  if (req.body.terms !== 'on' && req.body.terms !== true)
    throw new S.ValidationError('Please accept the Terms & Conditions and Privacy Policy');
  // IP cap: limit number of new accounts per IP per day
  const ipKey = C.ipHash(req.ip);
  const { n } = db.prepare("SELECT COUNT(*) n FROM users WHERE reg_ip=? AND created_at > datetime('now','-1 day')").get(ipKey);
  if (n >= S.MAX_ACCOUNTS_PER_IP_PER_DAY) {
    audit(null, 'register.ip_cap', email, req.ip);
    return res.status(429).json({ error: 'Account limit reached for this network today. Please try again tomorrow.' });
  }
  if (db.prepare('SELECT 1 FROM users WHERE email_hash=?').get(C.blind(email)))
    return res.status(409).json({ error: 'An account with this email already exists' });
  const hash = await bcrypt.hash(req.body.password, 12);
  // email_verified stays 0: nobody has proved they own this address yet (see /auth/clerk)
  let r;
  try {
    r = db.prepare("INSERT INTO users(name,email,email_hash,password_hash,reg_ip,terms_accepted_at) VALUES(?,?,?,?,?,datetime('now'))")
      .run(name, C.enc(email), C.blind(email), hash, ipKey);
  } catch (e) {
    // Two sign-ups for the same email at the same moment: the second one loses the race
    if (isUnique(e)) return res.status(409).json({ error: 'An account with this email already exists' });
    throw e;
  }
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
  audit(user.id, 'register', null, req.ip);
  S.issueSession(res, user);
  res.status(201).json({ ok: true, redirect: S.safeRedirect(req.body.next) });
}));

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 12);

/**
 * Email + password sign-in, shared by the member form and the admin form.
 * Admin accounts can only sign in through the admin form, and the admin form only accepts admin
 * accounts. Which one an account is, is only revealed after the right password.
 */
async function passwordLogin(req, res, { admin }) {
  const email = S.email(req.body);
  const pw = typeof req.body.password === 'string' ? req.body.password.slice(0, 128) : '';
  const emailHash = C.blind(email);
  const ipKey = C.ipHash(req.ip);
  const user = db.prepare('SELECT * FROM users WHERE email_hash=?').get(emailHash);
  const now = Date.now();
  // Locks are counted per email and network (server/login-guard.js), for known and unknown emails alike,
  // so a stranger can't lock a member out and the reply never shows whether an account exists.
  const wait = loginGuard.lockedFor(emailHash, ipKey, now);
  if (wait) {
    return res.status(423).json({ error: `Too many failed attempts. Try again in ${Math.ceil(wait / 60000)} min.` });
  }
  const ok = await bcrypt.compare(pw, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    const locked = loginGuard.recordFailure(emailHash, ipKey, now);
    if (user) {
      // locked_until is only shown to admins (user list); it does not block sign-in by itself
      if (locked) db.prepare('UPDATE users SET locked_until=? WHERE id=?').run(now + locked, user.id);
      audit(user.id, locked ? 'login.locked' : 'login.failed', null, req.ip);
    }
    return res.status(401).json({ error: 'Incorrect email or password' });
  }
  loginGuard.recordSuccess(emailHash, ipKey);
  db.prepare('UPDATE users SET failed_logins=0, locked_until=0 WHERE id=?').run(user.id);
  const isAdmin = user.role === 'admin';
  if (admin && !isAdmin) {
    audit(user.id, 'login.admin_denied', null, req.ip);
    return res.status(403).json({ error: 'This account does not have admin access. Use the member sign-in.' });
  }
  if (!admin && isAdmin) {
    audit(user.id, 'login.admin_wrong_form', null, req.ip);
    return res.status(403).json({ error: 'This is a team account. Use Admin sign-in below.', useAdmin: true });
  }
  audit(user.id, admin ? 'login.admin' : 'login', null, req.ip);
  S.issueSession(res, user);
  // Admins land on the console, unless they were sent here from a specific page
  const next = admin && (!req.body.next || req.body.next === '/app') ? '/admin' : req.body.next;
  res.json({ ok: true, redirect: S.safeRedirect(next, admin ? '/admin' : '/app') });
}
router.post('/auth/login', S.limiters.auth, wrap((req, res) => passwordLogin(req, res, { admin: false })));
router.post('/auth/admin-login', S.limiters.adminAuth, S.limiters.auth, wrap((req, res) => passwordLogin(req, res, { admin: true })));

// ---- Google / Apple / Facebook sign-in through Clerk ----
router.get('/auth/clerk/config', (_req, res) => {
  res.json(clerk.ENABLED ? { enabled: true, publishableKey: clerk.PK } : { enabled: false });
});

// Origins a Clerk token may have been issued for (its "azp" claim)
function clerkOrigins() {
  const hosts = String(process.env.PUBLIC_HOSTS || 'localhost,127.0.0.1').split(',').map(h => h.trim()).filter(Boolean);
  const port = process.env.PORT || 3000;
  const out = [];
  for (const h of hosts) {
    out.push(`https://${h}`);
    if (!S.IS_PROD) out.push(`http://${h}:${port}`, `http://${h}`);
  }
  return out;
}

router.post('/auth/clerk', S.limiters.auth, wrap(async (req, res) => {
  if (!clerk.ENABLED) return res.status(404).json({ error: 'Google, Apple and Facebook sign-in are not set up' });
  const token = typeof req.body.token === 'string' ? req.body.token.slice(0, 4096) : '';
  if (!token) throw new S.ValidationError('Missing sign-in token');
  let who;
  try { who = await clerk.identify(token, clerkOrigins()); }
  catch (e) {
    audit(null, 'login.clerk_failed', e.message === 'unverified' ? 'unverified email' : 'bad token', req.ip);
    return res.status(401).json({ error: e.message === 'unverified'
      ? 'That account has no verified email address. Verify it with the provider, or sign in with email.'
      : 'Sign-in could not be confirmed. Please try again.' });
  }
  // Which WeSplit account this is. An email match alone is never enough to get into an existing account:
  //  1. Already linked: match on the Google/Apple/Facebook account itself (its Clerk user id), not the email.
  //  2. Not linked, email matches an account whose owner proved the address: link it.
  //  3. Not linked, email matches an account nobody proved (an email sign-up): the person now proving the
  //     address takes it over. Its password is removed and every other session signed out, so whoever
  //     created it, possibly an attacker who signed up with someone else's email, loses access.
  //  4. Email matches an account linked to a *different* social account (e.g. a Google account made later
  //     for a reassigned mailbox or a re-registered domain): refuse.
  const blocked = u => {
    // Team accounts always need their password (Admin sign-in); a social login is never enough for admin access
    audit(u.id, 'login.clerk_admin_blocked', who.provider, req.ip);
    return res.status(403).json({ error: 'Team accounts must use Admin sign-in with their password.' });
  };
  let user = db.prepare('SELECT * FROM users WHERE clerk_id=?').get(who.clerkId);
  let outcome = 'login';
  if (user && user.role === 'admin') return blocked(user);
  if (!user) {
    const byEmail = db.prepare('SELECT * FROM users WHERE email_hash=?').get(C.blind(who.email));
    if (byEmail && byEmail.role === 'admin') return blocked(byEmail);
    if (byEmail && byEmail.clerk_id) {
      audit(byEmail.id, 'login.clerk_conflict', who.provider, req.ip);
      return res.status(409).json({ error: 'This email is already connected to a different Google, Apple or Facebook account. Sign in with that one, or with your email and password.' });
    }
    if (byEmail && byEmail.email_verified) {
      db.prepare('UPDATE users SET clerk_id=? WHERE id=?').run(who.clerkId, byEmail.id);
      outcome = 'linked';
    } else if (byEmail) {
      const hash = await clerk.unusablePasswordHash();
      db.prepare(`UPDATE users SET clerk_id=?, email_verified=1, password_hash=?, has_password=0,
        token_version=token_version+1, failed_logins=0, locked_until=0 WHERE id=?`).run(who.clerkId, hash, byEmail.id);
      outcome = 'claimed';
    } else {
      // New member. Same daily per-network cap as email sign-up
      const ipKey = C.ipHash(req.ip);
      const { n } = db.prepare("SELECT COUNT(*) n FROM users WHERE reg_ip=? AND created_at > datetime('now','-1 day')").get(ipKey);
      if (n >= S.MAX_ACCOUNTS_PER_IP_PER_DAY) {
        audit(null, 'register.ip_cap', who.email, req.ip);
        return res.status(429).json({ error: 'Account limit reached for this network today. Please try again tomorrow.' });
      }
      const hash = await clerk.unusablePasswordHash();
      try {
        db.prepare(`INSERT INTO users(name,email,email_hash,password_hash,reg_ip,terms_accepted_at,email_verified,clerk_id,has_password)
          VALUES(?,?,?,?,?,datetime('now'),1,?,0)`).run(who.name, C.enc(who.email), C.blind(who.email), hash, ipKey, who.clerkId);
      } catch (e) {
        if (isUnique(e)) return res.status(409).json({ error: 'This sign-in is already being processed. Please try again.' });
        throw e;
      }
      outcome = 'created';
    }
    user = db.prepare('SELECT * FROM users WHERE clerk_id=?').get(who.clerkId);
  }
  const action = { login: 'login.clerk', linked: 'login.clerk', created: 'register.clerk', claimed: 'account.claimed' }[outcome];
  audit(user.id, action, who.provider, req.ip);
  S.issueSession(res, user);
  // A taken-over account has no password now: send the owner to Settings to choose one
  const redirect = outcome === 'claimed' ? '/app#/settings/account' : S.safeRedirect(req.body.next);
  res.status(outcome === 'created' ? 201 : 200).json({ ok: true, created: outcome === 'created', claimed: outcome === 'claimed', redirect });
}));

router.post('/auth/logout', (req, res) => {
  if (req.user) {
    // invalidate every outstanding token for this user
    db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id=?').run(req.user.id);
    audit(req.user.id, 'logout', null, req.ip);
  }
  S.clearSession(res);
  res.json({ ok: true });
});

router.patch('/auth/profile', S.requireAuth, S.limiters.write, (req, res) => {
  const name = S.str(req.body, 'name', { min: 2, max: 80, label: 'Name' });
  const by = S.int(req.body, 'birthYear', { min: 1930, max: new Date().getFullYear() - 16, required: false, label: 'Birth year' });
  db.prepare('UPDATE users SET name=?, birth_year=? WHERE id=?').run(name, by, req.user.id);
  res.json({ ok: true });
});

// ======================= PUBLIC-ish DATA =======================
router.get('/areas', (_req, res) => {
  res.json({ cities: CITIES.map(c => ({ id: c.id, name: c.name, province: c.province, lat: c.lat, lng: c.lng, zoom: c.zoom,
    areas: c.areas.map(a => ({ name: a[0], lat: a[1], lng: a[2], pricePerMarla: a[3] * 100000 })) })) });
});

router.get('/areas/:city/:area', (req, res) => {
  const d = areaDetails(String(req.params.city), String(req.params.area));
  if (!d) return res.status(404).json({ error: 'Area not found' });
  res.json(d);
});

// Everything below requires a signed-in user
router.use((req, res, next) => {
  if (req.path === '/contact' && req.method === 'POST') return next(); // contact form works signed-out too
  return S.requireAuth(req, res, next);
});

// ======================= MARKETPLACE =======================
router.get('/properties', (req, res) => {
  const q = req.query;
  const where = ["status='live'"]; const args = [];
  if (q.city && CITY_IDS.includes(q.city)) { where.push('city=?'); args.push(q.city); }
  if (q.type && PROPERTY_TYPES.includes(q.type)) { where.push('type=?'); args.push(q.type); }
  let rows = db.prepare(`SELECT * FROM properties WHERE ${where.join(' AND ')}`).all(...args).map(shapeProperty);
  const minP = Number(q.minShare), maxP = Number(q.maxShare), minY = Number(q.minYield);
  if (Number.isFinite(minP) && q.minShare) rows = rows.filter(p => p.sharePrice >= minP);
  if (Number.isFinite(maxP) && q.maxShare) rows = rows.filter(p => p.sharePrice <= maxP);
  if (Number.isFinite(minY) && q.minYield) rows = rows.filter(p => p.netYield >= minY);
  if (q.available === '1') rows = rows.filter(p => p.availableShares > 0);
  if (q.q) { const s = S.cleanText(q.q, { max: 60 }).toLowerCase(); rows = rows.filter(p => (p.title + ' ' + p.area + ' ' + p.cityName).toLowerCase().includes(s)); }
  const sorts = {
    featured: (a, b) => b.featured - a.featured || b.id - a.id,
    yield: (a, b) => b.netYield - a.netYield,
    growth: (a, b) => b.appreciation - a.appreciation,
    priceAsc: (a, b) => a.value - b.value,
    priceDesc: (a, b) => b.value - a.value,
    funded: (a, b) => b.fundedPct - a.fundedPct,
  };
  rows.sort(sorts[q.sort] || sorts.featured);
  res.json({ properties: rows, types: PROPERTY_TYPES, cities: CITIES.map(c => ({ id: c.id, name: c.name })) });
});

router.get('/properties/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM properties WHERE id=?').get(Number(req.params.id));
  if (!p || (p.status !== 'live' && p.owner_id !== req.user.id && req.user.role !== 'admin'))
    return res.status(404).json({ error: 'Property not found' });
  const h = db.prepare('SELECT shares, invested FROM holdings WHERE user_id=? AND property_id=?').get(req.user.id, p.id);
  const investors = db.prepare('SELECT COUNT(*) n FROM holdings WHERE property_id=? AND shares>0').get(p.id).n;
  res.json({ property: { ...shapeProperty(p), myShares: h?.shares || 0, investors } });
});

// User submits their own property for listing (admin approval required)
router.post('/properties', S.limiters.upload, upload.array('images', 4), wrap(async (req, res) => {
  const b = req.body;
  const city = S.oneOf(b, 'city', CITY_IDS, 'City');
  const data = {
    title: S.str(b, 'title', { min: 5, max: 100, label: 'Title' }),
    description: S.str(b, 'description', { min: 20, max: 2000, multiline: true, label: 'Description' }),
    city, area: S.str(b, 'area', { min: 2, max: 60, label: 'Area' }),
    type: S.oneOf(b, 'type', PROPERTY_TYPES, 'Property type'),
    value: S.int(b, 'value', { min: 1000000, max: 50e9, label: 'Property value' }),
    total_shares: S.int(b, 'totalShares', { min: 10, max: 1000000, label: 'Number of shares' }),
    monthly_rent: S.int(b, 'monthlyRent', { min: 0, max: 1e9, label: 'Monthly rent' }),
    beds: S.int(b, 'beds', { min: 0, max: 50, label: 'Bedrooms' }),
    size_sqft: S.int(b, 'sizeSqft', { min: 50, max: 1e6, label: 'Size' }),
    contact_phone: S.str(b, 'contactPhone', { min: 10, max: 15, label: 'Phone' }),
  };
  if (!/^\+?\d{10,14}$/.test(data.contact_phone)) throw new S.ValidationError('Phone must be digits only, e.g. 03001234567');
  const images = saveImages(req.files);
  const r = db.prepare(`INSERT INTO properties(title,description,city,area,type,value,total_shares,available_shares,monthly_rent,
    beds,size_sqft,contact_phone,images,owner_id,status,appreciation) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',8)`)
    .run(data.title, data.description, data.city, data.area, data.type, data.value, data.total_shares, data.total_shares,
      data.monthly_rent, data.beds, data.size_sqft, C.enc(data.contact_phone), JSON.stringify(images), req.user.id);
  audit(req.user.id, 'property.submit', `#${r.lastInsertRowid}`, req.ip);
  res.status(201).json({ ok: true, id: Number(r.lastInsertRowid), message: 'Submitted! Our team will review your listing within 48 hours.' });
}));

router.get('/my/properties', (req, res) => {
  const rows = db.prepare('SELECT * FROM properties WHERE owner_id=? ORDER BY id DESC').all(req.user.id);
  res.json({ properties: rows.map(p => ({ ...shapeProperty(p), adminNote: C.dec(p.admin_note) })) });
});

// ======================= PAYMENTS =======================
function luhn(num) {
  let sum = 0, dbl = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let d = num.charCodeAt(i) - 48; if (dbl) { d *= 2; if (d > 9) d -= 9; } sum += d; dbl = !dbl;
  }
  return sum % 10 === 0;
}

/**
 * Simulated payment gateway (test mode). Swap with a real PSP (e.g. a card acquirer, JazzCash
 * or Easypaisa API) by replacing this function. Raw card numbers are never stored.
 */
function chargeGateway(method, details, amount) {
  if (method === 'card') {
    const number = String(details.cardNumber || '').replace(/\s+/g, '');
    const exp = String(details.cardExpiry || '');
    const cvc = String(details.cardCvc || '');
    if (!/^\d{16}$/.test(number) || !luhn(number)) throw new S.ValidationError('Card number is invalid');
    const m = exp.match(/^(\d{2})\s*\/\s*(\d{2})$/);
    if (!m || +m[1] < 1 || +m[1] > 12) throw new S.ValidationError('Expiry must be MM/YY');
    const expDate = new Date(2000 + +m[2], +m[1], 1);
    if (expDate <= new Date()) throw new S.ValidationError('Card has expired');
    if (!/^\d{3,4}$/.test(cvc)) throw new S.ValidationError('CVC is invalid');
    if (number === '4000000000000002') return { ok: false, reason: 'Card declined by issuer', detail: `card •••• ${number.slice(-4)}` };
    return { ok: true, detail: `card •••• ${number.slice(-4)}` };
  }
  if (method === 'jazzcash' || method === 'easypaisa') {
    const mobile = String(details.mobile || '').replace(/[\s-]/g, '');
    if (!/^03\d{9}$/.test(mobile)) throw new S.ValidationError('Mobile wallet number must look like 03XXXXXXXXX');
    return { ok: true, detail: `${method} ${mobile.slice(0, 4)}•••${mobile.slice(-2)}` };
  }
  if (method === 'bank') return { ok: true, detail: 'bank transfer (IBFT)' };
  throw new S.ValidationError('Unsupported payment method');
}

function shapeOrder(o) {
  return { id: o.id, propertyId: o.property_id, propertyTitle: o.title, shares: o.shares, sharePrice: o.share_price,
    amount: o.amount, fee: o.fee, total: o.total, method: o.method, methodDetail: C.dec(o.method_detail), status: o.status,
    paymentRef: o.payment_ref, createdAt: o.created_at };
}

router.post('/payments', S.limiters.payment, (req, res) => {
  if (paymentsMode() !== 'test') {
    return res.status(503).json({ error: 'Payments are not available yet. No money has been taken.' });
  }
  const key = String(req.body.idempotencyKey || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(key)) throw new S.ValidationError('Missing payment session key — please reopen checkout');

  // 1) Idempotency: the same checkout session can never be charged twice.
  const prior = db.prepare('SELECT o.*, p.title FROM orders o JOIN properties p ON p.id=o.property_id WHERE idempotency_key=?').get(key);
  if (prior) {
    if (prior.user_id !== req.user.id) return res.status(409).json({ error: 'Payment session conflict' });
    return res.status(prior.status === 'paid' ? 200 : 402).json({ replay: true, order: shapeOrder(prior), error: prior.status === 'paid' ? undefined : 'Payment was declined' });
  }

  const propertyId = S.int(req.body, 'propertyId', { min: 1, label: 'Property' });
  const shares = S.int(req.body, 'shares', { min: 1, max: 100000, label: 'Shares' });
  const method = S.oneOf(req.body, 'method', ['card', 'jazzcash', 'easypaisa', 'bank'], 'Payment method');

  // 2) Duplicate guard: identical purchase within 20 seconds with a different key is blocked.
  const dup = db.prepare(`SELECT id FROM orders WHERE user_id=? AND property_id=? AND shares=? AND status='paid'
    AND created_at > datetime('now','-20 seconds')`).get(req.user.id, propertyId, shares);
  if (dup && !req.body.confirmDuplicate)
    return res.status(409).json({ error: 'You just made this exact purchase. To buy again, confirm it is intentional.', duplicate: true });

  const p = db.prepare("SELECT * FROM properties WHERE id=? AND status='live'").get(propertyId);
  if (!p) return res.status(404).json({ error: 'Property is not available' });
  if (shares > p.available_shares) return res.status(409).json({ error: `Only ${p.available_shares} shares are left` });

  const sharePrice = Math.round(p.value / p.total_shares);
  const amount = sharePrice * shares;
  const fee = Math.round(amount * PLATFORM_FEE);
  const total = amount + fee;
  if (req.body.expectedTotal !== undefined && Number(req.body.expectedTotal) !== total)
    return res.status(409).json({ error: 'Price changed since you opened checkout. Please review the new total.' });

  const charge = chargeGateway(method, req.body, total);
  const ref = 'WS-' + crypto.randomBytes(6).toString('hex').toUpperCase();

  // 3) Atomic: inventory check-and-decrement, order and holding in one transaction.
  try {
    const order = tx(() => {
      if (charge.ok) {
        const u = db.prepare('UPDATE properties SET available_shares = available_shares - ? WHERE id=? AND available_shares >= ?')
          .run(shares, propertyId, shares);
        if (u.changes !== 1) { const e = new Error('Not enough shares left'); e.status = 409; e.expose = true; throw e; }
      }
      const r = db.prepare(`INSERT INTO orders(user_id,property_id,shares,share_price,amount,fee,total,method,method_detail,status,idempotency_key,payment_ref)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.user.id, propertyId, shares, sharePrice, amount, fee, total, method, C.enc(charge.detail),
        charge.ok ? 'paid' : 'failed', key, ref);
      if (charge.ok) {
        db.prepare(`INSERT INTO holdings(user_id,property_id,shares,invested) VALUES(?,?,?,?)
          ON CONFLICT(user_id,property_id) DO UPDATE SET shares=shares+excluded.shares, invested=invested+excluded.invested`)
          .run(req.user.id, propertyId, shares, amount);
      }
      return db.prepare('SELECT o.*, p.title FROM orders o JOIN properties p ON p.id=o.property_id WHERE o.id=?').get(r.lastInsertRowid);
    });
    audit(req.user.id, charge.ok ? 'payment.paid' : 'payment.failed', `${ref} ${total}`, req.ip);
    if (!charge.ok) return res.status(402).json({ error: charge.reason, order: shapeOrder(order) });
    res.status(201).json({ ok: true, order: shapeOrder(order) });
  } catch (e) {
    if (String(e.message).includes('UNIQUE') && String(e.message).includes('idempotency_key'))
      return res.status(409).json({ error: 'This payment is already being processed' });
    throw e;
  }
});

// ======================= PORTFOLIO =======================
router.get('/portfolio', (req, res) => {
  const holdings = db.prepare(`SELECT h.shares, h.invested, h.first_bought, p.* FROM holdings h
    JOIN properties p ON p.id=h.property_id WHERE h.user_id=? AND h.shares>0`).all(req.user.id).map(h => {
    const sp = shapeProperty(h);
    const ownership = h.shares / h.total_shares;
    return { property: sp, shares: h.shares, invested: h.invested, firstBought: h.first_bought,
      ownershipPct: Math.round(ownership * 1e6) / 1e4, currentValue: sp.sharePrice * h.shares,
      monthlyIncome: Math.floor(h.monthly_rent * (1 - MGMT_FEE) * ownership) };
  });
  const orders = db.prepare(`SELECT o.*, p.title FROM orders o JOIN properties p ON p.id=o.property_id
    WHERE o.user_id=? ORDER BY o.id DESC LIMIT 50`).all(req.user.id).map(shapeOrder);
  const payouts = db.prepare(`SELECT y.period, y.amount, y.shares, y.created_at, p.title FROM payouts y
    JOIN properties p ON p.id=y.property_id WHERE y.user_id=? ORDER BY y.period DESC, y.id DESC LIMIT 100`).all(req.user.id);
  const totals = {
    invested: holdings.reduce((s, h) => s + h.invested, 0),
    currentValue: holdings.reduce((s, h) => s + h.currentValue, 0),
    monthlyIncome: holdings.reduce((s, h) => s + h.monthlyIncome, 0),
    earned: payouts.reduce((s, p) => s + p.amount, 0),
    properties: holdings.length,
  };
  res.json({ holdings, orders, payouts, totals, mgmtFeePct: MGMT_FEE * 100, platformFeePct: PLATFORM_FEE * 100 });
});

// ======================= RENTALS (user's own rental properties) =======================
const RENTAL_TYPES = ['House', 'Apartment', 'Shop', 'Office', 'Plot', 'Other'];
function rentalBody(b) {
  return {
    title: S.str(b, 'title', { min: 2, max: 80, label: 'Title' }),
    city: S.str(b, 'city', { min: 2, max: 40, label: 'City' }),
    address: S.str(b, 'address', { required: false, max: 160, label: 'Address' }),
    type: S.oneOf(b, 'type', RENTAL_TYPES, 'Type'),
    monthly_rent: S.int(b, 'monthlyRent', { min: 0, max: 1e9, label: 'Monthly rent' }),
    tenant: S.str(b, 'tenant', { required: false, max: 80, label: 'Tenant' }),
    lease_end: (() => { const v = String(b.leaseEnd || ''); if (!v) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw new S.ValidationError('Lease end must be a date'); return v; })(),
    status: S.oneOf(b, 'status', ['occupied', 'vacant', 'maintenance'], 'Status'),
  };
}
router.get('/rentals', (req, res) => {
  const rows = db.prepare('SELECT id,title,city,address,type,monthly_rent,tenant,lease_end,status FROM rentals WHERE user_id=? ORDER BY id DESC').all(req.user.id)
    .map(r => ({ ...r, title: C.dec(r.title), address: C.dec(r.address), tenant: C.dec(r.tenant) }));
  res.json({ rentals: rows, types: RENTAL_TYPES });
});
router.post('/rentals', S.limiters.write, (req, res) => {
  const { n } = db.prepare('SELECT COUNT(*) n FROM rentals WHERE user_id=?').get(req.user.id);
  if (n >= 200) return res.status(400).json({ error: 'Rental limit reached' });
  const d = rentalBody(req.body);
  const r = db.prepare('INSERT INTO rentals(user_id,title,city,address,type,monthly_rent,tenant,lease_end,status) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(req.user.id, C.enc(d.title), d.city, C.enc(d.address), d.type, d.monthly_rent, C.enc(d.tenant), d.lease_end, d.status);
  res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) });
});
router.put('/rentals/:id', S.limiters.write, (req, res) => {
  const d = rentalBody(req.body);
  const r = db.prepare('UPDATE rentals SET title=?,city=?,address=?,type=?,monthly_rent=?,tenant=?,lease_end=?,status=? WHERE id=? AND user_id=?')
    .run(C.enc(d.title), d.city, C.enc(d.address), d.type, d.monthly_rent, C.enc(d.tenant), d.lease_end, d.status, Number(req.params.id), req.user.id);
  if (!r.changes) return res.status(404).json({ error: 'Rental not found' });
  res.json({ ok: true });
});
router.delete('/rentals/:id', S.limiters.write, (req, res) => {
  const r = db.prepare('DELETE FROM rentals WHERE id=? AND user_id=?').run(Number(req.params.id), req.user.id);
  if (!r.changes) return res.status(404).json({ error: 'Rental not found' });
  res.json({ ok: true });
});

// ======================= PSX =======================
router.get('/psx', wrap(async (_req, res) => { res.json({ stocks: await psx.overview() }); }));
router.get('/psx/:symbol', wrap(async (req, res) => {
  const s = await psx.series(String(req.params.symbol).toUpperCase());
  if (!s) return res.status(404).json({ error: 'Unknown symbol' });
  res.json(s);
}));

// ======================= CONTACT & MEETINGS =======================
router.post('/contact', S.limiters.contact, (req, res) => {
  if (req.body.website) return res.json({ ok: true }); // honeypot field: bots fill it, humans don't
  const name = S.str(req.body, 'name', { min: 2, max: 80, label: 'Name' });
  const email = S.email(req.body);
  const subject = S.str(req.body, 'subject', { min: 3, max: 120, label: 'Subject' });
  const message = S.str(req.body, 'message', { min: 10, max: 3000, multiline: true, allowLinks: true, label: 'Message' });
  db.prepare('INSERT INTO contacts(user_id,name,email,subject,message,ip) VALUES(?,?,?,?,?,?)')
    .run(req.user?.id ?? null, C.enc(name), C.enc(email), C.enc(subject), C.enc(message), C.ipHash(req.ip));
  res.status(201).json({ ok: true, message: 'Thanks! Our team will get back to you within one business day.' });
});

const SLOT_HOURS = [10, 11, 12, 14, 15, 16, 17];
const pktNow = () => new Date(Date.now() + 5 * 3600 * 1000); // Asia/Karachi = UTC+5, no DST
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
router.get('/meetings/slots', (req, res) => {
  const date = String(req.query.date || '');
  if (!validDate(date)) return res.status(400).json({ error: 'Invalid date' });
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  if (day === 0) return res.json({ date, slots: [], note: 'We are closed on Sundays' });
  const booked = new Set(db.prepare("SELECT slot FROM meetings WHERE status='scheduled' AND slot LIKE ?").all(date + '%').map(r => r.slot));
  const now = pktNow().toISOString().slice(0, 16);
  const slots = SLOT_HOURS.map(h => { const slot = `${date}T${String(h).padStart(2, '0')}:00`;
    return { slot, time: `${String(h).padStart(2, '0')}:00`, available: !booked.has(slot) && slot > now }; });
  res.json({ date, slots, timezone: 'PKT (UTC+5)' });
});
router.post('/meetings', S.limiters.meeting, (req, res) => {
  const slot = String(req.body.slot || '');
  const m = slot.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):00$/);
  if (!m || !validDate(m[1]) || !SLOT_HOURS.includes(+m[2])) throw new S.ValidationError('Please pick a valid time slot');
  if (new Date(m[1] + 'T00:00:00Z').getUTCDay() === 0) throw new S.ValidationError('We are closed on Sundays');
  if (slot <= pktNow().toISOString().slice(0, 16)) throw new S.ValidationError('That time has already passed');
  const maxDate = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  if (m[1] > maxDate) throw new S.ValidationError('Meetings can be booked up to 60 days ahead');
  const topic = S.str(req.body, 'topic', { min: 3, max: 120, label: 'Topic' });
  const mode = S.oneOf(req.body, 'mode', ['video', 'phone', 'office'], 'Meeting type');
  const notes = S.str(req.body, 'notes', { required: false, max: 1000, multiline: true, allowLinks: true, label: 'Notes' });
  const { n } = db.prepare("SELECT COUNT(*) n FROM meetings WHERE user_id=? AND status='scheduled'").get(req.user.id);
  if (n >= 3) return res.status(400).json({ error: 'You already have 3 upcoming meetings. Cancel one to book another.' });
  try {
    const r = db.prepare('INSERT INTO meetings(user_id,name,email,topic,slot,mode,notes) VALUES(?,?,?,?,?,?,?)')
      .run(req.user.id, C.enc(req.user.name), C.enc(req.user.email), C.enc(topic), slot, mode, C.enc(notes));
    res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Sorry, that slot was just taken. Please pick another.' });
    throw e;
  }
});
router.get('/meetings/mine', (req, res) => {
  res.json({ meetings: db.prepare('SELECT id,topic,slot,mode,notes,status,created_at FROM meetings WHERE user_id=? ORDER BY slot DESC').all(req.user.id)
    .map(m => ({ ...m, topic: C.dec(m.topic), notes: C.dec(m.notes) })) });
});
router.post('/meetings/:id/cancel', S.limiters.write, (req, res) => {
  const r = db.prepare("UPDATE meetings SET status='cancelled' WHERE id=? AND user_id=? AND status='scheduled'").run(Number(req.params.id), req.user.id);
  if (!r.changes) return res.status(404).json({ error: 'Meeting not found' });
  res.json({ ok: true });
});

require('./account')(router, { wrap, checkPassword, avatarUrl, avatarUpload, saveAvatar, removeFile });
require('./help')(router);

module.exports = { router, shapeProperty, shapeOrder, PROPERTY_TYPES, MGMT_FEE, CITY_IDS };
