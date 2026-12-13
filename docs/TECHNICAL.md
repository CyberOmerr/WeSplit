# WeSplit — fractional real estate for Pakistan

Investors buy shares in rent-producing property and receive their share of the monthly rent.

## Run it

One command installs whatever is missing, builds the browser encryption bundle, starts the site and opens it:

| Windows | macOS / Linux | Any system |
|---|---|---|
| Double-click `Start WeSplit (Windows).cmd` | Double-click `Start WeSplit (Mac).command`, or `sh start.sh` | `npm run launch` |

Add `--no-open` to skip opening the browser. Node 22.13+ is required (it uses the built-in `node:sqlite`).
The manual way still works: `npm install`, then `npm start`. `npm test` runs the security tests; `npm run build` rebuilds `public/assets/js/pq.js` after editing `client/pq-client.js`.

### HTTPS in production

Local development runs on plain HTTP. No self-signed certificate is generated. For production, choose one:

- **Reverse proxy (recommended):** let nginx, Caddy or Cloudflare handle TLS. Keep `HTTPS=0` and set `TRUST_PROXY=1` and `NODE_ENV=production`. The app then redirects any plain-HTTP request to HTTPS and turns on HSTS and `Secure` cookies.
- **Built-in TLS:** set `HTTPS=1`, `SSL_CERT_FILE` and `SSL_KEY_FILE` (a CA-issued certificate, e.g. Let's Encrypt), `HTTPS_PORT=443`, `PORT=80` and `NODE_ENV=production`. Add your domain to `PUBLIC_HOSTS`.

On first start the server creates a `.env` file with a random `JWT_SECRET`, a `DATA_KEY` for encryption, and a generated **admin password** (`ADMIN_EMAIL` / `ADMIN_PASSWORD`). Sign in with those details to open the **Admin** section. Data is stored in `data/wesplit.db`. Uploaded photos are stored, encrypted, in `data/uploads/`.

> **Back up `DATA_KEY`.** Personal data and photos are encrypted with it. If it is lost, that data cannot be recovered. Never commit `.env`.

## Pages

| Route | What it does |
|---|---|
| `/` | Landing page. It is shown once; after that, `/` sends you straight to the dashboard. On desktop it opens with an animated light-tunnel intro; phones and tablets skip it. |
| `/home` | The homepage (landing page), always reachable. Linked from the dashboard sidebar. |
| `/terms`, `/privacy` | Terms & Conditions and Privacy Policy. Users must accept both when signing up. |
| `/auth` | Sign in and registration, over an animated slat-wave background |
| `/u/:handle` | A member's custom profile URL. Opens their profile for signed-in members; others are sent to sign in. |
| `#/dashboard` | Portfolio value, monthly income, 10-year projection, holdings, transactions, rent payouts |
| `#/marketplace` | Fractional listings with filters (search, city, type, share price, yield, availability, sort) |
| `#/property/:id` | Projected value chart (3 scenarios), rental income chart for your share count, checkout |
| `#/list-property` | Submit your own property with photos. The admin must approve it before it goes live. |
| `#/rentals` | Track your own rental properties: tenants, leases, rent |
| `#/stocks` | PSX blue chips with charts. Live data comes from dps.psx.com.pk; simulated data is used if that site can't be reached. |
| `#/area-prices` | Map of Pakistan → city → area, showing plot, house, apartment and commercial prices and rents |
| `#/retirement` | Estimates the age you can retire, using savings, contributions, inflation and rental income |
| `#/help` | Help center: searchable FAQ, ask the team a question, and follow the reply thread |
| `#/support` | Contact form and meeting scheduler (slots in PKT, no double booking) |
| `#/profile`, `#/u/:handle` | Your profile, and other members' public profiles (name, photo, bio, URL; never email or investments) |
| `#/settings` | Profile photo, name, bio and custom URL; change email or password; personal info; theme and dark mode; sign out other devices |
| `#/admin` | **Admins only**: the link is hidden from other users, and the server refuses its code and data to them. Overview, listings (approve/edit/delete), add listing, contact inbox, help questions (reply and resolve), meetings, users, orders, monthly rent distribution, version details, audit log |

## Payments

The payment gateway is **simulated (test mode)**. Replace `chargeGateway()` in `server/api.js` with a real provider (card acquirer, JazzCash or Easypaisa API). Test card: `4242 4242 4242 4242`, any future expiry. `4000 0000 0000 0002` simulates a decline. Full card numbers are never stored; only the last 4 digits are kept.

`PAYMENTS_MODE` in `.env` decides whether checkout is open: `test` runs the simulator, `off` refuses every payment. It defaults to `test` in development and `off` when `NODE_ENV=production`, so the simulator can never take orders on a live site by accident. Connect a real provider before opening checkout in production.

Double-payment protection:
- Each checkout session has an idempotency key. If the same key is sent again, the server returns the original order instead of charging again.
- An identical purchase within 20 seconds needs explicit confirmation.
- The share check, share decrement, order and holding are written in one database transaction, so shares can never be oversold.
- Monthly rent payouts are unique per investor, property and month, so running the distribution twice pays nothing extra.

## Security

- **IP caps:** a global per-IP rate limit, plus stricter limits on sign-in, payments, contact, meetings and uploads. Each IP can create at most `MAX_ACCOUNTS_PER_IP` accounts per day (default 5).
- **Post-quantum encryption in transit (`server/pq.js`, `client/pq-client.js`):** on top of HTTPS, every API call is encrypted end to end with keys agreed through **X-Wing**, a hybrid of **ML-KEM-768** (NIST FIPS 203) and **X25519**. Breaking it needs both a quantum attack on ML-KEM and a break of X25519, which protects against "harvest now, decrypt later". Request and reply bodies are AES-256-GCM boxes bound to the session, direction and endpoint, with timestamps and replay detection. With `PQ_REQUIRED=1` (the default) the server refuses plain-text form posts. File uploads travel over HTTPS only and are encrypted at rest. The server's key pair is derived from `DATA_KEY`. Libraries: the audited `@noble/post-quantum`, `@noble/ciphers` and `@noble/hashes`.
- **Encryption at rest:** names in messages, emails, phone numbers, cities, bios, messages, help threads, meeting notes, rental details, payment details and audit details are stored as AES-256-GCM ciphertext (`server/crypto.js`). Emails are found by an HMAC "blind index", and IP addresses are only ever stored as keyed hashes. Existing plain-text rows are encrypted automatically on start. AES-256 keeps ~128-bit security even against Grover's quantum search, so data at rest is already quantum-resistant; no public-key crypto is involved there.
- **Uploads:** photos are encrypted on disk, their EXIF/GPS metadata is removed, and they are only served to signed-in members.
- **Protected routes:** pages are declared with who may open them (`S.pageGuard('member' | 'admin')` in `server/index.js`). `/app` needs a session; `/admin` needs an admin session (signed-out visitors are sent to Admin sign-in, members get a 404). The dashboard's JavaScript, uploads, profiles and every API route except sign-in, area prices and the public contact form require a session. The admin console's code and data are admin-only.
- **Admin sign-in:** `/auth?mode=admin` (the "WeSplit team? Admin sign-in" link on the sign-in page). Admin accounts can only sign in there, with their password, never through Google, Apple or Facebook, and the admin form only accepts admin accounts. It has its own stricter rate limit (6 tries per 15 minutes per IP), every attempt is logged, and admin sessions last 4 hours instead of 12.
- **Only the data that's needed:** public pages only learn whether someone is signed in (`/api/auth/status`), not who. API replies list their fields explicitly instead of passing whole database rows, and the admin user and order lists mask email addresses (full addresses are shown only where the team has to reply). Signed-out visitors get a plain 404, so inspecting the site reveals no app code or data. API responses are sent with `Cache-Control: no-store`, and source maps are never served.
- **Account changes:** changing email or password requires the current password. A password change signs out every other device.
- **HTTPS (production):** `Secure` cookies, `upgrade-insecure-requests` and HSTS. Plain-HTTP requests are redirected only to allow-listed host names.
- **Sign-in lockout (`server/login-guard.js`):** 5 wrong passwords for one email from one network lock that email on that network for 15 minutes; 50 from all networks together lock it everywhere. Unknown emails are counted the same way, so replies never reveal whether an account exists, and a stranger guessing from their own connection can't lock a member out. Passwords are hashed with bcrypt (cost 12).
- **Social sign-in and email ownership:** email sign-ups are unverified (no confirmation email is sent yet). Google, Apple and Facebook sign-in matches an account by the linked social account first, not the email. If the email matches an unverified account, the person proving the address takes it over: its password is removed and its other sessions are signed out, so nobody can plant an account in advance under someone else's email. An email already linked to a different social account is refused.
- **Sessions:** the session cookie is httpOnly and SameSite=Strict. Signing out revokes every token for that user.
- **CSRF:** a double-submit token plus an Origin check on every write request.
- **Anti-phishing and link injection:**
  - Links are rejected in names, titles and subjects. Links in free-text messages are defanged (`hxxp[://]…`).
  - HTML, control characters and bidi-override characters are stripped from input.
  - Post-login redirects only go to paths on this site (open-redirect protection).
- **Headers:** a strict Content-Security-Policy with no inline scripts, and `frame-ancestors 'none'` to block clickjacking.
- **Upload checks:** the file type is checked from the file's magic bytes, files get random names, and they are served with `nosniff`.
- **Audit log:** sign-ins, failed sign-ins, lockouts, payments and admin actions are recorded.

Behind a reverse proxy, set `TRUST_PROXY=1` so the IP caps see real client IPs. In production, set `NODE_ENV=production` to enable secure cookies and HSTS, and serve the app over HTTPS.

## Themes

Two palettes, each with light and dark mode, chosen in **Settings → Appearance** and saved to the account:

- **Estate** (default): Navy #112250, Sapphire #3B507D, Warm Taupe #BEB7A7, Champagne #E7E2CE, Ivory #F5F4F0
- **Classic**: Ink #0B0F14, Navy #0B1A5C, Royal #2F5BFF, Lime #D4F53C, White

The landing intro and sign-in backgrounds are dependency-free WebGL2 ports of React Bits' *Light Tunnel* and *Micro Slats* (MIT), recoloured per theme.

## Notes

Area prices and the seeded listings are indicative sample data for demonstration.
