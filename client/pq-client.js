// Browser half of the post-quantum API channel (see server/pq.js).
// Bundled into public/assets/js/pq.js by `npm run build` (esbuild). Uses only audited @noble
// libraries, so it works in every modern browser, even on plain-http LAN addresses where
// WebCrypto is switched off.
import { ml_kem768_x25519 as XWing } from '@noble/post-quantum/hybrid.js';
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
const bytesToUtf8 = u8 => new TextDecoder().decode(u8);

const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

let channel = null;   // { sid, c2s, s2c }
let pending = null;

/** Agree fresh keys with the server. `csrf` returns the current CSRF token. */
async function handshake(csrf) {
  const key = await fetch('/api/pq/key', { credentials: 'same-origin' }).then(r => r.json());
  const pk = unb64(key.publicKey);
  const { cipherText, sharedSecret } = XWing.encapsulate(pk);
  const transcript = sha256(concatBytes(pk, cipherText));
  const derive = info => hkdf(sha256, sharedSecret, transcript, utf8ToBytes(info), 32);
  const keys = { c2s: derive('wesplit/pq/v1/c2s'), s2c: derive('wesplit/pq/v1/s2c') };
  const confirmKey = derive('wesplit/pq/v1/confirm');
  sharedSecret.fill(0);
  const res = await fetch('/api/pq/handshake', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': await csrf() },
    body: JSON.stringify({ kid: key.kid, cipherText: b64(cipherText) }),
  });
  const r = await res.json().catch(() => ({}));
  if (!res.ok || !r.sid) throw new Error(r.error || 'Could not open a secure channel');
  // The server proves it derived the same secret (so it holds the private key)
  if (!equal(unb64(r.confirm || ''), hmac(sha256, confirmKey, utf8ToBytes('confirm|' + r.sid))))
    throw new Error('Secure channel check failed');
  return { sid: r.sid, ...keys };
}

/** The open channel, creating one if needed. */
export function ready(csrf, { fresh = false } = {}) {
  if (fresh) { channel = null; pending = null; }
  if (channel) return Promise.resolve(channel);
  pending ??= handshake(csrf).then(c => (channel = c)).finally(() => { pending = null; });
  return pending;
}

const aad = (sid, dir, method, path) => utf8ToBytes(`${sid}|${dir}|${method} /api${path.split('?')[0]}`);

/** Seal a request body for `method /api<path>`. */
export function seal(ch, method, path, body) {
  const iv = randomBytes(12);
  const ct = gcm(ch.c2s, iv, aad(ch.sid, 'c2s', method, path)).encrypt(utf8ToBytes(JSON.stringify({ t: Date.now(), b: body })));
  return { pq: b64(concatBytes(iv, ct)) };
}

/** Open a sealed reply. */
export function open(ch, method, path, box) {
  const buf = unb64(box);
  const pt = gcm(ch.s2c, buf.subarray(0, 12), aad(ch.sid, 's2c', method, path)).decrypt(buf.subarray(12));
  return JSON.parse(bytesToUtf8(pt)).b;
}

export const ALGORITHM = 'X-Wing (ML-KEM-768 + X25519), AES-256-GCM';
