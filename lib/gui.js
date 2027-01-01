// Controller-only GUI: a local web server plus a kiosk browser window.
// Input comes from evdev (lib/evdev.js) and reaches the page over server-sent events,
// so the GUI works with nothing but gamepads (e.g. Moonlight through Sunshine) and
// hears the "end session" combo while the games have focus.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');
const P = require('./paths');
const hub = require('./hub');
const games = require('./games');
const fixes = require('./fixes');
const session = require('./session');
const { steamInstalled } = require('./run');
const { gameProcesses, freeze, thaw } = require('./freeze');
const { manualFixes } = require('./manual');
const screens = require('./screens');
const speed = require('./speed');
const desktop = require('./desktop');
const { Pads } = require('./evdev');
const { loadHandler } = require('./handler-api');
const bluetooth = require('./bluetooth');
const { replug } = require('./replug');
const saves = require('./saves');
const settings = require('./settings');
const library = require('./library');
const savedb = require('./savedb');
const hidden = require('./hidden');
const solo = require('./solo');
const playerSteam = require('./player-steam');
const protondb = require('./protondb');
const playProton = require('./play-proton');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'gui');
const CLI = path.join(ROOT, 'bin', 'chimera-launcher');
const COVERS = path.join(P.DATA, 'covers');
const TITLE = 'Chimera Launcher';
const PANEL = 'Chimera player';      // the title of a player's menu or keyboard, before their number
const KEYBOARD_HOLD_MS = 400;        // both sticks held in
const MENU_HOLD_MS = 500;            // View + Menu
const END_HOLD_MS = 1500;
const KEEP_LOGS = 20;

// A log file per session, with times: Sunshine starts the GUI with its output thrown away, so without
// it nothing is left to tell a crash from a session that a controller ended. Returns a line writer.
function sessionLog(id) {
  const dir = path.join(P.DATA, 'logs');
  let file;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const old = fs.readdirSync(dir).filter((f) => /^session-.*\.log$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - KEEP_LOGS + 1))) fs.unlinkSync(path.join(dir, f));
    file = path.join(dir, `session-${new Date().toISOString().replace(/[:.]/g, '-')}-${id}.log`);
  } catch { return () => {}; }
  return (line) => { try { fs.appendFileSync(file, `${new Date().toLocaleTimeString('en-GB')} ${line}\n`); } catch { /* disk full or gone */ } };
}

const loadSettings = settings.load, saveSettings = settings.save;

// ---------------------------------------------------------------- games
const infoCache = new Map();
function gameInfo(meta, refresh = false) {
  if (!refresh && infoCache.has(meta.id)) return infoCache.get(meta.id);
  const dir = path.join(P.handlers, meta.id);
  let H = null, error = null;
  try { H = loadHandler(fs.readFileSync(path.join(dir, meta.script), 'utf8'), { scriptFolder: path.join(dir, meta.scriptFolder || ''), log: () => {} }); }
  catch (e) { error = e.message; }
  const g = H ? fixes.addOptions(H.game) : {};
  let exe = null;
  try { exe = H ? games.locate(g, null, meta.game) : null; } catch { /* unreadable library */ }
  const saved = (loadSettings().games || {})[meta.id] || {};
  const options = (g.Options || []).map((o) => {
    const type = o.values ? 'list' : typeof o.value === 'boolean' ? 'bool' : typeof o.value === 'number' ? 'number' : 'text';
    const def = o.defaultValue !== undefined ? o.defaultValue : o.values ? o.values[0] : o.value;
    const cur = Object.prototype.hasOwnProperty.call(saved.options || {}, o.key) ? saved.options[o.key] : def;
    return { key: o.key, name: o.name || o.key, desc: o.desc || '', type, values: o.values ? o.values.map(String) : null, value: String(cur) };
  });
  const info = {
    id: meta.id, solo: !!meta.solo, game: meta.game, title: meta.title, version: meta.version, maintainer: meta.maintainer,
    steamId: g.SteamID ? String(g.SteamID) : '', exe, exeName: g.ExecutableName || '', error, options,
    maxPlayers: Math.min(Number(g.MaxPlayersOneMonitor || g.MaxPlayers || meta.maxPlayers || 4), 16),
    notes: g.Description || '', hasCover: fs.existsSync(path.join(COVERS, meta.id + '.jpg')),
    ownSteam: !!(H && meta.solo && g.SteamID && fixes.fixFor(g).ownSteam),   // everyone has their own Steam: lib/player-steam.js
    settings: { people: saved.people || [], proton: saved.proton || '', layout: saved.layout || 'auto', noProtonfixes: !!saved.noProtonfixes, hostNetwork: !!saved.hostNetwork },
  };
  infoCache.set(meta.id, info);
  return info;
}

