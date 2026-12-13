import { ionMarkup } from './icons.js';
// Theme preferences: palette (estate | classic) and mode (light | dark | system).
const root = document.documentElement;
const mq = matchMedia('(prefers-color-scheme: dark)');

export const THEMES = [
  { id: 'estate', name: 'Estate', swatches: ['#112250', '#3B507D', '#BEB7A7', '#E7E2CE', '#F5F4F0'] },
  { id: 'classic', name: 'Classic', swatches: ['#0B0F14', '#0B1A5C', '#2F5BFF', '#D4F53C', '#FFFFFF'] },
];
export const MODES = ['light', 'dark', 'system'];

export function getPrefs() {
  return { theme: root.dataset.theme || 'estate', mode: root.dataset.modePref || 'system' };
}

function apply({ theme, mode }) {
  const dark = mode === 'dark' || (mode === 'system' && mq.matches);
  root.dataset.theme = theme;
  root.dataset.modePref = mode;
  root.dataset.mode = dark ? 'dark' : 'light';
  window.dispatchEvent(new CustomEvent('themechange', { detail: { theme, mode, dark } }));
}

export function setPrefs(p) {
  const next = { ...getPrefs(), ...p };
  if (!THEMES.some(t => t.id === next.theme)) next.theme = 'estate';
  if (!MODES.includes(next.mode)) next.mode = 'system';
  try { localStorage.setItem('ws_theme', next.theme); localStorage.setItem('ws_mode', next.mode); } catch { /* ignore */ }
  apply(next);
  return next;
}

/** Read a CSS custom property from the active theme. */
export const cssVar = name => getComputedStyle(root).getPropertyValue(name).trim();

mq.addEventListener('change', () => { if (getPrefs().mode === 'system') apply(getPrefs()); });

/** Small light/dark toggle button for public pages. */
export function modeToggle() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mode-toggle';
  const label = () => { const dark = root.dataset.mode === 'dark'; b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode'); b.title = b.getAttribute('aria-label'); };
  const svg = ionMarkup('moon', 18).replace('class="ion"', 'class="ion moon"') + ionMarkup('sunny', 18).replace('class="ion"', 'class="ion sun"');
  b.innerHTML = svg; // static markup, no user data
  b.addEventListener('click', () => { setPrefs({ mode: root.dataset.mode === 'dark' ? 'light' : 'dark' }); label(); });
  window.addEventListener('themechange', label);
  label();
  return b;
}
