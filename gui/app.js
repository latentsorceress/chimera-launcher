// Nucleus Co-op for Linux: controller-first front end.
// Input arrives from the server (evdev) as {pad, btn, down}. The mouse and keyboard work too:
// hover focuses, left click is A, right click (or a click outside a dialog) is B.
'use strict';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(url, body) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
}
const igdb = (id, size = 't_cover_big') => (id ? `https://images.igdb.com/igdb/image/upload/${size}/${id}.jpg` : '');
const PCOL = ['--p1', '--p2', '--p3', '--p4', '--p5', '--p6', '--p7', '--p8'];
const pcol = (i) => `var(${PCOL[i % PCOL.length]})`;

// The save manager on its own (nucleus-linux saves): the same page, starting from the games' saves.
const SAVES_ONLY = new URLSearchParams(location.search).has('saves');
const APP = SAVES_ONLY ? 'Nucleus Saves' : 'Nucleus Co-op';
document.title = APP;

const S = { pads: [], games: [], gamesLoaded: false, screen: 'library', lib: 0, setup: null, hub: null, session: null, saves: null, tab: SAVES_ONLY ? 'saves' : 'games', settings: { posters: 'medium', found: true }, found: [] };
const overlays = [];

// ---------------------------------------------------------------- bits of UI
const glyph = (b) => {
  const k = { a: 'A', b: 'B', x: 'X', y: 'Y', start: '☰ MENU', select: '⧉ VIEW', lb: 'LB', rb: 'RB', dpad: '✥' }[b] || b;
  return `<span class="btn-glyph ${b}${k.length > 1 ? ' wide' : ''}">${k}</span>`;
};
const hint = (b, text) => `<span class="hint"${typeof b === 'string' && b !== 'dpad' ? ` data-btn="${b}"` : ''}>${[].concat(b).map(glyph).join('')} ${esc(text)}</span>`;
const PAD_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 3.6a2.6 2.6 0 0 1-4.5 1.1L14.8 16H9.2l-1.8 1.7a2.6 2.6 0 0 1-4.5-1.1L2.1 13A5 5 0 0 1 7 7zm0 2.5a.9.9 0 0 0-.9.9V11H5.4a.9.9 0 0 0 0 1.8h.7v.7a.9.9 0 0 0 1.8 0v-.7h.7a.9.9 0 0 0 0-1.8h-.7v-.6a.9.9 0 0 0-.9-.9zm9.6.6a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm-2 2.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>';
const shortName = (n) => String(n || 'Controller').replace(/^libvirtualhid\s*/i, '').replace(/\(virtual\)\s*/i, '').replace(/Microsoft\s+/i, '').trim() || 'Controller';

function header(sub) {
  const chips = S.pads.slice(0, 4).map((p) => `<span class="pad-chip">${PAD_SVG}${esc(shortName(p.name))}</span>`).join('');
  const more = S.pads.length > 4 ? `<span class="pad-chip">+${S.pads.length - 4}</span>` : '';
  return `<header><h1>${APP}${sub ? `<small>${esc(sub)}</small>` : ''}</h1><span class="spacer"></span>
    <div class="pads">${S.pads.length ? chips + more : '<span class="pad-chip">No controllers</span>'}</div></header>`;
}
const footer = (...hints) => `<footer>${hints.filter(Boolean).join('')}<span class="spacer"></span></footer>`;

function toast(text, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = text;
  $('#toasts').appendChild(t);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
  setTimeout(() => t.remove(), kind === 'error' ? 9000 : 4500);
}

// Moves between posters by where they are on the screen, so it works across sections.
function gridMove(count, focus, btn) {
  if (btn === 'left') return Math.max(0, focus - 1);
  if (btn === 'right') return Math.min(count - 1, focus + 1);
  const tiles = [...document.querySelectorAll('.tile')].map((t) => ({ f: Number(t.dataset.f), x: t.offsetLeft + t.offsetWidth / 2, y: t.offsetTop }));
  const cur = tiles.find((t) => t.f === focus); if (!cur) return focus;
  const beyond = tiles.filter((t) => (btn === 'up' ? t.y < cur.y - 5 : t.y > cur.y + 5));
  if (!beyond.length) return focus;
  const row = btn === 'up' ? Math.max(...beyond.map((t) => t.y)) : Math.min(...beyond.map((t) => t.y));
  return beyond.filter((t) => Math.abs(t.y - row) < 5).sort((a, b) => Math.abs(a.x - cur.x) - Math.abs(b.x - cur.x))[0].f;
}
const listMove = (n, f, btn) => (btn === 'up' ? Math.max(0, f - 1) : btn === 'down' ? Math.min(n - 1, f + 1) : f);
const realPad = (pad) => S.pads.some((p) => p.ev === pad);
// The keyboard-and-mouse player's place in the lobby's player list (at most one).
const KBM = 'kbm';
const joinable = (p) => p === KBM || realPad(p);

// ---------------------------------------------------------------- data
async function loadGames(refresh) {
  try {
    const j = await api('/api/games' + (refresh ? '?refresh=1' : ''));
    S.games = j.games;
    S.gamesLoaded = true;
    loadFound(refresh);
    if (S.setup) { const g = S.games.find((x) => x.id === S.setup.game.id); if (g) S.setup.game = g; }
  } catch (e) { toast('Could not read the game list: ' + e.message, 'error'); }
  render();
}

