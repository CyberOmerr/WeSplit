import { ion } from '../icons.js';
import { api, h, fmtPKR, fmtNum } from '../api.js';
import { chart, modal, toast, COLORS, propImage } from '../app.js';

const MGMT = 0.10, FEE = 0.015;

function card(p) {
  return h('article', { class: 'prop', tabindex: '0', onclick: () => location.hash = `#/property/${p.id}`,
    onkeydown: e => { if (e.key === 'Enter') location.hash = `#/property/${p.id}`; } },
    h('div', { class: 'prop-img', style: { backgroundImage: propImage(p) } },
      h('span', { class: 'tag tag-pill' }, p.type),
      p.featured ? h('span', { class: 'tag-r tag-pill tag-gold' }, 'Featured') : null),
    h('div', { class: 'prop-b' },
      h('div', { class: 'prop-t' }, p.title),
      h('div', { class: 'prop-loc' }, `${p.area}, ${p.cityName}`),
      h('div', { class: 'prop-stats' },
        h('div', null, h('span', null, 'Share'), h('strong', null, fmtNum(p.sharePrice))),
        h('div', null, h('span', null, 'Net yield'), h('strong', { class: 'pos' }, p.netYield + '%')),
        h('div', null, h('span', null, 'Growth'), h('strong', null, p.appreciation + '%'))),
      h('div', { class: 'bar' }, h('span', { style: { width: p.fundedPct + '%' } })),
      h('div', { class: 'row small muted', style: { justifyContent: 'space-between' } },
        h('span', null, `${p.fundedPct}% funded`), h('span', null, p.availableShares ? `${fmtNum(p.availableShares)} shares left` : 'Fully funded'))));
}

export async function render(root) {
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem('ws_filters') || '{}'); } catch { return {}; } })();
  const meta = await api('/properties');
  const f = h('form', { class: 'card filters collapsed', onsubmit: e => e.preventDefault() },
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'filter-toggle', onclick: () => f.classList.toggle('collapsed') }, h('h3', null, 'Filters'), h('span', { class: 'only-mobile muted small' }, ' ▾')), h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { f.reset(); load(); } }, 'Reset')),
    h('label', { class: 'field' }, 'Search', h('input', { class: 'input', name: 'q', placeholder: 'Name or area', maxlength: '60' })),
    h('label', { class: 'field' }, 'City', h('select', { class: 'input', name: 'city' }, h('option', { value: '' }, 'All cities'),
      meta.cities.map(c => h('option', { value: c.id }, c.name)))),
    h('label', { class: 'field' }, 'Property type', h('select', { class: 'input', name: 'type' }, h('option', { value: '' }, 'All types'),
      meta.types.map(t => h('option', { value: t }, t)))),
    h('div', { class: 'field' }, h('label', { class: 'field' }, 'Share price (PKR)'),
      h('div', { class: 'range-row' }, h('input', { class: 'input', name: 'minShare', type: 'number', min: '0', placeholder: 'Min' }),
        h('input', { class: 'input', name: 'maxShare', type: 'number', min: '0', placeholder: 'Max' }))),
    h('label', { class: 'field' }, 'Minimum net yield', h('select', { class: 'input', name: 'minYield' },
      ['', '5', '6', '7', '8'].map(v => h('option', { value: v }, v ? `${v}%+` : 'Any')))),
    h('label', { class: 'field' }, 'Sort by', h('select', { class: 'input', name: 'sort' },
      [['featured', 'Featured'], ['yield', 'Highest yield'], ['growth', 'Highest growth'], ['funded', 'Most funded'], ['priceAsc', 'Value: low to high'], ['priceDesc', 'Value: high to low']]
        .map(([v, l]) => h('option', { value: v }, l)))),
    h('label', { class: 'check row small', style: { gap: '8px' } }, h('input', { type: 'checkbox', name: 'available', value: '1' }), 'Only show available shares'));

  for (const [k, v] of Object.entries(saved)) { const el = f.elements[k]; if (!el) continue; if (el.type === 'checkbox') el.checked = v === '1'; else el.value = v; }

  const grid = h('div', { class: 'prop-grid' });
  const count = h('span', { class: 'muted small' });
  root.append(h('div', { class: 'market' }, f, h('div', { class: 'stack' }, h('div', { class: 'row' }, count), grid)));

  let timer, seq = 0;
  async function load() {
    const params = new URLSearchParams();
    const vals = {};
    for (const el of f.elements) {
      if (!el.name) continue;
      const v = el.type === 'checkbox' ? (el.checked ? '1' : '') : el.value.trim();
      if (v) { params.set(el.name, v); vals[el.name] = v; }
    }
    try { sessionStorage.setItem('ws_filters', JSON.stringify(vals)); } catch { /* ignore */ }
    const my = ++seq;
    const r = await api('/properties?' + params);
    if (my !== seq) return;
    count.textContent = `${r.properties.length} propert${r.properties.length === 1 ? 'y' : 'ies'}`;
    grid.replaceChildren(...(r.properties.length ? r.properties.map(card)
      : [h('div', { class: 'card empty', style: { gridColumn: '1/-1' } }, h('h3', null, 'No matches'), h('p', null, 'Try widening your filters.'))]));
  }
  f.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  await load();
}

