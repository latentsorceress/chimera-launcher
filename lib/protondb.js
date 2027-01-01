// Which Proton to use for a game: what is installed, and what people report on ProtonDB. How each version did is
// in protondb.json.gz (made by runtime/protondb-index.py from ProtonDB's open data); its rating of today comes
// from the site, only when somebody asks for it in the app.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const P = require('./paths');
const { steamLibraries } = require('./games');

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const SUMMARY = process.env.NL_PROTONDB || 'https://www.protondb.com/api/v1/reports/summaries';
const digits = (s) => (s.match(/\d+/g) || []).map(Number);
const newer = (a, b) => { const x = digits(a), y = digits(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; };

// Steam's name for a compatibility tool; its folder's name if it does not say.
function toolName(dir, id) {
  try { return (/"compat_tools"\s*\{\s*(?:\/\/[^\n]*\s*)*"([^"]+)"/.exec(fs.readFileSync(path.join(dir, 'compatibilitytool.vdf'), 'utf8')) || [])[1] || id; } catch { return id; }
}
// The Protons on this PC, newest first: [{ id (its folder's name), label, dir, tool (Steam's name for it), kind }].
// kind: 'GE', 'official', 'experimental' or 'other'.
function installed() {
  const out = [], own = path.join(P.steamRoot, 'compatibilitytools.d');
  const list = (d) => { try { return fs.readdirSync(d).filter((x) => isFile(path.join(d, x, 'proton'))); } catch { return []; } };
  for (const id of list(own)) {
    out.push({ id, label: id.replace(/-x86_64$/, ''), dir: path.join(own, id), tool: toolName(path.join(own, id), id), kind: /^GE-Proton/.test(id) ? 'GE' : 'other' });
  }
  for (const lib of steamLibraries()) for (const id of list(path.join(lib, 'steamapps/common'))) {
    const v = /^Proton (\d+)\.(\d+)/.exec(id), x = /Experimental/.test(id), h = /Hotfix/.test(id);
    if (!v && !x && !h || out.some((o) => o.id === id)) continue;
    out.push({ id, label: id.replace(' - ', ' ').replace(/ \(.*\)/, ''), dir: path.join(lib, 'steamapps/common', id), kind: v ? 'official' : x ? 'experimental' : 'other',
      tool: x ? 'proton_experimental' : h ? 'proton_hotfix' : `proton_${v[1]}${v[2] === '0' ? '' : v[2]}` });
  }
  const rank = { GE: 0, official: 1, experimental: 2, other: 3 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || newer(a.id, b.id));
}
const find = (id) => installed().find((p) => p.id === id) || null;

let data = null;
function reports() {
  if (!data) try { data = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'protondb.json.gz')))); } catch { data = { until: '', years: 0, games: {} }; }
  return data;
}
// How sure it is that a version works: the low end of what its share of good reports can really be (Wilson),
// so that 3 of 3 does not beat 190 of 210.
function sure(yes, no) {
  const n = yes + no, z = 1.28, p = n ? yes / n : 0;
  return n ? (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n) : 0;
}
// [{ label, yes, no, use: the installed Proton that fits (its id) or null, best }], the safest choice first. GE's
// many versions count together per series; the installed one with the most good reports is taken, else the newest.
function advice(appid, have = installed()) {
  const game = reports().games[String(appid)] || {}, groups = new Map();
  for (const [v, [yes, no]] of Object.entries(game)) {
    const ge = /^GE-Proton(\d+)-/.exec(v), key = ge ? `GE-Proton${ge[1]}` : v;
    const g = groups.get(key) || { key, yes: 0, no: 0, of: {} };
    g.yes += yes; g.no += no; g.of[v] = [yes, no]; groups.set(key, g);
  }
  const stable = have.filter((p) => p.kind === 'official');
  const out = [...groups.values()].filter((g) => g.yes + g.no >= 3).map((g) => {
    let use = null, label = g.key;
    if (g.key === 'official') { label = "Steam's stable Proton"; use = stable[0]; }
    else if (g.key === 'experimental') { label = 'Proton Experimental'; use = have.find((p) => p.kind === 'experimental'); }
    else if (g.key.startsWith('GE-')) {
      const score = (p) => sure(...(g.of[p.label] || [0, 0]));
      use = have.filter((p) => p.kind === 'GE' && p.id.startsWith(g.key + '-')).sort((a, b) => score(b) - score(a))[0];
    } else { label = `Proton ${g.key}`; use = stable.find((p) => p.label === label); }
    return { label, yes: g.yes, no: g.no, use: use ? use.id : null, score: sure(g.yes, g.no) };
  }).sort((a, b) => b.score - a.score);
  const best = out.find((x) => x.use && x.score >= 0.5);
  return out.map(({ score, ...x }) => ({ ...x, best: !!best && x.label === best.label }));
}

// The site's rating now: { tier, total, confidence }, or null when it cannot be reached.
const seen = new Map();
async function rating(appid) {
  if (!/^\d+$/.test(String(appid))) return null;
  const old = seen.get(String(appid)); if (old && Date.now() - old.at < 36e5) return old.r;
  try {
    const res = await fetch(`${SUMMARY}/${appid}.json`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok && res.status !== 404) return null;
    const j = res.ok ? await res.json() : null, r = j && /^[a-z]+$/.test(j.tier) ? { tier: j.tier, total: Number(j.total) || 0 } : null;
    seen.set(String(appid), { r, at: Date.now() });
    return r;
  } catch { return null; }
}
module.exports = { installed, toolName, find, advice, rating, until: () => reports().until };