const POSTERS = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['huge', 'Extra large']];
function useSettings(s) { S.settings = s; document.body.dataset.posters = s.posters; }
async function saveSetting(change) { useSettings((await api('/api/settings', change)).settings); }
const nextPoster = (d = 1) => saveSetting({ posters: POSTERS[(POSTERS.findIndex((p) => p[0] === S.settings.posters) + d + POSTERS.length) % POSTERS.length][0] });
// Games on this PC that are not in the list yet.
async function loadFound(refresh) {
  try {
    useSettings((await api('/api/settings')).settings);
    if (SAVES_ONLY) return render();
    const j = await api('/api/found' + (refresh ? '?refresh=1' : ''));
    S.found = j.found;
    if (j.error) toast('Handlers could not be looked up: ' + j.error, 'error');
  } catch (e) { toast('Could not look for games: ' + e.message, 'error'); }
  render();
}

// ---------------------------------------------------------------- library
// Two tabs: Games (play) and Saves (the save manager, gui/saves.js). LB and RB switch.
const savesTab = () => S.tab === 'saves';
function setTab(tab) {
  if (SAVES_ONLY || S.tab === tab) return;
  S.tab = tab;
  S.lib = Math.max(0, Math.min(S.lib, S.games.length - (savesTab() ? 1 : 0)));
}
const tabs = () => (SAVES_ONLY ? '' : `<nav class="tabs">${glyph('lb')}<span class="tab${savesTab() ? '' : ' on'}" data-btn="lb">Games</span><span class="tab${savesTab() ? ' on' : ''}" data-btn="rb">Saves</span>${glyph('rb')}</nav>`);
const library = {
  render() {
    const tiles = S.games.map((g, i) => `<div class="tile" data-f="${i}">
        <div class="art">${g.hasCover ? `<img src="/art/${g.id}" alt="">` : ''}<span class="fallback">${g.hasCover ? '' : esc(g.game)}</span>
        ${g.exe || savesTab() ? (g.solo ? '<span class="badge">Solo</span>' : '') : '<span class="badge miss">Not found</span>'}</div>
        <div class="label">${esc(g.game)}</div></div>`).join('');
    const add = savesTab() ? '' : `<div class="tile add" data-f="${S.games.length}"><div class="art"><span class="plus">+</span><span>Get games</span></div><div class="label">From the Nucleus hub</div></div>`;
    return header() + tabs() + `<div class="focus-info" id="finfo"></div><main><div class="scroll"><div class="grid">${tiles}${add}</div>${savesTab() ? '' : foundTiles()}
      ${S.gamesLoaded && !S.games.length ? `<p class="empty">${savesTab() ? 'No games yet, so there are no saves to manage.' : 'No games yet. Pick <b>Get games</b> to download a game script from the Nucleus hub.'}</p>` : ''}</div></main>` +
      footer(hint('a', savesTab() ? 'Manage saves' : 'Open'), hint('dpad', 'Move'), hint('x', 'Poster size'), SAVES_ONLY ? '' : hint(['lb', 'rb'], 'Games / Saves'), hint('start', 'Options'));
  },
  focusKey: () => String(S.lib),
  setFocus(k) { S.lib = Number(k); },
  after() {
    const g = S.games[S.lib];
    if (savesTab()) { $('#finfo').innerHTML = g ? `<h2>${esc(g.game)}</h2><p>Open it to move, swap or keep its saves</p>` : ''; return; }
    const f = foundList()[S.lib - S.games.length - 1];
    if (f) { $('#finfo').innerHTML = `<h2>${esc(f.name)}</h2><p>On this PC (${esc(f.source)}) · ${f.handlers.length ? 'There is a Nucleus script for it' : 'No Nucleus script, but it can be played in solo split screen'}</p>`; return; }
    $('#finfo').innerHTML = g
      ? `<h2>${esc(g.game)}</h2><p>${g.error ? 'The game script failed to load: ' + esc(g.error) : g.exe ? `Up to ${g.maxPlayers} players · ${esc(g.title)} v${esc(g.version)} by ${esc(g.maintainer)}` : `Game not found on this PC. Open it to point to its folder.`}</p>`
      : '<h2>Get games</h2><p>Browse the game scripts on hub.splitscreen.me and download one</p>';
  },
  onButton(pad, btn) {
    if (btn === 'lb') return setTab('games');
    if (btn === 'rb') return setTab('saves');
    if (btn === 'b' && savesTab()) return setTab('games');
    if (btn === 'x') return nextPoster();
    const n = S.games.length + (savesTab() ? 0 : 1 + foundList().length);
    if (!n && btn !== 'start') return;
    if (['up', 'down', 'left', 'right'].includes(btn)) S.lib = gridMove(n, S.lib, btn);
    else if (btn === 'a') { if (!savesTab() && S.lib === S.games.length) openHub(); else if (savesTab()) openSaves(S.games[S.lib]); else if (S.lib > S.games.length) openFound(foundList()[S.lib - S.games.length - 1], pad); else openSetup(S.games[S.lib], pad); }
    else if (btn === 'start') openMenu();
  },
};

