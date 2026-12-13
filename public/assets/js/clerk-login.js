// Google, Apple and Facebook sign-in through Clerk (headless browser SDK, our own buttons).
// 1. The button sends the person to Google/Apple/Facebook via Clerk.
// 2. They come back to /auth/sso-callback, where Clerk finishes the sign-in.
// 3. We hand Clerk's session token to our server, which signs them into their WeSplit account.
import { api } from './api.js';

let loading;

/** Load Clerk if the server has keys for it. Resolves to the Clerk instance, or null when turned off. */
export function loadClerk() {
  loading ??= (async () => {
    const cfg = await fetch('/api/auth/clerk/config', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({}));
    if (!cfg.enabled || !/^pk_(test|live)_[\w=+/-]+$/.test(cfg.publishableKey || '')) return null;
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/clerk/clerk.browser.js'; // Clerk JS v6 (Core 3); we draw our own buttons, so none of its UI is used
      s.async = true;
      s.dataset.clerkPublishableKey = cfg.publishableKey;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not load the sign-in service'));
      document.head.append(s);
    });
    await window.Clerk.load();
    return window.Clerk;
  })();
  return loading;
}

/** Start a social sign-in. `strategy` is 'oauth_google', 'oauth_apple' or 'oauth_facebook'. */
const STRATEGIES = ['oauth_google', 'oauth_apple', 'oauth_facebook'];
export async function startSocial(strategy, next) {
  if (!STRATEGIES.includes(strategy)) throw new Error('Unknown sign-in option.');
  const clerk = await loadClerk();
  if (!clerk) throw new Error('Google, Apple and Facebook sign-in are not available right now.');
  if (clerk.session) await clerk.signOut(); // start clean so the right account is used
  sessionStorage.setItem('ws_next', next);
  await clerk.client.signIn.authenticateWithRedirect({
    strategy,
    redirectUrl: '/auth/sso-callback',
    redirectUrlComplete: '/auth/sso-callback?done=1',
  });
}

/** On /auth/sso-callback: finish Clerk's side, then exchange its token for a WeSplit session. */
export async function finishSocial() {
  const clerk = await loadClerk();
  if (!clerk) throw new Error('Google, Apple and Facebook sign-in are not available right now.');
  if (!clerk.session) {
    // Lets Clerk finish the OAuth return (including first-time sign-up). It navigates on success.
    await clerk.handleRedirectCallback({ signInUrl: '/auth?mode=login&sso=failed', signUpUrl: '/auth?mode=register&sso=failed' });
  }
  if (!clerk.session) return; // Clerk is redirecting
  const token = await clerk.session.getToken();
  const next = sessionStorage.getItem('ws_next') || '/app';
  sessionStorage.removeItem('ws_next');
  const r = await api('/auth/clerk', { method: 'POST', body: { token, next } });
  await clerk.signOut().catch(() => {}); // WeSplit keeps its own session from here
  location.replace(r.redirect || '/app');
}
