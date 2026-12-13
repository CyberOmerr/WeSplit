'use strict';
// Profile, settings and public profile ("custom URL") endpoints. Mounted on the API router
// after the authentication gate, so every route here requires a signed-in user.
const bcrypt = require('bcryptjs');
const { db, audit } = require('./db');
const S = require('./security');
const C = require('./crypto');

const HANDLE_RE = /^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])$/;
const RESERVED = new Set(['admin', 'administrator', 'api', 'app', 'auth', 'login', 'logout', 'register', 'signup', 'settings',
  'help', 'support', 'wesplit', 'wesplit-team', 'root', 'me', 'u', 'home', 'terms', 'privacy', 'system', 'staff', 'team',
  'security', 'billing', 'payments', 'official', 'moderator', 'null', 'undefined', 'media', 'uploads', 'assets', 'vendor']);
const THEMES = ['estate', 'classic'];
const MODES = ['light', 'dark', 'system'];

function handleFrom(body) {
  const raw = String(body.handle ?? '').trim().toLowerCase().replace(/^@/, '');
  if (!raw) return null;
  if (!HANDLE_RE.test(raw)) throw new S.ValidationError('Profile URL must be 3–30 characters: lowercase letters, numbers, - or _, starting and ending with a letter or number');
  if (RESERVED.has(raw)) throw new S.ValidationError('That profile URL is reserved. Please choose another.');
  return raw;
}

const ownRow = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);

