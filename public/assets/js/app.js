import { api, h } from './api.js';
import { setPrefs, getPrefs, cssVar, modeToggle } from './theme.js';
import { ion } from './icons.js';

// Light/dark switch in the top bar; the choice is saved to the account so it follows you across devices
{
  const mt = modeToggle();
  mt.addEventListener('click', () => { api('/me/prefs', { method: 'PATCH', body: getPrefs() }).catch(() => {}); });
  document.querySelector('.top-right')?.prepend(mt);
}

// Chart colours always come from the active theme (Estate / Classic, light / dark)
export const COLORS = {
  get royal() { return cssVar('--chart-1'); }, get navy() { return cssVar('--chart-3'); }, get ink() { return cssVar('--ink'); },
  get lime() { return cssVar('--chart-4'); }, get limeLine() { return cssVar('--chart-2'); }, get muted() { return cssVar('--muted'); },
  get line() { return cssVar('--line'); }, get royalSoft() { return cssVar('--chart-soft-1'); }, get limeSoft() { return cssVar('--chart-soft-2'); },
  get ok() { return cssVar('--ok'); }, get danger() { return cssVar('--danger'); },
  get palette() { return ['--chart-1', '--chart-3', '--chart-2', '--chart-5', '--chart-4', '--chart-6', '--muted', '--ink-2'].map(cssVar); },
};

// ---------- Global state ----------
export const state = { user: null };
const view = document.getElementById('view');
const titleEl = document.getElementById('page-title');
let charts = [];
let cleanups = [];

// ---------- Helpers shared by pages ----------
export function chart(canvas, config) {
  if (!window.Chart) return null;
  Chart.defaults.font.family = "'Schibsted Grotesk', ui-sans-serif, system-ui, sans-serif";
  Chart.defaults.font.size = 14;
  Chart.defaults.scales.category.ticks.maxRotation = 0;
  Chart.defaults.color = COLORS.muted;
  Chart.defaults.borderColor = cssVar('--chart-grid');
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.boxWidth = 8;
  Chart.defaults.plugins.tooltip.backgroundColor = cssVar('--tooltip');
  Chart.defaults.plugins.tooltip.padding = 12;
  Chart.defaults.plugins.tooltip.cornerRadius = 4;
  // Upright bars are drawn as arches, like the windows in the mark
  if (config.type === 'bar' && config.options?.indexAxis !== 'y') {
    for (const set of config.data.datasets) set.borderRadius = { topLeft: 999, topRight: 999 };
  }
  const c = new Chart(canvas, config);
  charts.push(c);
  return c;
}
export function onLeave(fn) { cleanups.push(fn); }

export function toast(msg, kind = 'ok') {
  const t = h('div', { class: 'toast' + (kind === 'err' ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), 4200);
}

export function modal(title, body, { wide = false, onClose } = {}) {
  const close = () => { bg.remove(); document.removeEventListener('keydown', esc); onClose && onClose(); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const bg = h('div', { class: 'modal-bg', onclick: e => { if (e.target === bg) close(); } },
    h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal-h' }, h('h3', null, title), h('button', { class: 'modal-x', type: 'button', 'aria-label': 'Close', onclick: close }, ion('close', 22))),
      h('div', { class: 'modal-b' }, body)));
  document.body.append(bg);
  document.addEventListener('keydown', esc);
  onLeave(() => { if (bg.isConnected) close(); });
  return { close, el: bg };
}

export function confirmBox(message, { ok = 'Confirm', danger = false } = {}) {
  return new Promise(resolve => {
    let done = false;
    const m = modal('Please confirm', [
      h('p', { style: { margin: 0 } }, message),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { done = true; m.close(); resolve(false); } }, 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), type: 'button', onclick: () => { done = true; m.close(); resolve(true); } }, ok)),
    ], { onClose: () => { if (!done) resolve(false); } });
  });
}

