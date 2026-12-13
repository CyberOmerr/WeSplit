import { api, h, fmtPKR, fmtDate } from '../api.js';
import { toast } from '../app.js';

const TYPES = ['Residential', 'Apartment', 'Commercial', 'Holiday Home', 'Plot'];

export async function render(root) {
  const [{ cities }, mine] = await Promise.all([api('/areas'), api('/my/properties')]);
  const alertEl = h('div', { class: 'hidden' });
  const previews = h('div', { class: 'previews' });
  const fileIn = h('input', { type: 'file', name: 'images', accept: 'image/jpeg,image/png,image/webp', multiple: true });
  const areaSel = h('select', { class: 'input', name: 'area', required: true });
  const citySel = h('select', { class: 'input', name: 'city', required: true }, cities.map(c => h('option', { value: c.id }, c.name)));
  const fillAreas = () => { const c = cities.find(x => x.id === citySel.value); areaSel.replaceChildren(...c.areas.map(a => h('option', { value: a.name }, a.name)), h('option', { value: 'Other' }, 'Other')); };
  citySel.addEventListener('change', fillAreas); fillAreas();

  const preview = h('div', { class: 'small muted' });
  const form = h('form', { class: 'card stack', novalidate: true },
    h('div', null, h('h3', { style: { margin: 0 } }, 'Submit your property for fractional funding'),
      h('p', { class: 'muted small', style: { margin: '4px 0 0' } }, 'Our team verifies ownership documents and valuation before the listing goes live. You keep a say in how your property is managed.')),
    alertEl,
    h('div', { class: 'form-grid' },
      h('label', { class: 'field full' }, 'Listing title', h('input', { class: 'input', name: 'title', required: true, maxlength: '100', placeholder: 'e.g. Johar Town 10 Marla Family House' })),
      h('label', { class: 'field' }, 'City', citySel),
      h('label', { class: 'field' }, 'Area', areaSel),
      h('label', { class: 'field' }, 'Property type', h('select', { class: 'input', name: 'type' }, TYPES.map(t => h('option', { value: t }, t)))),
      h('label', { class: 'field' }, 'Size (sq ft)', h('input', { class: 'input', name: 'sizeSqft', type: 'number', min: '50', required: true })),
      h('label', { class: 'field' }, 'Bedrooms', h('input', { class: 'input', name: 'beds', type: 'number', min: '0', max: '50', value: '0' })),
      h('label', { class: 'field' }, 'Contact phone', h('input', { class: 'input', name: 'contactPhone', inputmode: 'numeric', placeholder: '03001234567', maxlength: '15', required: true })),
      h('label', { class: 'field' }, 'Asking valuation (PKR)', h('input', { class: 'input', name: 'value', type: 'number', min: '1000000', required: true })),
      h('label', { class: 'field' }, 'Current monthly rent (PKR)', h('input', { class: 'input', name: 'monthlyRent', type: 'number', min: '0', value: '0' })),
      h('label', { class: 'field' }, 'Number of shares', h('input', { class: 'input', name: 'totalShares', type: 'number', min: '10', value: '10000', required: true })),
      h('div', { class: 'field', style: { justifyContent: 'flex-end' } }, preview),
      h('label', { class: 'field full' }, 'Description', h('textarea', { class: 'input', name: 'description', required: true, maxlength: '2000', placeholder: 'Condition, tenants, lease terms, nearby amenities… (links are not allowed)' })),
      h('div', { class: 'field full' }, h('span', null, 'Photos (up to 4, JPG/PNG/WebP, max 3 MB each)'), h('div', { class: 'drop' }, fileIn), previews)),
    h('div', { class: 'row' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Submit for review')));

  const updPreview = () => {
    const v = Number(form.value.value), n = Number(form.totalShares.value), r = Number(form.monthlyRent.value);
    preview.textContent = v && n ? `≈ ${fmtPKR(Math.round(v / n))} per share · gross yield ${v ? ((r * 12 / v) * 100).toFixed(1) : 0}%` : '';
  };
  form.addEventListener('input', updPreview);

  fileIn.addEventListener('change', () => {
    previews.replaceChildren();
    const files = [...fileIn.files];
    if (files.length > 4) { toast('Up to 4 photos allowed', 'err'); fileIn.value = ''; return; }
    for (const f of files) {
      if (f.size > 3 * 1024 * 1024) { toast(`${f.name} is larger than 3 MB`, 'err'); fileIn.value = ''; previews.replaceChildren(); return; }
      const url = URL.createObjectURL(f);
      previews.append(h('img', { alt: '', src: '/' })); previews.lastChild.src = url; // blob: preview (local only)
    }
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const fd = new FormData(form);
      const r = await api('/properties', { method: 'POST', form: fd });
      toast(r.message);
      location.hash = '#/list-property'; // refresh
      render(root.replaceChildren() || root);
    } catch (err) {
      alertEl.className = 'alert alert-error'; alertEl.textContent = err.message; alertEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally { btn.disabled = false; }
  });

  const badge = s => h('span', { class: 'badge ' + ({ live: 'badge-ok', pending: 'badge-warn', rejected: 'badge-danger' }[s] || '') }, s === 'pending' ? 'In review' : s);
  root.append(h('div', { class: 'grid g-2-1' }, form,
    h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', null, 'Your submissions')),
      mine.properties.length ? h('div', { class: 'stack', style: { gap: '10px' } }, mine.properties.map(p => h('div', { style: { borderBottom: '1px solid var(--line)', paddingBottom: '10px' } },
        h('div', { class: 'row' }, h('strong', null, p.title), h('span', { class: 'spacer' }), badge(p.status)),
        h('div', { class: 'small muted' }, `${p.area}, ${p.cityName} · ${fmtPKR(p.value, { compact: true })} · ${fmtDate(p.createdAt)}`),
        p.adminNote ? h('div', { class: 'small', style: { marginTop: '4px' } }, 'Note from team: ', p.adminNote) : null,
        p.status === 'live' ? h('a', { class: 'small', href: `#/property/${p.id}` }, 'View listing →') : null)))
        : h('p', { class: 'muted' }, 'Nothing submitted yet.'))));
}
