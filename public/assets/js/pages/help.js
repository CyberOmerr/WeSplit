import { api, h, fmtDate, formData } from '../api.js';
import { modal, toast } from '../app.js';

const FAQ = [
  ['Investing', 'What does owning a share mean?', 'Each property is split into equal shares. If you own 1% of the shares you receive 1% of the net monthly rent, and 1% of any gain when the property is sold.'],
  ['Investing', 'What is the minimum investment?', 'One share. Most listings price shares around PKR 5,000. The share price is shown on every listing.'],
  ['Investing', 'How are projected values calculated?', 'Projections use each listing’s expected yearly appreciation, plus conservative and optimistic scenarios 3 percentage points either side. They are estimates, not promises.'],
  ['Payments', 'Can I be charged twice?', 'No. Every checkout has a unique payment key. Repeated clicks, a refresh or a slow connection can never create a second charge for the same checkout.'],
  ['Payments', 'Which payment methods are accepted?', 'Debit and credit cards, JazzCash, Easypaisa and bank transfer (IBFT). A 1.5% platform fee is shown before you pay.'],
  ['Payouts', 'When is rent paid out?', 'Rent is distributed monthly. You receive your share of the rent after the 10% property management fee, in proportion to the shares you own.'],
  ['Payouts', 'Where can I see my earnings?', 'Your dashboard shows monthly income, rent received to date and every payout by month.'],
  ['Listings', 'How do I list my own property?', 'Open “List your property”, add details and photos, and submit. Our team reviews every listing within 48 hours before it goes live.'],
  ['Account', 'How do I change my email or password?', 'Go to Settings → Email & password. You’ll need your current password to confirm the change.'],
  ['Account', 'What is a custom profile URL?', 'A short address for your profile, like /u/your-name. Choose it in Settings → Profile. Only signed-in members can open it, and you can hide your profile at any time.'],
  ['Security', 'Will WeSplit ever ask for my password or OTP?', 'Never. Our team will never ask for your password, card PIN or one-time code, by phone, email or chat. Treat any such request as a scam.'],
  ['Security', 'Is my data encrypted?', 'Yes. Personal details, messages and payment details are encrypted in our database, and uploaded photos are encrypted on disk.'],
];

const badge = s => h('span', { class: 'badge ' + ({ open: 'badge-warn', answered: 'badge-ok' }[s] || '') }, s);

