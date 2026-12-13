'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db, tx, audit, SCHEMA_VERSION } = require('./db');
const S = require('./security');
const { upload, saveImages } = require('./uploads');
const { shapeProperty, shapeOrder, PROPERTY_TYPES, MGMT_FEE, CITY_IDS } = require('./api');
const pkg = require('../package.json');
const { VERSION_HISTORY } = require('./version');
const C = require('./crypto');
const { shapeQuestion, threadOf } = require('./help');

const router = express.Router();
router.use(S.requireAdmin, S.limiters.write);
const STARTED = new Date();

router.get('/stats', (_req, res) => {
  const one = sql => db.prepare(sql).get();
  res.json({
    users: one('SELECT COUNT(*) n FROM users').n,
    liveListings: one("SELECT COUNT(*) n FROM properties WHERE status='live'").n,
    pendingListings: one("SELECT COUNT(*) n FROM properties WHERE status='pending'").n,
    newContacts: one("SELECT COUNT(*) n FROM contacts WHERE status='new'").n,
    openQuestions: one("SELECT COUNT(*) n FROM questions WHERE status='open'").n,
    upcomingMeetings: one("SELECT COUNT(*) n FROM meetings WHERE status='scheduled'").n,
    orders: one("SELECT COUNT(*) n, COALESCE(SUM(total),0) volume, COALESCE(SUM(fee),0) fees FROM orders WHERE status='paid'"),
    recentOrders: db.prepare(`SELECT o.*, p.title FROM orders o JOIN properties p ON p.id=o.property_id ORDER BY o.id DESC LIMIT 8`).all().map(shapeOrder),
    dailyVolume: db.prepare(`SELECT date(created_at) d, SUM(total) v, COUNT(*) n FROM orders WHERE status='paid'
      AND created_at > datetime('now','-90 days') GROUP BY d ORDER BY d`).all(),
    ...dashboardExtras(),
  });
});

// Extra figures for the admin dashboard. Everything is counted from the database; nothing is estimated.
const ACTIVITY_LABELS = {
  register: 'Signed up with email', 'register.clerk': 'Signed up with Google, Apple or Facebook', login: 'Signed in', 'login.clerk': 'Signed in with Google, Apple or Facebook',
  'login.admin': 'Admin signed in', 'login.admin_denied': 'Admin sign-in refused (not a team account)', 'login.admin_wrong_form': 'Team account tried the member sign-in',
  'login.clerk_admin_blocked': 'Social sign-in to a team account blocked',
  'account.claimed': 'Email owner took over an unverified account (password removed)',
  'login.clerk_conflict': 'Social sign-in refused (email linked to another social account)',
  'login.failed': 'Failed sign-in', 'login.locked': 'Account locked after failed sign-ins', 'login.clerk_failed': 'Social sign-in rejected', logout: 'Signed out',
  'property.submit': 'Submitted a listing', 'help.ask': 'Asked a help question', 'admin.payouts': 'Rent distributed', 'admin.property.create': 'Listing published',
  'admin.property.status': 'Listing status changed', 'admin.property.update': 'Listing edited', 'admin.property.delete': 'Listing deleted', 'admin.property.archive': 'Listing archived',
  'account.password_changed': 'Password changed', 'account.password_set': 'First password set', 'account.email_changed': 'Email changed', 'register.ip_cap': 'Sign-up blocked (daily network limit)',
};
function dashboardExtras() {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const payouts = one(`SELECT COALESCE(SUM(amount),0) total, COUNT(*) n,
    COALESCE(SUM(CASE WHEN period = strftime('%Y-%m','now') THEN amount END),0) thisMonth FROM payouts`);
  const shares = one("SELECT COALESCE(SUM(total_shares - available_shares),0) sold, COALESCE(SUM(total_shares),0) total FROM properties WHERE status='live'");
  // Sign-up method: email sign-ups are 'register'; social ones are 'register.clerk' with the provider in the detail
  const methods = { email: 0, google: 0, apple: 0, facebook: 0 };
  for (const r of db.prepare("SELECT action, detail FROM audit_log WHERE action IN ('register','register.clerk')").all()) {
    if (r.action === 'register') { methods.email++; continue; }
    const p = String(C.dec(r.detail) || '');
    if (p.includes('facebook')) methods.facebook++; else if (p.includes('apple')) methods.apple++; else methods.google++;
  }
  const seeded = one('SELECT COUNT(*) n FROM users').n - (methods.email + methods.google + methods.apple + methods.facebook);
  return {
    payouts,
    sharesSold: { sold: shares.sold, total: shares.total, pct: shares.total ? Math.round(shares.sold / shares.total * 1000) / 10 : 0 },
    avgOrder: one("SELECT COALESCE(ROUND(AVG(total)),0) v FROM orders WHERE status='paid'").v,
    investors: one('SELECT COUNT(DISTINCT user_id) n FROM holdings WHERE shares > 0').n,
    newUsers30: one("SELECT COUNT(*) n FROM users WHERE created_at > datetime('now','-30 days')").n,
    dailySignups: db.prepare("SELECT date(created_at) d, COUNT(*) n FROM users WHERE created_at > datetime('now','-30 days') GROUP BY d ORDER BY d").all(),
    signins7: one("SELECT COUNT(*) n FROM audit_log WHERE action IN ('login','login.clerk','login.admin') AND created_at > datetime('now','-7 days')").n,
    failed7: one("SELECT COUNT(*) n FROM audit_log WHERE action IN ('login.failed','login.locked','login.clerk_failed','login.admin_denied','login.clerk_admin_blocked') AND created_at > datetime('now','-7 days')").n,
    signupMethods: { ...methods, other: Math.max(0, seeded) },
    funding: db.prepare(`SELECT id, title, value, total_shares, available_shares FROM properties WHERE status='live'
      ORDER BY (total_shares - available_shares) * 1.0 / total_shares DESC, value DESC LIMIT 8`).all()
      .map(p => ({ id: p.id, title: p.title, pct: Math.round((1 - p.available_shares / p.total_shares) * 1000) / 10,
        raised: Math.round(p.value * (1 - p.available_shares / p.total_shares)) })),
    activity: db.prepare(`SELECT a.action, a.created_at, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.id DESC LIMIT 10`).all()
      .map(r => ({ label: ACTIVITY_LABELS[r.action] || r.action, who: r.name || null, at: r.created_at,
        tone: /failed|locked|rejected|blocked|ip_cap|conflict|claimed/.test(r.action) ? 'bad' : r.action.startsWith('admin.') ? 'admin' : 'ok' })),
  };
}

