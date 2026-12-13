'use strict';
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { db } = require('./db');
const C = require('./crypto');

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
const IS_PROD = process.env.NODE_ENV === 'production';
// Secure (HTTPS-only) cookies whenever the app is served over HTTPS
const USE_HTTPS = IS_PROD || process.env.HTTPS === '1';
const SESSION_COOKIE = 'ws_session';
const CSRF_COOKIE = 'ws_csrf';
const SESSION_TTL_SEC = 60 * 60 * 12; // 12h for members
const ADMIN_SESSION_TTL_SEC = 60 * 60 * 4; // admins are signed out sooner
const ttlFor = user => (user?.role === 'admin' ? ADMIN_SESSION_TTL_SEC : SESSION_TTL_SEC);

// ---------- Input hygiene / anti-phishing / link-injection ----------
const URL_RE = /\b((?:https?|ftp|file|javascript|data|vbscript):\/?\/?[^\s]*|www\.[^\s]+|[a-z0-9-]+\.(?:com|net|org|io|xyz|top|ru|cn|tk|pk|info|biz|click|link|app|online|site)(?:\/[^\s]*)?)/gi;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g;

class ValidationError extends Error {
  constructor(msg) { super(msg); this.status = 400; this.expose = true; }
}

/** Strip HTML tags, control chars and bidi overrides; normalise whitespace. */
function cleanText(v, { max = 500, multiline = false } = {}) {
  if (v === undefined || v === null) return '';
  let s = String(v).normalize('NFKC').replace(CONTROL_RE, '');
  s = s.replace(/<[^>]*>/g, '').replace(/[<>]/g, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/[\r\n\t]+/g, ' ');
  return s.trim().slice(0, max);
}

function containsLink(s) { URL_RE.lastIndex = 0; return URL_RE.test(String(s)); }

/** Make any links in free text inert ("defang") so they can never become phishing links. */
function defang(s) {
  return String(s).replace(URL_RE, m => m.replace(/^http/i, 'hxxp').replace(/\./g, '[.]').replace(/:\/\//, '[://]'));
}

function str(body, field, { required = true, min = 1, max = 200, multiline = false, allowLinks = false, label } = {}) {
  const name = label || field;
  const s = cleanText(body?.[field], { max: max + 1, multiline });
  if (!s) { if (required) throw new ValidationError(`${name} is required`); return ''; }
  if (s.length < min) throw new ValidationError(`${name} must be at least ${min} characters`);
  if (s.length > max) throw new ValidationError(`${name} must be at most ${max} characters`);
  if (!allowLinks && containsLink(s)) throw new ValidationError(`${name} must not contain links or web addresses`);
  return allowLinks ? defang(s) : s;
}

function email(body, field = 'email') {
  const s = cleanText(body?.[field], { max: 255 }).toLowerCase();
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$/.test(s) || s.includes('..'))
    throw new ValidationError('A valid email address is required');
  return s;
}

function int(body, field, { min = 0, max = Number.MAX_SAFE_INTEGER, required = true, label } = {}) {
  const raw = body?.[field];
  if ((raw === undefined || raw === null || raw === '') && !required) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new ValidationError(`${label || field} must be a whole number between ${min} and ${max}`);
  return n;
}

function num(body, field, { min = 0, max = 1e12, label } = {}) {
  const n = Number(body?.[field]);
  if (!Number.isFinite(n) || n < min || n > max) throw new ValidationError(`${label || field} must be between ${min} and ${max}`);
  return n;
}

function oneOf(body, field, options, label) {
  const v = String(body?.[field] ?? '');
  if (!options.includes(v)) throw new ValidationError(`${label || field} is invalid`);
  return v;
}

/** Only allow same-site relative redirects (blocks open-redirect phishing). */
function safeRedirect(next, fallback = '/app') {
  if (typeof next !== 'string') return fallback;
  if (!/^\/(?![\/\\])[A-Za-z0-9_\-\/#?=&.]*$/.test(next)) return fallback;
  return next;
}

// ---------- Sessions ----------
function cookieOpts(httpOnly = true, ttlSec = SESSION_TTL_SEC) {
  return { httpOnly, secure: USE_HTTPS, sameSite: 'strict', path: '/', maxAge: ttlSec * 1000 };
}

function issueSession(res, user) {
  const ttl = ttlFor(user);
  const token = jwt.sign({ uid: user.id, tv: user.token_version }, JWT_SECRET, { expiresIn: ttl, algorithm: 'HS256' });
  res.cookie(SESSION_COOKIE, token, cookieOpts(true, ttl));
  issueCsrf(res);
}

function issueCsrf(res) {
  const t = crypto.randomBytes(24).toString('hex');
  res.cookie(CSRF_COOKIE, t, cookieOpts(false));
  return t;
}

function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, { path: '/', secure: USE_HTTPS, sameSite: 'strict', httpOnly: true });
}

const userById = db.prepare('SELECT id,name,email,role,token_version,birth_year,handle,avatar,theme,mode,created_at FROM users WHERE id=?');

/** Attach req.user if a valid session cookie is present. */
function loadUser(req, _res, next) {
  const tok = req.cookies?.[SESSION_COOKIE];
  if (tok) {
    try {
      const p = jwt.verify(tok, JWT_SECRET, { algorithms: ['HS256'] });
      const u = userById.get(p.uid);
      if (u && u.token_version === p.tv) req.user = { ...u, email: C.dec(u.email) };
    } catch { /* invalid/expired */ }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  next();
}

/**
 * Who may open a page: 'public', 'member' (any signed-in account) or 'admin'.
 * Signed-out visitors are sent to sign in (admins to the admin sign-in) and come back afterwards;
 * signed-in members asking for an admin page get a plain 404, so the page's existence isn't confirmed.
 */
function pageGuard(level, notFound) {
  return (req, res, next) => {
    if (level === 'public') return next();
    const back = encodeURIComponent(req.originalUrl);
    if (!req.user) return res.redirect(302, `/auth?${level === 'admin' ? 'mode=admin&' : ''}next=${back}`);
    if (level === 'admin' && req.user.role !== 'admin') return notFound(res);
    next();
  };
}

/** Double-submit CSRF token + Origin check for every state-changing API request. */
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    const host = req.get('host');
    try { if (new URL(origin).host !== host) return res.status(403).json({ error: 'Cross-site request blocked' }); }
    catch { return res.status(403).json({ error: 'Cross-site request blocked' }); }
  }
  const header = req.get('x-csrf-token');
  const cookie = req.cookies?.[CSRF_COOKIE];
  if (!header || !cookie || header.length !== cookie.length ||
      !crypto.timingSafeEqual(Buffer.from(header), Buffer.from(cookie)))
    return res.status(403).json({ error: 'Security token missing or expired — please refresh the page' });
  next();
}