export async function render(root) {
  // ----- Searchable FAQ -----
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search help articles…', 'aria-label': 'Search help articles' });
  const items = FAQ.map(([cat, q, a]) => ({ cat, q, a, el: h('details', { class: 'faq' }, h('summary', null, q), h('p', null, a), h('span', { class: 'badge' }, cat)) }));
  const none = h('p', { class: 'muted hidden' }, 'No articles match. Ask our team below.');
  search.addEventListener('input', () => {
    const s = search.value.trim().toLowerCase();
    let shown = 0;
    for (const it of items) { const hit = !s || (it.q + ' ' + it.a + ' ' + it.cat).toLowerCase().includes(s); it.el.classList.toggle('hidden', !hit); if (hit) shown++; }
    none.classList.toggle('hidden', shown > 0);
  });

  // ----- Ask a question -----
  const { questions, categories } = await api('/help/questions');
  const list = h('div', { class: 'stack', style: { gap: '0' } });
  const err = h('div', { class: 'hidden' });
  const form = h('form', { class: 'stack', style: { gap: '14px' }, novalidate: true },
    err,
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, 'Topic', h('select', { class: 'input', name: 'category' }, categories.map(c => h('option', { value: c }, c[0].toUpperCase() + c.slice(1))))),
      h('label', { class: 'field' }, 'Subject', h('input', { class: 'input', name: 'subject', required: true, minlength: '5', maxlength: '140', placeholder: 'e.g. When will my first payout arrive?' })),
      h('label', { class: 'field full' }, 'Your question', h('textarea', { class: 'input', name: 'body', required: true, minlength: '15', maxlength: '4000', placeholder: 'Give us as much detail as you can. Never include passwords, card numbers or OTPs.' }))),
    h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send question')));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true; err.className = 'hidden';
    try {
      const r = await api('/help/questions', { method: 'POST', body: formData(form) });
      form.reset(); toast('Question sent. We usually reply within one business day.');
      await reload(); openThread(r.id, reload);
    } catch (x) { err.className = 'alert alert-error'; err.textContent = x.message; }
    finally { btn.disabled = false; }
  });

  async function reload() {
    const { questions: qs } = await api('/help/questions');
    paint(qs);
  }
  function paint(qs) {
    list.replaceChildren(...(qs.length ? qs.map(q => h('button', { class: 'q-row', type: 'button', onclick: () => openThread(q.id, reload) },
      h('div', null, h('strong', null, q.subject), h('div', { class: 'small muted' }, `${q.category} · updated ${fmtDate(q.updatedAt)} · ${q.replies} ${q.replies === 1 ? 'reply' : 'replies'}`)),
      badge(q.status))) : [h('p', { class: 'muted', style: { margin: 0 } }, 'You haven’t asked anything yet.')]));
  }
  paint(questions);

  root.append(
    h('div', { class: 'page-head' }, h('h2', null, 'Help center'), h('p', null, 'Answers to common questions, or ask our team directly.')),
    h('div', { class: 'grid g-2-1' },
      h('div', { class: 'stack' },
        h('div', { class: 'card stack', style: { gap: '14px' } }, search, h('div', null, items.map(i => i.el)), none),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Ask a question')), form)),
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Your questions')), list),
        h('div', { class: 'card stack', style: { gap: '10px' } }, h('h3', { style: { margin: 0 } }, 'Prefer to talk?'),
          h('p', { class: 'small muted', style: { margin: 0 } }, 'Book a video or phone meeting with our team, Monday to Saturday.'),
          h('div', null, h('a', { class: 'btn btn-ghost btn-sm', href: '#/support' }, 'Contact & meetings'))))));
}

async function openThread(id, onChange) {
  const body = h('div', { class: 'stack', style: { gap: '14px' } }, h('p', { class: 'muted' }, 'Loading…'));
  const m = modal('Your question', body, { wide: true });
  const load = async () => {
    const { question: q, thread } = await api(`/help/questions/${id}`);
    const err = h('div', { class: 'hidden' });
    const ta = h('textarea', { class: 'input', required: true, maxlength: '4000', placeholder: 'Add more detail or reply to the team…' });
    const send = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send');
    const form = h('form', { class: 'stack', style: { gap: '10px' }, novalidate: true, onsubmit: async e => {
      e.preventDefault(); send.disabled = true;
      try { await api(`/help/questions/${id}/replies`, { method: 'POST', body: { body: ta.value } }); await load(); onChange(); }
      catch (x) { err.className = 'alert alert-error'; err.textContent = x.message; send.disabled = false; }
    } }, err, ta, h('div', { class: 'row' }, send, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
        try { await api(`/help/questions/${id}/close`, { method: 'POST' }); toast('Question closed'); await load(); onChange(); } catch (x) { toast(x.message, 'err'); }
      } }, 'Mark as solved')));
    body.replaceChildren(...[
      h('div', { class: 'row' }, h('strong', { style: { fontSize: '16px' } }, q.subject), badge(q.status), h('span', { class: 'badge' }, q.category)),
      h('div', { class: 'thread' },
        h('div', { class: 'bubble' }, h('div', { class: 'small muted' }, `You · ${fmtDate(q.createdAt)}`), h('div', { class: 'msg-body' }, q.body)),
        thread.map(r => h('div', { class: 'bubble' + (r.staff ? ' staff' : '') }, h('div', { class: 'small muted' }, `${r.staff ? 'WeSplit team' : 'You'} · ${fmtDate(r.createdAt)}`), h('div', { class: 'msg-body' }, r.body)))),
      q.status === 'closed' ? h('p', { class: 'small muted', style: { margin: 0 } }, 'This question is marked as solved. Replying will reopen it.') : null,
      form].filter(Boolean));
  };
  try { await load(); } catch (e) { body.replaceChildren(h('div', { class: 'alert alert-error' }, e.message)); }
  return m;
}
