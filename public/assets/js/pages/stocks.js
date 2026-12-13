import { ion } from '../icons.js';
import { api, h, fmtNum } from '../api.js';
import { chart, COLORS } from '../app.js';

function spark(values, up) {
  const w = 90, hgt = 28, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${hgt - ((v - min) / span) * (hgt - 4) - 2}`).join(' ');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${hgt}`); svg.setAttribute('class', 'spark');
  const pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  pl.setAttribute('points', pts); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', up ? COLORS.ok : COLORS.danger); pl.setAttribute('stroke-width', '1.6');
  svg.append(pl); return svg;
}

export async function render(root) {
  const { stocks } = await api('/psx');
  const simulated = stocks.some(s => s.source === 'simulated');
  const sectors = ['All', ...new Set(stocks.map(s => s.sector))];
  let sector = 'All', selected = stocks[0].symbol;

  if (simulated) root.append(h('div', { class: 'alert alert-info', style: { margin: 0 } },
    'Live PSX data could not be reached from the server, so prices shown are simulated for demonstration. They refresh automatically when the PSX data portal is available.'));

  const up = stocks.filter(s => s.change >= 0).length;
  const best = [...stocks].sort((a, b) => b.changePct - a.changePct)[0];
  const worst = [...stocks].sort((a, b) => a.changePct - b.changePct)[0];
  const kpi = (l, v, s, cls) => h('div', { class: 'kpi' }, h('div', { class: 'k-label' }, l), h('div', { class: 'k-val ' + (cls || '') }, v), h('div', { class: 'k-sub' }, s));
  root.append(h('div', { class: 'grid g4' },
    kpi('Tracked stocks', String(stocks.length), `${up} up · ${stocks.length - up} down today`),
    kpi('Top gainer', best.symbol, `${best.changePct > 0 ? '+' : ''}${best.changePct}%`, 'pos'),
    kpi('Top loser', worst.symbol, `${worst.changePct}%`, 'neg'),
    kpi('Data source', simulated ? 'Simulated' : 'PSX', `as of ${new Date(stocks[0].asOf * 1000).toLocaleDateString('en-PK')}`)));

  const cv = h('canvas');
  const head = h('div');
  const segRange = h('div', { class: 'seg' });
  let range = 90;
  [30, 90, 180].forEach(d => segRange.append(h('button', { type: 'button', class: d === range ? 'on' : '', onclick: e => { range = d; segRange.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target)); showChart(); } }, `${d}D`)));
  const tbody = h('tbody');
  const segSector = h('div', { class: 'chips' });
  sectors.forEach(s => segSector.append(h('button', { class: 'chip' + (s === sector ? ' on' : ''), type: 'button', onclick: e => { sector = s; segSector.querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b === e.target)); drawTable(); } }, s)));

  root.append(h('div', { class: 'grid g-2-1' },
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, head, segRange), h('div', { class: 'chart-box' }, cv)),
    h('div', { class: 'card' }, h('h3', null, 'Property vs stocks'),
      h('p', { class: 'small muted' }, 'Stocks are liquid but volatile. Fractional property offers steadier rental income with slower price moves. Many investors hold both.'),
      h('div', { class: 'stack', style: { gap: '8px' } },
        h('div', { class: 'sum-row' }, h('span', null, 'Typical PSX dividend yield'), h('strong', null, '6–12%')),
        h('div', { class: 'sum-row' }, h('span', null, 'WeSplit net rental yields'), h('strong', null, '7–11%')),
        h('div', { class: 'sum-row' }, h('span', null, 'Liquidity'), h('strong', null, 'Stocks: daily · Property: monthly')),
        h('a', { class: 'btn btn-primary', href: '#/marketplace', style: { marginTop: '8px' } }, 'Compare with property')))));
  root.append(h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'KSE blue chips'), segSector),
    h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Symbol'), h('th', null, 'Company'), h('th', null, 'Sector'),
      h('th', { class: 'r' }, 'Price (PKR)'), h('th', { class: 'r' }, 'Change'), h('th', { class: 'r' }, '6-month'), h('th', { class: 'r' }, 'Volume'), h('th', null, '30-day'))), tbody))));

  function drawTable() {
    tbody.replaceChildren(...stocks.filter(s => sector === 'All' || s.sector === sector).map(s => h('tr', { class: 'click', onclick: () => { selected = s.symbol; showChart(); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
      h('td', null, h('strong', null, s.symbol)), h('td', null, s.name), h('td', null, h('span', { class: 'badge' }, s.sector)),
      h('td', { class: 'r' }, s.price.toFixed(2)),
      h('td', { class: 'r ' + (s.change >= 0 ? 'tick-up' : 'tick-down') }, `${s.change >= 0 ? '+' : ''}${s.change.toFixed(2)} (${s.changePct}%)`),
      h('td', { class: 'r ' + (s.periodPct >= 0 ? 'tick-up' : 'tick-down') }, `${s.periodPct >= 0 ? '+' : ''}${s.periodPct}%`),
      h('td', { class: 'r' }, fmtNum(s.volume)), h('td', null, spark(s.spark, s.spark[s.spark.length - 1] >= s.spark[0])))));
  }
  let ch;
  async function showChart() {
    const d = await api('/psx/' + encodeURIComponent(selected));
    const pts = d.points.slice(-range);
    const s = stocks.find(x => x.symbol === selected);
    head.replaceChildren(h('h3', { style: { margin: 0 } }, `${d.symbol} · ${d.name}`),
      h('div', { class: 'small ' + (s.change >= 0 ? 'tick-up' : 'tick-down') }, `PKR ${s.price.toFixed(2)} `, ion(s.change >= 0 ? 'caret-up' : 'caret-down', 12), ` ${s.changePct}%`));
    if (ch) ch.destroy();
    ch = chart(cv, { type: 'line', data: { labels: pts.map(p => new Date(p[0] * 1000).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })),
      datasets: [{ label: d.symbol, data: pts.map(p => p[1]), borderColor: COLORS.royal, backgroundColor: COLORS.royalSoft, fill: true, pointRadius: 0, tension: .2, borderWidth: 2 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false } }, scales: { x: { ticks: { maxTicksLimit: 8 }, grid: { display: false } } } } });
  }
  drawTable();
  await showChart();
}
