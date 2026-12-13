'use strict';
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { PROPERTIES } = require('./seed-data');
const C = require('./crypto');

const SCHEMA_VERSION = 6;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'wesplit.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0,
  reg_ip TEXT,
  birth_year INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL,
  area TEXT NOT NULL,
  type TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value > 0),
  total_shares INTEGER NOT NULL CHECK (total_shares > 0),
  available_shares INTEGER NOT NULL CHECK (available_shares >= 0),
  monthly_rent INTEGER NOT NULL DEFAULT 0,
  appreciation REAL NOT NULL DEFAULT 8,
  beds INTEGER NOT NULL DEFAULT 0,
  size_sqft INTEGER NOT NULL DEFAULT 0,
  images TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','live','rejected','archived')),
  featured INTEGER NOT NULL DEFAULT 0,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  contact_phone TEXT,
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (available_shares <= total_shares)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  property_id INTEGER NOT NULL REFERENCES properties(id),
  shares INTEGER NOT NULL CHECK (shares > 0),
  share_price INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  fee INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  method TEXT NOT NULL,
  method_detail TEXT,
  status TEXT NOT NULL CHECK (status IN ('paid','failed','refunded')),
  idempotency_key TEXT NOT NULL UNIQUE,
  payment_ref TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS holdings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  shares INTEGER NOT NULL CHECK (shares >= 0),
  invested INTEGER NOT NULL DEFAULT 0,
  first_bought TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, property_id)
);
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  shares INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, property_id, period)
);
CREATE TABLE IF NOT EXISTS rentals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  city TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  monthly_rent INTEGER NOT NULL DEFAULT 0,
  tenant TEXT NOT NULL DEFAULT '',
  lease_end TEXT,
  status TEXT NOT NULL DEFAULT 'occupied' CHECK (status IN ('occupied','vacant','maintenance')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','read','resolved')),
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  topic TEXT NOT NULL,
  slot TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'video',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_meeting_slot ON meetings(slot) WHERE status = 'scheduled';
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS question_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  staff INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_questions_user ON questions(user_id);
CREATE INDEX IF NOT EXISTS ix_replies_q ON question_replies(question_id);
CREATE INDEX IF NOT EXISTS ix_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS ix_props_status ON properties(status);
CREATE INDEX IF NOT EXISTS ix_users_regip ON users(reg_ip, created_at);
`);

// ---- Migrations for databases created by earlier versions ----
const userCols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
for (const [col, def] of [['terms_accepted_at', 'TEXT'], ['email_hash', 'TEXT'], ['handle', 'TEXT COLLATE NOCASE'], ['bio', 'TEXT'],
  ['avatar', 'TEXT'], ['phone', 'TEXT'], ['city', 'TEXT'], ['profile_public', 'INTEGER NOT NULL DEFAULT 1'],
  ['theme', "TEXT NOT NULL DEFAULT 'estate'"], ['mode', "TEXT NOT NULL DEFAULT 'system'"], ['password_changed_at', 'TEXT'],
  // email_verified: the owner of the address proved it (through Google, Apple or Facebook). Email sign-ups start at 0.
  // clerk_id: the Google/Apple/Facebook account (via Clerk) this account is linked to; social sign-in matches on it.
  // has_password: 0 for accounts that only sign in socially (their stored hash is random and unusable).
  ['email_verified', 'INTEGER NOT NULL DEFAULT 0'], ['clerk_id', 'TEXT'], ['has_password', 'INTEGER NOT NULL DEFAULT 1']]) {
  if (!userCols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email_hash ON users(email_hash)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_handle ON users(handle)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_clerk_id ON users(clerk_id)');
// Accounts from before these columns existed: anyone who already signed in socially has proved their email,
// and accounts created socially never had a usable password.
if (!userCols.includes('email_verified')) {
  db.exec(`UPDATE users SET email_verified=1 WHERE id IN (SELECT user_id FROM audit_log WHERE action IN ('register.clerk','login.clerk') AND user_id IS NOT NULL)`);
  db.exec(`UPDATE users SET has_password=0 WHERE id IN (SELECT user_id FROM audit_log WHERE action='register.clerk' AND user_id IS NOT NULL)`);
}

// ---- Encrypt existing plain-text personal data (idempotent: encrypted values are skipped) ----
function encryptExisting() {
  const plain = v => v !== null && v !== undefined && v !== '' && !C.isEnc(v);
  const plainIp = v => v && !String(v).startsWith('h:');
  let changed = 0;
  tx(() => {
    for (const u of db.prepare('SELECT id,email,email_hash,reg_ip,phone,city,bio FROM users').all()) {
      if (plain(u.email) || !u.email_hash || plainIp(u.reg_ip) || plain(u.phone) || plain(u.city) || plain(u.bio)) {
        const email = C.dec(u.email);
        db.prepare('UPDATE users SET email=?, email_hash=?, reg_ip=?, phone=?, city=?, bio=? WHERE id=?')
          .run(C.enc(email), C.blind(email), plainIp(u.reg_ip) ? C.ipHash(u.reg_ip) : u.reg_ip, C.enc(u.phone), C.enc(u.city), C.enc(u.bio), u.id);
        changed++;
      }
    }
    const cols = { contacts: ['name', 'email', 'subject', 'message'], meetings: ['name', 'email', 'topic', 'notes'],
      rentals: ['title', 'address', 'tenant'], properties: ['contact_phone', 'admin_note'], orders: ['method_detail'], audit_log: ['detail'] };
    for (const [table, fields] of Object.entries(cols)) {
      const ipCol = table === 'contacts' || table === 'audit_log' ? ', ip' : '';
      for (const r of db.prepare(`SELECT id, ${fields.join(', ')}${ipCol} FROM ${table}`).all()) {
        const needs = fields.some(f => plain(r[f])) || (ipCol && plainIp(r.ip));
        if (!needs) continue;
        const sets = fields.map(f => `${f}=?`).concat(ipCol ? ['ip=?'] : []).join(', ');
        const vals = fields.map(f => C.enc(r[f])).concat(ipCol ? [plainIp(r.ip) ? C.ipHash(r.ip) : r.ip] : []);
        db.prepare(`UPDATE ${table} SET ${sets} WHERE id=?`).run(...vals, r.id);
        changed++;
      }
    }
  });
  if (changed) console.log(`[crypto] encrypted ${changed} existing records`);
}

db.prepare("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
  .run(String(SCHEMA_VERSION));

/** Run fn inside a write transaction; rolls back on throw. */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function audit(userId, action, detail, ip) {
  db.prepare('INSERT INTO audit_log(user_id,action,detail,ip) VALUES(?,?,?,?)')
    .run(userId ?? null, action, detail ? C.enc(String(detail).slice(0, 500)) : null, C.ipHash(ip));
}

function seed() {
  const { n } = db.prepare('SELECT COUNT(*) n FROM properties').get();
  if (n === 0) {
    const ins = db.prepare(`INSERT INTO properties
      (title,description,city,area,type,value,total_shares,available_shares,monthly_rent,appreciation,beds,size_sqft,status,featured)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'live',?)`);
    tx(() => {
      for (const p of PROPERTIES) {
        const [title, city, area, type, value, shares, rent, appr, beds, size, desc, featured] = p;
        // Pretend part of each property has already been funded by other investors.
        const sold = Math.floor(shares * (0.25 + (title.length % 5) * 0.1));
        ins.run(title, desc, city, area, type, value, shares, shares - sold, rent, appr, beds, size, featured ? 1 : 0);
      }
    });
  }
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@wesplit.local').toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD;
  encryptExisting();
  const existing = db.prepare('SELECT id FROM users WHERE email_hash=?').get(C.blind(adminEmail));
  if (!existing && adminPass) {
    db.prepare("INSERT INTO users(name,email,email_hash,password_hash,role,handle) VALUES(?,?,?,?,'admin',?)")
      .run('Administrator', C.enc(adminEmail), C.blind(adminEmail), bcrypt.hashSync(adminPass, 12), 'wesplit-team');
    console.log(`[seed] admin account created: ${adminEmail}`);
  }
  // Demo investor from LOGIN-DETAILS.txt: created once, on a fresh database, outside production.
  const marker = path.join(DATA_DIR, '.demo-investor-seeded');
  const demo = process.env.NODE_ENV === 'production' ? null : require('./login-details').read()?.investor;
  if (demo && !fs.existsSync(marker)) {
    const email = demo.email.toLowerCase();
    if (!db.prepare('SELECT 1 FROM users WHERE email_hash=?').get(C.blind(email))) {
      db.prepare("INSERT INTO users(name,email,email_hash,password_hash,terms_accepted_at) VALUES(?,?,?,?,datetime('now'))")
        .run(demo.name, C.enc(email), C.blind(email), bcrypt.hashSync(demo.password, 12));
      console.log(`[seed] demo investor account created: ${email}`);
    }
    fs.writeFileSync(marker, new Date().toISOString());
  }
}

module.exports = { db, tx, audit, seed, SCHEMA_VERSION, DATA_DIR };
