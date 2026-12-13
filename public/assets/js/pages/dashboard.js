import { api, h, fmtPKR, fmtNum, fmtDate } from '../api.js';
import { chart, state, COLORS, propImage } from '../app.js';

const kpi = (label, val, sub, cls = '') => h('div', { class: 'kpi ' + cls }, h('div', { class: 'k-label' }, label), h('div', { class: 'k-val' }, val), sub ? h('div', { class: 'k-sub' }, sub) : null);

export async function render(root) {
  const [pf, rentals, meetings] = await Promise.all([api('/portfolio'), api('/rentals'), api('/meetings/mine')]);
  const t = pf.totals;
  const gain = t.currentValue - t.invested;
  const rentalIncome = rentals.rentals.filter(r => r.status === 'occupied').reduce((s, r) => s + r.monthly_rent, 0);

  root.append(h('div', { class: 'page-head' }, h('h2', null, `Welcome back, ${state.user.name.split(' ')[0]}`),
    h('p', null, 'Here is how your property portfolio is doing.')));

  root.append(h('div', { class: 'grid g4' },
    kpi('Portfolio value', fmtPKR(t.currentValue), `${t.properties} propert${t.properties === 1 ? 'y' : 'ies'}`, 'brand'),
    kpi('Total invested', fmtPKR(t.invested), gain ? `${gain >= 0 ? '+' : ''}${fmtPKR(gain)} unrealised` : (t.invested ? 'Valued at purchase price' : 'Start with one share')),
    kpi('Monthly rental income', fmtPKR(t.monthlyIncome + rentalIncome), `${fmtPKR(t.monthlyIncome)} from shares · ${fmtPKR(rentalIncome)} own rentals`),
    kpi('Rent earned to date', fmtPKR(t.earned), `${pf.payouts.length} payout${pf.payouts.length === 1 ? '' : 's'} received`)));

  if (!pf.holdings.length) {
    root.append(h('div', { class: 'card empty' }, h('h3', null, 'You don’t own any shares yet'),
      h('p', null, 'Browse vetted properties and buy your first share from PKR 5,000.'),
      h('a', { class: 'btn btn-accent', href: '#/marketplace' }, 'Explore marketplace')));
  } else {
    // Projection: 10-year value of holdings + cumulative rent
    const years = Array.from({ length: 11 }, (_, i) => i);
    const val = years.map(y => pf.holdings.reduce((s, x) => s + x.currentValue * Math.pow(1 + x.property.appreciation / 100, y), 0));
    const rent = years.map(y => t.monthlyIncome * 12 * y);
    const cv = h('canvas');
    const pieCv = h('canvas');
    root.append(h('div', { class: 'grid g-2-1' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, '10-year projection'), h('span', { class: 'muted small' }, 'Based on each property’s expected appreciation')),
        h('div', { class: 'chart-box' }, cv)),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Allocation by city')), h('div', { class: 'chart-box' }, pieCv))));
    chart(cv, { type: 'line', data: { labels: years.map(y => y ? `Year ${y}` : 'Now'), datasets: [
      { label: 'Property value', data: val, borderColor: COLORS.royal, backgroundColor: COLORS.royalSoft, fill: true, tension: .3 },
      { label: 'Cumulative rent', data: rent, borderColor: COLORS.limeLine, backgroundColor: COLORS.limeSoft, fill: true, tension: .3 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtPKR(c.raw, { compact: true })}` } } },
        scales: { y: { ticks: { callback: v => fmtPKR(v, { compact: true }) } } } } });
    const byCity = {};
    pf.holdings.forEach(x => byCity[x.property.cityName] = (byCity[x.property.cityName] || 0) + x.currentValue);
    chart(pieCv, { type: 'doughnut', data: { labels: Object.keys(byCity), datasets: [{ data: Object.values(byCity),
      backgroundColor: COLORS.palette, borderWidth: 0 }] },
      options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: c => `${c.label}: ${fmtPKR(c.raw, { compact: true })}` } } } } });

    root.append(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Your holdings')),
      h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Property'), h('th', { class: 'r' }, 'Shares'), h('th', { class: 'r' }, 'Ownership'),
          h('th', { class: 'r' }, 'Invested'), h('th', { class: 'r' }, 'Value'), h('th', { class: 'r' }, 'Monthly income'))),
        h('tbody', null, pf.holdings.map(x => h('tr', { class: 'click', onclick: () => location.hash = `#/property/${x.property.id}` },
          h('td', null, h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
            h('div', { style: { width: '44px', height: '34px', borderRadius: '8px', backgroundImage: propImage(x.property), backgroundSize: 'cover', flex: 'none' } }),
            h('div', null, h('strong', null, x.property.title), h('div', { class: 'small muted' }, `${x.property.area}, ${x.property.cityName}`)))),
          h('td', { class: 'r' }, fmtNum(x.shares)), h('td', { class: 'r' }, x.ownershipPct + '%'),
          h('td', { class: 'r' }, fmtPKR(x.invested)), h('td', { class: 'r' }, fmtPKR(x.currentValue)),
          h('td', { class: 'r pos' }, fmtPKR(x.monthlyIncome)))))))));
  }

  const upcoming = meetings.meetings.filter(m => m.status === 'scheduled');
  root.append(h('div', { class: 'grid g2' },
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Recent transactions')),
      pf.orders.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Property'), h('th', { class: 'r' }, 'Total'), h('th', null, 'Status'))),
        h('tbody', null, pf.orders.slice(0, 8).map(o => h('tr', null, h('td', { class: 'small' }, fmtDate(o.createdAt)),
          h('td', null, o.propertyTitle, h('div', { class: 'small muted' }, `${fmtNum(o.shares)} shares · ${o.paymentRef}`)),
          h('td', { class: 'r' }, fmtPKR(o.total)),
          h('td', null, h('span', { class: 'badge ' + (o.status === 'paid' ? 'badge-ok' : 'badge-danger') }, o.status)))))))
        : h('p', { class: 'muted' }, 'No transactions yet.')),
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Rent payouts'), h('span', { class: 'small muted' }, `after ${pf.mgmtFeePct}% management fee`)),
      pf.payouts.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'Month'), h('th', null, 'Property'), h('th', { class: 'r' }, 'Amount'))),
        h('tbody', null, pf.payouts.slice(0, 8).map(p => h('tr', null, h('td', null, p.period), h('td', null, p.title), h('td', { class: 'r pos' }, fmtPKR(p.amount)))))))
        : h('p', { class: 'muted' }, 'Rent is distributed at the start of each month to everyone holding shares.'),
      upcoming.length ? h('div', { class: 'alert alert-info', style: { marginTop: '12px', marginBottom: 0 } },
        `Upcoming meeting: ${upcoming[0].topic} on ${upcoming[0].slot.replace('T', ' at ')} PKT`) : null)));
}
