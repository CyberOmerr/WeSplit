import { ion } from '../icons.js';
import { api, h, fmtPKR } from '../api.js';
import { onLeave, chart } from '../app.js';

// 3D map of Pakistan: the country is a raised slab with a price column on each city.
// Picking a city flies down into it, where each neighbourhood gets its own price column
// and real 3D buildings appear as you zoom in.
const TILES = 'https://tiles.openfreemap.org/styles/';
const PK_BOUNDS = [[60.9, 23.6], [77.8, 37.1]];
const SLAB = 60000;          // metres: how tall the Pakistan slab stands at country level
const FADE = [6.2, 7.4];     // zoom range where the country view hands over to the street map
const LAKH = 100000;

let libPromise;
function loadMapLib() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  return libPromise ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = '/vendor/maplibre/maplibre-gl.css';
    document.head.append(css);
    const s = document.createElement('script');
    s.src = '/vendor/maplibre/maplibre-gl-csp.js';
    s.onload = () => { window.maplibregl.setWorkerUrl('/vendor/maplibre/maplibre-gl-csp-worker.js'); resolve(window.maplibregl); };
    s.onerror = () => { libPromise = null; reject(new Error('Map library failed to load')); };
    document.head.append(s);
  });
}

// Theme colours come from CSS variables in any CSS colour format; the map needs plain rgb.
const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function rgb(varName, fallback = '#888') {
  const v = getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || fallback;
  probe.clearRect(0, 0, 1, 1); probe.fillStyle = fallback; probe.fillStyle = v; probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return `rgb(${r},${g},${b})`;
}

function circle(lng, lat, km, steps = 32) {
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    ring.push([lng + (km / (111.32 * Math.cos(lat * Math.PI / 180))) * Math.cos(t), lat + (km / 110.57) * Math.sin(t)]);
  }
  return [ring];
}
const fc = features => ({ type: 'FeatureCollection', features });

// A square footprint, sideKm wide, turned by rot degrees and shifted by (dx, dy) km.
function square(lng, lat, sideKm, rot = 0, dx = 0, dy = 0) {
  const kx = 111.32 * Math.cos(lat * Math.PI / 180), ky = 110.57, r = sideKm / Math.SQRT2, t0 = (rot + 45) * Math.PI / 180;
  const ring = [0, 1, 2, 3, 0].map(i => { const t = t0 + i * Math.PI / 2;
    return [lng + (dx + r * Math.cos(t)) / kx, lat + (dy + r * Math.sin(t)) / ky]; });
  return [ring];
}

// A stylised tower in the intro video's look: dark plinth, a shaft whose height and tone follow the price,
// glowing floor bands, a stepped crown and a thin spire, with two lower blocks beside it so it reads as a skyline.
// Every part is its own feature carrying 'part', 'base' and 'top' for one fill-extrusion layer to draw.
function towerParts(lng, lat, sideKm, height, base, rank, rot, props) {
  const out = [];
  const add = (part, side, b, t, dx = 0, dy = 0, r = rot) => out.push({ type: 'Feature',
    properties: { ...props, part, rank, base: base + b, top: base + t }, geometry: { type: 'Polygon', coordinates: square(lng, lat, side, r, dx, dy) } });
  const H = height, S = sideKm, rad = rot * Math.PI / 180;
  const off = (d, a) => [d * Math.cos(rad + a), d * Math.sin(rad + a)];
  add('plinth', S * 1.9, 0, H * 0.05);
  add('shaft', S, H * 0.05, H * 0.8);
  for (let y = 0.16; y < 0.79; y += 0.13) add('band', S * 1.07, H * y, H * (y + 0.018));
  add('setback', S * 0.74, H * 0.8, H * 0.92);
  add('band', S * 0.8, H * 0.8, H * 0.815);
  add('crown', S * 0.48, H * 0.92, H * 0.98);
  add('spire', S * 0.1, H * 0.98, H * 1.14);
  const [ax, ay] = off(S * 1.25, 0.9), [bx, by] = off(S * 1.15, -1.9);
  add('block', S * 0.62, 0, H * (0.28 + rank * 0.12), ax, ay, rot + 12);
  add('band', S * 0.66, H * (0.28 + rank * 0.12) - H * 0.015, H * (0.28 + rank * 0.12), ax, ay, rot + 12);
  add('block', S * 0.5, 0, H * 0.2, bx, by, rot - 8);
  return out;
}
const avg = c => Math.round(c.areas.reduce((s, a) => s + a.pricePerMarla, 0) / c.areas.length);
const lakh = v => fmtPKR(v, { compact: true });
const isDark = () => document.documentElement.getAttribute('data-mode') === 'dark';
const reducedMotion = () => document.documentElement.dataset.motion === 'reduce'; // site setting (theme-init.js), not the device's

