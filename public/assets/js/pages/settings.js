import { api, h, fmtDate, formData } from '../api.js';
import { state, toast, avatarEl, paintMe, confirmBox } from '../app.js';
import { THEMES, getPrefs, setPrefs } from '../theme.js';

const TABS = [['profile', 'Profile'], ['account', 'Email & password'], ['personal', 'Personal info'], ['appearance', 'Appearance'], ['security', 'Privacy & security']];
const HANDLE_RE = /^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])$/;

export async function render(root, { params }) {
  let tab = TABS.some(t => t[0] === params[0]) ? params[0] : 'profile';
  const { profile } = await api('/me/profile');
  const bar = h('div', { class: 'tabs-bar', role: 'tablist' });
  const body = h('div', { class: 'settings-body' });
  const show = () => {
    bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    body.replaceChildren(VIEWS[tab](profile));
  };
  TABS.forEach(([id, label]) => bar.append(h('button', { type: 'button', role: 'tab', dataset: { tab: id }, onclick: () => {
    tab = id; history.replaceState(null, '', `#/settings/${id}`); show(); } }, label)));
  root.append(h('div', { class: 'page-head' }, h('h2', null, 'Settings'), h('p', null, 'Manage your profile, sign-in details and how WeSplit looks.')), h('div', null, bar, body));
  show();
}

/** Wire a form to an API call with inline error/success handling. */
function bindForm(form, submit) {
  const msg = h('div', { class: 'hidden', role: 'status' });
  form.prepend(msg);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; msg.className = 'hidden';
    try { const text = await submit(formData(form)); msg.className = 'alert alert-ok'; msg.textContent = text; }
    catch (x) { msg.className = 'alert alert-error'; msg.textContent = x.message; }
    finally { btn.disabled = false; }
  });
  return form;
}
const section = (title, sub, ...content) => h('section', { class: 'card set-sec' },
  h('div', { class: 'set-head' }, h('h3', null, title), sub ? h('p', { class: 'small muted' }, sub) : null), h('div', { class: 'set-main' }, content));
const field = (label, input, hint) => h('label', { class: 'field' }, label, input, hint ? h('span', { class: 'hint' }, hint) : null);

