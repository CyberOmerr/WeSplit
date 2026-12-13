'use strict';
// Help centre: members ask questions, the team answers. Bodies are encrypted at rest and any
// links are defanged so a thread can never carry a clickable phishing link.
const { db, tx, audit } = require('./db');
const S = require('./security');
const C = require('./crypto');

const CATEGORIES = ['general', 'account', 'payments', 'listings', 'payouts', 'technical'];

function shapeQuestion(q) {
  return { id: q.id, subject: C.dec(q.subject), body: C.dec(q.body), category: q.category, status: q.status,
    createdAt: q.created_at, updatedAt: q.updated_at, replies: q.replies };
}
function threadOf(id) {
  return db.prepare(`SELECT r.id, r.staff, r.body, r.created_at, u.name FROM question_replies r
    LEFT JOIN users u ON u.id=r.user_id WHERE r.question_id=? ORDER BY r.id`).all(id)
    .map(r => ({ id: r.id, staff: !!r.staff, author: r.staff ? 'WeSplit team' : r.name, body: C.dec(r.body), createdAt: r.created_at }));
}

function mountHelp(router) {
  router.get('/help/questions', (req, res) => {
    const rows = db.prepare(`SELECT q.*, (SELECT COUNT(*) FROM question_replies r WHERE r.question_id=q.id) replies
      FROM questions q WHERE q.user_id=? ORDER BY q.updated_at DESC, q.id DESC LIMIT 100`).all(req.user.id);
    res.json({ questions: rows.map(shapeQuestion), categories: CATEGORIES });
  });

  router.post('/help/questions', S.limiters.help, (req, res) => {
    const subject = S.str(req.body, 'subject', { min: 5, max: 140, label: 'Subject' });
    const body = S.str(req.body, 'body', { min: 15, max: 4000, multiline: true, allowLinks: true, label: 'Question' });
    const category = S.oneOf(req.body, 'category', CATEGORIES, 'Category');
    const { n } = db.prepare("SELECT COUNT(*) n FROM questions WHERE user_id=? AND status='open'").get(req.user.id);
    if (n >= 10) return res.status(400).json({ error: 'You have 10 open questions. Please wait for answers before asking more.' });
    const r = db.prepare('INSERT INTO questions(user_id,subject,body,category) VALUES(?,?,?,?)').run(req.user.id, C.enc(subject), C.enc(body), category);
    audit(req.user.id, 'help.ask', `#${r.lastInsertRowid}`, req.ip);
    res.status(201).json({ ok: true, id: Number(r.lastInsertRowid) });
  });

  router.get('/help/questions/:id', (req, res) => {
    const q = db.prepare('SELECT * FROM questions WHERE id=? AND user_id=?').get(Number(req.params.id), req.user.id);
    if (!q) return res.status(404).json({ error: 'Question not found' });
    res.json({ question: shapeQuestion(q), thread: threadOf(q.id) });
  });

  router.post('/help/questions/:id/replies', S.limiters.write, (req, res) => {
    const body = S.str(req.body, 'body', { min: 2, max: 4000, multiline: true, allowLinks: true, label: 'Reply' });
    const id = Number(req.params.id);
    const ok = tx(() => {
      const q = db.prepare('SELECT id,status FROM questions WHERE id=? AND user_id=?').get(id, req.user.id);
      if (!q) return false;
      const { n } = db.prepare('SELECT COUNT(*) n FROM question_replies WHERE question_id=?').get(id);
      if (n >= 100) throw new S.ValidationError('This thread is full. Please ask a new question.');
      db.prepare('INSERT INTO question_replies(question_id,user_id,staff,body) VALUES(?,?,0,?)').run(id, req.user.id, C.enc(body));
      db.prepare("UPDATE questions SET status='open', updated_at=datetime('now') WHERE id=?").run(id);
      return true;
    });
    if (!ok) return res.status(404).json({ error: 'Question not found' });
    res.status(201).json({ ok: true });
  });

  router.post('/help/questions/:id/close', S.limiters.write, (req, res) => {
    const r = db.prepare("UPDATE questions SET status='closed', updated_at=datetime('now') WHERE id=? AND user_id=?").run(Number(req.params.id), req.user.id);
    if (!r.changes) return res.status(404).json({ error: 'Question not found' });
    res.json({ ok: true });
  });
}

module.exports = mountHelp;
module.exports.shapeQuestion = shapeQuestion;
module.exports.threadOf = threadOf;
module.exports.CATEGORIES = CATEGORIES;