// ---------------------------------------------------------------- setup (lobby)
function openSetup(game, pad, joined) {
  const values = {};
  for (const o of game.options) values[o.key] = o.value;
  S.setup = { game, values, joined: joined || (realPad(pad) ? [pad] : pad === KBM ? [KBM] : []), focus: 0, layout: game.settings.layout, hostNetwork: game.settings.hostNetwork, noProtonfixes: game.settings.noProtonfixes };
  S.screen = 'setup';
}
const LAYOUTS = [['auto', 'Automatic'], ['rows', 'Top and bottom'], ['cols', 'Side by side']];
function setupItems() {
  const s = S.setup, g = s.game;
  const items = [{ k: 'start', label: 'Start game', primary: true, disabled: !g.exe || !s.joined.length || !!g.error }];
  if (!g.exe) items.push({ k: 'locate', label: 'Find the game folder', desc: `Point to the folder that holds ${g.exeName}. It only needs to be done once.` });
  const kbm = s.joined.indexOf(KBM);
  items.push({ k: 'kbm', label: 'Keyboard & mouse player', value: kbm >= 0 ? `Player ${kbm + 1}` : 'Not playing', cycle: true,
    desc: "Lets one person play with this PC's keyboard and mouse. They control whichever game window has focus: click their window to give it focus." });
  for (const o of g.options) {
    let value = s.values[o.key];
    if (o.type === 'bool') value = /^(true|1|yes)$/i.test(value) ? 'On' : 'Off';
    items.push({ k: 'opt', o, label: o.name, value, desc: o.desc, cycle: o.type !== 'text' });
  }
  items.push({ k: 'saves', label: 'Saves', value: 'Move, swap or keep', desc: "Copy in your Steam saves or someone else's, swap saves when people change places, or start a player from the beginning." });
  if (g.solo) items.push({ k: 'program', label: 'Game program', value: g.exeName, desc: 'The program that is started. Change it if the wrong one opens, such as a launcher.' });
  else if (g.exe) items.push({ k: 'solo', label: 'Solo split screen', value: 'Separate games', desc: 'Adds this game a second time, for playing side by side without a shared game: everyone has their own game and saves.' });
  items.push({ k: 'layout', label: 'Screen split', value: (LAYOUTS.find((l) => l[0] === s.layout) || LAYOUTS[0])[1], cycle: true,
    desc: 'How the screen is divided. Automatic stacks 2 players top and bottom and puts 3 or 4 in a grid.' });
  items.push({ k: 'net', label: 'Network', value: s.hostNetwork ? 'Real network' : 'Private LAN', cycle: true,
    desc: 'Private LAN keeps the players on their own network, so they find each other like PCs on a LAN. Use the real network only for games that need the internet.' });
  items.push({ k: 'fixes', label: 'Proton game fixes', value: s.noProtonfixes ? 'Off' : 'On', cycle: true,
    desc: "GE-Proton's automatic per-game fixes. Turn them off if preparing the game hangs (Borderlands 2's PhysX installer does)." });
  if (g.exe && !g.solo) items.push({ k: 'locate', label: 'Change game folder', value: g.exe.split('/').slice(-3, -1).join('/'), desc: g.exe });
  items.push({ k: 'remove', label: 'Remove this game', danger: true, desc: 'Deletes the game script from this list. The game itself is not touched.' });
  return items;
}
const setup = {
  render() {
    const s = S.setup, g = s.game;
    const nSlots = Math.min(8, Math.max(Math.min(g.maxPlayers, 4), s.joined.length + (s.joined.length < g.maxPlayers ? 1 : 0)));
    let slots = '';
    for (let i = 0; i < nSlots; i++) {
      const ev = s.joined[i];
      const pad = ev && S.pads.find((p) => p.ev === ev);
      const who = ev === KBM ? 'Keyboard & mouse' : shortName(pad && pad.name);
      slots += ev
        ? `<div class="slot joined" style="--pc:${pcol(i)}"><div class="num">${i + 1}</div><div class="who"><b>Player ${i + 1}</b>${esc(who)}</div></div>`
        : i === s.joined.length
          ? `<div class="slot waiting"${s.joined.includes(KBM) ? '' : ' data-join="kbm" title="Click to join with keyboard and mouse"'}><div class="num">${i + 1}</div><div class="who">Press A to join${s.joined.includes(KBM) ? '' : '<br>or click here for keyboard & mouse'}</div></div>`
          : `<div class="slot"><div class="num">${i + 1}</div><div class="who">Open</div></div>`;
    }
    const status = g.error ? `<div class="status err">✕ Script error</div>` : g.exe ? `<div class="status ok">● Ready</div>` : `<div class="status miss">▲ Game not found</div>`;
    const rows = setupItems().map((it, i) => it.primary
      ? `<div class="row primary${it.disabled ? ' disabled' : ''}" data-f="${i}"><span class="name">${esc(it.label)}</span></div>`
      : `<div class="row${it.danger ? ' danger' : ''}" data-f="${i}"><span class="name">${esc(it.label)}</span>${it.value !== undefined ? `<span class="value">${it.cycle ? '<span class="arrow">◀</span>' : ''}${esc(it.value)}${it.cycle ? '<span class="arrow">▶</span>' : ''}</span>` : ''}</div>`).join('');
    return header(g.game) + `<main><div class="setup">
      <div class="side"><div class="cover">${g.hasCover ? `<img src="/art/${g.id}" alt="">` : ''}</div>${status}
        <h2>${esc(g.game)}</h2><div class="meta">${esc(g.title)} v${esc(g.version)}<br>by ${esc(g.maintainer)}<br>Up to ${g.maxPlayers} players</div></div>
      <div class="right"><div><p class="section-title">Players</p><div class="slots">${slots}</div></div>
        <div style="display:flex;flex-direction:column;min-height:0;flex:1"><p class="section-title">Game</p><div class="menu">${rows}</div></div>
        <div class="desc" id="sdesc"></div></div></div></main>` +
      footer(hint('a', s.joined.length ? 'Join / Select' : 'Join'), hint('dpad', 'Change'), hint('b', 'Leave'), hint('start', 'Start game'));
  },
  focusKey: () => String(S.setup.focus),
  setFocus(k) { S.setup.focus = Number(k); },
  after() {
    const it = setupItems()[S.setup.focus];
    const g = S.setup.game;
    let d = it && it.desc ? it.desc : '';
    if (it && it.k === 'start') d = g.error ? g.error : !g.exe ? `${g.exeName} was not found in your Steam libraries or Lutris.` : !S.setup.joined.length ? 'Everyone who wants to play presses A on their controller. One person can play with the keyboard and mouse instead.' : `${S.setup.joined.length} player${S.setup.joined.length > 1 ? 's' : ''} ready.${g.notes ? '\n\nNotes from the script: ' + g.notes.slice(0, 300) : ''}`;
    $('#sdesc').textContent = d;
  },
  onButton(pad, btn) {
    const s = S.setup, items = setupItems();
    s.focus = Math.min(s.focus, items.length - 1);
    const it = items[s.focus];
    if (btn === 'up' || btn === 'down') { s.focus = listMove(items.length, s.focus, btn); return; }
    if (btn === 'left' || btn === 'right') { if (it.cycle) change(it, btn === 'right' ? 1 : -1); return; }
    if (btn === 'a') {
      if (realPad(pad) && !s.joined.includes(pad)) {
        if (s.joined.length >= s.game.maxPlayers) toast(`This game supports at most ${s.game.maxPlayers} players`, 'error');
        else s.joined.push(pad);
        return;
      }
      if (it.k === 'start') startGame();
      else if (it.k === 'locate') openFolder(s.game);
      else if (it.k === 'saves') openSaves(s.game);
      else if (it.k === 'solo') return makeSolo({ id: s.game.id }, pad, s.joined);
      else if (it.k === 'program') return pickProgram(`id=${s.game.id}`, (rel) => makeSolo({ id: s.game.id, rel }, pad, s.joined));
      else if (it.k === 'remove') confirmBox(`Remove ${s.game.game}?`, 'Its game script is deleted from this list. The game itself is not touched.', [
        { label: 'Remove', danger: true, act: async () => { await api('/api/uninstall', { id: s.game.id }); S.screen = 'library'; S.lib = 0; await loadGames(); } },
        { label: 'Cancel', act: () => {} }]);
      else if (it.k === 'opt' && it.o.type === 'text') openKeyboard(it.o.name, s.values[it.o.key], (t) => { s.values[it.o.key] = t; });
      else if (it.cycle) change(it, 1);
      return;
    }
    if (btn === 'b') {
      const i = s.joined.indexOf(pad);
      if (i > 0) s.joined.splice(i, 1);
      else { S.screen = 'library'; S.setup = null; }
      return;
    }
    if (btn === 'start' && (s.joined.includes(pad) || !realPad(pad))) startGame();
  },
};
function change(it, d) {
  const s = S.setup;
  const cyc = (list, cur) => list[(list.indexOf(cur) + d + list.length) % list.length];
  if (it.k === 'kbm') toggleKbm();
  else if (it.k === 'layout') s.layout = cyc(LAYOUTS.map((l) => l[0]), s.layout);
  else if (it.k === 'net') s.hostNetwork = !s.hostNetwork;
  else if (it.k === 'fixes') s.noProtonfixes = !s.noProtonfixes;
  else if (it.k === 'opt') {
    const o = it.o, cur = s.values[o.key];
    if (o.type === 'list') s.values[o.key] = cyc(o.values, String(cur));
    else if (o.type === 'bool') s.values[o.key] = /^(true|1|yes)$/i.test(cur) ? 'false' : 'true';
    else if (o.type === 'number') s.values[o.key] = String((Number(cur) || 0) + d);
  }
}
function toggleKbm() {
  const s = S.setup;
  const i = s.joined.indexOf(KBM);
  if (i >= 0) s.joined.splice(i, 1);
  else if (s.joined.length >= s.game.maxPlayers) toast(`This game supports at most ${s.game.maxPlayers} players`, 'error');
  else s.joined.push(KBM);
}
async function startGame() {
  const s = S.setup, g = s.game;
  if (g.error) return toast('The game script failed to load: ' + g.error, 'error');
  if (!g.exe) return toast(`Find the game folder first (${g.exeName} was not found)`, 'error');
  if (!s.joined.length) return toast('Press A on each controller to join first, or add the keyboard & mouse player', 'error');
  try {
    const j = await api('/api/play', { id: g.id, pads: s.joined, options: s.values, layout: s.layout, hostNetwork: s.hostNetwork, noProtonfixes: s.noProtonfixes, dryRun: !!window.NL_DRY });
    S.session = j.session;
    S.screen = 'session';
    render();
  } catch (e) { toast(e.message, 'error'); }
}