// ---------- IP caps / rate limits ----------
const limitMsg = msg => ({ error: msg });
const mk = (windowMs, limit, msg, extra = {}) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, message: limitMsg(msg), ...extra,
});

const limiters = {
  global: mk(15 * 60 * 1000, 1000, 'Too many requests from this IP. Please slow down.'),
  auth: mk(15 * 60 * 1000, 20, 'Too many sign-in attempts from this IP. Try again in 15 minutes.'),
  adminAuth: mk(15 * 60 * 1000, 6, 'Too many admin sign-in attempts from this IP. Try again in 15 minutes.'),
  pq: mk(60 * 1000, 30, 'Too many secure-channel requests. Please slow down.'),
  payment: mk(60 * 1000, 10, 'Too many payment attempts. Please wait a minute.'),
  contact: mk(60 * 60 * 1000, 8, 'Too many messages from this IP. Try again later.'),
  meeting: mk(60 * 60 * 1000, 8, 'Too many booking attempts from this IP. Try again later.'),
  upload: mk(60 * 60 * 1000, 15, 'Too many uploads from this IP. Try again later.'),
  help: mk(60 * 60 * 1000, 10, 'Too many questions from this IP. Try again later.'),
  account: mk(15 * 60 * 1000, 10, 'Too many account changes. Try again in 15 minutes.'),
  lookup: mk(60 * 1000, 60, 'Too many profile lookups. Please slow down.', {
    keyGenerator: req => req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip),
  }),
  // per-user limiter for authenticated write actions
  write: mk(60 * 1000, 60, 'Too many actions. Please slow down.', {
    keyGenerator: req => req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip),
  }),
};

const MAX_ACCOUNTS_PER_IP_PER_DAY = Number(process.env.MAX_ACCOUNTS_PER_IP || 5);

module.exports = {
  JWT_SECRET, IS_PROD, USE_HTTPS, ValidationError,
  cleanText, containsLink, defang, str, email, int, num, oneOf, safeRedirect,
  issueSession, issueCsrf, clearSession, loadUser, requireAuth, requireAdmin, pageGuard, csrfGuard,
  limiters, MAX_ACCOUNTS_PER_IP_PER_DAY, CSRF_COOKIE, SESSION_COOKIE,
};