// ---------------- Property detail ----------------
export async function detail(root, { params, setTitle }) {
  const { property: p } = await api('/properties/' + Number(params[0]));
  setTitle(p.title);
  let qty = Math.min(10, Math.max(1, p.availableShares));

  const hero = h('div', { class: 'detail-hero', style: { backgroundImage: propImage(p) } },
    h('div', { class: 'over' }, h('div', { class: 'small' }, `${p.type} · ${p.area}, ${p.cityName}`), h('h2', null, p.title)));
  const thumbs = p.images.length > 1 ? h('div', { class: 'thumbs' }, p.images.map((src, i) => h('img', { src, alt: `Photo ${i + 1}`, class: i ? '' : 'on',
    onclick: e => { hero.style.backgroundImage = propImage(p, i); thumbs.querySelectorAll('img').forEach(x => x.classList.toggle('on', x === e.target)); } }))) : null;

  const fact = (l, v) => h('div', { class: 'fact' }, h('span', null, l), h('strong', null, v));

  // ---- Projected value chart with scenarios ----
  const valCv = h('canvas');
  const years = Array.from({ length: 11 }, (_, i) => i);
  const scen = d => years.map(y => Math.round(p.value * Math.pow(1 + (p.appreciation + d) / 100, y)));

  // ---- Rent chart: what YOUR shares earn ----
  const rentCv = h('canvas');
  let rentMode = 'monthly';
  const rentSeg = h('div', { class: 'seg' }, ['monthly', 'yearly'].map(m => h('button', { type: 'button', class: m === rentMode ? 'on' : '',
    onclick: e => { rentMode = m; rentSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target)); drawRent(); } }, m === 'monthly' ? 'Next 12 months' : '10 years')));

  const qtyIn = h('input', { class: 'input num', type: 'number', min: '1', max: String(p.availableShares), value: String(qty), 'aria-label': 'Number of shares' });
  const sums = h('div');
  const buyBtn = h('button', { class: 'btn btn-accent btn-block btn-lg', type: 'button' }, 'Buy shares');
  const ownBox = h('div');

  function calc() {
    const amount = p.sharePrice * qty; const fee = Math.round(amount * FEE);
    const own = qty / p.totalShares; const monthly = Math.floor(p.monthlyRent * (1 - MGMT) * own);
    return { amount, fee, total: amount + fee, own, monthly };
  }
  let rentChart, valChart;
  function drawRent() {
    const c = calc();
    const labels = rentMode === 'monthly'
      ? Array.from({ length: 12 }, (_, i) => new Date(new Date().getFullYear(), new Date().getMonth() + i + 1, 1).toLocaleDateString('en-PK', { month: 'short' }))
      : years.slice(1).map(y => `Y${y}`);
    const data = rentMode === 'monthly' ? labels.map(() => c.monthly)
      : years.slice(1).map(y => Math.round(c.monthly * 12 * Math.pow(1.05, y - 1))); // rent assumed to rise 5%/yr
    if (rentChart) rentChart.destroy();
    rentChart = chart(rentCv, { type: 'bar', data: { labels, datasets: [{ label: `Rent for ${fmtNum(qty)} shares`, data,
      backgroundColor: COLORS.royal, hoverBackgroundColor: COLORS.navy, borderRadius: 6 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => fmtPKR(x.raw) } } },
        scales: { y: { ticks: { callback: v => fmtPKR(v, { compact: true }) } }, x: { grid: { display: false } } } } });
  }
  function update() {
    qty = Math.max(1, Math.min(p.availableShares || 1, Math.floor(Number(qtyIn.value) || 1)));
    const c = calc();
    const row = (l, v, cls = '') => h('div', { class: 'sum-row ' + cls }, h('span', null, l), h('strong', null, v));
    sums.replaceChildren(
      row('Price per share', fmtPKR(p.sharePrice)),
      row(`${fmtNum(qty)} share${qty > 1 ? 's' : ''}`, fmtPKR(c.amount)),
      row(`Platform fee (${FEE * 100}%)`, fmtPKR(c.fee)),
      row('Ownership', (c.own * 100).toFixed(4) + '%'),
      row('Est. monthly rent to you', fmtPKR(c.monthly)),
      row('Total to pay', fmtPKR(c.total), 'total'));
    buyBtn.disabled = !p.availableShares;
    buyBtn.textContent = p.availableShares ? `Buy ${fmtNum(qty)} share${qty > 1 ? 's' : ''}` : 'Fully funded';
    drawRent();
  }
  qtyIn.addEventListener('input', update);
  qtyIn.addEventListener('blur', () => { qtyIn.value = String(qty); });
  const step = d => { qtyIn.value = String(Math.max(1, qty + d)); update(); };

  if (p.myShares) ownBox.append(h('div', { class: 'alert alert-ok', style: { margin: 0 } }, `You own ${fmtNum(p.myShares)} shares of this property.`));

  buyBtn.addEventListener('click', () => checkout(p, qty, calc(), async () => {
    const fresh = (await api('/properties/' + p.id)).property;
    Object.assign(p, fresh);
    qtyIn.max = String(p.availableShares);
    ownBox.replaceChildren(h('div', { class: 'alert alert-ok', style: { margin: 0 } }, `You own ${fmtNum(p.myShares)} shares of this property.`));
    availEl.textContent = fmtNum(p.availableShares);
    update();
  }));

  const availEl = h('strong', null, fmtNum(p.availableShares));
  root.append(
    h('div', null, h('a', { href: '#/marketplace', class: 'small back-link' }, ion('arrow-back', 16), 'Back to marketplace')),
    h('div', { class: 'grid g-2-1' },
      h('div', { class: 'stack' },
        h('div', null, hero, thumbs),
        h('div', { class: 'facts' },
          fact('Property value', fmtPKR(p.value, { compact: true })), fact('Share price', fmtPKR(p.sharePrice)),
          fact('Monthly rent', fmtPKR(p.monthlyRent, { compact: true })), fact('Net yield', p.netYield + '%'),
          fact('Expected growth', p.appreciation + '% / yr'), fact('Size', fmtNum(p.sizeSqft) + ' sq ft'),
          fact('Bedrooms', p.beds || '—'), h('div', { class: 'fact' }, h('span', null, 'Shares left'), availEl)),
        h('div', { class: 'card' }, h('h3', null, 'About this property'), h('p', { style: { whiteSpace: 'pre-wrap', margin: 0 } }, p.description),
          h('p', { class: 'small muted', style: { margin: '10px 0 0' } }, `${p.investors} investor${p.investors === 1 ? '' : 's'} · ${p.fundedPct}% funded`)),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Projected property value'),
          h('span', { class: 'small muted' }, `Expected ${p.appreciation}%/yr, ±3% scenarios`)), h('div', { class: 'chart-box' }, valCv)),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Your rental income'), rentSeg), h('div', { class: 'chart-box sm' }, rentCv),
          h('p', { class: 'small muted', style: { margin: '10px 0 0' } }, `After ${MGMT * 100}% management fee. 10-year view assumes rent rises 5% per year. Change the share count to update.`))),
      h('div', null, h('div', { class: 'card buy-box stack' },
        h('h3', { style: { margin: 0 } }, 'Invest in this property'),
        ownBox,
        h('div', { class: 'qty' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => step(-1), 'aria-label': 'Fewer' }, ion('remove', 20)), qtyIn,
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => step(1), 'aria-label': 'More' }, '+')),
        h('div', { class: 'row' }, [1, 10, 50, 100].map(n => h('button', { class: 'chip', type: 'button', onclick: () => { qtyIn.value = String(n); update(); } }, String(n)))),
        sums, buyBtn,
        h('p', { class: 'small muted', style: { margin: 0 } }, 'Payments are protected against double charges. You can only be billed once per checkout.')))));

  valChart = chart(valCv, { type: 'line', data: { labels: years.map(y => y ? `Y${y}` : 'Now'), datasets: [
    { label: 'Optimistic', data: scen(3), borderColor: COLORS.limeLine, borderDash: [5, 4], pointRadius: 0, tension: .3 },
    { label: 'Expected', data: scen(0), borderColor: COLORS.royal, backgroundColor: COLORS.royalSoft, fill: true, borderWidth: 3, tension: .3 },
    { label: 'Conservative', data: scen(-3), borderColor: COLORS.navy, borderDash: [5, 4], pointRadius: 0, tension: .3 }] },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtPKR(c.raw, { compact: true })}` } } },
      scales: { y: { ticks: { callback: v => fmtPKR(v, { compact: true }) } } } } });
  void valChart;
  update();
}

// ---------------- Checkout ----------------
function checkout(p, qty, c, onPaid) {
  // One idempotency key per checkout session: retries, double-clicks and refresh can never charge twice.
  const key = crypto.randomUUID();
  let method = 'card';
  let busy = false;
  const err = h('div', { class: 'hidden' });
  const fields = h('div', { class: 'stack', style: { gap: '12px' } });
  const methods = [['card', 'Debit / credit card'], ['jazzcash', 'JazzCash'], ['easypaisa', 'Easypaisa'], ['bank', 'Bank transfer']];
  const mBox = h('div', { class: 'pay-methods' }, methods.map(([v, l]) => h('button', { type: 'button', class: 'pay-m' + (v === method ? ' on' : ''),
    onclick: e => { method = v; mBox.querySelectorAll('.pay-m').forEach(b => b.classList.toggle('on', b === e.currentTarget)); drawFields(); } }, l)));

  function drawFields() {
    err.className = 'hidden';
    if (method === 'card') fields.replaceChildren(
      h('label', { class: 'field' }, 'Card number', h('input', { class: 'input num', name: 'cardNumber', inputmode: 'numeric', autocomplete: 'off', maxlength: '19', placeholder: '4242 4242 4242 4242' })),
      h('div', { class: 'form-grid' },
        h('label', { class: 'field' }, 'Expiry', h('input', { class: 'input', name: 'cardExpiry', placeholder: 'MM/YY', maxlength: '5', autocomplete: 'off' })),
        h('label', { class: 'field' }, 'CVC', h('input', { class: 'input', name: 'cardCvc', inputmode: 'numeric', maxlength: '4', autocomplete: 'off' }))),
      h('div', { class: 'test-note' }, 'Test mode: use 4242 4242 4242 4242 with any future expiry. 4000 0000 0000 0002 simulates a decline. No real money moves.'));
    else if (method === 'bank') fields.replaceChildren(h('div', { class: 'test-note' }, 'Test mode: bank transfers are confirmed instantly in this demo. In production this would show WeSplit’s escrow account and confirm on receipt.'));
    else fields.replaceChildren(
      h('label', { class: 'field' }, `${method === 'jazzcash' ? 'JazzCash' : 'Easypaisa'} mobile number`, h('input', { class: 'input num', name: 'mobile', inputmode: 'numeric', placeholder: '03XXXXXXXXX', maxlength: '11' })),
      h('div', { class: 'test-note' }, 'Test mode: any valid-looking 03XXXXXXXXX number is approved. In production you would confirm in your wallet app.'));
  }
  drawFields();

  const payBtn = h('button', { class: 'btn btn-accent btn-block btn-lg', type: 'button' }, `Pay ${fmtPKR(c.total)}`);
  const body = h('div', { class: 'stack', style: { gap: '14px' } },
    h('div', { class: 'sum-row' }, h('span', null, p.title), h('strong', null, `${fmtNum(qty)} shares`)),
    h('div', { class: 'sum-row total', style: { marginTop: 0 } }, h('span', null, 'Total'), h('strong', null, fmtPKR(c.total))),
    err, mBox, fields, payBtn);
  const m = modal('Secure checkout', body, { onClose: () => { if (busy) toast('Payment is still processing — check your dashboard shortly.'); } });

  async function pay(confirmDuplicate = false) {
    if (busy) return; // guard double-clicks
    busy = true; payBtn.disabled = true; payBtn.textContent = 'Processing…';
    const extra = {}; fields.querySelectorAll('input').forEach(i => extra[i.name] = i.value.trim());
    try {
      const r = await api('/payments', { method: 'POST', body: { propertyId: p.id, shares: qty, method, idempotencyKey: key, expectedTotal: c.total, confirmDuplicate, ...extra } });
      busy = false;
      body.replaceChildren(h('div', { class: 'success-ic' }, ion('checkmark', 30)),
        h('h3', { style: { textAlign: 'center', margin: 0 } }, 'Payment successful'),
        h('p', { class: 'muted', style: { textAlign: 'center', margin: 0 } }, `You now own ${fmtNum(r.order.shares)} more shares of ${r.order.propertyTitle}.`),
        h('div', null, h('div', { class: 'sum-row' }, h('span', null, 'Reference'), h('strong', null, r.order.paymentRef)),
          h('div', { class: 'sum-row' }, h('span', null, 'Paid with'), h('strong', null, r.order.methodDetail)),
          h('div', { class: 'sum-row total' }, h('span', null, 'Amount'), h('strong', null, fmtPKR(r.order.total)))),
        h('div', { class: 'row' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => m.close() }, 'Close'), h('span', { class: 'spacer' }),
          h('a', { class: 'btn btn-primary', href: '#/dashboard' }, 'View portfolio')));
      toast('Payment received — shares added to your portfolio');
      onPaid();
    } catch (e) {
      busy = false;
      if (e.data?.duplicate) {
        err.className = 'alert alert-info';
        err.replaceChildren(e.message + ' ', h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => pay(true) }, 'Yes, buy again'));
      } else {
        err.className = 'alert alert-error'; err.textContent = e.message;
      }
      // a declined/failed attempt consumed this key on the server; a fresh checkout is needed for a retry
      if (e.status === 402 || e.data?.order) { payBtn.textContent = 'Start a new checkout'; payBtn.disabled = false; payBtn.onclick = () => { m.close(); checkout(p, qty, c, onPaid); }; return; }
      payBtn.disabled = false; payBtn.textContent = `Pay ${fmtPKR(c.total)}`;
    }
  }
  payBtn.onclick = () => pay(false);
}
