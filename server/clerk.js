'use strict';
// Google, Apple and Facebook sign-in through Clerk.
// Clerk handles the OAuth round trip in the browser; the server then checks Clerk's session token,
// reads the verified email from Clerk's API, and signs the person into their WeSplit account
// (creating one if needed). Email-and-password sign-in is untouched.
//
// Setup: in the Clerk dashboard turn on Google, Apple and Facebook under "SSO connections", then put
// CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY in .env. Without both keys the buttons stay hidden.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const PK = (process.env.CLERK_PUBLISHABLE_KEY || '').trim();
const SK = (process.env.CLERK_SECRET_KEY || '').trim();

// The publishable key carries the Frontend API host: pk_test_<base64("host$")>
function frontendApiHost(pk) {
  const m = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/.exec(pk);
  if (!m) return '';
  const host = Buffer.from(m[2], 'base64').toString('utf8').replace(/\$$/, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? host : '';
}

const FAPI = frontendApiHost(PK);
const ENABLED = !!(FAPI && /^sk_(test|live)_\w+$/.test(SK));
if ((PK || SK) && !ENABLED) console.warn('[clerk] CLERK_PUBLISHABLE_KEY / CLERK_SECRET_KEY look wrong; Google, Apple and Facebook sign-in are off');

/** Extra Content-Security-Policy sources Clerk needs (its API, avatars, bot-protection challenge). */
function cspSources() {
  if (!ENABLED) return { script: [], connect: [], img: [], frame: [], worker: [] };
  const fapi = `https://${FAPI}`;
  const turnstile = 'https://challenges.cloudflare.com';
  // Clerk's bot protection for sign-ups: its script, and probes to per-instance hosts on several ports
  const protectScript = 'https://cdn.protect.clerk.com';
  const protectProbe = 'https://*.protect.clerk.com:*';
  return { script: [fapi, turnstile, protectScript], connect: [fapi, protectScript, protectProbe], img: ['https://img.clerk.com'], frame: [turnstile], worker: ["'self'", 'blob:'] };
}

let backend;
function client() {
  if (!backend) {
    const { createClerkClient } = require('@clerk/backend');
    backend = createClerkClient({ secretKey: SK, publishableKey: PK });
  }
  return backend;
}

/**
 * Check a Clerk session token and return { email, name, clerkId }.
 * Throws if the token is invalid or the account has no verified email.
 */
async function identify(token, authorizedParties) {
  const { verifyToken } = require('@clerk/backend');
  const payload = await verifyToken(token, { secretKey: SK, authorizedParties });
  const user = await client().users.getUser(payload.sub);
  const primary = user.emailAddresses.find(e => e.id === user.primaryEmailAddressId) || user.emailAddresses[0];
  if (!primary || primary.verification?.status !== 'verified') throw new Error('unverified');
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || primary.emailAddress.split('@')[0];
  // e.g. 'oauth_google' / 'google' -> 'google'
  const provider = String((user.externalAccounts || [])[0]?.provider || 'oauth').replace(/^oauth_/, '');
  return { email: primary.emailAddress.toLowerCase(), name: name.slice(0, 80), clerkId: user.id, provider };
}

/** Accounts created through Google/Apple/Facebook get a random password nobody knows; they can set one later. */
const unusablePasswordHash = () => bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);

module.exports = { ENABLED, PK, FAPI, cspSources, identify, unusablePasswordHash };
