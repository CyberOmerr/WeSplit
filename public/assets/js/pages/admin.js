import { api, h, fmtPKR, fmtNum, fmtDate, formData } from '../api.js';
import { chart, toast, confirmBox, modal, COLORS } from '../app.js';

const TYPES = ['Residential', 'Apartment', 'Commercial', 'Holiday Home', 'Plot'];
const TABS = [['overview', 'Dashboard'], ['listings', 'Listings'], ['add', 'Add listing'], ['contacts', 'Contact inbox'], ['questions', 'Help questions'], ['meetings', 'Meetings'],
  ['users', 'Users'], ['orders', 'Orders'], ['version', 'Version'], ['audit', 'Audit log']];

export async function render(root, { params }) {
  let tab = TABS.some(t => t[0] === params[0]) ? params[0] : 'overview';
  const bar = h('div', { class: 'tabs-bar', role: 'tablist' });
  const body = h('div', { class: 'stack' });
  TABS.forEach(([id, label]) => bar.append(h('button', { type: 'button', class: id === tab ? 'on' : '', onclick: e => {
    tab = id; bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target)); history.replaceState(null, '', `#/admin/${id}`); show(); } }, label)));
  root.append(h('div', null, bar, body));
  const show = async () => {
    body.replaceChildren(h('div', { class: 'muted' }, 'Loading…'));
    try { await VIEWS[tab](body, show); } catch (e) { body.replaceChildren(h('div', { class: 'alert alert-error' }, e.message)); }
  };
  await show();
}