// ---------------------------------------------------------------- session
function sessionPhase(s) {
  if (s.state === 'stopping') return ['stopping', 'Ending the session…'];
  if (s.state === 'ended') return s.exit && s.exit.error ? ['failed', 'The session stopped with an error'] : ['ended', 'Session ended'];
  const started = s.lines.some((l) => /^:: starting \d+ instances/.test(l));
  const preparing = s.lines.some((l) => /preparing Wine prefix/.test(l));
  if (!started) return ['preparing', preparing ? 'Preparing the game. The first time can take several minutes.' : 'Preparing the game…'];
  return ['running', `${s.players} players are playing`];
}
const session = {
  render() {
    const s = S.session;
    const [cls, text] = sessionPhase(s);
    const lines = s.lines.slice(-18).map((l) => `<div class="${l.startsWith(':: ') ? 'main' : l.startsWith('nucleus-linux: ') ? 'err' : ''}">${esc(l)}</div>`).join('');
    const ended = s.state === 'ended';
    const bottom = ended
      ? `<div>${s.exit && s.exit.error ? `<div class="errbox">${esc(s.exit.error)}</div>` : ''}<div class="menu" style="margin-top:1rem"><div class="row primary" data-f="0"><span class="name">Back to ${esc(s.game)}</span></div></div></div>`
      : `<div class="endhint">${s.state === 'stopping' ? 'Closing the game windows…' : `To end the session, hold ${glyph('select')} + ${glyph('start')} together on any controller for 2 seconds`}</div>`;
    return `<main><div class="session"><div><h2>${esc(s.game)}</h2></div>
      <div class="state ${cls}"><span class="dot"></span>${esc(text)}</div>
      <div class="log">${lines}</div>${bottom}</div></main>` +
      footer(ended ? hint('a', 'Continue') : s.state === 'running' ? hint('y', 'End session now (keyboard or mouse only)') : '');
  },
  focusKey: () => '0',
  setFocus() {},
  onButton(pad, btn) {
    const s = S.session;
    if (s.state === 'ended' && (btn === 'a' || btn === 'b')) { closeSession(); return; }
    if (s.state === 'running' && btn === 'y') confirmBox('End the session?', 'All game windows close. Unsaved progress is lost.', [
      { label: 'End session', danger: true, act: () => api('/api/stop', {}) }, { label: 'Keep playing', act: () => {} }]);
  },
};
async function closeSession() {
  const s = S.session;
  await api('/api/dismiss', {}).catch(() => {});
  S.session = null;
  const g = S.games.find((x) => x.id === s.id);
  if (g) { const joined = S.setup && S.setup.game.id === g.id ? S.setup.joined.filter(joinable) : []; openSetup(g, null, joined); }
  else S.screen = 'library';
  render();
}

