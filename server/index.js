'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// ---- Environment: create a .env with strong secrets on first run ----
const ROOT = path.join(__dirname, '..');
// WESPLIT_ENV_FILE lets the tests use a throwaway settings file instead of creating the real .env
const ENV_FILE = process.env.WESPLIT_ENV_FILE || path.join(ROOT, '.env');
if (!fs.existsSync(ENV_FILE)) {
  // Use the admin login from LOGIN-DETAILS.txt when it ships with the site; otherwise generate one.
  const shipped = require('./login-details').read();
  const adminEmail = shipped?.admin?.email || 'admin@wesplit.local';
  const pw = shipped?.admin?.password || crypto.randomBytes(9).toString('base64url') + '7a';
  fs.writeFileSync(ENV_FILE, [
    '# Generated on first run. Keep this file private.',
    'PORT=3000',
    'NODE_ENV=development',
    `JWT_SECRET=${crypto.randomBytes(48).toString('hex')}`,
    '# Encryption key for personal data at rest. Back it up: without it encrypted data cannot be read.',
    `DATA_KEY=${crypto.randomBytes(32).toString('hex')}`,
    `ADMIN_EMAIL=${adminEmail}`,
    `ADMIN_PASSWORD=${pw}`,
    '# Set to the number of proxy hops (e.g. 1) when running behind a reverse proxy, so IP caps see real client IPs',
    'TRUST_PROXY=0',
    'MAX_ACCOUNTS_PER_IP=5',
    '# HTTPS: leave 0 for local development (plain http://localhost).',
    '# In production either terminate TLS at a reverse proxy, or set HTTPS=1 with SSL_CERT_FILE and SSL_KEY_FILE.',
    'HTTPS=0',
    'HTTPS_PORT=3443',
    '# Host names this site is served on (used for safe HTTP->HTTPS redirects)',
    'PUBLIC_HOSTS=localhost,127.0.0.1',
    '# Post-quantum API channel (ML-KEM-768 + X25519). 1 = browsers must use it for every form they send.',
    'PQ_REQUIRED=1',
    '# Checkout: test = simulated payments (no money moves), off = closed. Production defaults to off until a real payment provider is connected.',
    'PAYMENTS_MODE=test',
    '# Google, Apple and Facebook sign-in through Clerk: paste keys from dashboard.clerk.com (leave empty to hide the buttons)',
    'CLERK_PUBLISHABLE_KEY=',
    'CLERK_SECRET_KEY=',
    '',
  ].join('\n'), { mode: 0o600 });
  console.log(shipped?.admin ? '[setup] created .env; admin login is in LOGIN-DETAILS.txt' : '[setup] created .env with a generated admin password (see ADMIN_PASSWORD in .env)');
}
process.loadEnvFile(ENV_FILE);
// Older installs: add an encryption key to the existing .env
if (!process.env.DATA_KEY) {
  const key = crypto.randomBytes(32).toString('hex');
  fs.appendFileSync(ENV_FILE, `
# Encryption key for personal data at rest. Back it up: without it encrypted data cannot be read.
DATA_KEY=${key}
`);
  process.env.DATA_KEY = key;
  console.log('[setup] added DATA_KEY to .env');
}

const http = require('http');
const https = require('https');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const { seed } = require('./db');
const S = require('./security');
const { router: apiRouter } = require('./api');
const adminRouter = require('./admin');
const { serveUpload, encryptExistingUploads } = require('./uploads');
const { loadCertificate } = require('./tls');
const clerk = require('./clerk');
const pq = require('./pq');
const CLERK_CSP = clerk.cspSources();
// Free vector map tiles (OpenFreeMap, no key needed) for the 3D area-prices map
const MAP_TILES = 'https://tiles.openfreemap.org';

seed();
encryptExistingUploads();
forgetStartingPassword();

/**
 * ADMIN_PASSWORD in .env is only needed to create the admin account. Once the admin has chosen their own
 * password, remove it from .env so the old one isn't left lying around in plain text.
 */