const VIEWS = {
  profile(p) {
    // --- Photo ---
    let current = { name: p.name, avatarUrl: p.avatarUrl };
    const holder = h('div');
    const fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'hidden' });
    const removeBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Remove');
    const paint = () => { holder.replaceChildren(avatarEl(current, 'avatar avatar-lg')); removeBtn.classList.toggle('hidden', !current.avatarUrl); };
    const sync = url => { p.avatarUrl = url; current = { ...current, avatarUrl: url }; state.user.avatarUrl = url; paint(); paintMe(); };
    fileIn.addEventListener('change', async () => {
      const file = fileIn.files[0]; fileIn.value = '';
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) return toast('Profile photos must be under 2 MB', 'err');
      const fd = new FormData(); fd.append('avatar', file);
      try { const r = await api('/me/avatar', { method: 'POST', form: fd }); sync(r.avatarUrl); toast('Profile photo updated'); }
      catch (e) { toast(e.message, 'err'); }
    });
    removeBtn.addEventListener('click', async () => {
      try { await api('/me/avatar', { method: 'DELETE' }); sync(null); toast('Photo removed'); } catch (e) { toast(e.message, 'err'); }
    });
    paint();
    const photo = section('Profile photo', 'JPG, PNG or WebP, up to 2 MB. Location and camera data are removed before saving.',
      h('div', { class: 'row', style: { gap: '18px' } }, holder,
        h('div', { class: 'row' }, h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => fileIn.click() }, 'Upload photo'), removeBtn, fileIn)));

    // --- Name, URL, bio ---
    const handleIn = h('input', { class: 'input', name: 'handle', value: p.handle || '', maxlength: '30', autocomplete: 'off', spellcheck: 'false', placeholder: 'your-name' });
    const preview = h('span', { class: 'hint' });
    const paintHandle = () => {
      const v = handleIn.value.trim().toLowerCase();
      preview.textContent = !v ? 'Pick a short, memorable address for your profile.' : HANDLE_RE.test(v) ? `Your profile: ${location.host}/u/${v}` : '3–30 characters: lowercase letters, numbers, - or _';
      preview.style.color = v && !HANDLE_RE.test(v) ? 'var(--danger)' : '';
    };
    handleIn.addEventListener('input', () => { handleIn.value = handleIn.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''); paintHandle(); });
    paintHandle();
    const bioIn = h('textarea', { class: 'input', name: 'bio', maxlength: '280', placeholder: 'A line or two about you and what you invest in.' }, p.bio || '');
    const count = h('span', { class: 'hint' });
    const paintCount = () => { count.textContent = `${bioIn.value.length}/280 · links aren’t allowed`; };
    bioIn.addEventListener('input', paintCount); paintCount();
    const pub = h('input', { type: 'checkbox', checked: p.profilePublic });
    const form = bindForm(h('form', { class: 'stack', style: { gap: '16px' }, novalidate: true },
      field('Display name', h('input', { class: 'input', name: 'name', value: p.name, required: true, maxlength: '80', autocomplete: 'name' })),
      h('label', { class: 'field' }, 'Custom profile URL', h('div', { class: 'prefix-input' }, h('span', null, `${location.host}/u/`), handleIn), preview),
      h('label', { class: 'field' }, 'Bio', bioIn, count),
      h('label', { class: 'check' }, pub, h('span', null, 'Let other signed-in members see my profile')),
      h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save profile'))),
    async d => {
      const r = await api('/me/profile', { method: 'PATCH', body: { name: d.name, handle: d.handle, bio: d.bio, profilePublic: pub.checked } });
      Object.assign(p, { name: d.name, handle: r.handle, bio: d.bio, profilePublic: pub.checked });
      Object.assign(state.user, { name: d.name, handle: r.handle });
      current.name = d.name; paint(); paintMe();
      return 'Profile saved.';
    });
    return h('div', { class: 'stack' }, photo, section('Public profile', 'Shown on your profile page. Never includes your email, phone or investments.', form));
  },

  account(p) {
    // Accounts that sign in only with Google, Apple or Facebook have no password yet: they set one first
    if (!p.hasPassword) {
      const setForm = bindForm(h('form', { class: 'stack', style: { gap: '16px' }, novalidate: true },
        field('New password', h('input', { class: 'input', name: 'newPassword', type: 'password', required: true, minlength: '8', maxlength: '128', autocomplete: 'new-password' }), 'At least 8 characters, with letters and numbers.'),
        field('Confirm new password', h('input', { class: 'input', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })),
        h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Set password'))),
      async d => {
        if (d.newPassword !== d.confirm) throw new Error('The new passwords don’t match');
        await api('/me/password', { method: 'PATCH', body: { newPassword: d.newPassword } });
        p.hasPassword = true; p.passwordChangedAt = new Date().toISOString();
        setTimeout(() => location.reload(), 1200); // show the normal email and password forms
        return 'Password set. Other devices have been signed out.';
      });
      return h('div', { class: 'stack' },
        section('Email address', `You sign in as ${p.email} with Google, Apple or Facebook. Set a password below to be able to change your email.`),
        section('Set a password', 'Your account has no password yet, so you sign in with Google, Apple or Facebook. If this email was used to sign up before you proved you own it, that earlier password was removed to keep the account yours. Choose a password to also sign in with your email.', setForm));
    }
    const emailForm = bindForm(h('form', { class: 'stack', style: { gap: '16px' }, novalidate: true },
      field('Current email', h('input', { class: 'input', value: p.email, disabled: true })),
      field('New email', h('input', { class: 'input', name: 'email', type: 'email', required: true, autocomplete: 'email' })),
      field('Current password', h('input', { class: 'input', name: 'password', type: 'password', required: true, autocomplete: 'current-password' }), 'We ask for your password to confirm it’s really you.'),
      h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Change email'))),
    async d => {
      const r = await api('/me/email', { method: 'PATCH', body: d });
      p.email = r.email; state.user.email = r.email; paintMe();
      emailForm.querySelector('input[disabled]').value = r.email; emailForm.reset();
      return 'Email updated. Use it the next time you sign in.';
    });
    const pwForm = bindForm(h('form', { class: 'stack', style: { gap: '16px' }, novalidate: true },
      field('Current password', h('input', { class: 'input', name: 'currentPassword', type: 'password', required: true, autocomplete: 'current-password' })),
      field('New password', h('input', { class: 'input', name: 'newPassword', type: 'password', required: true, minlength: '8', maxlength: '128', autocomplete: 'new-password' }), 'At least 8 characters, with letters and numbers.'),
      field('Confirm new password', h('input', { class: 'input', name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' })),
      h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Change password'))),
    async d => {
      if (d.newPassword !== d.confirm) throw new Error('The new passwords don’t match');
      await api('/me/password', { method: 'PATCH', body: { currentPassword: d.currentPassword, newPassword: d.newPassword } });
      pwForm.reset();
      return 'Password changed. Other devices have been signed out.';
    });
    return h('div', { class: 'stack' },
      section('Email address', 'Used to sign in and for important account notices. Stored encrypted.', emailForm),
      section('Password', p.passwordChangedAt ? `Last changed ${fmtDate(p.passwordChangedAt)}.` : 'Choose a strong password you don’t use anywhere else.', pwForm));
  },

  personal(p) {
    const thisYear = new Date().getFullYear();
    const form = bindForm(h('form', { class: 'stack', style: { gap: '16px' }, novalidate: true },
      h('div', { class: 'form-grid' },
        field('Full name', h('input', { class: 'input', name: 'name', value: p.name, required: true, maxlength: '80', autocomplete: 'name' })),
        field('Phone', h('input', { class: 'input', name: 'phone', value: p.phone, maxlength: '16', inputmode: 'tel', autocomplete: 'tel', placeholder: '03001234567' })),
        field('City', h('input', { class: 'input', name: 'city', value: p.city, maxlength: '40', autocomplete: 'address-level2', placeholder: 'Lahore' })),
        field('Birth year', h('input', { class: 'input', name: 'birthYear', type: 'number', min: '1930', max: String(thisYear - 16), value: p.birthYear ? String(p.birthYear) : '' }), 'Used by the retirement planner.')),
      h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save details'))),
    async d => {
      await api('/me/info', { method: 'PATCH', body: d });
      Object.assign(p, { name: d.name, phone: d.phone, city: d.city, birthYear: d.birthYear ? Number(d.birthYear) : null });
      Object.assign(state.user, { name: d.name, birthYear: p.birthYear }); paintMe();
      return 'Details saved.';
    });
    return section('Personal information', 'Private to you and the WeSplit team. Encrypted at rest.', form);
  },

  appearance() {
    const prefs = getPrefs();
    const save = async next => {
      const applied = setPrefs(next);
      Object.assign(state.user, applied);
      try { await api('/me/prefs', { method: 'PATCH', body: applied }); } catch (e) { toast(e.message, 'err'); }
    };
    const themeCards = h('div', { class: 'theme-grid' }, THEMES.map(t => h('button', {
      type: 'button', class: 'theme-card' + (prefs.theme === t.id ? ' on' : ''), 'aria-pressed': String(prefs.theme === t.id),
      onclick: () => save({ theme: t.id }) },
      h('div', { class: 'swatches' }, t.swatches.map(c => h('span', { style: { background: c } }))),
      h('strong', null, t.name), h('span', { class: 'small muted' }, t.id === 'estate' ? 'Navy, sapphire, taupe and champagne on ivory' : 'Ink, royal blue and lime on white'))));
    const modes = h('div', { class: 'seg' }, [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match system']].map(([id, label]) =>
      h('button', { type: 'button', class: prefs.mode === id ? 'on' : '', onclick: () => save({ mode: id }) }, label)));
    // Motion: animations play by default, even when the device asks for reduced motion. Kept in this browser.
    const motionNow = () => (document.documentElement.dataset.motion === 'reduce' ? 'reduce' : 'full');
    const motion = h('div', { class: 'seg' }, [['full', 'Full motion'], ['reduce', 'Reduce motion']].map(([id, label]) =>
      h('button', { type: 'button', class: motionNow() === id ? 'on' : '', 'aria-pressed': String(motionNow() === id), onclick: e => {
        try { if (id === 'reduce') localStorage.setItem('ws_motion', 'reduce'); else localStorage.removeItem('ws_motion'); } catch { /* storage blocked */ }
        document.documentElement.dataset.motion = id;
        for (const b of e.currentTarget.parentNode.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
        toast(id === 'reduce' ? 'Motion reduced on this browser' : 'Full motion on');
      } }, label)));
    return h('div', { class: 'stack' },
      section('Theme', 'Choose a colour palette. It follows you to every device you sign in on.', themeCards),
      section('Mode', 'Light, dark, or follow your device setting.', modes),
      section('Motion', 'Animations play by default. Choose Reduce motion to turn off moving backgrounds, scroll effects and map fly-overs on this browser.', motion));
  },

  security(p) {
    const revoke = h('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => {
      if (!await confirmBox('Sign out of WeSplit on every other device and browser? You’ll stay signed in here.', { ok: 'Sign out others' })) return;
      try { await api('/me/sessions/revoke', { method: 'POST' }); toast('Other sessions signed out'); } catch (e) { toast(e.message, 'err'); }
    } }, 'Sign out other devices');
    return h('div', { class: 'stack' },
      section('Sessions', 'If you signed in on a shared computer, end those sessions here.', revoke),
      section('How we protect your data', null, h('ul', { class: 'ticks' },
        h('li', null, 'Your email, phone, city, bio, messages and payment details are encrypted in our database (AES-256-GCM).'),
        h('li', null, 'Photos are encrypted on disk, stripped of location data, and only shown to signed-in members.'),
        h('li', null, 'Passwords are hashed with bcrypt. We can’t see them, and we’ll never ask for them.'),
        h('li', null, 'Links typed into messages are made unclickable, so nobody can send you a phishing link through WeSplit.'),
        h('li', null, `Profile visibility: ${p.profilePublic ? 'visible to signed-in members' : 'hidden'}.`))));
  },
};
