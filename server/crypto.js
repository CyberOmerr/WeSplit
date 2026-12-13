'use strict';
// Encryption at rest.
//  - Personal fields are stored as AES-256-GCM ciphertext ("enc:v1:<base64url iv|tag|ciphertext>").
//  - Values that must be looked up (email, IP) also get an HMAC-SHA256 "blind index", so the
//    database never holds them in plain text but we can still find a user by email.
//  - Uploaded files are encrypted the same way ("WSE1" header).
// Keys are derived from DATA_KEY in .env. Losing DATA_KEY means losing the encrypted data, so back it up.
const crypto = require('crypto');

const PREFIX = 'enc:v1:';
const FILE_MAGIC = Buffer.from('WSE1');

const master = process.env.DATA_KEY;
if (!master || !/^[0-9a-f]{64}$/i.test(master)) throw new Error('DATA_KEY must be set to 64 hex characters (see .env)');
const derive = info => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(master, 'hex'), Buffer.alloc(0), info, 32));
const ENC_KEY = derive('wesplit/enc/v1');
const MAC_KEY = derive('wesplit/mac/v1');

function seal(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function open(buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

/** Encrypt a text field. null/undefined/'' are stored as-is so "empty" stays queryable. */
function enc(v) {
  if (v === null || v === undefined || v === '') return v ?? null;
  const s = String(v);
  if (s.startsWith(PREFIX)) return s;
  return PREFIX + seal(Buffer.from(s, 'utf8')).toString('base64url');
}

/** Decrypt a text field. Plain (pre-encryption) values are returned unchanged. */
function dec(v) {
  if (typeof v !== 'string' || !v.startsWith(PREFIX)) return v;
  try { return open(Buffer.from(v.slice(PREFIX.length), 'base64url')).toString('utf8'); }
  catch { return '[unreadable]'; }
}

const isEnc = v => typeof v === 'string' && v.startsWith(PREFIX);

/** Deterministic keyed hash for lookups (emails are normalised to lower case first). */
function blind(v, kind = 'email') {
  const s = kind === 'email' ? String(v).trim().toLowerCase() : String(v);
  return crypto.createHmac('sha256', MAC_KEY).update(`${kind}:${s}`).digest('hex');
}
/** IP addresses are only ever stored as keyed hashes. */
const ipHash = ip => (ip ? 'h:' + blind(ip, 'ip').slice(0, 32) : null);

const encFile = buf => Buffer.concat([FILE_MAGIC, seal(buf)]);
const isEncFile = buf => buf.length > 4 && buf.subarray(0, 4).equals(FILE_MAGIC);
const decFile = buf => (isEncFile(buf) ? open(buf.subarray(4)) : buf);

module.exports = { enc, dec, isEnc, blind, ipHash, encFile, decFile, isEncFile };