function forgetStartingPassword() {
  const { db } = require('./db');
  const C = require('./crypto');
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@wesplit.local').toLowerCase();
  const admin = db.prepare('SELECT password_changed_at FROM users WHERE email_hash=?').get(C.blind(adminEmail));
  if (process.env.ADMIN_PASSWORD && admin?.password_changed_at) {
    try {
      const text = fs.readFileSync(ENV_FILE, 'utf8');
      const kept = text.split(/\r?\n/).filter(l => !/^\s*ADMIN_PASSWORD\s*=/.test(l));
      if (kept.length !== text.split(/\r?\n/).length) {
        fs.writeFileSync(ENV_FILE, kept.join('\n'), { mode: 0o600 });
        console.log('[security] removed the starting admin password from .env (the admin has set their own)');
      }
    } catch (e) { console.warn('[security] could not update .env:', e.message); }
    delete process.env.ADMIN_PASSWORD;
  } else if (admin && !admin.password_changed_at) {
    console.warn('[security] the admin account still has its starting password. Change it in Settings.');
  }
  if (fs.existsSync(require('./login-details').FILE)) {
    console.warn('[security] LOGIN-DETAILS.txt holds the starting passwords. Delete it once both passwords are changed.');
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY || 0));

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", ...CLERK_CSP.script],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', MAP_TILES, ...CLERK_CSP.img],
      connectSrc: ["'self'", MAP_TILES, ...CLERK_CSP.connect],
      workerSrc: ["'self'", 'blob:'],
      ...(clerk.ENABLED ? { frameSrc: CLERK_CSP.frame } : {}),
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      ...(S.USE_HTTPS ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  // HSTS only in production: pinning HTTPS on "localhost" would affect every other local dev site
  hsts: S.IS_PROD ? { maxAge: 31536000, includeSubDomains: true } : false,
}));
app.use((_req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)'); next(); });
// Behind a TLS-terminating proxy in production: send any plain-HTTP request to HTTPS
if (S.IS_PROD && process.env.HTTPS !== '1') {
  app.use((req, res, next) => (req.secure ? next() : res.redirect(301, `https://${safeHost(req.headers.host)}${req.originalUrl}`)));
}
app.use(S.limiters.global);
app.use(cookieParser());
app.use(S.loadUser);

// ---- Pages ----
const PUB = path.join(ROOT, 'public');
const page = f => path.join(PUB, f);
const noStore = res => res.setHeader('Cache-Control', 'no-store');

app.get('/', (req, res) => {
  // Landing page is shown once; afterwards visitors go straight to the dashboard.
  if (req.cookies.ws_seen_landing === '1') return res.redirect(302, '/app');
  res.cookie('ws_seen_landing', '1', { maxAge: 365 * 86400000, sameSite: 'lax', httpOnly: true, secure: S.IS_PROD });
  if (!req.cookies[S.CSRF_COOKIE]) S.issueCsrf(res);
  noStore(res);
  res.sendFile(page('landing.html'));
});
const sendPublic = file => (req, res) => {
  if (!req.cookies[S.CSRF_COOKIE]) S.issueCsrf(res);
  noStore(res);
  res.sendFile(page(file));
};
app.get('/home', sendPublic('landing.html')); // the homepage is always reachable here
app.get('/terms', sendPublic('terms.html'));
app.get('/privacy', sendPublic('privacy.html'));
app.get('/brand', sendPublic('brand.html'));
// Where Google / Facebook send people back to after signing in through Clerk
app.get('/auth/sso-callback', sendPublic('sso-callback.html'));
app.get('/auth', (req, res) => {
  // Already signed in: go on, unless a member is asking for the admin sign-in (to switch to a team account)
  const wantsAdmin = req.query.mode === 'admin';
  if (req.user && !(wantsAdmin && req.user.role !== 'admin')) {
    return res.redirect(302, S.safeRedirect(req.query.next, req.user.role === 'admin' ? '/admin' : '/app'));
  }
  if (!req.cookies[S.CSRF_COOKIE]) S.issueCsrf(res);
  res.cookie('ws_seen_landing', '1', { maxAge: 365 * 86400000, sameSite: 'lax', httpOnly: true, secure: S.IS_PROD });
  noStore(res);
  res.sendFile(page('auth.html'));
});
// ---- Protected pages ----
// Every page that isn't public is listed here with who may open it. The server enforces this; the
// dashboard's own routing only mirrors it (and the API checks every request again).
const notFound = res => { noStore(res); res.status(404).sendFile(page('404.html')); };
const sendApp = (req, res) => {
  if (!req.cookies[S.CSRF_COOKIE]) S.issueCsrf(res);
  noStore(res);
  res.sendFile(page('app.html'));
};
app.get('/app', S.pageGuard('member', notFound), sendApp);
// The admin console: /admin opens the dashboard on its admin page, for admins only
app.get('/admin', S.pageGuard('admin', notFound), (_req, res) => { noStore(res); res.redirect(302, '/app#/admin'); });

// Custom profile URLs: /u/<handle> opens that member's profile inside the app (members only)
app.get('/u/:handle', (req, res) => {
  const handle = String(req.params.handle).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])$/.test(handle)) return res.status(404).sendFile(page('404.html'));
  if (!req.user) return res.redirect(302, '/auth?next=' + encodeURIComponent('/u/' + handle));
  res.redirect(302, '/app#/u/' + handle);
});

