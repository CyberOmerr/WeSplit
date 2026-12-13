import { api, formData, showAlert, ensureCsrf } from './api.js';
import { modeToggle, cssVar } from './theme.js';
import { loadClerk, startSocial } from './clerk-login.js';

// Micro Slats background (falls back to the plain theme colour without WebGL2)
document.getElementById('mode-slot').replaceWith(modeToggle());
if (document.createElement('canvas').getContext('webgl2')) {
  import('./fx/micro-slats.js').then(({ mountMicroSlats }) => {
    // Same navy, blue and champagne as the homepage intro; the slats sit closer to the navy so the page reads as one colour
    const mix = (x, y, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(x.slice(i, i + 2), 16) * (1 - t) + parseInt(y.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
    const colors = () => ({ color: mix(cssVar('--fx-bg'), cssVar('--fx-tunnel'), 0.55), glintColor: cssVar('--fx-pulse'), background: cssVar('--fx-bg') });
    const small = matchMedia('(max-width: 900px)').matches;
    const fx = mountMicroSlats(document.getElementById('auth-bg'), { ...colors(), ...(small ? { slatWidth: 8, slatHeight: 20, speed: 0.45 } : {}) });
    if (fx) window.addEventListener('themechange', () => fx.setColors(colors()));
  });
}

const params = new URLSearchParams(location.search);
// Only allow same-site relative paths as the post-login destination (open-redirect protection).
const rawNext = params.get('next') || '/app';
const next = /^\/(?![\/\\])[A-Za-z0-9_\-\/#?=&.]*$/.test(rawNext) ? rawNext : '/app';
const alertEl = document.getElementById('auth-alert');
const forms = { login: document.getElementById('login-form'), register: document.getElementById('register-form'), admin: document.getElementById('admin-form') };
const social = document.getElementById('social');
let socialReady = false;
const COPY = {
  login: ['Welcome back', 'Sign in to your WeSplit account.', 'Sign in'],
  register: ['Create your account', 'Start owning property from PKR 5,000.', 'Create account'],
  admin: ['Admin sign-in', 'The WeSplit team console.', 'Admin sign-in'],
};

function setMode(mode) {
  const admin = mode === 'admin';
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.mode === mode);
  for (const [k, f] of Object.entries(forms)) f.classList.toggle('hidden', k !== mode);
  // Admin mode: no member tabs and no social buttons (team accounts always use their password)
  document.getElementById('member-tabs').classList.toggle('hidden', admin);
  social.classList.toggle('hidden', admin || !socialReady);
  document.getElementById('admin-link').classList.toggle('hidden', admin);
  document.getElementById('member-link').classList.toggle('hidden', !admin);
  alertEl.classList.add('hidden');
  const [title, sub, tab] = COPY[mode];
  document.getElementById('auth-title').textContent = title;
  document.getElementById('auth-sub').textContent = sub;
  document.title = tab + ' · WeSplit';
  history.replaceState(null, '', '?' + new URLSearchParams({ mode, ...(params.get('next') ? { next } : {}) }));
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => setMode(t.dataset.mode)));
for (const [id, mode] of [['admin-link', 'admin'], ['member-link', 'login']]) {
  document.getElementById(id).addEventListener('click', e => { e.preventDefault(); setMode(mode); (mode === 'admin' ? forms.admin : forms.login).email.focus(); });
}
setMode(COPY[params.get('mode')] ? params.get('mode') : 'login');
ensureCsrf();

async function submit(form, path) {
  const btn = form.querySelector('button[type=submit]');
  const data = formData(form);
  if (path === '/auth/register' && !form.terms.checked) return showAlert(alertEl, 'Please confirm you understand the risks.');
  btn.disabled = true;
  try {
    const body = { ...data };
    // Admins land on the console unless they were sent here from a specific page
    if (path !== '/auth/admin-login' || params.get('next')) body.next = next;
    const r = await api(path, { method: 'POST', body });
    location.replace(r.redirect || '/app');
  } catch (e) {
    showAlert(alertEl, e.message);
    btn.disabled = false;
    // A team account used the member form: switch to Admin sign-in with the email filled in
    if (e.data?.useAdmin) { const email = data.email; setMode('admin'); forms.admin.email.value = email; forms.admin.password.focus(); showAlert(alertEl, e.message, 'info'); }
  }
}
forms.login.addEventListener('submit', e => { e.preventDefault(); submit(forms.login, '/auth/login'); });
forms.register.addEventListener('submit', e => { e.preventDefault(); submit(forms.register, '/auth/register'); });
forms.admin.addEventListener('submit', e => { e.preventDefault(); submit(forms.admin, '/auth/admin-login'); });

// ---- Google / Apple / Facebook (shown only when Clerk keys are set on the server) ----
loadClerk().then(clerk => { if (!clerk) return; socialReady = true; if (forms.admin.classList.contains('hidden')) social.classList.remove('hidden'); }).catch(() => {});
social.querySelectorAll('[data-strategy]').forEach(b => b.addEventListener('click', async () => {
  social.querySelectorAll('button').forEach(x => { x.disabled = true; });
  try { await startSocial(b.dataset.strategy, next); }
  catch (e) { showAlert(alertEl, e.message); social.querySelectorAll('button').forEach(x => { x.disabled = false; }); }
}));
if (params.get('sso') === 'failed') showAlert(alertEl, 'Google, Apple or Facebook sign-in was cancelled or did not finish. Please try again.');
