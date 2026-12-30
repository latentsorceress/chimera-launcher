// Which screens the games are on: one for playing alone, and one per player for split screen, kept in
// the settings per number of players. Players on the same screen share it. A screen is known by the
// name of its connector (DP-1), which KWin uses too. KDE Plasma only.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const settings = require('./settings');

const SPLITS = ['auto', 'rows', 'cols'], MOST = 8;

// What a monitor calls itself, from its EDID: the text block with tag 0xfc.
function monitorName(name) {
  const top = '/sys/class/drm';
  try {
    for (const d of fs.readdirSync(top)) {
      if (d.replace(/^card\d+-/, '') !== name) continue;
      const e = fs.readFileSync(path.join(top, d, 'edid'));
      for (let i = 54; i + 18 <= Math.min(126, e.length); i += 18) if (!e[i] && !e[i + 1] && e[i + 3] === 0xfc) return e.toString('latin1', i + 5, i + 18).split('\n')[0].replace(/[^\x20-\x7e]/g, '').trim();
    }
  } catch { /* not known */ }
  return '';
}

// [{ number (from 1), name, label, w, h (pixels, as it is turned), x, y, width, height (on the desktop), main }], the main one first.
function list() {
  // On a busy PC it can answer with nothing, or not in time, so it is asked again.
  let d = null;
  for (let i = 0; i < 3 && !(d && (d.outputs || []).some((o) => o.enabled)); i++) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    try { d = JSON.parse(execFileSync('kscreen-doctor', ['-j'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 })); }
    catch (e) { if (e.code === 'ENOENT') return []; }   // not KDE
  }
  if (!d) return [];
  const out = [];
  for (const o of d.outputs || []) {
    const m = o.enabled && (o.modes || []).find((x) => x.id === o.currentModeId); if (!m) continue;
    const turned = o.rotation === 2 || o.rotation === 8, w = turned ? m.size.height : m.size.width, h = turned ? m.size.width : m.size.height, scale = o.scale || 1;
    out.push({ name: o.name, label: /^(eDP|LVDS)/.test(o.name) ? 'Built-in screen' : monitorName(o.name) || o.name, w, h, x: (o.pos || {}).x || 0, y: (o.pos || {}).y || 0, width: Math.round(w / scale), height: Math.round(h / scale), order: o.priority ?? 99 });
  }
  out.sort((a, b) => a.order - b.order);
  for (const s of out) if (s.label !== s.name && out.some((x) => x !== s && x.label === s.label)) s.label += ` (${s.name})`;
  return out.map(({ order, ...s }, i) => ({ ...s, main: i === 0, number: i + 1 }));
}

// { solo: name or null, players: { 2: [name or null, ...], ... }, splits: { name: 'rows' | 'cols' } }. null: automatic.
function config() {
  const s = settings.load().screens || {};
  return { solo: s.solo || null, players: s.players || {}, splits: s.splits || {} };
}
const NAME = /^[\w.:-]{1,40}$/;
function setConfig(c) {
  const s = settings.load(), now = config();
  const ok = (n) => { if (n !== null && !NAME.test(n)) throw new Error('no such screen'); return n; };
  if (c.solo !== undefined) now.solo = ok(c.solo);
  if (c.players !== undefined) {
    const n = Number(c.players.count), l = c.players.screens;
    if (!(n >= 1 && n <= MOST) || !Array.isArray(l) || l.length !== n) throw new Error('bad list of screens');
    now.players = { ...now.players, [n]: l.map(ok) };
    if (l.every((x) => x === null)) delete now.players[n];
  }
  if (c.split !== undefined) { if (!SPLITS.includes(c.split.kind)) throw new Error('unknown split'); now.splits = { ...now.splits, [ok(c.split.screen)]: c.split.kind }; if (c.split.kind === 'auto') delete now.splits[c.split.screen]; }
  s.screens = now; settings.save(s);
  return now;
}

// Nucleus-like: 2 players stacked, 3-4 in a 2x2 grid, more in a square-ish grid.
function layout(n, kind = 'auto') {
  if (kind === 'rows') return { cols: 1, rows: n };
  if (kind === 'cols') return { cols: n, rows: 1 };
  if (n <= 2) return { cols: 1, rows: n };
  const cols = Math.ceil(Math.sqrt(n));
  return { cols, rows: Math.ceil(n / cols) };
}

// Where each of n players goes: [{ screen (null: the one in use), slot, cols, rows, w, h (their part), sw, sh (the screen) }].
// want: a screen per player. kind: how screens are divided this time, else splits says it per screen. A screen that is not there counts as automatic.
function arrange(n, { want = [], splits = {}, kind = 'auto', all = list() } = {}) {
  const one = all[0] || { w: 1920, h: 1080 }, there = (name) => all.find((s) => s.name === name);
  // The automatic one is named as soon as a player is on a certain screen, so both do not end up on it.
  const some = want.slice(0, n).some((x) => there(x));
  const on = Array.from({ length: n }, (_, i) => (there(want[i]) ? want[i] : some ? one.name : null));
  return on.map((screen, i) => {
    const s = there(screen) || one, mates = on.reduce((l, x, j) => (x === screen ? [...l, j] : l), []);
    const { cols, rows } = layout(mates.length, kind && kind !== 'auto' ? kind : splits[screen || one.name]);
    return { screen, slot: mates.indexOf(i), cols, rows, w: Math.floor(s.w / cols / 2) * 2, h: Math.floor(s.h / rows / 2) * 2, sw: s.w, sh: s.h };
  });
}
const soloScreen = () => { const { solo } = config(); return solo && list().some((s) => s.name === solo) ? solo : null; };

module.exports = { list, config, setConfig, arrange, soloScreen, SPLITS };