// ---------------------------------------------------------------- hub
function openHub() {
  S.hub = { query: '', items: [], focus: 0, loading: true, error: null };
  S.screen = 'hub';
  hubLoad();
}
async function hubLoad() {
  const h = S.hub;
  h.loading = true; h.error = null; h.items = []; h.focus = 0;
  render();
  try { h.items = (await api('/api/hub?q=' + encodeURIComponent(h.query))).handlers; }
  catch (e) { h.error = e.message; }
  h.loading = false;
  if (S.hub === h) render();
}
const hubScreen = {
  render() {
    const h = S.hub;
    const tiles = h.items.map((x, i) => `<div class="tile" data-f="${i}"><div class="art">${x.cover ? `<img src="${igdb(x.cover)}" alt="" loading="lazy">` : ''}<span class="fallback">${x.cover ? '' : esc(x.game)}</span>
      ${x.installed ? '<span class="badge ok">Installed</span>' : ''}</div><div class="label">${esc(x.game)}</div>
      <div class="stats">${x.downloads.toLocaleString()} downloads${x.verified ? ' · verified' : ''}</div></div>`).join('');
    const body = h.loading ? '<div class="spinner"></div><p class="empty" style="margin-top:0">Loading the hub…</p>'
      : h.error ? `<p class="empty">Could not reach hub.splitscreen.me: ${esc(h.error)}</p>`
        : h.items.length ? `<div class="grid">${tiles}</div>` : `<p class="empty">Nothing matches “${esc(h.query)}”.</p>`;
    return header('Get games') + `<div class="searchbar" data-btn="y">${glyph('y')}<div class="field${h.query ? '' : ' placeholder'}">${h.query ? esc(h.query) : 'Search games'}</div></div>
      <main><div class="scroll">${body}</div></main>` + footer(hint('a', 'Details'), hint('y', 'Search'), hint('b', 'Back'));
  },
  focusKey: () => String(S.hub.focus),
  setFocus(k) { S.hub.focus = Number(k); },
  onButton(pad, btn) {
    const h = S.hub;
    if (['up', 'down', 'left', 'right'].includes(btn)) h.focus = gridMove(h.items.length, h.focus, btn);
    else if (btn === 'a' && h.items[h.focus]) openDetail(h.items[h.focus], pad);
    else if (btn === 'y' || btn === 'x') openKeyboard('Search games', h.query, (t) => { h.query = t.trim(); hubLoad(); });
    else if (btn === 'b') { S.screen = 'library'; S.hub = null; }
    else if (btn === 'start') openMenu();
  },
};
function openDetail(x, openerPad) {
  const o = {
    focus: 0, busy: false,
    items: () => (x.installed ? [{ label: 'Play', act: playNow }, { label: 'Back' }] : [{ label: o.busy ? 'Downloading…' : 'Download', act: install }, { label: 'Back' }]),
    render() {
      const facts = [`${x.downloads.toLocaleString()} downloads`, x.maxPlayers ? `Up to ${x.maxPlayers} players` : '', x.verified ? 'Verified' : '', `v${x.version} by ${x.author}`, x.controllers ? 'Controllers' : 'No controller support']
        .filter(Boolean).map((f) => `<span class="fact${f === 'Verified' ? ' good' : ''}">${esc(f)}</span>`).join('');
      return `<div class="dialog"><div class="detail"><div class="cover">${x.cover ? `<img src="${igdb(x.cover)}" alt="">` : ''}</div>
        <div style="min-width:0;display:flex;flex-direction:column;gap:0.6rem"><h2>${esc(x.game)}</h2><div class="facts">${facts}</div>
        <div class="body" style="max-height:16rem">${esc(x.description.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') || 'No description.')}</div>
        <div class="menu">${o.items().map((it, i) => `<div class="row${i === 0 ? ' primary' : ''}${o.busy && i === 0 ? ' disabled' : ''}" data-f="${i}"><span class="name">${esc(it.label)}</span></div>`).join('')}</div></div></div></div>`;
    },
    focusKey: () => String(o.focus),
    setFocus(k) { o.focus = Number(k); },
    onButton(pad, btn) {
      if (o.busy) return;
      const items = o.items();
      if (btn === 'up' || btn === 'down') o.focus = listMove(items.length, o.focus, btn);
      else if (btn === 'b') closeOverlay(o);
      else if (btn === 'a') { const it = items[o.focus]; if (it.act) it.act(pad); else closeOverlay(o); }
    },
  };
  async function install(pad) {
    o.busy = true; render();
    try {
      await api('/api/install', { id: x.id });
      x.installed = true;
      toast(`${x.game} is ready`, 'good');
      await loadGames();
      o.busy = false;
      playNow(pad);
    } catch (e) { o.busy = false; toast('Download failed: ' + e.message, 'error'); render(); }
  }
  function playNow(pad) {
    const g = S.games.find((y) => y.id === x.id);
    closeOverlay(o);
    if (g) { openSetup(g, realPad(pad) ? pad : openerPad); S.hub = null; }
    render();
  }
  pushOverlay(o);
}