export function propImage(p, i = 0) {
  if (p.images && p.images[i]) return `url("${p.images[i]}")`;
  // Brand artwork: a street of arched windows, one of them lit
  const dark = cssVar('--fx-bg'), mid = cssVar('--fx-tunnel'), lit = cssVar('--fx-glint');
  const seed = (p.id || 1) * 37;
  const [bg, fg] = (p.id || 1) % 2 ? [dark, mid] : [mid, dark];
  const litAt = seed % 5;
  let out = '';
  for (let k = 0; k < 5; k++) {
    const x = 36 + k * 56, hgt = 58 + ((seed * (k + 5)) % 78);
    out += `<path d='M${x} 170V${192 - hgt}a22 22 0 0 1 44 0V170Z' fill='${k === litAt ? lit : fg}'/>`;
  }
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 340 170' preserveAspectRatio='xMidYMax slice'><rect width='340' height='170' fill='${bg}'/>${out}</svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

// ---------- Navigation ----------
// Sidebar icons: Ionicons names (see icons.js)
const I = { home: 'home', dash: 'grid', shop: 'storefront', list: 'add', rent: 'business', stock: 'trending-up', map: 'map',
  ret: 'hourglass', help: 'chatbubbles', admin: 'shield-checkmark', faq: 'help-circle', user: 'person', gear: 'settings' };
const icon = name => ion(name, 20);

const ROUTES = [
  { grp: 'Invest' },
  { path: 'dashboard', title: 'My windows', icon: I.dash, load: () => import('./pages/dashboard.js') },
  { path: 'marketplace', title: 'Marketplace', icon: I.shop, load: () => import('./pages/marketplace.js') },
  { path: 'property', title: 'Property', hidden: true, load: () => import('./pages/marketplace.js'), fn: 'detail' },
  { path: 'list-property', title: 'List your property', icon: I.list, load: () => import('./pages/list-property.js') },
  { grp: 'Manage' },
  { path: 'rentals', title: 'My rentals', icon: I.rent, load: () => import('./pages/rentals.js') },
  { path: 'stocks', title: 'PSX stocks', icon: I.stock, load: () => import('./pages/stocks.js') },
  { path: 'area-prices', title: 'Area prices', icon: I.map, load: () => import('./pages/areas.js') },
  { path: 'retirement', title: 'Retirement planner', icon: I.ret, load: () => import('./pages/retirement.js') },
  { grp: 'Support' },
  { path: 'help', title: 'Help center', icon: I.faq, load: () => import('./pages/help.js') },
  { path: 'support', title: 'Contact & meetings', icon: I.help, load: () => import('./pages/support.js') },
  { grp: 'Account' },
  { path: 'profile', title: 'My profile', icon: I.user, load: () => import('./pages/profile.js') },
  { path: 'u', title: 'Profile', hidden: true, load: () => import('./pages/profile.js'), fn: 'view', navAs: 'profile' },
  { path: 'settings', title: 'Settings', icon: I.gear, load: () => import('./pages/settings.js') },
  { grp: 'Administration', admin: true },
  { path: 'admin', title: 'Admin dashboard', icon: I.admin, admin: true, load: () => import('./pages/admin.js') },
];

function buildNav() {
  const nav = document.getElementById('side-nav');
  nav.replaceChildren(h('a', { href: '/home' }, icon(I.home), 'Home'));
  for (const r of ROUTES) {
    // Admin entries are only ever rendered for admins (the server also refuses admin data and code to everyone else)
    if (r.admin && state.user.role !== 'admin') continue;
    if (r.grp) { nav.append(h('div', { class: 'grp' }, r.grp)); continue; }
    if (r.hidden) continue;
    nav.append(h('a', { href: '#/' + r.path, dataset: { path: r.path } }, icon(r.icon), r.title));
  }
}

let navToken = 0;
async function route() {
  const [, path = 'dashboard', ...rest] = (location.hash || '#/dashboard').split('/');
  const r = ROUTES.find(x => x.path === path && !x.grp) || ROUTES[1];
  if (r.admin && state.user.role !== 'admin') { location.hash = '#/dashboard'; return; }
  const my = ++navToken;
  charts.forEach(c => c.destroy()); charts = [];
  cleanups.forEach(fn => { try { fn(); } catch { /* ignore */ } }); cleanups = [];
  document.querySelectorAll('#side-nav a').forEach(a => a.classList.toggle('active', a.dataset.path === (r.navAs || (r.hidden ? 'marketplace' : r.path))));
  document.getElementById('side').classList.remove('open');
  titleEl.textContent = r.title;
  document.title = `${r.title} · WeSplit`;
  view.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
  try {
    const mod = await r.load();
    if (my !== navToken) return;
    const root = h('div', { class: 'stack' });
    view.replaceChildren(root);
    await mod[r.fn || 'render'](root, { params: rest.map(decodeURIComponent), setTitle: t => { titleEl.textContent = t; document.title = `${t} · WeSplit`; } });
  } catch (e) {
    if (my !== navToken) return;
    // Page code is only served to signed-in members: if the session ended (e.g. password changed elsewhere), go to sign-in
    const { user } = await api('/auth/me').catch(() => ({ user: state.user }));
    if (!user) { location.href = '/auth?next=' + encodeURIComponent('/app' + location.hash); return; }
    view.replaceChildren(h('div', { class: 'card empty' }, h('h3', null, 'Something went wrong'), h('p', null, e.message),
      h('button', { class: 'btn btn-primary', onclick: route }, 'Retry')));
  }
  window.scrollTo(0, 0);
}

/** Avatar element: the member's photo, or their initial. */
export function avatarEl(user, cls = 'avatar') {
  const el = h('div', { class: cls, 'aria-hidden': 'true' });
  if (user.avatarUrl) el.append(h('img', { src: user.avatarUrl, alt: '' }));
  else el.textContent = (user.name || '?').trim().charAt(0).toUpperCase();
  return el;
}

/** Refresh the signed-in member card in the sidebar (after profile edits). */
export function paintMe() {
  const u = state.user;
  document.getElementById('me-name').textContent = u.name;
  document.getElementById('me-email').textContent = u.handle ? '@' + u.handle : u.email;
  document.getElementById('me-avatar').replaceWith(Object.assign(avatarEl(u), { id: 'me-avatar' }));
}

async function boot() {
  const { user } = await api('/auth/me');
  if (!user) { location.href = '/auth?next=/app'; return; }
  state.user = user;
  // The account's saved appearance wins, so the theme follows the member across devices
  const prefs = getPrefs();
  if (user.theme && user.mode && (user.theme !== prefs.theme || user.mode !== prefs.mode)) setPrefs({ theme: user.theme, mode: user.mode });
  paintMe();
  buildNav();
  // Re-render the current page when the theme changes, so charts pick up the new colours
  let lastTheme = document.documentElement.dataset.theme + document.documentElement.dataset.mode;
  window.addEventListener('themechange', () => {
    const t = document.documentElement.dataset.theme + document.documentElement.dataset.mode;
    if (t !== lastTheme) { lastTheme = t; route(); }
  });
  document.getElementById('logout-btn').addEventListener('click', async () => {
    try { await api('/auth/logout', { method: 'POST' }); } finally { location.href = '/auth'; }
  });
  document.getElementById('menu-btn').addEventListener('click', () => document.getElementById('side').classList.toggle('open'));
  window.addEventListener('hashchange', route);
  route();
}
boot();
