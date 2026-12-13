import { api, h, formData } from '../api.js';
import { state, toast, confirmBox } from '../app.js';

export async function render(root) {
  // ---- Contact form ----
  const cErr = h('div', { class: 'hidden' });
  const contact = h('form', { class: 'card stack', novalidate: true },
    h('div', null, h('h3', { style: { margin: 0 } }, 'Send us a message'), h('p', { class: 'small muted', style: { margin: '4px 0 0' } }, 'We reply within one business day. We will never ask for your password, PIN or OTP.')),
    cErr,
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, 'Name', h('input', { class: 'input', name: 'name', value: state.user.name, required: true, maxlength: '80' })),
      h('label', { class: 'field' }, 'Email', h('input', { class: 'input', name: 'email', type: 'email', value: state.user.email, required: true })),
      h('label', { class: 'field full' }, 'Subject', h('select', { class: 'input', name: 'subject' },
        ['General question', 'Question about a listing', 'Payments & billing', 'List my property', 'Technical issue', 'Report suspicious message'].map(s => h('option', null, s)))),
      h('label', { class: 'field full' }, 'Message', h('textarea', { class: 'input', name: 'message', required: true, maxlength: '3000' })),
      h('label', { class: 'hp', 'aria-hidden': 'true' }, 'Website', h('input', { name: 'website', tabindex: '-1', autocomplete: 'off' }))),
    h('div', null, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send message')));
  contact.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = contact.querySelector('button[type=submit]'); btn.disabled = true;
    try { const r = await api('/contact', { method: 'POST', body: formData(contact) }); cErr.className = 'alert alert-ok'; cErr.textContent = r.message; contact.message.value = ''; }
    catch (x) { cErr.className = 'alert alert-error'; cErr.textContent = x.message; }
    finally { btn.disabled = false; }
  });

  // ---- Meeting scheduler ----
  const today = new Date();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const first = new Date(today); if (first.getDay() === 0) first.setDate(first.getDate() + 1);
  const max = new Date(today.getTime() + 59 * 86400000);
  const dateIn = h('input', { class: 'input', type: 'date', min: iso(today), max: iso(max), value: iso(first) });
  const slotsBox = h('div', { class: 'slots' });
  const slotNote = h('div', { class: 'small muted' });
  const mErr = h('div', { class: 'hidden' });
  let slot = null;
  async function loadSlots() {
    slot = null;
    slotsBox.replaceChildren(h('span', { class: 'muted small' }, 'Loading…'));
    try {
      const r = await api('/meetings/slots?date=' + encodeURIComponent(dateIn.value));
      slotNote.textContent = r.note || `Times in ${r.timezone}`;
      slotsBox.replaceChildren(...r.slots.map(s => h('button', { type: 'button', class: 'slot', disabled: !s.available,
        onclick: e => { slot = s.slot; slotsBox.querySelectorAll('.slot').forEach(b => b.classList.toggle('on', b === e.target)); } }, s.time)));
      if (!r.slots.some(s => s.available)) slotsBox.append(h('span', { class: 'small muted', style: { gridColumn: '1/-1' } }, 'No free slots this day — try another date.'));
    } catch (x) { slotsBox.replaceChildren(h('span', { class: 'small neg' }, x.message)); }
  }
  dateIn.addEventListener('change', loadSlots);

  const meet = h('form', { class: 'card stack', novalidate: true },
    h('div', null, h('h3', { style: { margin: 0 } }, 'Schedule a meeting with our team'), h('p', { class: 'small muted', style: { margin: '4px 0 0' } }, '30-minute session with an investment advisor. Monday–Saturday.')),
    mErr,
    h('label', { class: 'field' }, 'Date', dateIn),
    h('div', { class: 'field' }, h('span', null, 'Time'), slotsBox, slotNote),
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, 'Topic', h('select', { class: 'input', name: 'topic' }, ['Getting started', 'Portfolio review', 'Listing my property', 'Payments', 'Other'].map(s => h('option', null, s)))),
      h('label', { class: 'field' }, 'Meeting type', h('select', { class: 'input', name: 'mode' }, [['video', 'Video call'], ['phone', 'Phone call'], ['office', 'In our office']].map(([v, l]) => h('option', { value: v }, l)))),
      h('label', { class: 'field full' }, 'Notes (optional)', h('textarea', { class: 'input', name: 'notes', maxlength: '1000', style: { minHeight: '70px' } }))),
    h('div', null, h('button', { class: 'btn btn-accent', type: 'submit' }, 'Book meeting')));
  meet.addEventListener('submit', async e => {
    e.preventDefault();
    if (!slot) { mErr.className = 'alert alert-error'; mErr.textContent = 'Please choose a time slot.'; return; }
    const btn = meet.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      await api('/meetings', { method: 'POST', body: { ...formData(meet), slot } });
      mErr.className = 'alert alert-ok'; mErr.textContent = `Booked for ${slot.replace('T', ' at ')} PKT. We’ll confirm by email.`;
      toast('Meeting booked'); meet.notes.value = ''; loadSlots(); loadMine();
    } catch (x) { mErr.className = 'alert alert-error'; mErr.textContent = x.message; if (x.status === 409) loadSlots(); }
    finally { btn.disabled = false; }
  });

  const mine = h('div', { class: 'card' });
  async function loadMine() {
    const { meetings } = await api('/meetings/mine');
    const badge = s => h('span', { class: 'badge ' + ({ scheduled: 'badge-ok', cancelled: 'badge-danger' }[s] || '') }, s);
    mine.replaceChildren(h('div', { class: 'card-h' }, h('h3', null, 'Your meetings')),
      meetings.length ? h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, h('th', null, 'When (PKT)'), h('th', null, 'Topic'), h('th', null, 'Type'), h('th', null, 'Status'), h('th', null, ''))),
        h('tbody', null, meetings.map(m => h('tr', null, h('td', null, m.slot.replace('T', ' ')), h('td', null, m.topic), h('td', null, m.mode), h('td', null, badge(m.status)),
          h('td', { class: 'r' }, m.status === 'scheduled' ? h('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
            if (!await confirmBox('Cancel this meeting?', { ok: 'Cancel meeting', danger: true })) return;
            try { await api(`/meetings/${m.id}/cancel`, { method: 'POST' }); toast('Meeting cancelled'); loadMine(); loadSlots(); } catch (x) { toast(x.message, 'err'); }
          } }, 'Cancel') : null)))))) : h('p', { class: 'muted' }, 'No meetings booked yet.'));
  }

  root.append(h('div', { class: 'grid g2' }, meet, contact), mine);
  loadSlots(); loadMine();
}