async function fetchCover(meta) {
  const file = path.join(COVERS, meta.id + '.jpg');
  if (fs.existsSync(file)) return false;
  if (meta.solo) {
    const from = library.posterFor({ appid: meta.appid, name: meta.game, root: meta.root });
    if (!from) return false;
    fs.mkdirSync(COVERS, { recursive: true }); fs.copyFileSync(from, file);
    return true;
  }
  let cover = meta.cover;
  if (!cover) {
    const { handler } = await hub.fetchHandler(meta.id);
    cover = handler.gameCover || '';
    const mf = path.join(P.handlers, meta.id, 'meta.json');
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    m.cover = cover; m.maxPlayers = handler.maxPlayers || 0;
    fs.writeFileSync(mf, JSON.stringify(m, null, 2));
  }
  if (!cover) return false;
  const res = await fetch(`https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${cover}.jpg`);
  if (!res.ok) return false;
  fs.mkdirSync(COVERS, { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return true;
}

// ---------------------------------------------------------------- server
// savesOnly: just the save manager (chimera-launcher saves).
function start({ savesOnly = false, port = Number(process.env.NL_GUI_PORT || 0), browser = true, windowed = /^(1|true|yes)$/i.test(process.env.NL_WINDOWED || ''), log = (m) => console.error(':: ' + m) } = {}) {
  const clients = new Set();
  const send = (type, data) => { const s = `data: ${JSON.stringify({ type, ...data })}\n\n`; for (const c of clients) c.write(s); };
  const pads = new Pads();
  bluetooth.watchPads(log);
  let sess = null;          // { proc, id, game, players, lines, state: 'running'|'stopping'|'ended', exit }
  let browserProc = null, quitting = false;
  const RUN = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'chimera-launcher-gui.'));
  const kwin = desktop.kwinAvailable();

  // Keep the GUI under the game windows while a session runs, and bring it back after.
  const guiWindow = (js) => {
    if (!kwin || !browserProc) return;
    desktop.kwinRun(RUN, `workspace.windowList().forEach(function (w) {
      if (w.caption.indexOf(${JSON.stringify(PANEL)}) === 0) return;
      if (w.pid !== ${browserProc.pid} && w.caption.indexOf(${JSON.stringify(TITLE)}) !== 0) return;
      ${js}
    });`);
  };

  const hasSteam = steamInstalled();
  const hubCache = new Map();
  const fakePads = [];   // NL_GUI_DEBUG=1: pretend controllers, for testing the page
  const padList = () => [...pads.list(), ...fakePads].map((p) => ({ ev: p.ev, name: p.name, type: p.type || 'xbox' }));
  const padLog = (m) => { log(m); if (sess && sess.state !== 'ended') sess.log(m); };
  pads.on('added', (p) => { padLog(`controller connected: ${p.name} (${p.ev})`); send('pads', { pads: padList() }); });
  pads.on('removed', (p) => { padLog(`controller disconnected: ${p.name} (${p.ev})`); send('pads', { pads: padList() }); });
  pads.on('warn', (m) => { log(m); send('toast', { text: m, kind: 'error' }); });

  // Holding View + Menu (evdev: select + start) on any controller pauses and opens the pause menu, or
  // closes Steam Big Picture. Both buttons are logged during a session, so a combo that did not work can
  // be told from one that never arrived.
  const holds = new Map(), sticks = new Map();
  const need = () => (sess && sess.kind === 'steam' ? END_HOLD_MS : MENU_HOLD_MS);
  pads.on('button', (pad, btn, down) => {
    send('input', { pad: pad.ev, btn, down });
    if (!sess || sess.state !== 'running') return;
    const combo = pads.isHeld(pad.ev, 'select') && pads.isHeld(pad.ev, 'start');
    const both = pads.isHeld(pad.ev, 'ls') && pads.isHeld(pad.ev, 'rs');
    if (both && !sticks.has(pad.ev)) sticks.set(pad.ev, setTimeout(() => { openPanel(pad, 'keyboard'); }, KEYBOARD_HOLD_MS));
    else if (!both && sticks.has(pad.ev)) { clearTimeout(sticks.get(pad.ev)); sticks.delete(pad.ev); }
    const h = holds.get(pad.ev);
    if (btn === 'select' || btn === 'start') sess.log(`${btn === 'select' ? 'View' : 'Menu'} ${down ? 'pressed' : 'released'} (${pad.name} ${pad.ev})`);
    if (combo && !h) {
      holds.set(pad.ev, { at: Date.now(), timer: setTimeout(() => {
        holds.delete(pad.ev);
        if (sess.kind === 'steam') stopSession(`controller: ${pad.name} ${pad.ev} held View + Menu`); else openPanel(pad, 'menu');
      }, need()) });
    } else if (!combo && h) {
      clearTimeout(h.timer); holds.delete(pad.ev);
      sess.log(`View + Menu let go after ${((Date.now() - h.at) / 1000).toFixed(1)} s, needs ${need() / 1000} s (${pad.name} ${pad.ev})`);
    }
  });

  // ---- a player's pause menu and keyboard, over their part of the screen (gui/panel.html). The menu
  // freezes every game, a keyboard only its player's. A frozen game's controller is kept from it, or it
  // would get all the presses at once afterwards.
  const PLAYERS = path.join(RUN, 'players');   // a file per player, written by lib/session.js once their window is there
  const panels = new Map();                    // player -> { ev, pad, all, mode, script }
  const frozen = new Set(), taken = new Set(), waiting = new Map();   // waiting: player -> text to type once thawed
  const place = (n) => { try { return JSON.parse(fs.readFileSync(path.join(PLAYERS, String(n)), 'utf8')); } catch { return null; } };
  // The player's part of a screen: { slot, cols, rows, screen }, or null for the whole of the screen in use.
  const spot = (n) => { if (sess.kind === 'split') return place(n); const screen = sess.screen === undefined ? (sess.screen = screens.soloScreen()) : sess.screen; return screen ? { slot: 0, cols: 1, rows: 1, screen, full: true } : null; };
  const players = () => (sess.kind === 'split' ? Array.from({ length: sess.players }, (_, i) => i + 1).filter(place) : [1]);

  function openPanel(pad, mode, note = '') {
    if (!sess || sess.state !== 'running' || sess.kind === 'steam' || (sess.kind === 'run' && !sess.lines.includes(':: the game is running'))) return;
    if (sess.kind === 'run' && ((mode === 'keyboard' && !canType()) || sess.forwarding)) return;
    if ([...panels.values()].some((p) => p.ev === pad.ev)) return;
    const own = sess.kind === 'split' ? (sess.pads || []).indexOf(pad.ev) + 1 : 1;
    const n = own || (mode === 'menu' ? 1 : 0);   // a controller nobody plays with can pause too
    if (!n || panels.has(n)) return;
    if (!players().includes(n)) { if (mode === 'menu') stopSession(`controller: ${pad.name} ${pad.ev} held View + Menu while the games were starting`); return; }
    const p = { ev: pad.ev, pad: pad.name, type: pad.type, all: mode === 'menu', mode, note, script: `chimera-launcher-panel-${process.pid}-${n}-${Date.now()}` };
    panels.set(n, p);
    sess.log(`player ${n} opened the ${mode} (${pad.name} ${pad.ev})`);
    freezing();
    if (kwin) desktop.kwinPanel(RUN, p.script, `${PANEL} ${n}`, spot(n));
    if (browser) openWindow(`http://127.0.0.1:${server.address().port}/panel.html?player=${n}`);
  }
  function closePanel(n) {
    const p = panels.get(n); if (!p) return;
    panels.delete(n);
    send('panel-closed', { player: n });
    if (sess) sess.log(`player ${n} closed the ${p.mode}`);
    if (kwin) {
      // Its script gives the focus back to the game once the window is gone.
      setTimeout(() => desktop.kwinUnload(p.script), quitting ? 0 : 2000);
      desktop.kwinRun(RUN, `workspace.windowList().forEach(function (w) { if (w.caption.indexOf(${JSON.stringify(`${PANEL} ${n}`)}) === 0) w.closeWindow(); });`);
    }
    freezing();
  }
  const closePanels = () => { waiting.clear(); for (const n of [...panels.keys()]) closePanel(n); };
  // Makes the frozen games and the held back controllers what the open menus and keyboards ask for.
  function freezing() {
    const on = sess && sess.state === 'running', all = on && [...panels.values()].some((p) => p.all);
    const want = new Set(!on ? [] : all ? players() : panels.keys());
    const evs = new Set([...panels.values()].map((p) => p.ev));
    if (sess && sess.kind === 'split') for (const n of want) if (sess.pads[n - 1] && sess.pads[n - 1] !== 'kbm') evs.add(sess.pads[n - 1]);
    const game = (n) => { const at = place(n); return () => (at ? gameProcesses(at.pid) : []); };
    for (const n of want) if (!frozen.has(n)) { applySpeed(n, true); frozen.add(n); if (sess.kind === 'run') process.kill(sess.proc.pid, 'SIGUSR2'); else freeze(game(n)); }
    for (const n of frozen) {
      if (want.has(n)) continue;
      frozen.delete(n); applySpeed(n);
      if (sess && sess.kind === 'run') { try { process.kill(sess.proc.pid, 'SIGHUP'); } catch { /* gone */ } } else thaw(game(n));
      if (on && waiting.has(n)) { const text = waiting.get(n); waiting.delete(n); setTimeout(() => typeText(n, text).catch((e) => { log(`keyboard: ${e.message}`); if (sess) sess.log(`player ${n}'s text was not typed: ${e.message}`); }), sess.kind === 'run' ? 1000 : 400); }
    }
    for (const ev of evs) if (!taken.has(ev)) { taken.add(ev); pads.grab(ev, true); }
    for (const ev of taken) if (!evs.has(ev)) { taken.delete(ev); pads.grab(ev, false); }
  }
  const canType = () => { try { fs.accessSync('/dev/uinput', fs.constants.W_OK); return !!process.env.DISPLAY; } catch { return false; } };
  // Whether the menu offers fast-forward: { forward, forwardNote: why not }.
  async function forwardInfo() {
    const on = Object.fromEntries(players().map((x) => [x, chosen(x)]));
    if (sess.kind === 'split') {
      const ok = players().some((x) => place(x).speed && speed.loaded(gameProcesses(place(x).pid)));
      // Turned on for everyone, and still on for all of them: the menu then turns it off for everyone too.
      return { speeds: on, everyone: !!sess.forEveryone && Object.values(on).every((k) => k > 1), forward: ok, forwardNote: ok ? null : 'This game did not load it' };
    }
    for (let i = 0; i < 20 && !place(1); i++) await new Promise((r) => setTimeout(r, 100));   // written once the game is frozen
    const why = speed.problem((place(1) || { pids: [] }).pids, sess.antiCheat);
    return { speeds: on, forward: !why, forwardNote: why };
  }
  // The game has to run while the library is loaded into it.
  async function forwardRun(p, k) {
    const s = sess, { pids } = place(1); s.forwarding = true;
    try {
      await new Promise((r) => setTimeout(r, 250));
      await speed.inject(pids);
      if (s.state !== 'running') return;
      s.injected = true; setSpeed([1], k); applySpeed(1);
    } catch (e) {
      s.log(`fast-forward did not work: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1500));   // until the old menu is gone
      s.forwarding = false;
      if (sess === s) openPanel({ ev: p.ev, name: p.pad, type: p.type }, 'menu', `Fast-forward did not work: ${e.message}`);
    } finally { s.forwarding = false; }
  }
  // Shows on the player's part of the screen that their game is fast-forwarding, for as long as it does.
  const badges = new Set();
  function badge(n, k) {
    if (!kwin) return;
    const name = `chimera-launcher-badge-${process.pid}-${n}`;
    if (badges.delete(n)) desktop.kwinUnload(name);
    if (k > 1 && desktop.kwinBadge(RUN, name, `\u25b6\u25b6 ${k}\u00d7 FAST-FORWARD`, 'View + Menu to turn it off', spot(n))) badges.add(n);
  }
  const clearBadges = () => { for (const n of [...badges]) badge(n, 1); };
  // The speed each player chose (sess.speeds) stays until it is turned off in the menu. While their game is
  // frozen it is held at 1 (sess.now), or the game's time would run on in big steps.
  const chosen = (n) => (sess && sess.speeds && sess.speeds[n]) || 1;
  function applySpeed(n, held = frozen.has(n)) {
    if (!sess) return;
    const k = held ? 1 : chosen(n), now = (sess.now = sess.now || {}), at = place(n);
    const file = sess.kind === 'run' ? sess.injected && speed.RUN : at && at.speed;
    if (!file || (now[n] || 1) === k) return;
    speed.set(file, k); now[n] = k; badge(n, k);
  }
  function setSpeed(list, k) {
    sess.speeds = sess.speeds || {};
    for (const n of list) if (chosen(n) !== k) { sess.speeds[n] = k; sess.log(`player ${n}: ${k > 1 ? `fast-forward on, ${k}x` : 'fast-forward off'}`); applySpeed(n); }
  }
  // Straight into the player's own X server, which works whichever window has the focus.
  // A normal game is on the desktop: there a virtual keyboard types into the window with the focus.
  function typeText(n, text) {
    return new Promise((resolve, reject) => {
      const at = place(n), own = sess.kind === 'run', dir = !own && at && `/proc/${at.pid}/root/tmp/.X11-unix`;
      let x; if (!own) try { x = fs.readdirSync(dir).filter((f) => /^X\d+$/.test(f)).sort()[0]; } catch { /* the game is gone */ }
      if (!own && !x) return reject(new Error('the game window is gone'));
      const p = spawn('python3', ['-I', path.join(__dirname, '../runtime/type-text.py'), ...(own ? [process.env.DISPLAY, 'uinput'] : [`unix:${dir}/${x}`])], { stdio: ['pipe', 'ignore', 'pipe'] });
      let err = ''; p.stderr.on('data', (d) => { err += d; }); p.stdin.on('error', () => {});
      p.on('error', reject); p.on('exit', (code) => (code ? reject(new Error(err.trim().split('\n').pop() || 'typing failed')) : resolve()));
      p.stdin.end(text);
    });
  }
  const panelOf = (n) => { const p = panels.get(Number(n)); if (!p) throw new Error('This menu is closed'); return p; };
  // Whose game the controller ev can be given to again: its player's, or if nobody plays with it (it can come back
  // under another name) those whose controller is gone.
  function replugFor(ev) {
    if (!sess || sess.kind !== 'split') return [];
    const n = sess.pads.indexOf(ev) + 1, here = new Set(padList().map((p) => p.ev));
    return n ? [n] : players().filter((x) => sess.pads[x - 1] !== 'kbm' && !here.has(sess.pads[x - 1]));
  }
  // The game has to run to notice it. What goes wrong is said in the menu, which opens again.
  async function replugRun(p, n) {
    const s = sess, at = place(n); s.replugs = s.replugs || {};
    let why = '';
    try {
      await new Promise((r) => setTimeout(r, 300));
      const r = await replug(at.pid, p.ev);
      if (s.replugs[n]) s.replugs[n]();
      s.replugs[n] = r.stop; s.pads[n - 1] = p.ev;
      s.log(`player ${n}: ${p.pad} (${p.ev}) is connected to the game again${r.taken ? '' : ', but the game does not read it yet'}`);
      if (!r.taken) why = 'The game does not react to the controller yet';
    } catch (e) { s.log(`player ${n}'s controller was not connected again: ${e.message}`); why = `The controller was not connected: ${e.message}`; }
    if (why && sess === s && s.state === 'running') openPanel({ ev: p.ev, name: p.pad, type: p.type }, 'menu', why);
  }
  const panelAct = {
    replug: (n, b) => { const p = panels.get(n); if (!replugFor(p.ev).includes(b.target)) throw new Error('That player has a controller'); replugRun(p, b.target); },
    resume: () => {},
    // replace: first empty the field that is in the game.
    text: (n, b) => {
      if (typeof b.text !== 'string' || b.text.length > 300) throw new Error('nothing to type');
      const t = (b.replace ? '\v' + '\b'.repeat(40) : '') + b.text.replace(/[^\P{C}]/gu, '') + (b.enter ? '\n' : '');
      if (t) waiting.set(n, t);
    },
    forward: (n, b) => { if (![1, 2, 4, 8].includes(b.speed)) throw new Error('no such speed'); if (sess.kind === 'run' && !sess.injected) return void forwardRun(panels.get(n), b.speed); sess.forEveryone = !!b.everyone && b.speed > 1; setSpeed(b.everyone ? players() : [n], b.speed); },
    end: (n) => stopSession(`player ${n}'s menu`),
  };
  pads.on('grabbed', (pad, r) => { if (r === 2) padLog(`${pad.name} (${pad.ev}) could not be kept from the game`); });
  pads.on('removed', (pad) => { taken.delete(pad.ev); for (const [n, p] of panels) if (p.ev === pad.ev) closePanel(n); });
  pads.on('added', () => freezing());

  const sessState = () => (sess ? { id: sess.id, kind: sess.kind, game: sess.game, players: sess.players, state: sess.state, exit: sess.exit, lines: sess.lines.slice(-200) } : null);

  // The save manager can make a player's prefix before the game was ever started. That can take
  // minutes, so it runs on its own and the page asks how it is going.
  let prep = null;   // { id, n, proc, pfx, done, error }
  // players: a list instead of n, one after the other, also for those another game set up (the lobby).
  // The Proton picked for a game: what to keep in the settings, and in args how to say it to the command line.
  // One that is gone since then is not an error: then it is automatic again.
  function protonOf(body, args) {
    const p = body.proton && protondb.find(String(body.proton)); if (!p) return {};
    args.push('--proton', p.id); return { proton: p.id };
  }
  function startPrepare({ id, n, players: list, noProtonfixes }) {
    if (sess && sess.state !== 'ended') throw new Error('End the session first');
    if (prep && !prep.done) throw new Error('A player is already being set up');
    if (list) {
      if (!Array.isArray(list) || !list.length || !list.every((x) => Number.isInteger(x) && x >= 1 && x <= 16)) throw new Error('no players to set up');
      if (!session.installedHandlers().some((h) => h.id === id)) throw new Error('no such game');
    } else {
      const s = saves.list(id);
      if (!s.supported || !s.missing.includes(n)) throw new Error('That player can not be set up here');
      list = [n]; noProtonfixes = (((loadSettings().games || {})[id]) || {}).noProtonfixes;
    }
    prep = { id, left: list.slice(1), noProtonfixes, done: false, error: null };
    prepareNext(prep, list[0]);
  }
  function prepareNext(p, n) {
    const args = [CLI, 'prepare', p.id, '-n', String(n)];
    if (p.noProtonfixes) args.push('--no-protonfixes');
    protonOf({ proton: ((loadSettings().games || {})[p.id] || {}).proton }, args);
    p.n = n; p.pfx = saves.prefixOf(p.id, n);
    let out = '', over = false;
    p.proc = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    for (const st of [p.proc.stdout, p.proc.stderr]) { st.setEncoding('utf8'); st.on('data', (d) => { out = (out + d).slice(-20000); process.stderr.write(d); }); }
    const end = (error) => {
      if (over) return;
      over = true;
      if (!error && !p.stopped && p.left.length) return prepareNext(p, p.left.shift());
      p.done = true; p.error = p.stopped ? 'Setup was stopped' : error;
    };
    p.proc.on('error', (e) => end(e.message));
    p.proc.on('exit', (code) => end(code === 0 ? null : (out.split('chimera-launcher: ')[1] || `Setup failed (code ${code})`).trim()));
  }
  function stopPrepare() {
    if (!prep || prep.done) return;
    prep.stopped = true;
    prep.proc.kill('SIGKILL');
    for (const pid of session.usingPrefixes([prep.pfx])) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }

  function startSession(body) {
    if (prep && !prep.done) throw new Error('A player is still being set up');
    if (sess && sess.state !== 'ended') throw new Error('a session is already running');
    const meta = session.installedHandlers().find((h) => h.id === body.id);
    if (!meta) throw new Error('no such game');
    // Each entry is a gamepad's event node, or 'kbm' for the keyboard-and-mouse player.
    const padsWanted = (body.pads || []).filter(Boolean);
    if (!padsWanted.length) throw new Error('no players have joined');
    if (padsWanted.filter((p) => p === 'kbm').length > 1) throw new Error('only one player can use the keyboard and mouse');
    const st = loadSettings();
    st.games = st.games || {};
    const args0 = [];
    // Someone new gets their number now, so that they are suggested for this place next time.
    const own = gameInfo(meta).ownSteam && playerSteam.assign(padsWanted.length, body.people || []);
    st.games[meta.id] = { ...(own ? { people: [...own, ...((st.games[meta.id] || {}).people || []).slice(own.length)] } : {}), ...protonOf(body, args0), options: body.options || {}, layout: body.layout || 'auto', noProtonfixes: !!body.noProtonfixes, hostNetwork: !!body.hostNetwork };
    saveSettings(st);
    infoCache.delete(meta.id);
    const args = [CLI, 'play', meta.id, '-n', String(padsWanted.length), ...args0];
    if (own && !settings.get().shaders) args.push('--no-shaders');
    padsWanted.forEach((ev, i) => { if (ev === 'kbm') args.push('--keyboard', String(i + 1)); else args.push('--pad', `${i + 1}=${ev}`); });
    for (const [k, v] of Object.entries(body.options || {})) args.push('-o', `${k}=${v}`);
    if (body.layout && body.layout !== 'auto') args.push('--layout', body.layout);
    if (own) own.forEach((id, i) => args.push('--person', `${i + 1}=${id}`));
    if (body.noProtonfixes) args.push('--no-protonfixes');
    if (body.hostNetwork) args.push('--host-network');
    if (body.dryRun && process.env.NL_GUI_DEBUG === '1') args.push('--dry-run');
    log(`starting: ${args.slice(1).join(' ')}`);
    if (!body.dryRun) settings.setPlayed(meta.id);
    follow(args, { id: meta.id, kind: 'split', game: meta.game, players: padsWanted.length, pads: padsWanted });
  }

  // Play a game the normal way, through Steam or Lutris (lib/run.js).
  function startRun(key) {
    if (sess && sess.state !== 'ended') throw new Error('a game is already running');
    if (prep && !prep.done) throw new Error('A player is still being set up');
    const g = detected(key);
    settings.setPlayed(key);
    try { speed.newRun(); } catch (e) { log(e.message); }
    follow([CLI, 'run', key], { id: key, kind: 'run', game: g.name, players: 1, antiCheat: g.antiCheat });
  }

  function startBigPicture() {
    if (sess && sess.state !== 'ended') throw new Error('a game is already running');
    if (prep && !prep.done) throw new Error('A player is still being set up');
    follow([CLI, 'bigpicture'], { id: 'bigpicture', kind: 'steam', game: 'Steam Big Picture', players: 1 });
  }

  // Run the command line program as the current session, and show its output.
  function follow(args, about) {
    fs.rmSync(PLAYERS, { recursive: true, force: true }); fs.mkdirSync(PLAYERS);
    const proc = spawn(process.execPath, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NL_GUI: '1', NL_PLAYERS: PLAYERS } });
    sess = { proc, ...about, lines: [], state: 'running', exit: null };
    const s = sess; let startedAt = 0;
    const slog = sessionLog(about.id);
    slog(`starting: ${args.slice(1).join(' ')}`);
    s.log = slog;
    const onLine = (line) => {
      line = line.replace(/\x1b\[[0-9;]*m/g, '');
      if (!line.trim()) return;
      s.lines.push(line);
      if (/^:: starting \d+ instances/.test(line)) startedAt = Date.now();
      if (s.lines.length > 2000) s.lines.splice(0, 1000);
      process.stderr.write(line + '\n');
      slog(line);
      send('log', { line });
    };
    for (const stream of [proc.stdout, proc.stderr]) {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (d) => { buf += d; const parts = buf.split('\n'); buf = parts.pop(); parts.forEach(onLine); });
      stream.on('end', () => { if (buf) onLine(buf); });
    }
    const gui = browserProc && `(w.pid === ${browserProc.pid} || w.caption.indexOf(${JSON.stringify(TITLE)}) === 0) && w.caption.indexOf(${JSON.stringify(PANEL)}) !== 0`;
    s.backdrop = about.kind === 'split' && kwin && gui ? `chimera-launcher-backdrop-${process.pid}-${Date.now()}` : null;
    if (s.backdrop) desktop.kwinBackdrop(RUN, s.backdrop, gui); else guiWindow('w.keepBelow = true;');
    send('session', { session: sessState() });
    proc.on('exit', (code, signal) => {
      clearTimeout(s.killTimer);
      closePanels();
      // The CLI's error is its "chimera-launcher: ..." line plus any lines after it.
      const at = s.lines.map((l) => l.startsWith('chimera-launcher: ')).lastIndexOf(true);
      // Every copy closed again by itself right after the start: say so, or it looks as if nothing happened.
      const soon = about.kind === 'split' && !s.stopReason && !code && startedAt && Date.now() - startedAt < 25000;
      const err = at < 0 ? soon && `chimera-launcher: The game closed by itself right after starting, for ${about.players > 1 ? 'every player' : 'the player'}.` : s.lines.slice(at).filter((l, i) => i === 0 || !/^(\[p\d+\]|:: )/.test(l)).join('\n');
      s.state = 'ended'; clearBadges();
      s.exit = { code, signal, stopped: !!s.stopReason, error: err ? err.slice('chimera-launcher: '.length) : (code && !s.stopReason ? `exited with code ${code}` : null) };
      log(`session ended (${signal || 'code ' + code})`);
      slog(`session ended (${signal || 'code ' + code}); ${s.stopReason ? 'stopped by: ' + s.stopReason : 'nobody stopped it: the games exited by themselves'}`);
      if (s.backdrop) desktop.kwinUnload(s.backdrop);
      guiWindow('w.keepBelow = false; w.keepAbove = false; w.minimized = false; workspace.activeWindow = w;');
      send('session', { session: sessState() });
      if (quitting) shutdown();
    });
  }

  function stopSession(reason) {
    if (!sess || sess.state !== 'running') return;
    sess.state = 'stopping';
    sess.stopReason = reason;
    closePanels();   // thaws the games, so they can end
    log(`ending session (${reason})`);
    sess.log(`ending session (${reason})`);
    send('session', { session: sessState() });
    try { process.kill(sess.proc.pid, 'SIGTERM'); } catch { /* gone */ }
    const pid = sess.proc.pid;
    sess.killTimer = setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }, 20000);
  }

  // ---- requests
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const readBody = (req) => new Promise((resolve, reject) => {
    let b = ''; req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };

  // Saves of a game: every change returns the new state. Not while a session is using them.
  const savesRoute = (act) => (q, body) => {
    if (sess && sess.state !== 'ended') throw new Error('End the session first');
    if (prep && !prep.done) throw new Error('A player is still being set up');
    const result = act(body);
    return { result: result === undefined ? null : result, saves: saves.list(body.id) };
  };

  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const gameOf = (m, info) => { const exe = m.solo ? m.exe : info.exe; return (exe && library.detect().find((x) => x.root && real(exe).startsWith(real(x.root) + '/'))) || null; };

  // Every game: those found on this PC and those with a Nucleus script, each once, with the ways to
  // play it. ids are the scripts and solo setups in the list, handlers the hub's other scripts for it.
  let looking = false;
  const OLD_ONLY = /\bonly\b[^.\n]{0,40}\b(old|older|outdated) version/i;   // what its author says about a script
  const allGames = (refresh) => {
    const found = library.detect(refresh), mine = session.installedHandlers().map((m) => ({ m, info: gameInfo(m) }));
    const { index, old } = library.savedIndex(), played = settings.load().played || {};
    // The hub's list is fetched behind the page's back, which is told when there is news.
    if ((old || refresh) && !looking) { looking = true; library.hubIndex(refresh).then(() => send('games', {}), (e) => log(`list of scripts: ${e.message}`)).finally(() => { setTimeout(() => { looking = false; }, 60000).unref(); }); }
    const ids = new Set(mine.map(({ m }) => m.id)), taken = new Set(), out = [];
    for (const g of found) {
      const hub_ = library.handlersFor(g, index);
      const own = mine.filter(({ m, info }) => !taken.has(m.id) && (gameOf(m, info) === g || hub_.some((h) => h.id === m.id)));
      for (const { m } of own) taken.add(m.id);
      const cover = own.find(({ info }) => info.hasCover), h = hub_.find((x) => x.cover);
      out.push({ key: g.key, name: g.name, source: g.source, playWith: g.playWith || null, exe: g.exe && g.root ? path.relative(g.root, g.exe) : null, root: g.root, antiCheat: g.antiCheat, emulator: g.emulator ? g.emulator.name : null,
        hidden: hidden.isHidden(g.key, g.hiddenBy), hiddenBy: g.hiddenBy, hero: !!(g.appid && library.steamHero(g.appid)),
        poster: library.posterFor(g) ? `/poster/${g.key}` : cover ? `/art/${cover.m.id}` : null, igdb: h ? h.cover : null,
        ids: own.map(({ m }) => m.id), oldOnly: own.map(({ m }) => m.id).filter((id) => OLD_ONLY.test((index.find((x) => x.id === id) || {}).description || '')), handlers: hub_.filter((x) => !ids.has(x.id)),
        lastPlayed: Math.max(g.lastPlayed || 0, played[g.key] || 0, ...own.map(({ m }) => played[m.id] || 0)) });
    }
    for (const { m, info } of mine) if (!taken.has(m.id)) out.push({ key: m.id, name: m.game, source: null, playWith: null, exe: null, root: null, hidden: hidden.isHidden(m.id, null), hiddenBy: null, hero: false,
      poster: info.hasCover ? `/art/${m.id}` : null, igdb: null, ids: [m.id], oldOnly: [], handlers: [], lastPlayed: played[m.id] || 0 });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };
  const withHidden = (m, info) => { const g = gameOf(m, info); return { ...info, key: g ? g.key : m.id, hidden: hidden.isHidden(g ? g.key : m.id, g && g.hiddenBy) }; };
  const detected = (key) => { const g = library.detect().find((x) => x.key === key); if (!g) throw new Error('That game is no longer there'); return g; };

  const steamGame = (key) => { const g = detected(key); if (g.playWith !== 'Steam' || !g.appid) throw new Error('This game is not started by Steam'); return String(g.appid); };
  const idle = () => { if (sess && sess.state !== 'ended') throw new Error('End the session first'); if (prep && !prep.done) throw new Error('A player is still being set up'); };
  const manual = manualFixes({ allGames: () => allGames(), detected: (key) => library.detect().find((x) => x.key === key) || null, idle, log });

  // The Screens page: what is connected, what is set, and where count players would be.
  const screensFor = (count) => { const n = Math.max(1, Math.min(8, Number(count) || 2)), all = kwin ? screens.list() : [], c = screens.config(); return { screens: all, config: c, count: n, spots: screens.arrange(n, { want: c.players[n], splits: c.splits, all }) }; };
  // Each screen shows its number while the Screens page is open. The page keeps asking for it, so it goes
  // away by itself if the page is gone.
  let numbers = [], numbersKey = '', numbersEnd = null, numbersCount = 0;
  const showNumbers = (on) => {
    clearTimeout(numbersEnd);
    const all = on && kwin ? screens.list() : [], key = JSON.stringify(all);
    if (all.length) numbersEnd = setTimeout(() => showNumbers(false), 10000);
    if (!all.length || key !== numbersKey) {
      for (const x of numbers) desktop.kwinUnload(x);
      numbers = all.map((s) => { const name = `chimera-launcher-number-${process.pid}-${++numbersCount}`; desktop.kwinNumber(RUN, name, s.name, s.number, s.label); return name; });
      numbersKey = all.length ? key : '';
    }
    return all.map((s) => s.name);
  };

  const routes = {
    ...manual.routes,
    'GET /api/screens': (q) => screensFor(q.get('count')),
    'POST /api/screens': (q, body) => { screens.setConfig(body); return screensFor(body.count); },
    'POST /api/screens/numbers': (q, body) => ({ screens: showNumbers(!!body.on) }),
    'GET /api/settings': () => ({ settings: settings.get() }),
    'POST /api/settings': (q, body) => {
      const s = settings.set(body);
      if ('folders' in body || 'steam' in body || 'lutris' in body || 'followHidden' in body) { library.detect(true); infoCache.clear(); }
      return { settings: s };
    },
    'GET /api/library': (q) => ({ games: allGames(q.get('refresh') === '1'), steam: hasSteam }),
    'POST /api/bigpicture': () => { startBigPicture(); return { session: sessState() }; },
    'POST /api/run': (q, body) => { startRun(body.key); return { session: sessState() }; },
    // The programs in a game's folder: a found game (key) or one in the list (id).
    'GET /api/programs': (q) => {
      const m = q.get('id') && session.installedHandlers().find((h) => h.id === q.get('id') && h.solo);
      const g = m ? { root: m.root, name: m.game } : detected(q.get('key'));
      return { programs: library.programs(g.root, g.name).slice(0, 40).map(({ rel, likely }) => ({ rel, likely })) };
    },
    // Set up solo split screen for a found game (key), a game in the list (id), or change its program (rel).
    'GET /api/steam': async () => ({ accounts: await playerSteam.accounts() }),
    'POST /api/steam/remove': async (q, body) => { idle(); playerSteam.remove(body.id); return { accounts: await playerSteam.accounts() }; },
    'POST /api/steam/saves/remove': async (q, body) => { idle(); playerSteam.removeSaves(body.id, body.appid); return { accounts: await playerSteam.accounts() }; },
    'POST /api/steam/shaders/clear': async (q, body) => { idle(); playerSteam.clearShaders(body.id); return { accounts: await playerSteam.accounts() }; },
    // The Protons on this PC, and what ProtonDB says about them for a game (lib/protondb.js).
    'GET /api/proton': async (q) => {
      const meta = session.installedHandlers().find((h) => h.id === q.get('id')); if (!meta) throw new Error('no such game');
      const id = gameInfo(meta).steamId, have = protondb.installed();
      return { installed: have.map((p) => ({ id: p.id, label: p.label })), advice: id ? protondb.advice(id, have) : [], rating: id ? await protondb.rating(id) : null, until: protondb.until() };
    },
    'POST /api/proton': (q, body) => {
      const st = loadSettings(), g = ((st.games = st.games || {})[body.id] = st.games[body.id] || {});
      if (body.proton) { if (!protondb.find(String(body.proton))) throw new Error('That Proton is no longer installed'); g.proton = String(body.proton); } else delete g.proton;
      saveSettings(st); infoCache.delete(body.id); return { ok: true };
    },
    // The same for playing alone: what Steam itself uses for a game (lib/play-proton.js).
    'GET /api/steam/proton': async (q) => {
      const id = steamGame(q.get('key')), have = protondb.installed();
      return { ...playProton.state(id), installed: have.map((p) => ({ id: p.id, label: p.label })), advice: protondb.advice(id, have), rating: await protondb.rating(id), until: protondb.until() };
    },
    'POST /api/steam/proton': async (q, body) => { idle(); return { done: await playProton.set(steamGame(body.key), String(body.proton || ''), !!body.restart, log) }; },
    'POST /api/steam/tinker': (q, body) => { playProton.setTinker(steamGame(body.key), String(body.proton)); return { ok: true }; },
    'GET /api/people': () => ({ people: playerSteam.people() }),
    'POST /api/people/remove': (q, body) => {
      if (sess && sess.state !== 'ended') throw new Error('End the session first');
      playerSteam.remove(body.id); return { people: playerSteam.people() };
    },
    'POST /api/solo': (q, body) => {
      const m = body.id && session.installedHandlers().find((h) => h.id === body.id);
      let g;
      if (m && m.solo) g = { name: m.game, root: m.root, exe: m.exe, appid: m.appid };
      else if (m) {
        const { exe } = gameInfo(m); if (!exe) throw new Error('Find the game folder first');
        const f = library.detect().find((x) => x.root && real(exe).startsWith(real(x.root) + '/'));
        if (!f) throw new Error('This game is not in Steam, Lutris or your game folders. Add its folder in Settings first.');
        g = { ...f, name: m.game };
      } else g = detected(body.key);
      const exe = body.rel ? path.join(g.root, body.rel) : g.exe;
      if (!exe) throw new Error('No Windows program was found for this game, so it cannot be started here');
      const meta = solo.create({ ...g, exe });
      const cover = path.join(COVERS, meta.id + '.jpg'), from = library.posterFor(g) || (m && path.join(COVERS, m.id + '.jpg'));
      if (!fs.existsSync(cover) && from && fs.existsSync(from)) { fs.mkdirSync(COVERS, { recursive: true }); fs.copyFileSync(from, cover); }
      infoCache.delete(meta.id);
      return { game: gameInfo(meta) };
    },
    'POST /api/saves/folder': savesRoute((b) => saves.setFolder(b.id, b.rel)),
    'POST /api/saves/location': savesRoute((b) => saves.setLocation(b.id, b.path || null)),
    'GET /api/saves': (q) => ({ saves: saves.list(q.get('id')) }),
    'POST /api/saves/setup': (q, body) => { startPrepare(body); return { ok: true }; },
    'GET /api/prepared': (q) => ({ ready: Array.from({ length: 8 }, (_, i) => i + 1).filter((n) => session.isPrepared(q.get('id'), n)) }),
    'GET /api/saves/setup': () => (prep ? { done: prep.done, failed: prep.error, n: prep.n } : { done: true, failed: 'Setup was stopped' }),
    'POST /api/saves/setup/stop': () => { stopPrepare(); return { ok: true }; },
    'POST /api/saves/give': savesRoute((b) => saves.give(b.id, b.from, b.to, b.character)),
    'POST /api/saves/swap': savesRoute((b) => saves.swap(b.id, b.a, b.b)),
    'POST /api/saves/fresh': savesRoute((b) => saves.fresh(b.id, b.key)),
    'POST /api/saves/keep': savesRoute((b) => saves.keep(b.id, b.key, b.name)),
    'POST /api/saves/import': savesRoute((b) => saves.importFolder(b.id, b.path, b.name)),
    'POST /api/saves/export': savesRoute((b) => saves.exportFolder(b.id, b.key, b.path, b.name)),
    'POST /api/saves/export/rename': savesRoute((b) => saves.renameExport(b.id, b.label, b.name)),
    'POST /api/saves/export/delete': savesRoute((b) => saves.deleteExports(b.id, b.labels)),
    'POST /api/saves/restore': savesRoute((b) => saves.restore(b.id, b.key)),
    'POST /api/saves/forget': savesRoute((b) => saves.forget(b.id, b.key)),
    'GET /api/state': () => ({ pads: padList(), session: sessState(), title: TITLE, kwin }),
    'GET /api/games': (q) => ({ games: session.installedHandlers().sort((a, b) => a.game.localeCompare(b.game)).map((m) => withHidden(m, gameInfo(m, q.get('refresh') === '1'))) }),
    'POST /api/hide': (q, body) => { hidden.setHidden(body.key, body.hidden); return { ok: true }; },
    'GET /api/hub': async (q) => {
      const installed = new Set(session.installedHandlers().map((h) => h.id));
      const key = (q.get('q') || '').trim().toLowerCase();
      const hit = hubCache.get(key);
      const hs = hit && Date.now() - hit.at < 600000 ? hit.hs : await hub.search(key, 60);
      hubCache.set(key, { at: Date.now(), hs });
      return { handlers: hs.filter((h) => !h.private).map((h) => ({ ...library.card(h), installed: installed.has(h._id) })) };
    },
    'POST /api/install': async (q, body) => {
      const m = await session.installHandler(body.id, (t) => { log(t); send('toast', { text: t }); });
      try { await fetchCover(m); } catch { /* no art */ }
      infoCache.delete(m.id);
      return { game: gameInfo(m) };
    },
    'POST /api/uninstall': (q, body) => {
      const m = session.installedHandlers().find((h) => h.id === body.id);
      if (!m) throw new Error('no such game');
      fs.rmSync(path.join(P.handlers, m.id), { recursive: true, force: true });
      fs.rmSync(path.join(COVERS, m.id + '.jpg'), { force: true });
      infoCache.delete(m.id);
      return { ok: true };
    },
    'GET /api/dir': (q) => {
      let dir = q.get('path') || os.homedir();
      try { if (!fs.statSync(dir).isDirectory()) dir = path.dirname(dir); } catch { dir = os.homedir(); }
      let dirs = [];
      try { dirs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b)); } catch { /* unreadable */ }
      const want = (q.get('exe') || '').toLowerCase();
      let hasExe = false;
      try { hasExe = !!want && fs.readdirSync(dir).some((f) => f.toLowerCase() === want); } catch { /* unreadable */ }
      const places = [['Home', os.homedir()], ...games.steamLibraries().map((l) => ['Steam library', path.join(l, 'steamapps/common')]), ['Drives', '/run/media/' + os.userInfo().username], ['/mnt', '/mnt']]
        .filter(([, p]) => fs.existsSync(p)).map(([name, p]) => ({ name, path: p }));
      const kinds = (q.get('files') || '').split(',').filter(Boolean);   // also the files of these types
      let files = []; if (kinds.length) try { files = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && (kinds.includes('*') || kinds.includes(path.extname(e.name).slice(1).toLowerCase()))).map((e) => e.name).sort((a, b) => a.localeCompare(b)); } catch { /* unreadable */ }
      return { path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), dirs, hasExe, places, files };
    },
    'POST /api/locate': (q, body) => {
      const m = session.installedHandlers().find((h) => h.id === body.id);
      if (!m) throw new Error('no such game');
      const dir = path.join(P.handlers, m.id);
      const H = loadHandler(fs.readFileSync(path.join(dir, m.script), 'utf8'), { scriptFolder: path.join(dir, m.scriptFolder || ''), log: () => {} });
      const exe = games.locate(H.game, body.path);
      if (!exe) {
        const near = games.findExe(body.path, H.game.ExecutableName, []);
        throw new Error(near ? `Found ${near}, but without the files that identify this game. If it is the right one, open its folder and use that.`
          : `${H.game.ExecutableName} is not in that folder or below it`);
      }
      infoCache.delete(m.id);
      return { game: gameInfo(m) };
    },
    'POST /api/play': (q, body) => { startSession(body); return { session: sessState() }; },
    'GET /api/panel': async (q) => { const p = panelOf(q.get('player')); return { ev: p.ev, pad: p.pad, type: p.type, mode: p.mode, game: sess.game, kind: sess.kind, players: sess.players, note: p.note, replug: replugFor(p.ev), own: sess.kind === 'split' && sess.pads.includes(p.ev), keyboard: sess.kind === 'split' || canType(), ...await forwardInfo() }; },
    'POST /api/panel': (q, body) => { const n = Number(body.player); panelOf(n); if (!Object.hasOwn(panelAct, body.act)) throw new Error('unknown action'); panelAct[body.act](n, body); if (!body.stay) closePanel(n); return { ok: true }; },
    'POST /api/stop': () => { stopSession('menu'); return { ok: true }; },
    'POST /api/dismiss': () => { if (sess && sess.state === 'ended') sess = null; return { ok: true }; },
    'POST /api/quit': () => { setTimeout(() => quit(), 100); return { ok: true }; },
    // For testing without a controller: inject a button press.
    'POST /api/debug/input': (q, body) => {
      if (process.env.NL_GUI_DEBUG !== '1') throw new Error('set NL_GUI_DEBUG=1');
      send('input', { pad: body.pad || 'debug', btn: body.btn, down: body.down !== false }); return { ok: true }; },
    'POST /api/debug/pad': (q, body) => {
      if (process.env.NL_GUI_DEBUG !== '1') throw new Error('set NL_GUI_DEBUG=1');
      fakePads.push({ ev: body.ev, name: body.name || 'Test pad', type: body.type }); send('pads', { pads: padList() }); return { ok: true };
    },
  };

  // Only this app's own pages may ask: a web page open in a browser on this PC could otherwise do it too.
  const LOCAL = /^(127\.0\.0\.1|localhost)(:\d+)?$/;
  const ours = (req) => LOCAL.test(req.headers.host || '') && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`) && !/^(cross-site|same-site)$/.test(req.headers['sec-fetch-site'] || '');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (!ours(req)) { res.writeHead(403); return res.end('not allowed'); }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', pads: padList(), session: sessState() })}\n\n`);
        clients.add(res);
        const n = Number(url.searchParams.get('panel')), p = n && panels.get(n);
        req.on('close', () => { clients.delete(res); if (p && panels.get(n) === p) closePanel(n); });   // its window was closed
        return;
      }
      const poster = /^\/poster\/([0-9a-f]{12})$/.exec(url.pathname);
      if (poster) {
        const g = library.detect().find((x) => x.key === poster[1]), f = g && library.posterFor(g);
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' });
        return fs.createReadStream(f).pipe(res);
      }
      if (url.pathname === '/steam-logo') {   // the one that came with Steam here
        const f = ['/usr/share/icons/hicolor/256x256/apps/steam.png', '/var/lib/flatpak/exports/share/icons/hicolor/256x256/apps/com.valvesoftware.Steam.png',
          path.join(os.homedir(), '.local/share/flatpak/exports/share/icons/hicolor/256x256/apps/com.valvesoftware.Steam.png'), '/usr/share/pixmaps/steam.png'].find((x) => fs.existsSync(x));
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=86400' });
        return fs.createReadStream(f).pipe(res);
      }
      const hero = /^\/hero\/([0-9a-f]{12})$/.exec(url.pathname);
      if (hero) {
        const g = library.detect().find((x) => x.key === hero[1]), f = g && g.appid && library.steamHero(g.appid);
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' });
        return fs.createReadStream(f).pipe(res);
      }
      const art = /^\/art\/([A-Za-z0-9]+)$/.exec(url.pathname);
      if (art) {
        const f = path.join(COVERS, art[1] + '.jpg');
        if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' });
        return fs.createReadStream(f).pipe(res);
      }
      const route = routes[`${req.method} ${url.pathname}`];
      if (route) {
        const body = req.method === 'POST' ? await readBody(req) : {};
        return json(res, 200, await route(url.searchParams, body));
      }
      const file = path.join(WEB, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^\/+/, ''));
      if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      log(`${req.method} ${url.pathname}: ${e.message}`);
      json(res, 500, { error: e.message });
    }
  });

  const used = browsers();   // kept: a change in the settings is for the next start
  // Another window of the browser that is open already.
  function openWindow(url) {
    const { chromium, firefox } = used, profile = path.join(P.DATA, profileOf(used, savesOnly));
    const p = chromium ? spawn(chromium, [`--app=${url}`, `--user-data-dir=${profile}`, '--ozone-platform-hint=auto', '--class=chimera-launcher'], { stdio: 'ignore', detached: true })
      : spawn(firefox, ['--profile', profile, '--new-window', url], { stdio: 'ignore', detached: true });
    p.on('error', (e) => log(`browser: ${e.message}`)); p.unref();
  }

  function shutdown() {
    clearBadges(); showNumbers(false);
    pads.stop();
    for (const c of clients) c.end();
    server.close();
    if (browserProc) try { browserProc.kill('SIGTERM'); } catch { /* gone */ }
    fs.rmSync(RUN, { recursive: true, force: true });
    setTimeout(() => process.exit(0), 300).unref();
  }
  // Quitting with a session running ends the session first, then exits.
  function quit() {
    if (quitting) return;
    quitting = true;
    stopPrepare(); manual.stop();
    if (sess && sess.state !== 'ended') { stopSession('quit'); if (sess.state === 'ended') shutdown(); }
    else shutdown();
  }
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
  process.on('SIGHUP', quit);

  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}/${savesOnly ? '?saves' : ''}`;
    log(`GUI at ${url}`);
    pads.start();
    savedb.update().catch((e) => log(`list of save folders: ${e.message}`));
    // Cover art for installed games, in the background.
    (async () => {
      for (const m of session.installedHandlers()) {
        try { if (await fetchCover(m)) { infoCache.delete(m.id); send('games', {}); } } catch (e) { log(`cover for ${m.game}: ${e.message}`); }
      }
    })();
    if (browser) browserProc = launchBrowser(url, log, windowed, used, profileOf(used, savesOnly), () => { browserProc = null; if (!sess || sess.state === 'ended') quit(); else log('browser closed; the session keeps running'); });
  });
  return server;
}

// A set choice that is not installed counts as automatic.
const profileOf = ({ chromium }, savesOnly) => (savesOnly ? 'saves-browser' : 'gui-browser') + (chromium ? '' : '-firefox');
function browsers() {
  const which = (c) => { try { return require('child_process').execFileSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).trim(); } catch { return ''; } };
  const set = settings.get().browser, want = process.env.NL_BROWSER || (set === 'firefox' && which('firefox') ? 'firefox' : '');
  const chromium = (want && !/firefox/.test(want) && (which(want) || want)) || (!want && ['chromium-browser', 'chromium', 'google-chrome-stable', 'google-chrome', 'brave-browser'].map(which).find(Boolean));
  return { chromium, firefox: chromium ? '' : (want && (which(want) || want)) || which('firefox') };
}
// A fullscreen app window (or a normal resizable one when windowed).
// Settings > Browser picks the browser, or NL_BROWSER does (chromium, firefox or a path).
function launchBrowser(url, log, windowed, { chromium, firefox }, profileName, onExit) {
  const profile = path.join(P.DATA, profileName);
  fs.mkdirSync(profile, { recursive: true });
  let cmd, args;
  if (chromium) {
    cmd = chromium;
    args = [`--app=${url}`, ...(windowed ? ['--window-size=1280,720'] : ['--kiosk']), `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
      '--password-store=basic', '--disable-features=Translate,MediaRouter', '--disable-session-crashed-bubble',
      '--hide-crash-restore-bubble', '--noerrdialogs', '--disable-pinch', '--overscroll-history-navigation=0',
      '--autoplay-policy=no-user-gesture-required', '--ozone-platform-hint=auto', '--class=chimera-launcher'];
  } else {
    cmd = firefox;
    if (!cmd) { log('no browser found (install chromium, or set NL_BROWSER); open the URL above yourself'); return null; }
    args = ['--new-instance', '--profile', profile, ...(windowed ? ['--width', '1280', '--height', '720'] : ['--kiosk']), url];
  }
  log(`opening ${path.basename(cmd)}${windowed ? ' (windowed)' : ''}`);
  const p = spawn(cmd, args, { stdio: 'ignore' });
  p.on('error', (e) => { log(`browser: ${e.message}`); onExit(); });
  p.on('exit', onExit);
  return p;
}

module.exports = { start, TITLE };