const kpi = (l, v, s, cls = '') => h('div', { class: 'kpi ' + cls }, h('div', { class: 'k-label' }, l), h('div', { class: 'k-val' }, v), s ? h('div', { class: 'k-sub' }, s) : null);
const tableOf = (heads, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', null, h('tr', null, heads.map(x => h('th', { class: x.endsWith(' ') ? 'r' : '' }, x.trim())))), h('tbody', null, rows)));
const statusBadge = s => h('span', { class: 'badge ' + ({ live: 'badge-ok', paid: 'badge-ok', scheduled: 'badge-ok', resolved: 'badge-ok', pending: 'badge-warn', new: 'badge-warn',
  rejected: 'badge-danger', failed: 'badge-danger', cancelled: 'badge-danger', open: 'badge-warn', answered: 'badge-ok' }[s] || '') }, s);

const VIEWS = {
  async overview(el) {
    const s = await api('/admin/stats');
    const now = new Date();
    const go = id => () => document.querySelectorAll('.tabs-bar button')[TABS.findIndex(t => t[0] === id)].click();
    const link = (id, text) => h('button', { type: 'button', class: 'linkish', onclick: go(id) }, text);

    // ---- KPIs ----
    const kpis = h('div', { class: 'stack', style: { gap: '16px' } },
      h('div', { class: 'grid g4' },
        kpi('Investment volume', fmtPKR(s.orders.volume, { compact: true }), `${fmtNum(s.orders.n)} paid orders`, 'brand'),
        kpi('Platform fees earned', fmtPKR(s.orders.fees, { compact: true }), '1.5% of each purchase'),
        kpi('Rent paid to investors', fmtPKR(s.payouts.total, { compact: true }), `${fmtPKR(s.payouts.thisMonth, { compact: true })} this month`),
        kpi('Members', fmtNum(s.users), `${fmtNum(s.newUsers30)} joined in 30 days · ${fmtNum(s.investors)} own shares`)),
      h('div', { class: 'grid g4' },
        kpi('Live listings', fmtNum(s.liveListings), `${s.pendingListings} awaiting review`),
        kpi('Shares sold', s.sharesSold.pct + '%', `${fmtNum(s.sharesSold.sold)} of ${fmtNum(s.sharesSold.total)} on live listings`),
        kpi('Average order', fmtPKR(s.avgOrder, { compact: true }), 'Paid orders only'),
        kpi('Sign-ins, last 7 days', fmtNum(s.signins7), s.failed7 ? `${fmtNum(s.failed7)} failed attempts` : 'No failed attempts', s.failed7 > 10 ? 'warn' : '')));

    // ---- Volume chart with a 7/30/90-day switch ----
    const volCv = h('canvas');
    let range = 30, volChart;
    const series = (rows, days, key) => {
      const by = Object.fromEntries(rows.map(r => [r.d, r[key]]));
      return Array.from({ length: days }, (_, i) => { const d = new Date(now); d.setDate(d.getDate() - (days - 1 - i)); const k = d.toISOString().slice(0, 10); return { d: k, v: by[k] || 0 }; });
    };
    const seg = h('div', { class: 'seg' });
    const drawVol = () => {
      const pts = series(s.dailyVolume, range, 'v');
      volChart?.destroy();
      volChart = chart(volCv, { type: 'bar', data: { labels: pts.map(p => p.d.slice(5)), datasets: [{ data: pts.map(p => p.v), backgroundColor: COLORS.royal, borderRadius: 4, maxBarThickness: 28 }] },
        options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => fmtPKR(c.raw) } } },
          scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { beginAtZero: true, ticks: { callback: v => fmtPKR(v, { compact: true }) } } } } });
    };
    [7, 30, 90].forEach(d => seg.append(h('button', { type: 'button', class: d === range ? 'on' : '', onclick: e => { range = d; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target)); drawVol(); } }, d + ' days')));

    // ---- Needs attention + rent distribution ----
    const periodIn = h('input', { class: 'input', type: 'month', 'aria-label': 'Month to pay', value: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`, style: { maxWidth: '200px' } });
    const payBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Distribute rent');
    payBtn.addEventListener('click', async () => {
      if (!await confirmBox(`Distribute rent for ${periodIn.value} to every shareholder? Each investor can only be paid once per property per month.`, { ok: 'Distribute' })) return;
      payBtn.disabled = true;
      try { const r = await api('/admin/payouts', { method: 'POST', body: { period: periodIn.value } });
        toast(`${r.created} payouts created (${fmtPKR(r.total)}), ${r.skipped} already paid`); }
      catch (e) { toast(e.message, 'err'); } finally { payBtn.disabled = false; }
    });
    const todo = (id, text, n) => h('div', { class: 'sum-row' + (n ? ' todo-on' : '') }, link(id, text), h('strong', null, String(n)));

    // ---- Sign-ups ----
    const signCv = h('canvas'), methodCv = h('canvas');
    const m = s.signupMethods;
    const methodRows = [['Email', m.email], ['Google', m.google], ['Apple', m.apple || 0], ['Facebook', m.facebook], ['Created by the site', m.other]].filter(r => r[1] > 0);

    // ---- Funding by property ----
    const fundCv = h('canvas');

    // ---- Recent activity ----
    const ago = t => { const ms = Date.now() - new Date(t.replace(' ', 'T') + 'Z'); const m = Math.round(ms / 60000);
      return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };

    el.replaceChildren(
      h('div', { class: 'page-head' }, h('div', null, h('h2', null, 'Today on WeSplit'),
        h('p', { class: 'muted', style: { margin: '6px 0 0' } }, 'Everything happening on WeSplit, ' + now.toLocaleDateString('en-PK', { weekday: 'long', day: 'numeric', month: 'long' }) + '.'))),
      kpis,
      h('div', { class: 'grid g-2-1' },
        h('div', { class: 'card card-fill' }, h('div', { class: 'card-h' }, h('h3', null, 'Investment volume'), seg), h('div', { class: 'chart-box' }, volCv)),
        h('div', { class: 'card stack', style: { gap: '10px' } }, h('h3', { style: { margin: 0 } }, 'Needs attention'),
          todo('listings', 'Listings pending review', s.pendingListings),
          todo('contacts', 'New contact messages', s.newContacts),
          todo('questions', 'Open help questions', s.openQuestions),
          todo('meetings', 'Upcoming meetings', s.upcomingMeetings),
          h('h3', { style: { margin: '14px 0 0' } }, 'Monthly rent'),
          h('p', { class: 'small muted', style: { margin: 0 } }, 'Pays each shareholder their share of the month’s rent, after the 10% management fee. Running it twice for the same month pays nobody twice.'),
          h('div', { class: 'row' }, periodIn, payBtn))),
      h('div', { class: 'grid g-2-1' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'New members, last 30 days'), h('span', { class: 'small muted' }, fmtNum(s.newUsers30) + ' in total')), h('div', { class: 'chart-box sm' }, signCv)),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'How members signed up')),
          methodRows.length ? h('div', { class: 'chart-box sm' }, methodCv) : h('p', { class: 'muted' }, 'No sign-ups yet.'))),
      h('div', { class: 'grid g-2-1' },
        h('div', { class: 'card card-fill' }, h('div', { class: 'card-h' }, h('h3', null, 'Funding by property'), link('listings', 'All listings')),
          s.funding.length ? h('div', { class: 'chart-box', style: { height: Math.max(220, s.funding.length * 44) + 'px' } }, fundCv) : h('p', { class: 'muted' }, 'No live listings.')),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Recent activity'), link('audit', 'Audit log')),
          h('ul', { class: 'feed' }, s.activity.slice(0, 7).map(a => h('li', { class: 'feed-' + a.tone },
            h('span', { class: 'feed-dot', 'aria-hidden': 'true' }),
            h('div', null, h('div', null, a.label), h('div', { class: 'small muted' }, (a.who ? a.who + ' · ' : '') + ago(a.at)))))))),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Latest orders'), link('orders', 'All orders')),
        s.recentOrders.length ? tableOf(['Ref', 'Property', 'Shares ', 'Total ', 'Status', 'Date'], s.recentOrders.map(o => h('tr', null,
          h('td', null, o.paymentRef), h('td', null, o.propertyTitle), h('td', { class: 'r' }, fmtNum(o.shares)), h('td', { class: 'r' }, fmtPKR(o.total)), h('td', null, statusBadge(o.status)), h('td', { class: 'small' }, fmtDate(o.createdAt)))))
          : h('p', { class: 'muted' }, 'No orders yet.')));

    drawVol();
    const sp = series(s.dailySignups, 30, 'n');
    chart(signCv, { type: 'bar', data: { labels: sp.map(p => p.d.slice(5)), datasets: [{ data: sp.map(p => p.v), backgroundColor: COLORS.royal, borderRadius: 3, maxBarThickness: 18 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    if (methodRows.length) chart(methodCv, { type: 'doughnut', data: { labels: methodRows.map(r => r[0]), datasets: [{ data: methodRows.map(r => r[1]), backgroundColor: COLORS.palette, borderWidth: 0 }] },
      options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom' } } } });
    if (s.funding.length) chart(fundCv, { type: 'bar', data: { labels: s.funding.map(p => { const max = matchMedia('(max-width: 520px)').matches ? 16 : 28; return p.title.length > max ? p.title.slice(0, max - 1) + '…' : p.title; }), datasets: [{ data: s.funding.map(p => p.pct), backgroundColor: COLORS.royal, borderRadius: 4, maxBarThickness: 22 }] },
      options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${c.raw}% funded · ${fmtPKR(s.funding[c.dataIndex].raised, { compact: true })} raised` } } },
        scales: { x: { min: 0, max: 100, ticks: { callback: v => v + '%' } }, y: { grid: { display: false } } } } });
  },

  async listings(el, reload) {
    const filter = h('select', { class: 'input', style: { maxWidth: '200px' } }, ['', 'pending', 'live', 'rejected', 'archived'].map(s => h('option', { value: s }, s ? s[0].toUpperCase() + s.slice(1) : 'All statuses')));
    const list = h('div');
    async function load() {
      const { properties } = await api('/admin/properties' + (filter.value ? '?status=' + filter.value : ''));
      list.replaceChildren(properties.length ? tableOf(['Listing', 'Owner', 'Value ', 'Share ', 'Funded ', 'Status', ''], properties.map(p => h('tr', null,
        h('td', null, h('strong', null, p.title), h('div', { class: 'small muted' }, `#${p.id} · ${p.type} · ${p.area}, ${p.cityName}`)),
        h('td', { class: 'small' }, p.ownerName ? [p.ownerName, h('br'), h('span', { class: 'muted' }, p.contactPhone || p.ownerEmail)] : h('span', { class: 'muted' }, 'WeSplit')),
        h('td', { class: 'r' }, fmtPKR(p.value, { compact: true })), h('td', { class: 'r' }, fmtNum(p.sharePrice)), h('td', { class: 'r' }, p.fundedPct + '%'),
        h('td', null, statusBadge(p.status), p.featured ? h('span', { class: 'badge', style: { marginLeft: '4px' } }, '★') : null),
        h('td', { class: 'r' }, h('div', { class: 'row', style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
          p.status !== 'live' ? h('button', { class: 'btn btn-primary btn-sm', onclick: () => setStatus(p, 'live') }, 'Approve') : null,
          p.status === 'pending' ? h('button', { class: 'btn btn-danger btn-sm', onclick: () => setStatus(p, 'rejected', true) }, 'Reject') : null,
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => editListing(p, load) }, 'Edit'),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
            if (!await confirmBox(`Delete “${p.title}”? If investors own shares it will be archived instead.`, { ok: 'Delete', danger: true })) return;
            try { const r = await api(`/admin/properties/${p.id}`, { method: 'DELETE' }); toast(r.message || 'Listing deleted'); load(); } catch (e) { toast(e.message, 'err'); }
          } }, 'Delete')))))) : h('p', { class: 'muted' }, 'No listings.'));
    }
    async function setStatus(p, status, askNote) {
      let note = '';
      if (askNote) { note = prompt('Reason for rejection (shown to the owner):', '') ?? null; if (note === null) return; }
      try { await api(`/admin/properties/${p.id}/status`, { method: 'PATCH', body: { status, note } }); toast(`Listing ${status}`); load(); } catch (e) { toast(e.message, 'err'); }
    }
    filter.addEventListener('change', load);
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'All listings'), filter), list));
    await load(); void reload;
  },

  async add(el) {
    el.replaceChildren(listingForm(null, () => { toast('Listing published'); document.querySelectorAll('.tabs-bar button')[1].click(); }));
  },

  async contacts(el, reload) {
    const { contacts } = await api('/admin/contacts');
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, `Contact inbox (${contacts.filter(c => c.status === 'new').length} new)`)),
      contacts.length ? h('div', { class: 'stack', style: { gap: '12px' } }, contacts.map(c => h('div', { style: { borderBottom: '1px solid var(--line)', paddingBottom: '12px' } },
        h('div', { class: 'row' }, h('strong', null, c.subject), statusBadge(c.status), h('span', { class: 'spacer' }), h('span', { class: 'small muted' }, fmtDate(c.created_at))),
        h('div', { class: 'small muted' }, `${c.name} · ${c.email}${c.user_id ? ' · registered user #' + c.user_id : ' · visitor'}`),
        h('div', { class: 'msg-body' }, c.message),
        h('div', { class: 'row', style: { marginTop: '8px' } },
          ['new', 'read', 'resolved'].filter(s => s !== c.status).map(s => h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
            try { await api(`/admin/contacts/${c.id}`, { method: 'PATCH', body: { status: s } }); reload(); } catch (e) { toast(e.message, 'err'); } } }, `Mark ${s}`))))))
        : h('p', { class: 'muted' }, 'Inbox is empty.')));
  },

  async questions(el, reload) {
    const { questions } = await api('/admin/questions');
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, `Help questions (${questions.filter(q => q.status === 'open').length} open)`)),
      questions.length ? tableOf(['Question', 'Member', 'Category', 'Replies ', 'Status', 'Updated', ''], questions.map(q => h('tr', { class: 'click', onclick: () => openQuestion(q.id, reload) },
        h('td', null, h('strong', null, q.subject), h('div', { class: 'small muted', style: { maxWidth: '380px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, q.body)),
        h('td', { class: 'small' }, q.userName, h('br'), h('span', { class: 'muted' }, q.userEmail)), h('td', null, h('span', { class: 'badge' }, q.category)),
        h('td', { class: 'r' }, String(q.replies)), h('td', null, statusBadge(q.status)), h('td', { class: 'small' }, fmtDate(q.updatedAt)),
        h('td', { class: 'r' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, 'Open')))))
        : h('p', { class: 'muted' }, 'No questions yet.')));
  },

  async meetings(el, reload) {
    const { meetings } = await api('/admin/meetings');
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Meetings')),
      meetings.length ? tableOf(['When (PKT)', 'Investor', 'Topic', 'Type', 'Notes', 'Status', ''], meetings.map(m => h('tr', null,
        h('td', null, m.slot.replace('T', ' ')), h('td', null, m.name, h('div', { class: 'small muted' }, m.email)), h('td', null, m.topic), h('td', null, m.mode),
        h('td', { class: 'small', style: { maxWidth: '260px', whiteSpace: 'pre-wrap' } }, m.notes || '—'), h('td', null, statusBadge(m.status)),
        h('td', { class: 'r' }, m.status === 'scheduled' ? h('div', { class: 'row', style: { flexWrap: 'nowrap', justifyContent: 'flex-end' } },
          h('button', { class: 'btn btn-primary btn-sm', onclick: () => upd(m, 'completed') }, 'Done'),
          h('button', { class: 'btn btn-danger btn-sm', onclick: () => upd(m, 'cancelled') }, 'Cancel')) : null))))
        : h('p', { class: 'muted' }, 'No meetings booked.')));
    async function upd(m, status) { try { await api(`/admin/meetings/${m.id}`, { method: 'PATCH', body: { status } }); toast('Meeting updated'); reload(); } catch (e) { toast(e.message, 'err'); } }
  },

  async users(el) {
    const { users } = await api('/admin/users');
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, `Users (${users.length})`)),
      tableOf(['#', 'Name', 'Email', 'Profile URL', 'Role', 'Invested ', 'Joined', 'Status'], users.map(u => h('tr', null, h('td', null, String(u.id)), h('td', null, u.name), h('td', null, u.email),
        h('td', { class: 'small' }, u.handle ? h('a', { href: '#/u/' + u.handle }, '/u/' + u.handle) : h('span', { class: 'muted' }, '—')),
        h('td', null, h('span', { class: 'badge' + (u.role === 'admin' ? ' badge-ok' : '') }, u.role)), h('td', { class: 'r' }, fmtPKR(u.invested)), h('td', { class: 'small' }, fmtDate(u.created_at)),
        h('td', null, u.locked ? h('span', { class: 'badge badge-danger' }, 'locked') : h('span', { class: 'badge badge-ok' }, 'active')))))));
  },

  async orders(el) {
    const { orders } = await api('/admin/orders');
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, `Orders (${orders.length})`)),
      orders.length ? tableOf(['Ref', 'Investor', 'Property', 'Shares ', 'Amount ', 'Fee ', 'Total ', 'Method', 'Status', 'Date'], orders.map(o => h('tr', null,
        h('td', null, o.paymentRef), h('td', { class: 'small' }, o.userEmail), h('td', null, o.propertyTitle), h('td', { class: 'r' }, fmtNum(o.shares)),
        h('td', { class: 'r' }, fmtPKR(o.amount)), h('td', { class: 'r' }, fmtPKR(o.fee)), h('td', { class: 'r' }, fmtPKR(o.total)), h('td', { class: 'small' }, o.methodDetail),
        h('td', null, statusBadge(o.status)), h('td', { class: 'small' }, fmtDate(o.createdAt))))) : h('p', { class: 'muted' }, 'No orders yet.')));
  },

  async version(el) {
    const v = await api('/admin/version');
    const up = s => `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
    const kv = pairs => h('dl', { class: 'kv' }, pairs.map(([k, val]) => [h('dt', null, k), h('dd', null, val)]));
    el.replaceChildren(h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h3', null, 'Build & runtime'), kv([['Application', `${v.app} v${v.version}`], ['Database schema', `v${v.schemaVersion}`],
        ['Node.js', v.node], ['SQLite', v.sqlite], ['Platform', v.platform], ['Environment', v.env], ['Started', new Date(v.startedAt).toLocaleString('en-PK')],
        ['Uptime', up(v.uptimeSec)], ['Memory', `${v.memoryMb} MB`]])),
      h('div', { class: 'card' }, h('h3', null, 'Dependencies'), kv(Object.entries(v.dependencies)))),
      h('div', { class: 'card' }, h('h3', null, 'Release history'), v.history.map(r => h('div', { style: { marginBottom: '12px' } },
        h('div', { class: 'row' }, h('strong', null, `v${r.version}`), h('span', { class: 'small muted' }, r.date)),
        h('ul', { style: { margin: '6px 0 0', paddingLeft: '18px' } }, r.notes.map(n => h('li', { class: 'small' }, n)))))));
  },

  async audit(el) {
    const { entries } = await api('/admin/audit');
    el.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Security & audit log'), h('span', { class: 'small muted' }, 'Last 200 events')),
      tableOf(['Time (UTC)', 'User', 'Action', 'Detail', 'IP'], entries.map(e => h('tr', null, h('td', { class: 'small' }, e.created_at), h('td', null, e.user_id ? '#' + e.user_id : '—'),
        h('td', null, h('span', { class: 'badge' + (/failed|locked|cap/.test(e.action) ? ' badge-danger' : '') }, e.action)), h('td', { class: 'small' }, e.detail || ''), h('td', { class: 'small' }, e.ip || ''))))));
  },
};

async function openQuestion(id, reload) {
  const body = h('div', { class: 'stack', style: { gap: '14px' } }, h('p', { class: 'muted' }, 'Loading…'));
  const m = modal('Help question', body, { wide: true, onClose: reload });
  const load = async () => {
    const { question: q, thread } = await api(`/admin/questions/${id}`);
    const err = h('div', { class: 'hidden' });
    const ta = h('textarea', { class: 'input', name: 'body', required: true, maxlength: '4000', placeholder: 'Write a reply to the member…' });
    const send = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send reply');
    const form = h('form', { class: 'stack', style: { gap: '10px' }, novalidate: true, onsubmit: async e => {
      e.preventDefault(); send.disabled = true;
      try { await api(`/admin/questions/${id}/replies`, { method: 'POST', body: { body: ta.value } }); toast('Reply sent'); await load(); }
      catch (x) { err.className = 'alert alert-error'; err.textContent = x.message; send.disabled = false; }
    } }, err, ta, h('div', { class: 'row' }, send, h('span', { class: 'spacer' }),
      ['open', 'answered', 'closed'].filter(s => s !== q.status).map(s => h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
        try { await api(`/admin/questions/${id}`, { method: 'PATCH', body: { status: s } }); toast('Status updated'); await load(); } catch (x) { toast(x.message, 'err'); } } }, `Mark ${s}`))));
    body.replaceChildren(
      h('div', null, h('div', { class: 'row' }, h('strong', { style: { fontSize: '16px' } }, q.subject), statusBadge(q.status), h('span', { class: 'badge' }, q.category)),
        h('div', { class: 'small muted', style: { marginTop: '4px' } }, `${q.userName} · ${q.userEmail} · ${fmtDate(q.createdAt)}`)),
      h('div', { class: 'thread' }, h('div', { class: 'bubble' }, h('div', { class: 'msg-body' }, q.body)),
        thread.map(r => h('div', { class: 'bubble' + (r.staff ? ' staff' : '') }, h('div', { class: 'small muted' }, `${r.author} · ${fmtDate(r.createdAt)}`), h('div', { class: 'msg-body' }, r.body)))),
      q.status === 'closed' ? h('p', { class: 'small muted' }, 'This question is closed. Reopen it to reply.') : form);
  };
  try { await load(); } catch (e) { body.replaceChildren(h('div', { class: 'alert alert-error' }, e.message)); }
  return m;
}

async function editListing(p, done) {
  const m = modal(`Edit listing #${p.id}`, listingForm(p, () => { m.close(); toast('Listing saved'); done(); }), { wide: true });
}

