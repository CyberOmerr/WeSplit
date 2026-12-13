import { api, h, formData, showAlert } from './api.js';
import { modeToggle, cssVar } from './theme.js';

const nav = document.querySelector('.nav');
document.getElementById('mode-slot')?.replaceWith(modeToggle());

// ---- Desktop-only start-up intro with a looping video background ----
// Phones and tablets skip it entirely (no 10 MB download). If the video can't play, the Light Tunnel stands in.
const INTRO_VIDEO = '/assets/video/intro.mp4';
function playIntroVideo() {
  const v = intro.querySelector('.intro-video');
  if (!v || !v.canPlayType('video/mp4')) return Promise.resolve(null);
  return new Promise(resolve => {
    const done = ok => { clearTimeout(t); resolve(ok ? v : null); };
    const t = setTimeout(() => done(false), 4000);
    v.addEventListener('playing', () => { intro.classList.add('has-video'); done(true); }, { once: true });
    v.addEventListener('error', () => done(false), { once: true });
    v.src = INTRO_VIDEO;
    v.play().catch(() => done(false));
  });
}
const intro = document.getElementById('intro');
const desktop = matchMedia('(min-width: 1024px) and (hover: hover) and (pointer: fine)');
let introOn = false;
async function startIntro() {
  if (!intro || introOn || !desktop.matches || document.documentElement.dataset.motion === 'reduce') return;
  intro.hidden = false;
  document.body.classList.add('has-intro');
  const video = await playIntroVideo();
  if (video) {
    introOn = true;
    // Pause the loop when the intro is scrolled away, so it costs nothing while you read the page
    new IntersectionObserver(([e]) => { e.isIntersecting ? video.play().catch(() => {}) : video.pause(); }).observe(intro);
    desktop.addEventListener('change', e => { if (!e.matches) { video.pause(); intro.hidden = true; document.body.classList.remove('has-intro'); introOn = false; onScroll(); } });
    return;
  }
  intro.querySelector('.intro-video')?.remove();
  if (!document.createElement('canvas').getContext('webgl2')) { intro.hidden = true; document.body.classList.remove('has-intro'); return; }
  const { mountLightTunnel } = await import('./fx/light-tunnel.js');
  const colors = () => ({ cable: cssVar('--fx-cable'), pulse: cssVar('--fx-pulse'), tunnel: cssVar('--fx-tunnel') });
  const fx = mountLightTunnel(intro, colors());
  if (!fx) { intro.hidden = true; document.body.classList.remove('has-intro'); return; }
  introOn = true;
  window.addEventListener('themechange', () => fx.setColors(colors()));
  desktop.addEventListener('change', e => { if (!e.matches) { fx.destroy(); intro.hidden = true; document.body.classList.remove('has-intro'); introOn = false; onScroll(); } });
}

// Nav: transparent over the intro, then a subtle border once the page scrolls
const onScroll = () => {
  const overIntro = introOn && window.scrollY < intro.offsetHeight - 80;
  nav.classList.toggle('on-intro', overIntro);
  nav.classList.toggle('scrolled', !overIntro && window.scrollY > 8);
};
addEventListener('scroll', onScroll, { passive: true });
// Scroll animations measure the page after the intro has (or hasn't) taken its space
startIntro().finally(() => { onScroll(); startMotion(); });

// ---- Calculator: what an amount buys, and the rent it could earn at the target yield ----
const SHARE = 5000, YIELD_LO = 0.07, YIELD_HI = 0.11;
const fmt = n => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
const calc = document.getElementById('calc');
if (calc) {
  const input = document.getElementById('calc-amount');
  const sharesEl = document.getElementById('calc-shares');
  const rentEl = document.getElementById('calc-rent');
  const presets = [...calc.querySelectorAll('.slip-presets button')];
  const update = () => {
    const amount = Math.min(Number(input.value.replace(/\D/g, '')) || 0, 1e10);
    const shares = Math.floor(amount / SHARE);
    const invested = shares * SHARE;
    calc.classList.toggle('is-invalid', amount > 0 && shares === 0);
    sharesEl.textContent = shares ? fmt(shares) : 'Minimum PKR 5,000';
    rentEl.textContent = shares ? `PKR ${fmt(invested * YIELD_LO / 12)} – ${fmt(invested * YIELD_HI / 12)}` : 'PKR 0';
    presets.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.v) === amount)));
  };
  input.addEventListener('input', () => {
    // Keep the caret steady while regrouping digits (2,50,000 style)
    const digits = input.value.replace(/\D/g, '').slice(0, 10);
    const fromEnd = input.value.length - input.selectionStart;
    input.value = digits ? fmt(Number(digits)) : '';
    const pos = Math.max(0, input.value.length - fromEnd);
    input.setSelectionRange(pos, pos);
    update();
  });
  presets.forEach(b => b.addEventListener('click', () => { input.value = fmt(Number(b.dataset.v)); update(); }));
  calc.addEventListener('submit', e => e.preventDefault());
  update();
}

// ---- The Split: one building divides into equal shares, and some become yours ----
const split = document.getElementById('split');
const svg = document.getElementById('building');
const NS = 'http://www.w3.org/2000/svg';
const COLS = 8, ROWS = 10, X0 = 60, Y0 = 92, W = 35, H = 42;
const MINE = new Set([3 * COLS + 5, 3 * COLS + 6, 4 * COLS + 6]);
const cellsG = document.getElementById('cells');
const cells = [], mine = [];
if (cellsG) {
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', X0 + c * W + 2); rect.setAttribute('y', Y0 + r * H + 2);
    rect.setAttribute('width', W - 4); rect.setAttribute('height', H - 4); rect.setAttribute('rx', 2);
    if (MINE.has(r * COLS + c)) { rect.classList.add('mine'); mine.push(rect); }
    cells.push(rect); cellsG.append(rect);
  }
  // The label points at the top-right of the owned block
  document.getElementById('tag').setAttribute('transform', `translate(${X0 + 7 * W - 4} ${Y0 + 3 * H + 4})`);
}

