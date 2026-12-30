// Settings > Screens: which screen the games open on, alone and for each player (lib/screens.js). Loaded after settings.js.
'use strict';

const SPLIT_NAMES = { auto: 'Automatic', rows: 'Top and bottom', cols: 'Side by side' };
async function openScreens(players) {
  S.screens = { back: S.screen, focus: 0, count: Math.max(2, Math.min(8, players || 2)), data: null };
  S.screen = 'screens'; render();
  numberScreens();
  await loadScreens();
}
// The screens show their numbers for as long as this page is open. Also notices one that is plugged in or out.
let numbering = null;
function numberScreens() {
  if (numbering) return;
  let last = 0;
  const ask = async (on) => {
    const r = await api('/api/screens/numbers', { on }).catch(() => null), d = S.screen === 'screens' && S.screens.data;
    if (on && r && d && r.screens.join() !== d.screens.map((s) => s.name).join()) loadScreens().catch(() => {});
  };
  numbering = setInterval(() => {
    if (S.screen !== 'screens') { clearInterval(numbering); numbering = null; ask(false); }
    else if (Date.now() - last > 3000) { last = Date.now(); ask(true); }
  }, 150);
}
async function loadScreens(change) {
  const v = S.screens;
  v.data = change ? await api('/api/screens', { ...change, count: v.count }) : await api('/api/screens?count=' + v.count);
  render();
}
const screenLabel = (name) => { if (!name) return 'Automatic'; const s = S.screens.data.screens.find((x) => x.name === name); return s ? `${s.number} · ${s.label}` : `${name} (not connected)`; };

function screensItems() {
  const v = S.screens, d = v.data; if (!d) return [];
  if (!d.screens.length) return [{ label: 'The screens can’t be read', sub: 'Choosing screens needs KDE Plasma', act() {} }];
  const names = [null, ...d.screens.map((s) => s.name)];
  const step = (now, k) => names[(Math.max(0, names.indexOf(now)) + k + names.length) % names.length];
  const mine = Array.from({ length: v.count }, (_, i) => (d.config.players[v.count] || [])[i] || null);
  const solo = (k = 1) => loadScreens({ solo: step(d.config.solo, k) });
  const count = (k = 1) => { v.count = 2 + (v.count - 2 + k + 7) % 7; return loadScreens(); };
  const main = d.screens[0], on = (s) => d.spots.filter((p) => (p.screen || main.name) === s.name).length;
  return [
    { title: 'Playing alone', label: 'Games open on', value: screenLabel(d.config.solo), sub: d.config.solo ? '' : 'Where the game puts itself, mostly the main screen', act: () => solo(), change: solo },
    { title: 'Playing together', label: 'Set up for', value: `${v.count} players`, sub: 'Each number of players has its own places', act: () => count(), change: count },
    ...mine.map((name, i) => { const set = (k = 1) => loadScreens({ players: { count: v.count, screens: mine.map((x, j) => (j === i ? step(x, k) : x)) } }); return { label: `Player ${i + 1}`, value: screenLabel(name), sub: '', act: () => set(), change: set }; }),
    ...d.screens.filter((s) => on(s) > 1).map((s) => { const all = Object.keys(SPLIT_NAMES), now = d.config.splits[s.name] || 'auto', set = (k = 1) => loadScreens({ split: { screen: s.name, kind: all[(all.indexOf(now) + k + all.length) % all.length] } }); return { label: `Split of screen ${s.number}`, value: SPLIT_NAMES[now], sub: `${on(s)} players share it`, act: () => set(), change: set }; }),
  ];
}
// The screens as they stand on the desk, with the players in their places.
function screensMap() {
  const d = S.screens.data; if (!d || !d.screens.length) return '';
  const l = Math.min(...d.screens.map((s) => s.x)), t = Math.min(...d.screens.map((s) => s.y));
  const w = Math.max(...d.screens.map((s) => s.x + s.width)) - l, h = Math.max(...d.screens.map((s) => s.y + s.height)) - t;
  const pc = (x, all) => `${(100 * x / all).toFixed(2)}%`;
  return `<div class="map" style="aspect-ratio:${w}/${h};max-width:100%">${d.screens.map((s) => `<div class="screen" style="left:${pc(s.x - l, w)};top:${pc(s.y - t, h)};width:${pc(s.width, w)};height:${pc(s.height, h)}">${
    d.spots.map((p, i) => ((p.screen || d.screens[0].name) !== s.name ? '' : `<div class="part" style="--pc:${pcol(i)};left:${pc(p.slot % p.cols, p.cols)};top:${pc(Math.floor(p.slot / p.cols), p.rows)};width:${pc(1, p.cols)};height:${pc(1, p.rows)}">${i + 1}</div>`)).join('')
  }<div class="number">${s.number}</div><div class="label">${esc(s.label)} · ${s.w}×${s.h}${s.main ? ' · main' : ''}</div></div>`).join('')}</div>`;
}
const screensRows = rowScreen('Screens', screensItems, (n) => (n === undefined ? S.screens.focus : (S.screens.focus = Math.max(0, n))), () => S.screens.back);
SCREENS.screens = {
  ...screensRows,
  render: () => (S.screens.data ? screensRows.render().replace('<div class="saves">', () => `<div class="saves">${screensMap()}`) : header('Screens') + '<main><div class="spinner"></div></main>' + footer(hint('b', 'Back'))),
  async onButton(pad, btn) { try { await screensRows.onButton(pad, btn); } catch (e) { toast(e.message, 'error'); } },
};