function listingForm(p, onDone) {
  const err = h('div', { class: 'hidden' });
  const areaIn = h('input', { class: 'input', name: 'area', required: true, maxlength: '60', value: p?.area || '', list: 'admin-areas' });
  const dl = h('datalist', { id: 'admin-areas' });
  const citySel = h('select', { class: 'input', name: 'city' });
  api('/areas').then(({ cities }) => {
    citySel.replaceChildren(...cities.map(c => h('option', { value: c.id, selected: p?.city === c.id }, c.name)));
    const fill = () => dl.replaceChildren(...(cities.find(c => c.id === citySel.value)?.areas || []).map(a => h('option', { value: a.name })));
    citySel.addEventListener('change', fill); fill();
  });
  const f = h('form', { class: 'card stack', novalidate: true },
    p ? null : h('h3', { style: { margin: 0 } }, 'Publish a new listing'), err,
    h('div', { class: 'form-grid' },
      h('label', { class: 'field full' }, 'Title', h('input', { class: 'input', name: 'title', required: true, maxlength: '100', value: p?.title || '' })),
      h('label', { class: 'field' }, 'City', citySel), h('label', { class: 'field' }, 'Area', areaIn, dl),
      h('label', { class: 'field' }, 'Type', h('select', { class: 'input', name: 'type' }, TYPES.map(t => h('option', { value: t, selected: p?.type === t }, t)))),
      h('label', { class: 'field' }, 'Value (PKR)', h('input', { class: 'input', name: 'value', type: 'number', min: '1000000', value: p ? String(p.value) : '' })),
      h('label', { class: 'field' }, 'Total shares', h('input', { class: 'input', name: 'totalShares', type: 'number', min: '10', value: p ? String(p.totalShares) : '10000' })),
      h('label', { class: 'field' }, 'Monthly rent (PKR)', h('input', { class: 'input', name: 'monthlyRent', type: 'number', min: '0', value: p ? String(p.monthlyRent) : '' })),
      h('label', { class: 'field' }, 'Expected appreciation (%/yr)', h('input', { class: 'input', name: 'appreciation', type: 'number', step: '0.1', value: p ? String(p.appreciation) : '8' })),
      h('label', { class: 'field' }, 'Bedrooms', h('input', { class: 'input', name: 'beds', type: 'number', min: '0', value: p ? String(p.beds) : '0' })),
      h('label', { class: 'field' }, 'Size (sq ft)', h('input', { class: 'input', name: 'sizeSqft', type: 'number', min: '50', value: p ? String(p.sizeSqft) : '' })),
      h('label', { class: 'field' }, 'Featured', h('select', { class: 'input', name: 'featured' }, h('option', { value: '0' }, 'No'), h('option', { value: '1', selected: p?.featured }, 'Yes'))),
      h('label', { class: 'field full' }, 'Description', h('textarea', { class: 'input', name: 'description', required: true, maxlength: '2000' }, p?.description || '')),
      p ? null : h('label', { class: 'field full' }, 'Photos (up to 4)', h('input', { type: 'file', name: 'images', accept: 'image/jpeg,image/png,image/webp', multiple: true }))),
    h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, p ? 'Save changes' : 'Publish listing')));
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      if (p) await api(`/admin/properties/${p.id}`, { method: 'PUT', body: formData(f) });
      else await api('/admin/properties', { method: 'POST', form: new FormData(f) });
      onDone();
    } catch (x) { err.className = 'alert alert-error'; err.textContent = x.message; btn.disabled = false; }
  });
  return f;
}