export async function render(root) {
  const [{ cities }, pkShape, listings] = await Promise.all([
    api('/areas'),
    fetch('/assets/data/pakistan.geojson').then(r => r.json()),
    api('/properties').then(r => r.properties).catch(() => []),
  ]);

  const crumbs = h('div', { class: 'crumbs' });
  const panel = h('div', { class: 'stack' });
  const show = (...nodes) => { panel.replaceChildren(...nodes.filter(Boolean)); panel.parentElement && (panel.parentElement.scrollTop = 0); };
  const mapEl = h('div', { id: 'pk-map', role: 'region', 'aria-label': '3D map of Pakistan' });
  const hint = h('div', { class: 'map-hint' }, 'Drag to move · right-drag or two fingers to tilt and turn');
  const citySel = h('select', { class: 'input', style: { maxWidth: '240px' }, 'aria-label': 'Choose a city' },
    h('option', { value: '' }, 'Jump to a city…'), cities.map(c => h('option', { value: c.id }, c.name)));
  citySel.addEventListener('change', () => citySel.value ? openCity(citySel.value) : showPakistan());

  root.append(h('div', { class: 'row' }, crumbs, h('span', { class: 'spacer' }), citySel),
    h('div', { class: 'map-wrap' }, h('div', { class: 'map-stage' }, mapEl, hint), h('div', { class: 'card map-panel' }, panel)));

  const fallback = () => mapEl.replaceChildren(h('div', { class: 'map-fallback' }, h('strong', null, 'The 3D map could not start in this browser.'),
    h('span', { class: 'muted small' }, 'Turn on hardware acceleration (WebGL) to see it. All cities and areas are still listed here.')));
  const lib = await loadMapLib().catch(() => null);

  // ---------- map data ----------
  const maxCity = Math.max(...cities.map(avg));
  const cityCols = fc(cities.flatMap((c, i) => towerParts(c.lng, c.lat, 24, 60000 + (avg(c) / maxCity) * 230000, SLAB,
    avg(c) / maxCity, (i * 23) % 40 - 20, { id: c.id, name: c.name })));
  const cityPts = fc(cities.map(c => ({ type: 'Feature', properties: { id: c.id, name: c.name, sub: `${c.areas.length} areas`, rank: avg(c) },
    geometry: { type: 'Point', coordinates: [c.lng, c.lat] } })));
  const areaFeature = (c, a, geom) => {
    const max = Math.max(...c.areas.map(x => x.pricePerMarla));
    return { type: 'Feature', properties: { city: c.id, name: a.name, price: a.pricePerMarla, rank: a.pricePerMarla / max, k: 2 ** (11 - c.zoom),
      priceLabel: `${lakh(a.pricePerMarla)}/marla` }, geometry: geom };
  };
  const areaCols = fc(cities.flatMap(c => c.areas.flatMap((a, i) => { const f = areaFeature(c, a, null).properties, k = f.k;
    return towerParts(a.lng, a.lat, 0.55 * k, (450 + f.rank * 5000) * k, 0, f.rank, (i * 37) % 50 - 25, f); })));
  const areaFoot = fc(cities.flatMap(c => c.areas.map(a => areaFeature(c, a, { type: 'Polygon', coordinates: circle(a.lng, a.lat, 0.55 * 2 ** (11 - c.zoom)) }))));
  const areaPts = fc(cities.flatMap(c => c.areas.map(a => areaFeature(c, a, { type: 'Point', coordinates: [a.lng, a.lat] }))));
  const pkRing = pkShape.features[0].geometry.coordinates[0];
  const mask = fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon',
    coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], pkRing] } }]);

  let map = null, currentCity = null, currentArea = null, detailChart = null;
  const fade = (from, to) => ['interpolate', ['linear'], ['zoom'], FADE[0], from, FADE[1], to];

  function addOverlay() {
    const c = { brand: rgb('--chart-1', '#2f5cff'), soft: rgb('--chart-5', '#8ea2d8'), accent: rgb('--accent', '#e7e2ce'), ok: rgb('--ok', '#3fb950'),
      deep: rgb('--chart-3', '#0b1a4a'), bg: rgb('--bg', '#fff'), ink: rgb('--ink', '#111'), surface: rgb('--surface', '#fff'),
      // the intro video's palette: night sky, tunnel blue, cable and the cream/lime pulse of light
      night: rgb('--fx-bg', '#0c1838'), tunnel: rgb('--fx-tunnel', '#3b507d'), cable: rgb('--fx-cable', '#beb7a7'), pulse: rgb('--fx-pulse', '#e7e2ce') };
    pal = c;
    const before = map.getStyle().layers.find(l => l.type === 'symbol')?.id;

    // 3D buildings for the dark style, which ships without them (the light style has its own)
    if (!map.getLayer('building-3d') && map.getSource('openmaptiles')) {
      map.addLayer({ id: 'building-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
        filter: ['!', ['has', 'hide_3d']], paint: { 'fill-extrusion-color': isDark() ? 'rgb(52,58,72)' : 'hsl(35,8%,85%)',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 0], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.85 } }, before);
    }
    map.addSource('pk', { type: 'geojson', data: pkShape });
    map.addSource('mask', { type: 'geojson', data: mask });
    map.addSource('city-cols', { type: 'geojson', data: cityCols });
    map.addSource('city-pts', { type: 'geojson', data: cityPts });
    map.addSource('area-cols', { type: 'geojson', data: areaCols });
    map.addSource('area-foot', { type: 'geojson', data: areaFoot });
    map.addSource('area-pts', { type: 'geojson', data: areaPts });

    map.addLayer({ id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': c.bg, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6.5, isDark() ? 0.6 : 0.55, 8, 0] } });
    map.addLayer({ id: 'pk-slab', type: 'fill-extrusion', source: 'pk', paint: {
      'fill-extrusion-color': c.tunnel, 'fill-extrusion-height': SLAB, 'fill-extrusion-base': 0,
      'fill-extrusion-opacity': fade(0.95, 0), 'fill-extrusion-vertical-gradient': true } });
    map.addLayer({ id: 'pk-edge', type: 'line', source: 'pk', paint: { 'line-color': c.pulse, 'line-blur': 1,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1.5, 7, 2.5],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.85, FADE[1], 0.85, 8.5, 0] } }, 'pk-slab');
    map.addLayer({ id: 'city-cols', type: 'fill-extrusion', source: 'city-cols', paint: {
      'fill-extrusion-color': towerColor(c, null), 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'],
      'fill-extrusion-opacity': fade(1, 0), 'fill-extrusion-vertical-gradient': true } });
    map.addLayer({ id: 'area-ring', type: 'line', source: 'area-foot', minzoom: 9, filter: ['==', ['get', 'name'], '\u0000'],
      paint: { 'line-color': isDark() ? c.pulse : c.tunnel, 'line-width': 3, 'line-blur': 0.5, 'line-dasharray': [2, 1.5] } });
    map.addLayer({ id: 'area-cols', type: 'fill-extrusion', source: 'area-cols', minzoom: 8, filter: ['==', ['get', 'city'], ''], paint: {
      'fill-extrusion-color': towerColor(c, null), 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'],
      'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 12.6, 1, 13.9, 0] } });

    const text = { 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': false, 'text-optional': false, 'text-justify': 'auto' };
    map.addLayer({ id: 'city-labels', type: 'symbol', source: 'city-pts', maxzoom: FADE[1], layout: { ...text,
      'text-field': ['format', ['get', 'name'], {}, '\n', {}, ['get', 'sub'], { 'font-scale': 0.78, 'text-font': ['literal', ['Noto Sans Regular']] }],
      'text-size': ['interpolate', ['linear'], ['zoom'], 4, 12, 6, 15], 'symbol-sort-key': ['-', 0, ['get', 'rank']],
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 1.1 },
      paint: { 'text-color': c.ink, 'text-halo-color': c.surface, 'text-halo-width': 2 } });
    map.addLayer({ id: 'area-labels', type: 'symbol', source: 'area-pts', minzoom: 8, filter: ['==', ['get', 'city'], ''], layout: { ...text,
      'text-field': ['format', ['get', 'name'], {}, '\n', {}, ['get', 'priceLabel'],
        { 'font-scale': 0.8, 'text-font': ['literal', ['Noto Sans Regular']] }],
      'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 13, 14], 'symbol-sort-key': ['-', 1, ['get', 'rank']],
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.9 },
      paint: { 'text-color': c.ink, 'text-halo-color': c.surface, 'text-halo-width': 2 } });

    map.setLight({ anchor: 'viewport', position: [1.4, 210, 35], intensity: 0.35 });
    if (currentCity) showCityLayers(currentCity);
    if (currentArea) markArea(currentCity, currentArea);
  }

  let pal = null;
  // Tower colours from the intro video: lit shafts shading from cable to the cream pulse (dearer = brighter),
  // night-blue window bands and plinth, a glowing crown and spire. The chosen area's tower turns tunnel blue.
  function towerColor(c, sel) {
    const normal = ['match', ['get', 'part'],
      'plinth', c.night, 'band', c.night, 'block', c.cable, 'setback', c.cable, 'crown', c.pulse, 'spire', c.pulse,
      ['interpolate', ['linear'], ['get', 'rank'], 0, c.cable, 1, c.pulse]];
    if (!sel) return normal;
    return ['case', ['all', ['==', ['get', 'city'], sel.city], ['==', ['get', 'name'], sel.name],
      ['match', ['get', 'part'], ['shaft', 'setback'], true, false]], c.tunnel, normal];
  }
  function markArea(c, name) {
    if (!map?.getLayer('area-cols') || !pal) return;
    const sel = c && name ? { city: c.id, name } : null;
    map.setPaintProperty('area-cols', 'fill-extrusion-color', towerColor(pal, sel));
    map.setFilter('area-ring', sel ? pick(c, name) : ['==', ['get', 'name'], '\u0000']);
  }

  // the same area name ("Cantt", "Satellite Town") exists in several cities
  const pick = (c, name) => ['all', ['==', ['get', 'city'], c.id], ['==', ['get', 'name'], name]];

  function showCityLayers(c) {
    if (!map?.getLayer('area-cols')) return;
    const f = ['==', ['get', 'city'], c ? c.id : ''];
    map.setFilter('area-cols', f); map.setFilter('area-labels', f);
  }

  if (lib) try {
    map = new lib.Map({
      container: mapEl, style: TILES + (isDark() ? 'dark' : 'liberty'), bounds: PK_BOUNDS,
      fitBoundsOptions: { padding: 24 }, pitch: 48, bearing: -10, maxPitch: 70, minZoom: 3.5, maxZoom: 18,
      maxBounds: [[50, 15], [90, 45]], attributionControl: { compact: true }, dragRotate: true, cooperativeGestures: false,
    });
    map.addControl(new lib.NavigationControl({ visualizePitch: true }), 'top-right');
    map.on('style.load', addOverlay);
    // the dark tile style names a few icons its sprite doesn't have; fill them with a blank pixel
    map.on('styleimagemissing', e => map.hasImage(e.id) || map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }));

    const popup = new lib.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'map-tip' });
    const hover = (layer, html) => {
      map.on('mouseenter', layer, e => { map.getCanvas().style.cursor = 'pointer'; const p = e.features[0].properties;
        popup.setLngLat(e.lngLat).setDOMContent(html(p)).addTo(map); });
      map.on('mousemove', layer, e => popup.setLngLat(e.lngLat));
      map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; popup.remove(); });
    };
    hover('city-cols', p => { const c = cities.find(x => x.id === p.id);
      return h('div', null, h('strong', null, c.name), h('div', null, `${c.areas.length} areas · avg ${lakh(avg(c))}/marla`)); });
    hover('area-cols', p => h('div', null, h('strong', null, p.name), h('div', null, `${lakh(p.price)} per marla`)));
    for (const l of ['city-cols', 'city-labels']) map.on('click', l, e => openCity(e.features[0].properties.id));
    for (const l of ['area-cols', 'area-labels']) map.on('click', l, e => { const p = e.features[0].properties;
      const c = cities.find(x => x.id === p.city); if (c) openArea(c, p.name); });

    // follow the light/dark switch
    const key = () => (isDark() ? 'dark' : 'liberty') + '|' + document.documentElement.getAttribute('data-theme');
    let lastKey = key();
    const mo = new MutationObserver(() => { const k = key(); if (k === lastKey) return; lastKey = k;
      map.setStyle(TILES + k.split('|')[0], { diff: false }); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme'] });
    const ro = new ResizeObserver(() => map.resize()); ro.observe(mapEl);
    onLeave(() => { mo.disconnect(); ro.disconnect(); popup.remove(); map.remove(); });
  } catch { map = null; fallback(); }
  else fallback();

  const fly = opts => map && (reducedMotion() ? map.jumpTo(opts) : map.flyTo({ ...opts, essential: true }));
  const pad = () => (mapEl.clientWidth < 560 ? 56 : 70);

  // ---------- panel views ----------
  function setCrumbs(city, area) {
    crumbs.replaceChildren(h('button', { type: 'button', onclick: showPakistan }, 'Pakistan'));
    if (city) crumbs.append(h('span', { class: 'muted crumb-sep' }, ion('chevron-forward', 14)),
      area ? h('button', { type: 'button', onclick: () => openCity(city.id) }, city.name) : h('strong', null, city.name));
    if (area) crumbs.append(h('span', { class: 'muted crumb-sep' }, ion('chevron-forward', 14)), h('strong', null, area));
  }

  function showPakistan() {
    currentCity = null; currentArea = null; citySel.value = '';
    showCityLayers(null);
    if (map) {
      const cam = map.cameraForBounds(PK_BOUNDS, { padding: pad(), pitch: 48, bearing: -10 });
      fly({ ...cam, zoom: cam.zoom + 0.12, pitch: 48, bearing: -10, duration: 2200 });
    }
    setCrumbs();
    const sorted = [...cities].sort((a, b) => avg(b) - avg(a));
    const total = cities.reduce((n, c) => n + c.areas.length, 0);
    const byProv = Object.entries(Object.groupBy ? Object.groupBy(cities, c => c.province) :
      cities.reduce((o, c) => ((o[c.province] ||= []).push(c), o), {}));
    const cv = h('canvas');
    show(
      h('h3', { style: { margin: 0 } }, 'Property prices across Pakistan'),
      h('p', { class: 'muted small', style: { margin: 0 } }, `${cities.length} cities and ${total} neighbourhoods. Column height shows the average plot price. Pick a city to fly in.`),
      ...byProv.map(([prov, list]) => h('div', { class: 'stack-sm' }, h('div', { class: 'eyebrow-sm' }, prov),
        h('div', { class: 'chips' }, list.map(c => h('button', { class: 'chip', type: 'button', onclick: () => openCity(c.id) }, c.name))))),
      h('h4', { style: { margin: '6px 0 0' } }, 'Average plot price per marla'),
      h('div', { class: 'chart-box', style: { height: `${Math.max(260, sorted.length * 26)}px` } }, cv));
    queueMicrotask(() => {
      detailChart?.destroy();
      detailChart = chart(cv, { type: 'bar', data: { labels: sorted.map(c => c.name), datasets: [{ data: sorted.map(avg), backgroundColor: rgb('--chart-1'), borderRadius: 6 }] },
        options: { indexAxis: 'y', maintainAspectRatio: false, onClick: (_e, els) => els[0] && openCity(sorted[els[0].index].id),
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => lakh(x.raw) } } },
          scales: { x: { ticks: { callback: v => lakh(v) } } } } });
    });
  }

  function openCity(id) {
    const c = cities.find(x => x.id === id); if (!c) return;
    currentCity = c; currentArea = null; citySel.value = id;
    showCityLayers(c);
    markArea(null);
    if (map) {
      // Frame the main cluster of areas; a scheme far out of town (e.g. on a motorway) would otherwise shrink the city.
      const mid = k => c.areas.map(a => a[k]).sort((x, y) => x - y)[c.areas.length >> 1];
      const mlng = mid('lng'), mlat = mid('lat');
      const dist = a => Math.hypot((a.lng - mlng) * Math.cos(mlat * Math.PI / 180), a.lat - mlat);
      const cut = 2.2 * [...c.areas].map(dist).sort((x, y) => x - y)[c.areas.length >> 1];
      const core = c.areas.length < 6 ? c.areas : c.areas.filter(a => dist(a) <= cut);
      const lngs = core.map(a => a.lng), lats = core.map(a => a.lat);
      const b = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
      const cam = map.cameraForBounds(b, { padding: pad(), maxZoom: Math.min(c.zoom + 1, 12.2), pitch: 58, bearing: -18 });
      fly({ ...cam, zoom: Math.min(cam.zoom + 0.55, 12.4), pitch: 58, bearing: -18, duration: 2600, curve: 1.6 });
    }
    setCrumbs(c);
    const sorted = [...c.areas].sort((a, b) => b.pricePerMarla - a.pricePerMarla);
    const prices = sorted.map(a => a.pricePerMarla);
    const here = listings.filter(p => p.city === c.id);
    const search = h('input', { class: 'input', type: 'search', placeholder: `Search ${c.areas.length} areas`, 'aria-label': 'Search areas' });
    const max = prices[0];
    const rows = sorted.map(a => h('tr', { class: 'click', tabindex: 0, onclick: () => openArea(c, a.name),
      onkeydown: e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openArea(c, a.name)), 'data-name': a.name.toLowerCase() },
      h('td', null, h('strong', null, a.name), h('div', { class: 'meter' }, h('span', { style: { width: `${(a.pricePerMarla / max) * 100}%` } }))),
      h('td', { class: 'r' }, lakh(a.pricePerMarla))));
    search.addEventListener('input', () => { const q = search.value.trim().toLowerCase();
      rows.forEach(r => { r.hidden = q && !r.dataset.name.includes(q); }); });
    show(
      h('div', null, h('h3', { style: { margin: 0 } }, c.name), h('p', { class: 'muted small', style: { margin: '2px 0 0' } }, c.province)),
      h('div', { class: 'mini-stats' },
        h('div', null, h('span', null, 'Areas'), h('strong', null, String(c.areas.length))),
        h('div', null, h('span', null, 'Average / marla'), h('strong', null, lakh(avg(c)))),
        h('div', null, h('span', null, 'Range'), h('strong', null, `${lakh(prices.at(-1))} – ${lakh(prices[0])}`)),
        h('div', null, h('span', null, 'On WeSplit'), h('strong', null, here.length ? `${here.length} propert${here.length === 1 ? 'y' : 'ies'}` : 'None yet'))),
      h('p', { class: 'muted small', style: { margin: 0 } }, 'Taller, brighter columns cost more. Tap a column, a label or a row to see prices.'),
      c.areas.length > 6 ? search : null,
      h('table', { class: 't' }, h('thead', null, h('tr', null, h('th', null, 'Area'), h('th', { class: 'r' }, 'Plot / marla'))), h('tbody', null, rows)));
  }

  async function openArea(c, name) {
    if (currentCity !== c) openCity(c.id);
    currentArea = name;
    markArea(c, name);
    setCrumbs(c, name);
    show(h('div', { class: 'muted' }, 'Loading…'));
    const d = await api(`/areas/${encodeURIComponent(c.id)}/${encodeURIComponent(name)}`);
    if (currentCity !== c || currentArea !== name) return;
    fly({ center: [d.lng, d.lat], zoom: 15.2, pitch: 62, bearing: (map?.getBearing() ?? 0) - 25, duration: 2200 });
    const table = (title, rows, withRent = true) => h('div', null, h('h4', { style: { margin: '0 0 6px' } }, title),
      h('table', { class: 't price-tbl' }, h('thead', null, h('tr', null, h('th', null, 'Size'), h('th', { class: 'r' }, 'Price'), withRent ? h('th', { class: 'r' }, 'Rent / month') : null)),
        h('tbody', null, rows.map(r => h('tr', null, h('td', null, r.size), h('td', { class: 'r' }, fmtPKR(r.price, { compact: r.price >= 1e5 })),
          withRent ? h('td', { class: 'r' }, fmtPKR(r.rent)) : null)))));
    const here = listings.filter(p => p.city === c.id && p.area === name);
    show(
      h('div', null, h('h3', { style: { margin: 0 } }, `${d.area}, ${d.city}`), h('p', { class: 'muted small', style: { margin: '2px 0 0' } }, d.blurb)),
      h('div', { class: 'row' }, h('span', { class: 'badge badge-ok' }, `${lakh(d.pricePerMarla)} / marla`), h('span', { class: 'badge' }, `≈ ${d.yoyGrowth}% yearly growth`)),
      here.length ? h('div', { class: 'stack-sm' }, h('h4', { style: { margin: 0 } }, 'On WeSplit here'),
        here.map(p => h('a', { class: 'map-listing', href: `#/property/${p.id}` }, h('strong', null, p.title),
          h('span', { class: 'muted small' }, `${fmtPKR(p.sharePrice)} a share · ${p.fundedPct}% funded`)))) : null,
      table('Plots', d.plots, false), table('Houses', d.houses), table('Apartments', d.apartments), table('Commercial', d.commercial),
      h('p', { class: 'small muted', style: { margin: 0 } }, 'Indicative estimates for comparison only. Prices vary by block, road and condition. Get a local valuation before buying.'),
      h('div', { class: 'row' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => openCity(c.id) }, ion('arrow-back', 18), `All ${c.name} areas`),
        h('a', { class: 'btn btn-primary', href: '#/marketplace' }, `Invest in ${d.city}`)));
  }

  showPakistan();
}