// ---------------------------------------------------------------- overlays
function pushOverlay(o) { overlays.push(o); render(); }
function closeOverlay(o) { const i = overlays.indexOf(o); if (i >= 0) overlays.splice(i, 1); render(); }

function confirmBox(title, text, items) {
  const o = {
    focus: items.length > 1 ? items.length - 1 : 0,
    render: () => `<div class="dialog" style="width:min(40rem,90vw)"><h2>${esc(title)}</h2><div class="body">${esc(text)}</div>
      <div class="menu">${items.map((it, i) => `<div class="row${it.danger ? ' danger' : ''}" data-f="${i}"><span class="name">${esc(it.label)}</span></div>`).join('')}</div></div>`,
    focusKey: () => String(o.focus),
    setFocus(k) { o.focus = Number(k); },
    async onButton(pad, btn) {
      if (btn === 'up' || btn === 'down') o.focus = listMove(items.length, o.focus, btn);
      else if (btn === 'b') closeOverlay(o);
      else if (btn === 'a') { closeOverlay(o); try { await items[o.focus].act(); } catch (e) { toast(e.message, 'error'); } render(); }
    },
  };
  pushOverlay(o);
}

function openMenu() {
  const items = [
    { label: 'Close menu', act: () => {} },
    { label: 'Reload game list', act: () => loadGames(true) },
    { label: 'Settings', act: openSettings },
    { label: `Exit ${APP}`, danger: true, act: () => api('/api/quit', {}).then(() => { document.body.innerHTML = '<p class="empty" style="margin-top:40vh">Closing…</p>'; }) },
  ];
  const o = {
    focus: 0,
    render: () => `<div class="dialog" style="width:min(32rem,90vw)"><h2>Menu</h2><div class="body">${S.pads.length} controller${S.pads.length === 1 ? '' : 's'} connected${S.pads.length ? ':\n' + S.pads.map((p) => '· ' + shortName(p.name)).join('\n') : ''}</div>
      <div class="menu">${items.map((it, i) => `<div class="row${it.danger ? ' danger' : ''}" data-f="${i}"><span class="name">${esc(it.label)}</span></div>`).join('')}</div></div>`,
    focusKey: () => String(o.focus),
    setFocus(k) { o.focus = Number(k); },
    onButton(pad, btn) {
      if (btn === 'up' || btn === 'down') o.focus = listMove(items.length, o.focus, btn);
      else if (btn === 'b' || btn === 'start') closeOverlay(o);
      else if (btn === 'a') { closeOverlay(o); items[o.focus].act(); }
    },
  };
  pushOverlay(o);
}

const OSK_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl-', "zxcvbnm:'.", ['Space', 'Delete', 'Done']];
function openKeyboard(title, text, done) {
  const o = {
    text: String(text || ''), r: 1, c: 0,
    rows: OSK_ROWS.map((r) => (Array.isArray(r) ? r : r.split(''))),
    render() {
      const keys = o.rows.map((row, r) => `<div class="krow">${row.map((k, c) => `<div class="key${k.length > 1 ? ' wide' : ''}" data-f="${r}.${c}">${esc(k)}</div>`).join('')}</div>`).join('');
      return `<div class="dialog" style="width:min(48rem,94vw)"><h2>${esc(title)}</h2><div class="osk-text">${esc(o.text)}<span class="caret"></span></div>
        <div class="osk">${keys}</div><div style="display:flex;gap:1.4rem;color:var(--dim);font-size:0.85rem;justify-content:center">${hint('a', 'Type')}${hint('x', 'Delete')}${hint('y', 'Space')}${hint('start', 'Done')}${hint('b', 'Cancel')}</div></div>`;
    },
    focusKey: () => `${o.r}.${o.c}`,
    setFocus(k) { [o.r, o.c] = k.split('.').map(Number); },
    // A real keyboard types straight into the field.
    onKey(e) {
      if (e.key === 'Enter') { closeOverlay(o); done(o.text); }
      else if (e.key === 'Escape') closeOverlay(o);
      else if (e.key === 'Backspace') o.text = o.text.slice(0, -1);
      else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) { if (o.text.length < 60) o.text += e.key; }
      else return false;
      return true;
    },
    onButton(pad, btn) {
      const row = o.rows[o.r];
      if (btn === 'left') o.c = (o.c - 1 + row.length) % row.length;
      else if (btn === 'right') o.c = (o.c + 1) % row.length;
      else if (btn === 'up' || btn === 'down') {
        const nr = (o.r + (btn === 'down' ? 1 : -1) + o.rows.length) % o.rows.length;
        o.c = Math.min(o.rows[nr].length - 1, Math.round((o.c + 0.5) * o.rows[nr].length / row.length - 0.5));
        o.r = nr;
      } else if (btn === 'a') {
        const k = row[o.c];
        if (k === 'Space') o.text += ' ';
        else if (k === 'Delete') o.text = o.text.slice(0, -1);
        else if (k === 'Done') { closeOverlay(o); done(o.text); }
        else if (o.text.length < 60) o.text += k;
      } else if (btn === 'x') o.text = o.text.slice(0, -1);
      else if (btn === 'y') o.text += ' ';
      else if (btn === 'start') { closeOverlay(o); done(o.text); }
      else if (btn === 'b') closeOverlay(o);
    },
  };
  pushOverlay(o);
}

