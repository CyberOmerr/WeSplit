// Small fetch wrapper: sends the CSRF token on every write, encrypts through the post-quantum
// channel and normalises errors.
import * as PQ from './pq.js';

function csrf() {
  const m = document.cookie.match(/(?:^|;\s*)ws_csrf=([a-f0-9]+)/);
  return m ? m[1] : '';
}

export async function ensureCsrf() {
  if (!csrf()) await fetch('/api/auth/csrf', { credentials: 'same-origin' });
}

const csrfNow = async () => { await ensureCsrf(); return csrf(); };

/**
 * Call the API. Every call goes through the post-quantum channel (pq.js): request bodies are sealed
 * with keys agreed via ML-KEM-768 + X25519 before they leave the browser, and replies come back sealed.
 */
export async function api(path, opts = {}, retried = false) {
  const { method = 'GET', body, form } = opts;
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrfNow();
  let ch;
  try { ch = await PQ.ready(csrfNow); }
  catch { throw Object.assign(new Error('Could not open a secure connection. Please refresh the page.'), { status: 0 }); }
  headers['X-PQ-Session'] = ch.sid;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(PQ.seal(ch, method, path, body)); }
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw Object.assign(new Error('Network error — check your connection'), { status: 0 });
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.headers.get('X-PQ') === '1' && typeof data.pq === 'string') {
    try { data = PQ.open(ch, method, path, data.pq); }
    catch { throw Object.assign(new Error('Secure reply could not be verified. Please refresh the page.'), { status: 0 }); }
  }
  // Server restarted or the channel timed out: agree new keys once and repeat the call
  if (res.status === 428 && data.pqRetry && !retried) { await PQ.ready(csrfNow, { fresh: true }); return api(path, opts, true); }
  if (res.status === 401 && !path.startsWith('/auth/')) { location.href = '/auth?next=' + encodeURIComponent('/app' + location.hash); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
  return data;
}

/** Safe DOM builder — text is always inserted as text, never parsed as HTML. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'href' || k === 'src') { if (/^(\/|#|https:\/\/)/.test(String(v))) el.setAttribute(k, v); }
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const fmtPKR = (n, { compact = false } = {}) => {
  if (compact) {
    const a = Math.abs(n);
    if (a >= 1e9) return 'PKR ' + (n / 1e9).toFixed(2).replace(/\.00$/, '') + ' Arab';
    if (a >= 1e7) return 'PKR ' + (n / 1e7).toFixed(2).replace(/\.00$/, '') + ' Cr';
    if (a >= 1e5) return 'PKR ' + (n / 1e5).toFixed(2).replace(/\.00$/, '') + ' Lakh';
  }
  return 'PKR ' + Math.round(n).toLocaleString('en-PK');
};
export const fmtNum = n => Number(n).toLocaleString('en-PK');
export const fmtDate = s => new Date(s.includes('T') || s.includes('Z') ? s : s.replace(' ', 'T') + 'Z').toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' });

export function formData(form) {
  const o = {};
  for (const [k, v] of new FormData(form).entries()) if (typeof v === 'string') o[k] = v.trim();
  return o;
}

export function showAlert(el, msg, kind = 'error') {
  el.className = `alert alert-${kind}`;
  el.textContent = msg;
  el.classList.remove('hidden');
}