// Protected code: the dashboard's scripts are only served to signed-in members, and the admin
// console only to admins. Anonymous visitors (or anyone inspecting the site) get a plain 404.
// The check runs on the path the static server will actually open: decoded, with backslashes and
// "//", "./" collapsed, and lower-cased (Windows file names ignore case). Anything that isn't a plain
// "name.js" path is refused outright, which also covers Windows quirks like a trailing dot ("admin.js.").
const SCRIPT_PATH = /^\/assets\/js\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.js$/;
app.use('/assets/js', (req, res, next) => {
  let p;
  try { p = path.posix.normalize(decodeURIComponent(req.baseUrl + req.path).replace(/\\/g, '/')).toLowerCase(); }
  catch { return notFound(res); }
  if (!SCRIPT_PATH.test(p)) return notFound(res);
  if (p === '/assets/js/pages/admin.js') return req.user?.role === 'admin' ? (noStore(res), next()) : notFound(res);
  if (p === '/assets/js/app.js' || p.startsWith('/assets/js/pages/')) return req.user ? (noStore(res), next()) : notFound(res);
  next();
});
// Never serve source maps or dotfiles
app.use((req, res, next) => (/\.map$|\/\./.test(req.path) ? notFound(res) : next()));
app.use('/assets', express.static(path.join(PUB, 'assets'), { maxAge: S.IS_PROD ? '1h' : 0, index: false }));
app.use('/vendor/fonts', express.static(path.join(ROOT, 'node_modules/@fontsource-variable/inter-tight/files'), { maxAge: '30d', index: false, immutable: true }));
app.use('/vendor/schibsted', express.static(path.join(ROOT, 'node_modules/@fontsource-variable/schibsted-grotesk/files'), { maxAge: '30d', index: false, immutable: true }));
app.use('/vendor/gloock', express.static(path.join(ROOT, 'node_modules/@fontsource/gloock/files'), { maxAge: '30d', index: false, immutable: true }));
// Motion libraries for the public site, served from here so the strict CSP stays (script-src 'self')
const vendorFile = (file, rel) => app.get(file, (req, res) => res.set('Cache-Control', 'public, max-age=604800').sendFile(path.join(ROOT, 'node_modules', rel)));
vendorFile('/vendor/motion/gsap.min.js', 'gsap/dist/gsap.min.js');
vendorFile('/vendor/motion/ScrollTrigger.min.js', 'gsap/dist/ScrollTrigger.min.js');
vendorFile('/vendor/motion/lenis.min.js', 'lenis/dist/lenis.min.js');
vendorFile('/vendor/motion/lenis.css', 'lenis/dist/lenis.css');
// Clerk's browser SDK (v6 / Core 3; we draw our own buttons). Its code-split chunks load from the same folder.
app.use('/vendor/clerk', express.static(path.join(ROOT, 'node_modules/@clerk/clerk-js/dist'), { maxAge: '7d', index: false }));
app.use('/vendor/chart',express.static(path.join(ROOT, 'node_modules/chart.js/dist'), { maxAge: '7d', index: false }));
app.use('/vendor/maplibre', express.static(path.join(ROOT, 'node_modules/maplibre-gl/dist'), { maxAge: '7d', index: false }));
// Uploaded photos and avatars are encrypted on disk and only decrypted for signed-in members
const memberOnly = (req, res, next) => (req.user ? next() : res.status(404).end());
app.get('/uploads/:name', memberOnly, serveUpload);
app.get('/media/:name', memberOnly, serveUpload);