const openFolder = (game) => pickFolder({ title: `Find ${game.exeName}`, exe: game.exeName, async use(path) {
  const j = await api('/api/locate', { id: game.id, path });
  toast(`Found ${j.game.exe}`, 'good');
  await loadGames();
} });
// use(path) runs when a folder is chosen; if it throws, the picker stays open. exe: a file to look for.
function pickFolder({ title, exe = '', use }) {
  const o = {
    path: '', dirs: [], parent: null, hasExe: false, places: [], focus: 0, loading: true,
    items() { return [{ k: 'use', label: o.hasExe ? `Use this folder (${exe} is here)` : 'Use this folder' }, ...(o.parent ? [{ k: 'up', label: '↑  Up one folder' }] : []), ...o.dirs.map((d) => ({ k: 'dir', label: '📁  ' + d, d }))]; },
    render() {
      const places = o.places.map((p) => `<span class="place${o.path === p.path || o.path.startsWith(p.path + '/') ? ' on' : ''}">${esc(p.name)}</span>`).join('');
      return `<div class="dialog tall"><h2>${esc(title)}</h2><div class="places">${places}</div><div class="path">${esc(o.path)}</div>
        <div class="menu">${o.loading ? '<div class="spinner"></div>' : o.items().map((it, i) => `<div class="row${it.k === 'use' ? (o.hasExe ? ' primary' : ' sub') : ''}" data-f="${i}"><span class="name">${esc(it.label)}</span></div>`).join('')}</div>
        <div style="display:flex;gap:1.4rem;color:var(--dim);font-size:0.85rem">${hint('a', 'Open')}${hint('x', 'Up')}${hint(['lb', 'rb'], 'Places')}${hint('y', 'Use this folder')}${hint('b', 'Cancel')}</div></div>`;
    },
    focusKey: () => String(o.focus),
    setFocus(k) { o.focus = Number(k); },
    async go(p) {
      o.loading = true; render();
      try {
        const j = await api('/api/dir?path=' + encodeURIComponent(p || '') + '&exe=' + encodeURIComponent(exe));
        Object.assign(o, { path: j.path, dirs: j.dirs, parent: j.parent, hasExe: j.hasExe, places: j.places, focus: j.hasExe ? 0 : (j.parent ? 1 : 0) });
      } catch (e) { toast(e.message, 'error'); }
      o.loading = false; render();
    },
    async use() {
      o.loading = true; render();
      try {
        await use(o.path);
        closeOverlay(o);
      } catch (e) { o.loading = false; toast(e.message, 'error'); render(); }
    },
    onButton(pad, btn) {
      if (o.loading) return;
      const items = o.items();
      if (btn === 'up' || btn === 'down') o.focus = listMove(items.length, o.focus, btn);
      else if (btn === 'b') closeOverlay(o);
      else if (btn === 'x' && o.parent) o.go(o.parent);
      else if (btn === 'y') o.use();
      else if (btn === 'lb' || btn === 'rb') {
        if (!o.places.length) return;
        const cur = o.places.findIndex((p) => o.path === p.path || o.path.startsWith(p.path + '/'));
        const n = o.places.length;
        o.go(o.places[((cur < 0 ? 0 : cur) + (btn === 'rb' ? 1 : -1) + n) % n].path);
      } else if (btn === 'a') {
        const it = items[o.focus];
        if (it.k === 'use') o.use(); else if (it.k === 'up') o.go(o.parent); else o.go(o.path.replace(/\/$/, '') + '/' + it.d);
      }
    },
  };
  pushOverlay(o);
  o.go('');
}

