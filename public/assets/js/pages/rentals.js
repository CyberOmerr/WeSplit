import { api, h, fmtPKR, formData, fmtDate } from '../api.js';
import { modal, toast, confirmBox, chart, COLORS } from '../app.js';

export async function render(root) {
  const { rentals, types } = await api('/rentals');
  const occupied = rentals.filter(r => r.status === 'occupied');
  const income = occupied.reduce((s, r) => s + r.monthly_rent, 0);
  const soon = rentals.filter(r => r.lease_end && (new Date(r.lease_end) - Date.now()) / 86400000 < 60 && new Date(r.lease_end) > Date.now());

  const kpi = (l, v, s) => h('div', { class: 'kpi' }, h('div', { class: 'k-label' }, l), h('div', { class: 'k-val' }, v), s ? h('div', { class: 'k-sub' }, s) : null);
  root.append(h('div', { class: 'grid g4' },
    kpi('Properties', String(rentals.length)),
    kpi('Occupancy', rentals.length ? Math.round(occupied.length / rentals.length * 100) + '%' : '—', `${occupied.length} occupied`),
    kpi('Monthly rent', fmtPKR(income)), kpi('Annual rent', fmtPKR(income * 12), soon.length ? `${soon.length} lease${soon.length > 1 ? 's' : ''} ending within 60 days` : null)));

  const editor = (r = null) => {
    const err = h('div', { class: 'hidden' });
    const f = h('form', { class: 'stack', style: { gap: '12px' }, novalidate: true }, err,
      h('div', { class: 'form-grid' },
        h('label', { class: 'field full' }, 'Title', h('input', { class: 'input', name: 'title', required: true, maxlength: '80', value: r?.title || '', placeholder: 'e.g. Flat 4B, Bahria Heights' })),
        h('label', { class: 'field' }, 'City', h('input', { class: 'input', name: 'city', required: true, maxlength: '40', value: r?.city || '' })),
        h('label', { class: 'field' }, 'Type', h('select', { class: 'input', name: 'type' }, types.map(t => h('option', { value: t, selected: r?.type === t }, t)))),
        h('label', { class: 'field full' }, 'Address', h('input', { class: 'input', name: 'address', maxlength: '160', value: r?.address || '' })),
        h('label', { class: 'field' }, 'Monthly rent (PKR)', h('input', { class: 'input', name: 'monthlyRent', type: 'number', min: '0', required: true, value: r ? String(r.monthly_rent) : '' })),
        h('label', { class: 'field' }, 'Status', h('select', { class: 'input', name: 'status' }, ['occupied', 'vacant', 'maintenance'].map(s => h('option', { value: s, selected: r?.status === s }, s[0].toUpperCase() + s.slice(1))))),
        h('label', { class: 'field' }, 'Tenant name', h('input', { class: 'input', name: 'tenant', maxlength: '80', value: r?.tenant || '' })),
        h('label', { class: 'field' }, 'Lease ends', h('input', { class: 'input', name: 'leaseEnd', type: 'date', value: r?.lease_end || '' }))),
      h('button', { class: 'btn btn-primary', type: 'submit' }, r ? 'Save changes' : 'Add rental'));
    const m = modal(r ? 'Edit rental' : 'Add a rental property', f);
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        await api(r ? `/rentals/${r.id}` : '/rentals', { method: r ? 'PUT' : 'POST', body: formData(f) });
        m.close(); toast(r ? 'Rental updated' : 'Rental added'); root.replaceChildren(); render(root);
      } catch (x) { err.className = 'alert alert-error'; err.textContent = x.message; btn.disabled = false; }
    });
  };

  const statusBadge = s => h('span', { class: 'badge ' + ({ occupied: 'badge-ok', vacant: 'badge-warn', maintenance: 'badge-danger' }[s]) }, s);
  const cv = h('canvas');
  root.append(h('div', { class: 'grid g-2-1' },
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Your rental properties'), h('button', { class: 'btn btn-primary btn-sm', onclick: () => editor() }, '+ Add rental')),
      rentals.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Property'), h('th', null, 'Tenant'), h('th', null, 'Lease ends'), h('th', { class: 'r' }, 'Rent / mo'), h('th', null, 'Status'), h('th', null, ''))),
        h('tbody', null, rentals.map(r => h('tr', null,
          h('td', null, h('strong', null, r.title), h('div', { class: 'small muted' }, `${r.type} · ${r.city}${r.address ? ' · ' + r.address : ''}`)),
          h('td', null, r.tenant || '—'), h('td', { class: 'small' }, r.lease_end ? fmtDate(r.lease_end) : '—'),
          h('td', { class: 'r' }, fmtPKR(r.monthly_rent)), h('td', null, statusBadge(r.status)),
          h('td', { class: 'r' }, h('div', { class: 'row', style: { flexWrap: 'nowrap', justifyContent: 'flex-end' } },
            h('button', { class: 'btn btn-ghost btn-sm', onclick: () => editor(r) }, 'Edit'),
            h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
              if (!await confirmBox(`Remove “${r.title}” from your rentals?`, { ok: 'Remove', danger: true })) return;
              try { await api(`/rentals/${r.id}`, { method: 'DELETE' }); toast('Rental removed'); root.replaceChildren(); render(root); } catch (x) { toast(x.message, 'err'); }
            } }, 'Delete'))))))))
        : h('div', { class: 'empty' }, h('h3', null, 'No rentals yet'), h('p', null, 'Add the properties you already rent out to track income and lease dates in one place.'),
          h('button', { class: 'btn btn-primary', onclick: () => editor() }, 'Add your first rental'))),
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Rent by property')), rentals.length ? h('div', { class: 'chart-box' }, cv) : h('p', { class: 'muted' }, 'No data yet.'))));
  if (rentals.length) chart(cv, { type: 'bar', data: { labels: rentals.map(r => r.title.slice(0, 18)), datasets: [{ data: rentals.map(r => r.monthly_rent),
    backgroundColor: rentals.map(r => r.status === 'occupied' ? COLORS.royal : r.status === 'vacant' ? COLORS.lime : COLORS.muted), borderRadius: 6 }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => fmtPKR(c.raw) } } },
      scales: { x: { ticks: { callback: v => fmtPKR(v, { compact: true }) } } } } });
}