// ---------- Listings ----------
router.get('/properties', (req, res) => {
  const st = ['pending', 'live', 'rejected', 'archived'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(`SELECT p.*, u.name owner_name, u.email owner_email FROM properties p LEFT JOIN users u ON u.id=p.owner_id
    ${st ? 'WHERE p.status=?' : ''} ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.id DESC`).all(...(st ? [st] : []));
  res.json({ properties: rows.map(p => ({ ...shapeProperty(p), ownerName: p.owner_name, ownerEmail: C.dec(p.owner_email),
    contactPhone: C.dec(p.contact_phone), adminNote: C.dec(p.admin_note) })) });
});

function listingBody(b) {
  return {
    title: S.str(b, 'title', { min: 5, max: 100, label: 'Title' }),
    description: S.str(b, 'description', { min: 20, max: 2000, multiline: true, label: 'Description' }),
    city: S.oneOf(b, 'city', CITY_IDS, 'City'),
    area: S.str(b, 'area', { min: 2, max: 60, label: 'Area' }),
    type: S.oneOf(b, 'type', PROPERTY_TYPES, 'Type'),
    value: S.int(b, 'value', { min: 1000000, max: 50e9, label: 'Value' }),
    total_shares: S.int(b, 'totalShares', { min: 10, max: 1000000, label: 'Total shares' }),
    monthly_rent: S.int(b, 'monthlyRent', { min: 0, max: 1e9, label: 'Monthly rent' }),
    appreciation: S.num(b, 'appreciation', { min: -20, max: 50, label: 'Appreciation' }),
    beds: S.int(b, 'beds', { min: 0, max: 50, label: 'Beds' }),
    size_sqft: S.int(b, 'sizeSqft', { min: 50, max: 1e6, label: 'Size' }),
    featured: b.featured === 'true' || b.featured === true || b.featured === '1' ? 1 : 0,
  };
}

router.post('/properties', upload.array('images', 4), (req, res) => {
  const d = listingBody(req.body);
  const images = saveImages(req.files);
  const r = db.prepare(`INSERT INTO properties(title,description,city,area,type,value,total_shares,available_shares,monthly_rent,
    appreciation,beds,size_sqft,featured,images,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'live')`)
    .run(d.title, d.description, d.city, d.area, d.type, d.value, d.total_shares, d.total_shares, d.monthly_rent,
      d.appreciation, d.beds, d.size_sqft, d.featured, JSON.stringify(images));
  audit(req.user.id, 'admin.property.create', `#${r.lastInsertRowid}`, req.ip);
  res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) });
});