// ---- API ----
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.use('/api', express.json({ limit: '80kb' }), express.urlencoded({ extended: false, limit: '50kb' }), S.csrfGuard, pq.channel);
app.use('/api/admin', adminRouter);
app.use('/api', apiRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---- Errors ----
app.use((err, req, res, _next) => {
  let status = err.status || err.statusCode || 500;
  let msg = err.expose ? err.message : 'Something went wrong. Please try again.';
  if (err instanceof multer.MulterError) {
    status = 400;
    msg = err.code === 'LIMIT_FILE_SIZE' ? (req.path === '/api/me/avatar' ? 'Profile photos must be under 2 MB' : 'Each image must be under 3 MB') : err.code === 'LIMIT_FILE_COUNT' ? 'Up to 4 images allowed' : 'Upload rejected';
  } else if (err.type === 'entity.too.large') { status = 413; msg = 'Request too large'; }
  else if (err.type === 'entity.parse.failed') { status = 400; msg = 'Malformed request'; }
  if (status >= 500) console.error(err);
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: msg });
  res.status(status).send(msg);
});
app.use((_req, res) => res.status(404).sendFile(page('404.html')));

// ---- Servers ----
const PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
function safeHost(hostHeader) {
  const allowed = String(process.env.PUBLIC_HOSTS || 'localhost,127.0.0.1').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const name = String(hostHeader || '').replace(/:\d+$/, '').toLowerCase();
  return allowed.includes(name) ? name : allowed[0]; // never redirect to an unknown host
}

async function start() {
  if (process.env.HTTPS !== '1') {
    app.listen(PORT, () => {
      console.log(`WeSplit running at http://localhost:${PORT}`);
      console.log(`[pq] API channel: ${pq.ALG} (key ${pq.KID}${pq.REQUIRED ? ', required' : ', optional'})`);
    });
    return;
  }
  const { key, cert, source } = loadCertificate();
  https.createServer({ key, cert, minVersion: 'TLSv1.2' }, app)
    .listen(HTTPS_PORT, () => console.log(`WeSplit running at https://localhost:${HTTPS_PORT} (certificate: ${source})`));
  if (PORT === HTTPS_PORT) return;
  // Plain HTTP only redirects to HTTPS
  http.createServer((req, res) => {
    const portPart = HTTPS_PORT === 443 ? '' : `:${HTTPS_PORT}`;
    res.writeHead(301, { Location: `https://${safeHost(req.headers.host)}${portPart}${req.url}`, 'Cache-Control': 'no-store' });
    res.end();
  }).listen(PORT, () => console.log(`HTTP on port ${PORT} redirects to HTTPS`));
}
if (require.main === module) start().catch(e => { console.error(e.message); process.exit(1); });
module.exports = app;