module.exports = function mountAccount(router, { wrap, checkPassword, avatarUrl, avatarUpload, saveAvatar, removeFile }) {
  async function verifyPassword(req, pw) {
    const userId = req.user.id;
    const u = ownRow(userId);
    const ok = typeof pw === 'string' && pw.length <= 128 && await bcrypt.compare(pw, u.password_hash);
    if (!ok) { audit(userId, 'account.reauth_failed', null, req.ip); throw Object.assign(new Error('Current password is incorrect'), { status: 403, expose: true }); }
    return u;
  }

  // ----- Own profile & settings -----
  router.get('/me/profile', (req, res) => {
    const u = ownRow(req.user.id);
    res.json({ profile: {
      name: u.name, email: C.dec(u.email), handle: u.handle, bio: C.dec(u.bio) || '', avatarUrl: avatarUrl(u.avatar),
      birthYear: u.birth_year, phone: C.dec(u.phone) || '', city: C.dec(u.city) || '', profilePublic: !!u.profile_public,
      theme: u.theme, mode: u.mode, role: u.role, createdAt: u.created_at, passwordChangedAt: u.password_changed_at,
      hasPassword: !!u.has_password,
    } });
  });

  router.patch('/me/profile', S.limiters.write, (req, res) => {
    const name = S.str(req.body, 'name', { min: 2, max: 80, label: 'Name' });
    const bio = S.str(req.body, 'bio', { required: false, max: 280, multiline: true, label: 'Bio' }); // links are rejected
    const handle = handleFrom(req.body);
    const profilePublic = req.body.profilePublic === false || req.body.profilePublic === 'false' ? 0 : 1;
    if (handle) {
      const taken = db.prepare('SELECT id FROM users WHERE handle=? AND id<>?').get(handle, req.user.id);
      if (taken) return res.status(409).json({ error: 'That profile URL is already taken' });
    }
    try {
      db.prepare('UPDATE users SET name=?, bio=?, handle=?, profile_public=? WHERE id=?').run(name, C.enc(bio), handle, profilePublic, req.user.id);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'That profile URL is already taken' });
      throw e;
    }
    audit(req.user.id, 'profile.update', null, req.ip);
    res.json({ ok: true, handle });
  });

  router.post('/me/avatar', S.limiters.upload, avatarUpload.single('avatar'), (req, res) => {
    const name = saveAvatar(req.file);
    const old = ownRow(req.user.id).avatar;
    db.prepare('UPDATE users SET avatar=? WHERE id=?').run(name, req.user.id);
    removeFile(old);
    audit(req.user.id, 'profile.avatar', null, req.ip);
    res.status(201).json({ ok: true, avatarUrl: avatarUrl(name) });
  });

  router.delete('/me/avatar', S.limiters.write, (req, res) => {
    const old = ownRow(req.user.id).avatar;
    db.prepare('UPDATE users SET avatar=NULL WHERE id=?').run(req.user.id);
    removeFile(old);
    res.json({ ok: true });
  });

  router.patch('/me/info', S.limiters.write, (req, res) => {
    const name = S.str(req.body, 'name', { min: 2, max: 80, label: 'Name' });
    const phone = S.str(req.body, 'phone', { required: false, max: 16, label: 'Phone' });
    if (phone && !/^\+?\d{10,14}$/.test(phone)) throw new S.ValidationError('Phone must be digits only, e.g. 03001234567');
    const city = S.str(req.body, 'city', { required: false, max: 40, label: 'City' });
    const by = S.int(req.body, 'birthYear', { min: 1930, max: new Date().getFullYear() - 16, required: false, label: 'Birth year' });
    db.prepare('UPDATE users SET name=?, phone=?, city=?, birth_year=? WHERE id=?').run(name, C.enc(phone), C.enc(city), by, req.user.id);
    audit(req.user.id, 'profile.info', null, req.ip);
    res.json({ ok: true });
  });

  router.patch('/me/email', S.limiters.account, wrap(async (req, res) => {
    const email = S.email(req.body);
    if (!ownRow(req.user.id).has_password) throw new S.ValidationError('Set a password first, then you can change your email');
    await verifyPassword(req, req.body.password);
    const hash = C.blind(email);
    if (db.prepare('SELECT 1 FROM users WHERE email_hash=? AND id<>?').get(hash, req.user.id))
      return res.status(409).json({ error: 'An account with this email already exists' });
    // A new address hasn't been proved by anyone, so it counts as unverified (see /auth/clerk in api.js)
    if (hash !== ownRow(req.user.id).email_hash) {
      db.prepare('UPDATE users SET email=?, email_hash=?, email_verified=0 WHERE id=?').run(C.enc(email), hash, req.user.id);
    }
    audit(req.user.id, 'account.email_changed', null, req.ip);
    res.json({ ok: true, email });
  }));

  router.patch('/me/password', S.limiters.account, wrap(async (req, res) => {
    // Accounts that only sign in with Google, Apple or Facebook have no password to confirm: they set their first one
    const settingFirst = !ownRow(req.user.id).has_password;
    if (!settingFirst) await verifyPassword(req, req.body.currentPassword);
    const pw = req.body.newPassword;
    checkPassword(pw);
    if (!settingFirst && pw === req.body.currentPassword) throw new S.ValidationError('New password must be different from the current one');
    const hash = await bcrypt.hash(pw, 12);
    // Bump the token version: every other signed-in device is signed out, this one gets a fresh session.
    db.prepare("UPDATE users SET password_hash=?, has_password=1, token_version=token_version+1, password_changed_at=datetime('now') WHERE id=?").run(hash, req.user.id);
    S.issueSession(res, ownRow(req.user.id));
    audit(req.user.id, settingFirst ? 'account.password_set' : 'account.password_changed', null, req.ip);
    res.json({ ok: true });
  }));

  router.post('/me/sessions/revoke', S.limiters.account, (req, res) => {
    db.prepare('UPDATE users SET token_version=token_version+1 WHERE id=?').run(req.user.id);
    S.issueSession(res, ownRow(req.user.id));
    audit(req.user.id, 'account.sessions_revoked', null, req.ip);
    res.json({ ok: true });
  });

  router.patch('/me/prefs', S.limiters.write, (req, res) => {
    const theme = S.oneOf(req.body, 'theme', THEMES, 'Theme');
    const mode = S.oneOf(req.body, 'mode', MODES, 'Mode');
    db.prepare('UPDATE users SET theme=?, mode=? WHERE id=?').run(theme, mode, req.user.id);
    res.json({ ok: true });
  });

  // ----- Public profile by custom URL (signed-in members only) -----
  router.get('/users/:handle', S.limiters.lookup, (req, res) => {
    const handle = String(req.params.handle || '').toLowerCase();
    if (!HANDLE_RE.test(handle)) return res.status(404).json({ error: 'Profile not found' });
    const u = db.prepare('SELECT id,name,handle,bio,avatar,role,profile_public,created_at FROM users WHERE handle=?').get(handle);
    const isMe = u && u.id === req.user.id;
    if (!u || (!u.profile_public && !isMe)) return res.status(404).json({ error: 'Profile not found' });
    // Only public fields: never email, phone, city, holdings or anything financial.
    res.json({ profile: { name: u.name, handle: u.handle, bio: C.dec(u.bio) || '', avatarUrl: avatarUrl(u.avatar),
      team: u.role === 'admin', memberSince: u.created_at.slice(0, 7), isMe, profilePublic: !!u.profile_public } });
  });
};