router.put('/properties/:id', (req, res) => {
  const id = Number(req.params.id);
  const d = listingBody(req.body);
  const out = tx(() => {
    const p = db.prepare('SELECT * FROM properties WHERE id=?').get(id);
    if (!p) return { status: 404, error: 'Listing not found' };
    const sold = p.total_shares - p.available_shares;
    if (sold > 0 && d.total_shares !== p.total_shares) return { status: 409, error: 'Cannot change share count after investors have bought in' };
    db.prepare(`UPDATE properties SET title=?,description=?,city=?,area=?,type=?,value=?,total_shares=?,available_shares=?,
      monthly_rent=?,appreciation=?,beds=?,size_sqft=?,featured=? WHERE id=?`).run(d.title, d.description, d.city, d.area, d.type,
      d.value, d.total_shares, d.total_shares - sold, d.monthly_rent, d.appreciation, d.beds, d.size_sqft, d.featured, id);
    return { status: 200 };
  });
  if (out.error) return res.status(out.status).json({ error: out.error });
  audit(req.user.id, 'admin.property.update', `#${id}`, req.ip);
  res.json({ ok: true });
});

router.patch('/properties/:id/status', (req, res) => {
  const id = Number(req.params.id);
  const status = S.oneOf(req.body, 'status', ['pending', 'live', 'rejected', 'archived'], 'Status');
  const note = S.str(req.body, 'note', { required: false, max: 300, label: 'Note' });
  const r = db.prepare('UPDATE properties SET status=?, admin_note=COALESCE(NULLIF(?,\'\'), admin_note) WHERE id=?').run(status, C.enc(note), id);
  if (!r.changes) return res.status(404).json({ error: 'Listing not found' });
  audit(req.user.id, 'admin.property.status', `#${id} -> ${status}`, req.ip);
  res.json({ ok: true });
});

router.delete('/properties/:id', (req, res) => {
  const id = Number(req.params.id);
  const hasOrders = db.prepare('SELECT 1 FROM orders WHERE property_id=? LIMIT 1').get(id);
  if (hasOrders) {
    db.prepare("UPDATE properties SET status='archived' WHERE id=?").run(id);
    audit(req.user.id, 'admin.property.archive', `#${id}`, req.ip);
    return res.json({ ok: true, archived: true, message: 'Listing has investors, so it was archived instead of deleted.' });
  }
  const r = db.prepare('DELETE FROM properties WHERE id=?').run(id);
  if (!r.changes) return res.status(404).json({ error: 'Listing not found' });
  audit(req.user.id, 'admin.property.delete', `#${id}`, req.ip);
  res.json({ ok: true });
});

