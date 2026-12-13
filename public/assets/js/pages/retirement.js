import { api, h, fmtPKR } from '../api.js';
import { chart, state, toast, COLORS } from '../app.js';

export async function render(root) {
  const pf = await api('/portfolio');
  const thisYear = new Date().getFullYear();
  const age0 = state.user.birthYear ? thisYear - state.user.birthYear : 30;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('ws_retire') || '{}'); } catch { return {}; } })();
  const d = { age: age0, savings: Math.max(pf.totals.currentValue, 500000), monthly: 50000, ret: 14, expenses: 150000, inflation: 8, swr: 4,
    rentIncome: pf.totals.monthlyIncome, rentGrowth: 6, contribGrowth: 8, ...saved };
  d.age = age0 && state.user.birthYear ? age0 : d.age;

  const field = (name, label, attrs = {}, hint) => h('label', { class: 'field' }, label,
    h('input', { class: 'input num', name, type: 'number', value: String(d[name]), ...attrs }), hint ? h('span', { class: 'small muted', style: { fontWeight: 400 } }, hint) : null);
  const form = h('form', { class: 'card stack', onsubmit: e => e.preventDefault() },
    h('h3', { style: { margin: 0 } }, 'Your numbers'),
    h('div', { class: 'form-grid' },
      field('age', 'Current age', { min: 16, max: 90 }),
      field('savings', 'Current savings & investments (PKR)', { min: 0, step: 10000 }),
      field('monthly', 'Monthly investment (PKR)', { min: 0, step: 1000 }),
      field('contribGrowth', 'Raise investment each year (%)', { min: 0, max: 30, step: .5 }),
      field('ret', 'Expected annual return (%)', { min: 0, max: 30, step: .5 }, 'Blended return on savings/investments'),
      field('inflation', 'Inflation (%)', { min: 0, max: 40, step: .5 }),
      field('expenses', 'Monthly spending in retirement (today’s PKR)', { min: 0, step: 5000 }),
      field('swr', 'Safe withdrawal rate (%)', { min: 1, max: 10, step: .25 }),
      field('rentIncome', 'Monthly rent from WeSplit shares', { min: 0, step: 1000 }, 'Pre-filled from your portfolio'),
      field('rentGrowth', 'Rent growth per year (%)', { min: 0, max: 30, step: .5 })),
    h('div', { class: 'row' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
      const age = Number(form.age.value);
      try { await api('/auth/profile', { method: 'PATCH', body: { name: state.user.name, birthYear: thisYear - age } }); state.user.birthYear = thisYear - age; toast('Age saved to your profile'); }
      catch (e) { toast(e.message, 'err'); }
    } }, 'Save my age to profile')));

  const result = h('div', { class: 'stack' });
  const cv = h('canvas');
  root.append(h('div', { class: 'grid g2' }, form, h('div', { class: 'stack' }, result,
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Your wealth vs what you need')), h('div', { class: 'chart-box' }, cv)))));

  let ch;
  function calc() {
    const v = {}; for (const k of Object.keys(d)) { const n = Number(form.elements[k]?.value); v[k] = Number.isFinite(n) ? n : d[k]; }
    try { localStorage.setItem('ws_retire', JSON.stringify({ ...v, age: undefined })); } catch { /* ignore */ }
    const r = v.ret / 100, inf = v.inflation / 100, swr = v.swr / 100;
    let corpus = v.savings, contrib = v.monthly * 12, rent = v.rentIncome * 12, need = v.expenses * 12;
    const ages = [], wealth = [], needed = [];
    let retireAge = null, neededAtRetire = 0;
    for (let y = 0; v.age + y <= 90; y++) {
      // Corpus required so that (corpus × SWR + rental income) covers inflated spending
      const req = Math.max(0, (need - rent) / swr);
      ages.push(v.age + y); wealth.push(Math.round(corpus)); needed.push(Math.round(req));
      if (retireAge === null && corpus >= req) { retireAge = v.age + y; neededAtRetire = req; }
      corpus = corpus * (1 + r) + contrib;
      contrib *= 1 + v.contribGrowth / 100; need *= 1 + inf; rent *= 1 + v.rentGrowth / 100;
    }
    const kpi = (l, val, s, cls = '') => h('div', { class: 'kpi ' + cls }, h('div', { class: 'k-label' }, l), h('div', { class: 'k-val' }, val), s ? h('div', { class: 'k-sub' }, s) : null);
    const realRet = ((1 + r) / (1 + inf) - 1) * 100;
    result.replaceChildren(
      h('div', { class: 'grid g2' },
        kpi('You can retire at', retireAge !== null ? `Age ${retireAge}` : 'Not by 90', retireAge !== null ? (retireAge === v.age ? 'You could retire now!' : `in ${retireAge - v.age} years (${thisYear + retireAge - v.age})`) : 'Increase savings or reduce spending', 'brand'),
        kpi('Nest egg needed then', retireAge !== null ? fmtPKR(neededAtRetire, { compact: true }) : '—', `with ${v.swr}% withdrawals + rental income`)),
      h('div', { class: 'card small' },
        realRet <= 0 ? h('p', { class: 'neg', style: { margin: '0 0 6px' } }, `Your return (${v.ret}%) is below inflation (${v.inflation}%), so savings lose value each year. Consider higher-yield assets.`) : null,
        h('p', { style: { margin: 0 } }, `Real return after inflation: ${realRet.toFixed(1)}%. Every extra PKR 10,000 of monthly rent from property reduces the nest egg you need by about ${fmtPKR(120000 / swr, { compact: true })}.`)));
    if (ch) ch.destroy();
    ch = chart(cv, { type: 'line', data: { labels: ages, datasets: [
      { label: 'Projected wealth', data: wealth, borderColor: COLORS.royal, backgroundColor: COLORS.royalSoft, fill: true, pointRadius: 0, tension: .25, borderWidth: 2.5 },
      { label: 'Needed to retire', data: needed, borderColor: COLORS.limeLine, borderDash: [6, 4], pointRadius: 0, tension: .25, borderWidth: 2 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        plugins: { tooltip: { callbacks: { title: x => `Age ${x[0].label}`, label: c => `${c.dataset.label}: ${fmtPKR(c.raw, { compact: true })}` } } },
        scales: { y: { ticks: { callback: v => fmtPKR(v, { compact: true }) } }, x: { ticks: { maxTicksLimit: 12 } } } } });
  }
  let t; form.addEventListener('input', () => { clearTimeout(t); t = setTimeout(calc, 150); });
  calc();
}
