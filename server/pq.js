'use strict';
// Post-quantum encrypted channel for the API ("PQ channel").
//
// HTTPS protects traffic today, but its key exchange (classic ECDH) could be broken later by a large
// quantum computer: someone who records traffic now could decrypt it then ("harvest now, decrypt later").
// So on top of HTTPS, every API call from the browser is also encrypted end to end with keys agreed
// through X-Wing, a hybrid KEM of ML-KEM-768 (NIST FIPS 203, post-quantum) and X25519 (classic).
// An attacker has to break BOTH to read anything.
//
//   1. Browser:  GET  /api/pq/key        -> the server's X-Wing public key
//   2. Browser:  encapsulate to that key -> (cipherText, sharedSecret)
//   3. Browser:  POST /api/pq/handshake  -> server decapsulates, both sides derive the same keys
//   4. Every later request carries  X-PQ-Session: <sid>  and a body of  { "pq": "<AES-256-GCM box>" };
//      the server answers with an encrypted  { "pq": "..." }  as well.
//
// Data at rest already uses AES-256-GCM (server/crypto.js). Symmetric 256-bit keys keep ~128-bit
// security even against Grover's algorithm, so they are considered quantum-safe as they are.
const crypto = require('crypto');
const { ml_kem768_x25519: XWing } = require('@noble/post-quantum/hybrid.js');

const ALG = 'X-Wing (ML-KEM-768 + X25519) / HKDF-SHA256 / AES-256-GCM';
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // idle sessions expire after 2 h; the browser re-handshakes on its own
const MAX_SESSIONS = 50000;
const MAX_SKEW_MS = 5 * 60 * 1000; // a sealed request older than this is refused (replay window)
const REQUIRED = process.env.PQ_REQUIRED !== '0';

// The key pair is derived from DATA_KEY, so it survives restarts without another secret to manage.
const seed = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(process.env.DATA_KEY, 'hex'), Buffer.alloc(0), 'wesplit/pq/xwing/v1', 32));
const { publicKey, secretKey } = XWing.keygen(new Uint8Array(seed));
const KID = crypto.createHash('sha256').update(publicKey).digest('hex').slice(0, 16);
const PUBLIC_B64 = Buffer.from(publicKey).toString('base64url');

const sessions = new Map(); // sid -> { c2s, s2c, exp, seen:Set }

const b64 = buf => Buffer.from(buf).toString('base64url');
const unb64 = s => Buffer.from(String(s), 'base64url');
const hkdf = (ikm, salt, info) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32));

function sweep() {
  const now = Date.now();
  for (const [sid, s] of sessions) if (s.exp < now) sessions.delete(sid);
  // Still too many: drop the oldest (Map keeps insertion order)
  for (const sid of sessions.keys()) { if (sessions.size <= MAX_SESSIONS) break; sessions.delete(sid); }
}
setInterval(sweep, 10 * 60 * 1000).unref();

/** Finish a handshake: decapsulate, derive keys, and return { sid, confirm }. */
function handshake(kid, cipherTextB64) {
  if (kid !== KID) return null;
  const ct = unb64(cipherTextB64);
  if (ct.length !== XWing.lengths.cipherText) return null;
  let ss;
  // A malformed cipher text (e.g. an invalid X25519 point) is refused like any other bad handshake
  try { ss = Buffer.from(XWing.decapsulate(new Uint8Array(ct), secretKey)); } catch { return null; }
  const transcript = crypto.createHash('sha256').update(publicKey).update(ct).digest();
  const c2s = hkdf(ss, transcript, 'wesplit/pq/v1/c2s');
  const s2c = hkdf(ss, transcript, 'wesplit/pq/v1/s2c');
  const confirmKey = hkdf(ss, transcript, 'wesplit/pq/v1/confirm');
  ss.fill(0);
  const sid = crypto.randomBytes(18).toString('base64url');
  if (sessions.size >= MAX_SESSIONS) sweep();
  sessions.set(sid, { c2s, s2c, exp: Date.now() + SESSION_TTL_MS, seen: new Set() });
  const confirm = crypto.createHmac('sha256', confirmKey).update('confirm|' + sid).digest('base64url');
  return { sid, confirm };
}

// Box format: base64url( iv[12] | ciphertext | tag[16] ). The AAD binds a box to its session,
// direction and endpoint, so a captured box can't be replayed against another URL.
function seal(key, aad, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify({ t: Date.now(), b: obj }), 'utf8'), c.final()]);
  return b64(Buffer.concat([iv, ct, c.getAuthTag()]));
}
function open(key, aad, box) {
  const buf = unb64(box);
  if (buf.length < 29) throw new Error('short');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(buf.subarray(buf.length - 16));
  const pt = Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString('utf8');
  return { iv: buf.subarray(0, 12).toString('hex'), ...JSON.parse(pt) };
}

const aadFor = (sid, dir, req) => `${sid}|${dir}|${req.method} ${req.baseUrl}${req.path}`;
const refuse = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });

/**
 * Express middleware for /api. With an X-PQ-Session header it opens the sealed body and seals the
 * JSON reply. Without one, JSON writes are refused (unless PQ_REQUIRED=0), so personal data,
 * passwords and card numbers never travel with HTTPS as their only protection.
 */
function channel(req, res, next) {
  if (req.path === '/pq/key' || req.path === '/pq/handshake') return next();
  const sid = req.get('x-pq-session');
  const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  // JSON and form bodies are parsed by now; file uploads (multipart) are parsed later by multer and
  // are covered by HTTPS plus encryption at rest. Their JSON replies are still sealed below.
  const hasBody = !!req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0;
  const jsonBody = hasBody && req.is('application/json');
  if (!sid) {
    if (REQUIRED && isWrite && hasBody) return refuse(res, 428, 'Secure channel required. Please refresh the page.', { pqRetry: true });
    return next();
  }
  if (hasBody && !jsonBody) return refuse(res, 415, 'Unsupported request');
  const s = sessions.get(sid);
  if (!s || s.exp < Date.now()) { sessions.delete(sid); return refuse(res, 428, 'Secure channel expired', { pqRetry: true }); }
  s.exp = Date.now() + SESSION_TTL_MS;

  if (jsonBody) {
    if (typeof req.body.pq !== 'string' || Object.keys(req.body).length !== 1) return refuse(res, 400, 'Malformed secure request');
    let msg;
    try { msg = open(s.c2s, aadFor(sid, 'c2s', req), req.body.pq); }
    catch { return refuse(res, 400, 'Secure request could not be verified'); }
    if (Math.abs(Date.now() - Number(msg.t)) > MAX_SKEW_MS) return refuse(res, 400, 'Secure request expired. Check your device clock.');
    if (s.seen.has(msg.iv)) return refuse(res, 409, 'Duplicate request blocked');
    s.seen.add(msg.iv);
    if (s.seen.size > 2000) s.seen = new Set([...s.seen].slice(-1000));
    req.body = msg.b && typeof msg.b === 'object' && !Array.isArray(msg.b) ? msg.b : {};
  }

  const aad = aadFor(sid, 's2c', req);
  const json = res.json.bind(res);
  res.json = body => { res.setHeader('X-PQ', '1'); return json({ pq: seal(s.s2c, aad, body) }); };
  req.pq = true;
  next();
}

function info() { return { alg: ALG, kid: KID, publicKey: PUBLIC_B64, required: REQUIRED }; }

module.exports = { channel, handshake, info, ALG, KID, REQUIRED, _sessions: sessions };