// ---------- Rent distribution (idempotent per month) ----------
router.post('/payouts', (req, res) => {
  const period = String(req.body.period || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new S.ValidationError('Period must be YYYY-MM');
  const result = tx(() => {
    const rows = db.prepare(`SELECT h.user_id, h.property_id, h.shares, p.total_shares, p.monthly_rent FROM holdings h
      JOIN properties p ON p.id=h.property_id WHERE h.shares>0 AND p.status='live'`).all();
    const ins = db.prepare('INSERT OR IGNORE INTO payouts(user_id,property_id,period,shares,amount) VALUES(?,?,?,?,?)');
    let created = 0, skipped = 0, total = 0;
    for (const r of rows) {
      const amt = Math.floor(r.monthly_rent * (1 - MGMT_FEE) * r.shares / r.total_shares);
      const x = ins.run(r.user_id, r.property_id, period, r.shares, amt);
      if (x.changes) { created++; total += amt; } else skipped++;
    }
    return { created, skipped, total };
  });
  audit(req.user.id, 'admin.payouts', `${period} created=${result.created} total=${result.total}`, req.ip);
  res.json({ ok: true, ...result });
});

// ---------- Contacts / meetings / users / orders ----------
router.get('/contacts', (_req, res) => {
  res.json({ contacts: db.prepare("SELECT id,user_id,name,email,subject,message,status,created_at FROM contacts ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, id DESC LIMIT 300").all()
    .map(c => ({ ...c, name: C.dec(c.name), email: C.dec(c.email), subject: C.dec(c.subject), message: C.dec(c.message) })) });
});
router.patch('/contacts/:id', (req, res) => {
  const status = S.oneOf(req.body, 'status', ['new', 'read', 'resolved'], 'Status');
  const r = db.prepare('UPDATE contacts SET status=? WHERE id=?').run(status, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Message not found' });
  res.json({ ok: true });
});
router.get('/meetings', (_req, res) => {
  res.json({ meetings: db.prepare("SELECT id,user_id,name,email,topic,slot,mode,notes,status,created_at FROM meetings ORDER BY CASE status WHEN 'scheduled' THEN 0 ELSE 1 END, slot ASC LIMIT 300").all()
    .map(m => ({ ...m, name: C.dec(m.name), email: C.dec(m.email), topic: C.dec(m.topic), notes: C.dec(m.notes) })) });
});
router.patch('/meetings/:id', (req, res) => {
  const status = S.oneOf(req.body, 'status', ['scheduled', 'completed', 'cancelled'], 'Status');
  try {
    const r = db.prepare('UPDATE meetings SET status=? WHERE id=?').run(status, Number(req.params.id));
    if (!r.changes) return res.status(404).json({ error: 'Meeting not found' });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Another meeting is already scheduled in that slot' });
    throw e;
  }
  res.json({ ok: true });
});
// Lists show only what an admin needs to recognise someone: emails are masked here.
// Where the team has to reply (messages, meetings, help questions) the full address is shown.
function maskEmail(e) {
  const [user, domain] = String(e || '').split('@');
  if (!domain) return '';
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}
router.get('/users', (_req, res) => {
  res.json({ users: db.prepare(`SELECT u.id,u.name,u.email,u.handle,u.role,u.created_at,u.locked_until,
    (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.user_id=u.id AND o.status='paid') invested
    FROM users u ORDER BY u.id DESC LIMIT 500`).all().map(u => ({ id: u.id, name: u.name, email: maskEmail(C.dec(u.email)),
    handle: u.handle, role: u.role, created_at: u.created_at, locked: u.locked_until > Date.now(), invested: u.invested })) });
});
router.get('/orders', (_req, res) => {
  res.json({ orders: db.prepare(`SELECT o.*, p.title, u.email FROM orders o JOIN properties p ON p.id=o.property_id
    JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 500`).all().map(o => ({ ...shapeOrder(o), userEmail: maskEmail(C.dec(o.email)) })) });
});
router.get('/audit', (_req, res) => {
  // IPs are stored only as keyed hashes; show a short fingerprint so repeat sources can still be spotted
  res.json({ entries: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all()
    .map(e => ({ ...e, detail: C.dec(e.detail), ip: e.ip ? String(e.ip).slice(0, 12) : null })) });
});

// ---------- Help centre questions ----------
router.get('/questions', (req, res) => {
  const st = ['open', 'answered', 'closed'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(`SELECT q.*, u.name user_name, u.email user_email,
    (SELECT COUNT(*) FROM question_replies r WHERE r.question_id=q.id) replies FROM questions q JOIN users u ON u.id=q.user_id
    ${st ? 'WHERE q.status=?' : ''} ORDER BY CASE q.status WHEN 'open' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END, q.updated_at DESC LIMIT 300`).all(...(st ? [st] : []));
  res.json({ questions: rows.map(q => ({ ...shapeQuestion(q), userName: q.user_name, userEmail: C.dec(q.user_email) })) });
});
router.get('/questions/:id', (req, res) => {
  const q = db.prepare('SELECT q.*, u.name user_name, u.email user_email FROM questions q JOIN users u ON u.id=q.user_id WHERE q.id=?').get(Number(req.params.id));
  if (!q) return res.status(404).json({ error: 'Question not found' });
  res.json({ question: { ...shapeQuestion(q), userName: q.user_name, userEmail: C.dec(q.user_email) }, thread: threadOf(q.id) });
});
router.post('/questions/:id/replies', (req, res) => {
  const body = S.str(req.body, 'body', { min: 2, max: 4000, multiline: true, allowLinks: true, label: 'Reply' });
  const id = Number(req.params.id);
  const ok = tx(() => {
    if (!db.prepare('SELECT 1 FROM questions WHERE id=?').get(id)) return false;
    db.prepare('INSERT INTO question_replies(question_id,user_id,staff,body) VALUES(?,?,1,?)').run(id, req.user.id, C.enc(body));
    db.prepare("UPDATE questions SET status='answered', updated_at=datetime('now') WHERE id=?").run(id);
    return true;
  });
  if (!ok) return res.status(404).json({ error: 'Question not found' });
  audit(req.user.id, 'admin.help.reply', `#${id}`, req.ip);
  res.status(201).json({ ok: true });
});
router.patch('/questions/:id', (req, res) => {
  const status = S.oneOf(req.body, 'status', ['open', 'answered', 'closed'], 'Status');
  const r = db.prepare("UPDATE questions SET status=?, updated_at=datetime('now') WHERE id=?").run(status, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Question not found' });
  res.json({ ok: true });
});

// ---------- Version details ----------
router.get('/version', (_req, res) => {
  const deps = {};
  for (const name of Object.keys(pkg.dependencies || {})) {
    try { deps[name] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'node_modules', name, 'package.json'), 'utf8')).version; }
    catch { deps[name] = pkg.dependencies[name]; }
  }
  res.json({
    app: pkg.name, version: pkg.version, schemaVersion: SCHEMA_VERSION,
    node: process.version, sqlite: db.prepare('SELECT sqlite_version() v').get().v,
    platform: `${process.platform} ${process.arch}`, env: process.env.NODE_ENV || 'development',
    startedAt: STARTED.toISOString(), uptimeSec: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1048576), dependencies: deps, history: VERSION_HISTORY,
  });
});

module.exports = router;
