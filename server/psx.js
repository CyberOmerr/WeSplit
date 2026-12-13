'use strict';
// PSX (Pakistan Stock Exchange) data. Tries the public PSX data portal; falls back to a
// deterministic simulated series when the portal is unreachable so the page always works.

const SYMBOLS = [
  ['OGDC', 'Oil & Gas Development Co.', 'Energy', 215],
  ['PPL', 'Pakistan Petroleum Ltd.', 'Energy', 170],
  ['MARI', 'Mari Petroleum', 'Energy', 640],
  ['HUBC', 'Hub Power Co.', 'Power', 140],
  ['PSO', 'Pakistan State Oil', 'Energy', 390],
  ['HBL', 'Habib Bank Ltd.', 'Banking', 165],
  ['UBL', 'United Bank Ltd.', 'Banking', 330],
  ['MCB', 'MCB Bank Ltd.', 'Banking', 280],
  ['MEBL', 'Meezan Bank Ltd.', 'Banking', 330],
  ['BAHL', 'Bank AL Habib', 'Banking', 150],
  ['LUCK', 'Lucky Cement', 'Cement', 360],
  ['ENGROH', 'Engro Holdings', 'Conglomerate', 200],
  ['FFC', 'Fauji Fertilizer Co.', 'Fertilizer', 430],
  ['EFERT', 'Engro Fertilizers', 'Fertilizer', 220],
  ['SYS', 'Systems Ltd.', 'Technology', 150],
  ['TRG', 'TRG Pakistan', 'Technology', 70],
];

const cache = new Map(); // symbol -> { at, data }
const TTL = 10 * 60 * 1000;

function seeded(sym) {
  let h = 2166136261;
  for (const c of sym) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

function simulated(sym, base) {
  const rnd = seeded(sym);
  const days = 180;
  const out = [];
  let p = base * (0.8 + rnd() * 0.2);
  const now = new Date(); now.setHours(0, 0, 0, 0);
  for (let i = days; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    p = Math.max(1, p * (1 + (rnd() - 0.47) * 0.035));
    out.push([Math.floor(d.getTime() / 1000), Math.round(p * 100) / 100, Math.floor(200000 + rnd() * 3e6)]);
  }
  return out;
}

async function fetchLive(sym) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const r = await fetch(`https://dps.psx.com.pk/timeseries/eod/${encodeURIComponent(sym)}`, {
      signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MarketViewer/1.0)', Accept: 'application/json' },
    });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || !Array.isArray(j.data) || j.data.length < 5) return null;
    // PSX returns newest first: [timestamp, close, volume, open]
    return j.data.slice(0, 180).map(row => [Number(row[0]), Number(row[1]), Number(row[2] || 0)])
      .filter(r => Number.isFinite(r[0]) && Number.isFinite(r[1])).sort((a, b) => a[0] - b[0]);
  } catch { return null; } finally { clearTimeout(t); }
}

async function series(sym) {
  const def = SYMBOLS.find(s => s[0] === sym);
  if (!def) return null;
  const c = cache.get(sym);
  if (c && Date.now() - c.at < TTL) return c.data;
  const live = process.env.PSX_OFFLINE === '1' ? null : await fetchLive(sym);
  const data = { symbol: sym, name: def[1], sector: def[2], source: live ? 'live' : 'simulated', points: live || simulated(sym, def[3]) };
  cache.set(sym, { at: Date.now(), data });
  return data;
}

async function overview() {
  const all = await Promise.all(SYMBOLS.map(s => series(s[0])));
  return all.map(s => {
    const pts = s.points; const last = pts[pts.length - 1]; const prev = pts[pts.length - 2] || last;
    const first = pts[0];
    return {
      symbol: s.symbol, name: s.name, sector: s.sector, source: s.source,
      price: last[1], change: Math.round((last[1] - prev[1]) * 100) / 100,
      changePct: Math.round(((last[1] - prev[1]) / prev[1]) * 10000) / 100,
      periodPct: Math.round(((last[1] - first[1]) / first[1]) * 10000) / 100,
      volume: last[2], asOf: last[0],
      spark: pts.slice(-30).map(p => p[1]),
    };
  });
}

module.exports = { series, overview, SYMBOLS };
