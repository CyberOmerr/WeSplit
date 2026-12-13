'use strict';
// Failed password sign-ins, tracked in memory by email address rather than by account:
//  - The strict limit counts one email from one network. Someone guessing at a member's email from
//    their own connection locks out only themselves; the member can still sign in from theirs.
//  - A wider limit per email, across all networks, still slows guessing spread over many machines.
//  - Unknown emails are counted exactly like real ones, so the replies never reveal whether an
//    email has an account.
// Counts reset when the server restarts; the per-IP rate limits in security.js still apply.
const WINDOW_MS = 15 * 60 * 1000;
const PAIR_MAX = 5;    // failures for one email from one network
const EMAIL_MAX = 50;  // failures for one email from all networks together
const MAX_KEYS = 100000;

const entries = new Map(); // key -> { n, start, until }

function live(key, now) {
  const e = entries.get(key);
  if (!e) return null;
  if (e.until <= now && now - e.start > WINDOW_MS) { entries.delete(key); return null; }
  return e;
}

const keys = (emailHash, ipHash) => [`p:${emailHash}:${ipHash || '-'}`, `e:${emailHash}`];

/** Milliseconds until this email may be tried again from this network (0 = not locked). */
function lockedFor(emailHash, ipHash, now = Date.now()) {
  let wait = 0;
  for (const k of keys(emailHash, ipHash)) { const e = live(k, now); if (e && e.until > now) wait = Math.max(wait, e.until - now); }
  return wait;
}

/** Count a failed attempt. Returns the lock length in ms if this attempt started a lock, else 0. */
function recordFailure(emailHash, ipHash, now = Date.now()) {
  const [pair, email] = keys(emailHash, ipHash);
  let tripped = 0;
  for (const [k, max] of [[pair, PAIR_MAX], [email, EMAIL_MAX]]) {
    let e = live(k, now);
    if (!e || (e.until <= now && now - e.start > WINDOW_MS)) { e = { n: 0, start: now, until: 0 }; entries.set(k, e); }
    if (++e.n >= max) { e.until = now + WINDOW_MS; e.n = 0; e.start = now; tripped = WINDOW_MS; }
  }
  if (entries.size > MAX_KEYS) for (const k of entries.keys()) { if (entries.size <= MAX_KEYS) break; entries.delete(k); }
  return tripped;
}

/** A correct password clears the count for this email and network only. */
function recordSuccess(emailHash, ipHash) { entries.delete(keys(emailHash, ipHash)[0]); }

function sweep(now = Date.now()) { for (const k of entries.keys()) live(k, now); }
setInterval(sweep, 10 * 60 * 1000).unref();

module.exports = { lockedFor, recordFailure, recordSuccess, WINDOW_MS, PAIR_MAX, EMAIL_MAX, _entries: entries };
