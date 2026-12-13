'use strict';
// Release notes shown on the admin "Version" tab. Add a new entry at the top for each release.
const VERSION_HISTORY = [
  {
    version: '1.4.1', date: '2026-12-13', notes: [
      'Security: an email sign-up no longer lets someone take over the account of whoever later signs in with Google, Apple or Facebook under that email; the verified owner takes the account over and the old password is removed',
      'Social sign-in matches the linked Google, Apple or Facebook account, not just the email; a different social account for the same email is refused',
      'Sign-in lockout counts per email and network, so a stranger can no longer lock a member out, and replies no longer reveal which emails have accounts',
      'Checkout is closed on production servers until a real payment provider is connected (PAYMENTS_MODE)',
      'Dashboard and admin scripts can no longer be fetched through path tricks such as "//"',
      'Fixed server errors on simultaneous sign-ups with one email and on malformed secure-channel handshakes',
      'The starting admin password is removed from .env once the admin has set their own; start-up warns while starting passwords are still in use',
    ],
  },
  {
    version: '1.4.0', date: '2026-12-11', notes: [
      'Post-quantum API channel: every request and reply is encrypted with keys agreed via X-Wing (ML-KEM-768 + X25519) on top of HTTPS',
      'Continue with Apple, next to Google and Facebook (through Clerk)',
      'Admin sign-in on the sign-in page (/auth?mode=admin, /admin): team accounts sign in only there, with a password, a stricter rate limit and 4-hour sessions',
      'Protected page routes declared per role on the server; members get a 404 for admin pages',
      'Leaner API replies: public pages only learn whether someone is signed in; admin user and order lists mask emails',
      'The WeSplit film on the homepage',
      'One command to install and start the site on Windows (start.cmd) and macOS/Linux (start.sh)',
      'One-click start files for Windows and Mac that download a private copy of Node.js when it is missing; LOGIN-DETAILS.txt accounts are created on first start',
      'Clerk connected to the we/split app; Clerk SDKs upgraded to Core 3 (clerk-js 6, backend 3), which Clerk now requires for sign-in',
    ],
  },
  {
    version: '1.3.0', date: '2026-12-09', notes: [
      'Homepage redesign: Gloock headlines, a share calculator in the hero, and "How a share works", a scroll-drawn building that divides into shares',
      'Removed invented figures from the homepage and sign-in page; the Platform section now shows a real screenshot labelled as demo data',
      'Smooth scrolling and scroll animation (GSAP, Lenis) on desktop, served from this site; reduced-motion visitors get the finished, still version',
      'Headline font carried into the dashboard, property pages, profiles and sign-in; buttons give press feedback',
    ],
  },
  {
    version: '1.2.0', date: '2026-12-09', notes: [
      'New Estate theme (navy, sapphire, taupe, champagne, ivory) alongside Classic, each with light and dark mode',
      'Desktop start-up intro with an animated light-tunnel background; the sign-in page has a slat-wave background',
      'Member profiles: photo, display name, bio and a custom profile URL (/u/your-name) with a privacy switch',
      'Settings: change email or password (password-confirmed), personal info, appearance, sign out other devices',
      'Help center with searchable FAQ and question threads; admins answer from the new Help questions tab',
      'Personal data encrypted at rest (AES-256-GCM); emails and IPs looked up by keyed hash; uploads encrypted on disk with metadata stripped',
      'Dashboard code, uploads and profiles are served to signed-in members only; API responses are never cached',
      'Local development runs on plain http://localhost (self-signed certificate removed)',
    ],
  },
  {
    version: '1.1.0', date: '2026-12-09', notes: [
      'Minimal, premium redesign with a single self-hosted typeface (Inter Tight)',
      'Homepage always available at /home, linked from the dashboard',
      'Terms & Conditions and Privacy Policy pages; acceptance required at sign-up',
      'HTTPS with automatic HTTP redirect; Secure cookies',
      'Admin console code and data served to admins only',
      'Per-IP account limit raised to 5 per day',
    ],
  },
  {
    version: '1.0.0', date: '2026-12-09', notes: [
      'Fractional real-estate marketplace with filters, projected value and rental income charts',
      'Secure checkout with idempotent payments (no double charges) and atomic share allocation',
      'Property submission with image upload and admin approval workflow',
      'Rental property manager, PSX stock tracker, retirement planner',
      'Pakistan area price explorer with interactive city/area maps',
      'Contact form, meeting scheduler and full admin console',
      'Security: per-IP rate limits & account caps, CSRF protection, strict CSP, link/phishing filtering, account lockout',
    ],
  },
];
module.exports = { VERSION_HISTORY };