const steps = split ? [...split.querySelectorAll('.split-steps li')] : [];
const setStep = i => steps.forEach((li, n) => li.classList.toggle('is-on', n === i));

function buildSplit(gsap) {
  const lines = [...svg.querySelectorAll('.b-lines path')];
  lines.forEach(p => { const len = p.getTotalLength(); p.style.strokeDasharray = len; p.style.strokeDashoffset = len; });
  const others = cells.filter(c => !mine.includes(c));
  gsap.set(cells, { strokeOpacity: 0, fillOpacity: 0, transformOrigin: '50% 50%' });
  gsap.set('#tag', { opacity: 0 });
  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
  tl.to(lines, { strokeDashoffset: 0, duration: 1.4, stagger: 0.06, ease: 'power2.inOut' })
    .addLabel('divide', '+=0.25')
    .to(cells, { strokeOpacity: 0.6, duration: 0.5, stagger: { each: 0.008, grid: [ROWS, COLS], from: 'center' } }, 'divide')
    .to(cells, { scale: 0.86, duration: 0.7, stagger: { each: 0.006, grid: [ROWS, COLS], from: 'center' } }, 'divide+=0.2')
    .to(lines, { strokeOpacity: 0.3, duration: 0.6 }, 'divide+=0.2')
    .addLabel('yours', '+=0.35')
    .to(others, { strokeOpacity: 0.32, duration: 0.5 }, 'yours')
    .to(mine, { fillOpacity: 0.92, strokeOpacity: 1, scale: 1, x: 6, y: -6, duration: 0.8, stagger: 0.08 }, 'yours')
    .to('#tag', { opacity: 1, duration: 0.5 }, 'yours+=0.5')
    .to({}, { duration: 0.4 });
  const at = { divide: tl.labels.divide / tl.duration(), yours: tl.labels.yours / tl.duration() };
  tl.eventCallback('onUpdate', () => { const p = tl.progress(); setStep(p < at.divide ? 0 : p < at.yours ? 1 : 2); });
  return tl;
}

function startMotion() {
  const { gsap, ScrollTrigger, Lenis } = window;
  if (!gsap || !ScrollTrigger || !split || !cells.length) return;
  gsap.registerPlugin(ScrollTrigger);
  const mm = gsap.matchMedia();
  mm.add({
    desktop: '(min-width: 1024px) and (hover: hover) and (pointer: fine)',
    all: true, // always run: phones and tablets get their own branch below
  }, ctx => {
    const { desktop } = ctx.conditions;
    // The site's own Motion setting (theme-init.js), not the device's "reduce motion" setting
    const reduce = document.documentElement.dataset.motion === 'reduce';
    if (reduce) { split.classList.remove('is-live'); setStep(2); return; }
    split.classList.add('is-live');
    setStep(0);
    const tl = buildSplit(gsap);
    let lenis;
    if (desktop) {
      // Smooth scrolling on desktop only; the building section pins while it divides
      lenis = Lenis ? new Lenis({ anchors: true }) : null;
      if (lenis) {
        lenis.on('scroll', ScrollTrigger.update);
        const raf = t => lenis.raf(t * 1000);
        gsap.ticker.add(raf); gsap.ticker.lagSmoothing(0);
        ctx.add(() => () => { gsap.ticker.remove(raf); lenis.destroy(); });
      }
      ScrollTrigger.create({ trigger: split, start: 'top top', end: '+=180%', pin: '.split-pin', scrub: 0.6, animation: tl });
    } else {
      // Phones and tablets: no pinning, the drawing plays once as it comes into view
      tl.pause();
      ScrollTrigger.create({ trigger: svg, start: 'top 75%', once: true, onEnter: () => tl.play() });
    }
    return () => { split.classList.remove('is-live'); svg.querySelectorAll('.b-lines path').forEach(p => p.removeAttribute('style')); };
  });
}

// Signed-in visitors get a direct way back to their dashboard (the page only asks whether, not who)
api('/auth/status').then(({ signedIn }) => {
  if (!signedIn) return;
  document.getElementById('nav-cta').replaceChildren(h('a', { class: 'btn btn-primary btn-sm', href: '/app' }, 'Open dashboard'));
  const dash = () => [h('a', { class: 'btn btn-accent btn-lg', href: '/app' }, 'Go to your dashboard'), h('a', { class: 'btn btn-ghost btn-lg', href: '/app#/marketplace' }, 'Browse properties')];
  document.getElementById('hero-cta')?.replaceChildren(...dash());
  const cc = document.getElementById('calc-cta');
  if (cc) { cc.href = '/app#/marketplace'; cc.textContent = 'Browse properties'; }
  const ic = document.getElementById('intro-cta');
  if (ic) { const [a, b] = dash(); b.className = 'btn btn-glass btn-lg'; ic.replaceChildren(a, b); }
}).catch(() => {});

// The film pauses when scrolled out of view, so it never plays unseen
const film = document.getElementById('film-video');
if (film) new IntersectionObserver(([e]) => { if (!e.isIntersecting && !film.paused) film.pause(); }, { threshold: 0.25 }).observe(film);

const form = document.getElementById('contact-form');
if (form) {
  const alertEl = document.getElementById('contact-alert');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await api('/contact', { method: 'POST', body: formData(form) });
      showAlert(alertEl, r.message, 'ok');
      form.reset();
    } catch (err) {
      showAlert(alertEl, err.message);
    } finally { btn.disabled = false; }
  });
}