// ---------------------------------------------------------------- rendering
const SCREENS = { library, setup, session, hub: hubScreen };
let lastApp = '', lastOverlay = '', mouseFocus = false;
function render() {
  if (S.session && S.screen !== 'session') S.screen = 'session';
  const scr = SCREENS[S.screen];
  const html = scr.render();
  if (html !== lastApp) { $('#app').innerHTML = html; lastApp = html; }
  const top = overlays[overlays.length - 1];
  const ohtml = top ? top.render() : '';
  if (ohtml !== lastOverlay) { $('#overlay').innerHTML = ohtml; lastOverlay = ohtml; }
  applyFocus('#app', top ? null : scr.focusKey());
  if (top) applyFocus('#overlay', top.focusKey());
  if (scr.after) scr.after();
}
function applyFocus(root, key) {
  for (const el of document.querySelectorAll(`${root} [data-f]`)) {
    const on = key !== null && el.dataset.f === key;
    if (on !== el.classList.contains('focus')) el.classList.toggle('focus', on);
    if (on && !mouseFocus) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
}

// ---------------------------------------------------------------- input
const DIRS = { up: 'up', down: 'down', left: 'left', right: 'right', sup: 'up', sdown: 'down', sleft: 'left', sright: 'right' };
const repeats = new Map();
function input(pad, raw, down) {
  if (down && pad !== 'mouse') document.body.classList.add('no-pointer');
  const dir = DIRS[raw];
  const key = pad + ':' + raw;
  if (dir) {
    clearTimeout(repeats.get(key)); repeats.delete(key);
    if (!down) return;
    const tick = (delay) => repeats.set(key, setTimeout(() => { press(pad, dir); tick(90); }, delay));
    press(pad, dir);
    tick(380);
  } else if (down) press(pad, raw);
}
// Controllers are read straight from their devices, so this page hears them while the game has focus.
// During a session those presses belong to the game: Y, up, A here would end it. Controllers end a
// session by the hold combo instead (lib/gui.js); mouse and keyboard only arrive when this page has focus.
const padsBelongToGame = () => !!S.session && S.session.state !== 'ended';
function press(pad, btn) {
  if (pad !== 'mouse' && pad !== 'keyboard' && padsBelongToGame()) return;
  const top = overlays[overlays.length - 1];
  const target = top || SCREENS[S.screen];
  try { const r = target.onButton(pad, btn); if (r && r.catch) r.catch((e) => toast(e.message, 'error')); }
  catch (e) { toast(e.message, 'error'); }
  // A mouse press does not scroll the page: the list would slide away under the pointer.
  mouseFocus = pad === 'mouse';
  try { render(); } finally { mouseFocus = false; }
}
const KEYMAP = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Escape: 'b', Backspace: 'b', KeyX: 'x', KeyY: 'y', Tab: 'start', Backquote: 'select', PageUp: 'lb', PageDown: 'rb' };
addEventListener('keydown', (e) => {
  const top = overlays[overlays.length - 1];
  if (top && top.onKey && top.onKey(e)) { e.preventDefault(); render(); return; }
  const b = KEYMAP[e.code]; if (!b) return; e.preventDefault(); if (!e.repeat) input('keyboard', b, true);
});
addEventListener('keyup', (e) => { const b = KEYMAP[e.code]; if (b) input('keyboard', b, false); });

// Mouse. Only the top layer (the open dialog, else the screen) reacts.
const activeLayer = () => (overlays.length ? { root: $('#overlay'), target: overlays[overlays.length - 1] } : { root: $('#app'), target: SCREENS[S.screen] });
function focusFromMouse(el) {
  const { root, target } = activeLayer();
  const f = el && el.closest('[data-f]');
  if (!f || !root.contains(f) || !target.setFocus || target.focusKey() === f.dataset.f) return !!f && root.contains(f);
  target.setFocus(f.dataset.f);
  mouseFocus = true;
  try { render(); } finally { mouseFocus = false; }
  return true;
}
addEventListener('mousemove', (e) => {
  document.body.classList.remove('no-pointer');
  if (e.movementX || e.movementY) focusFromMouse(e.target);
});
addEventListener('click', (e) => {
  if (e.button !== 0) return;
  const { root } = activeLayer();
  const btn = e.target.closest('[data-btn]');
  if (btn) return press('mouse', btn.dataset.btn);
  // Outside the open dialog: close it.
  if (overlays.length && !e.target.closest('#overlay .dialog')) return press('mouse', 'b');
  if (!root.contains(e.target)) return;
  if (e.target.closest('[data-join]') && S.screen === 'setup' && !overlays.length) { toggleKbm(); return render(); }
  const arrow = e.target.closest('.arrow');
  if (arrow && focusFromMouse(arrow)) return press('mouse', arrow.textContent === '◀' ? 'left' : 'right');
  if (focusFromMouse(e.target)) press('mouse', 'a');
});
addEventListener('contextmenu', (e) => { e.preventDefault(); press('mouse', 'b'); });

// ---------------------------------------------------------------- server events
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === 'hello') { S.pads = ev.pads; if (ev.session) { S.session = ev.session; S.screen = 'session'; } render(); }
    else if (ev.type === 'input') input(ev.pad, ev.btn, ev.down);
    else if (ev.type === 'pads') {
      S.pads = ev.pads;
      if (S.setup) S.setup.joined = S.setup.joined.filter(joinable);
      render();
    } else if (ev.type === 'session') {
      const prev = S.session;
      S.session = ev.session ? { ...ev.session, lines: ev.session.lines.length ? ev.session.lines : (prev ? prev.lines : []) } : null;
      if (S.session) S.screen = 'session';
      render();
    } else if (ev.type === 'log') { if (S.session) { S.session.lines.push(ev.line); if (S.session.lines.length > 400) S.session.lines.splice(0, 200); if (S.screen === 'session') render(); } }
    else if (ev.type === 'toast') toast(ev.text, ev.kind);
    else if (ev.type === 'games') loadGames();
  };
  es.onerror = () => { es.close(); setTimeout(connect, 1500); };
}

// Once saves.js and found.js are loaded too.
addEventListener('DOMContentLoaded', () => { render(); loadGames(); connect(); });
