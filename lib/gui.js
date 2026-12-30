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
const session = require('./session');
const desktop = require('./desktop');
const { Pads } = require('./evdev');
const { loadHandler } = require('./handler-api');
const bluetooth = require('./bluetooth');
const saves = require('./saves');
const settings = require('./settings');
const library = require('./library');
const savedb = require('./savedb');
const hidden = require('./hidden');
const solo = require('./solo');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'gui');
const CLI = path.join(ROOT, 'bin', 'nucleus-linux');
const COVERS = path.join(P.DATA, 'covers');
const TITLE = 'Nucleus Co-op';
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
  const g = H ? H.game : {};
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
    settings: { layout: saved.layout || 'auto', noProtonfixes: !!saved.noProtonfixes, hostNetwork: !!saved.hostNetwork },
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
// savesOnly: just the save manager (nucleus-linux saves).
function start({ savesOnly = false, port = Number(process.env.NL_GUI_PORT || 0), browser = true, windowed = /^(1|true|yes)$/i.test(process.env.NL_WINDOWED || ''), log = (m) => console.error(':: ' + m) } = {}) {
  const clients = new Set();
  const send = (type, data) => { const s = `data: ${JSON.stringify({ type, ...data })}\n\n`; for (const c of clients) c.write(s); };
  const pads = new Pads();
  bluetooth.watchPads(log);
  let sess = null;          // { proc, id, game, players, lines, state: 'running'|'stopping'|'ended', exit }
  let browserProc = null, quitting = false;
  const RUN = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'nucleus-linux-gui.'));
  const kwin = desktop.kwinAvailable();

  // Keep the GUI under the game windows while a session runs, and bring it back after.
  const guiWindow = (js) => {
    if (!kwin || !browserProc) return;
    desktop.kwinRun(RUN, `workspace.windowList().forEach(function (w) {
      if (w.pid !== ${browserProc.pid} && w.caption.indexOf(${JSON.stringify(TITLE)}) !== 0) return;
      ${js}
    });`);
  };

  const hubCache = new Map();
  const fakePads = [];   // NL_GUI_DEBUG=1: pretend controllers, for testing the page
  const padList = () => [...pads.list(), ...fakePads].map((p) => ({ ev: p.ev, name: p.name }));
  const padLog = (m) => { log(m); if (sess && sess.state !== 'ended') sess.log(m); };
  pads.on('added', (p) => { padLog(`controller connected: ${p.name} (${p.ev})`); send('pads', { pads: padList() }); });
  pads.on('removed', (p) => { padLog(`controller disconnected: ${p.name} (${p.ev})`); send('pads', { pads: padList() }); });
  pads.on('warn', (m) => { log(m); send('toast', { text: m, kind: 'error' }); });

  // End-session combo: hold View + Menu (evdev: select + start) on any controller. Both buttons are
  // logged during a session, so a combo that did not work can be told from one that never arrived.
  const holds = new Map();
  pads.on('button', (pad, btn, down) => {
    send('input', { pad: pad.ev, btn, down });
    if (!sess || sess.state !== 'running') return;
    const combo = pads.isHeld(pad.ev, 'select') && pads.isHeld(pad.ev, 'start');
    const h = holds.get(pad.ev);
    if (btn === 'select' || btn === 'start') sess.log(`${btn === 'select' ? 'View' : 'Menu'} ${down ? 'pressed' : 'released'} (${pad.name} ${pad.ev})`);
    if (combo && !h) {
      holds.set(pad.ev, { at: Date.now(), timer: setTimeout(() => { holds.delete(pad.ev); stopSession(`controller: ${pad.name} ${pad.ev} held View + Menu`); }, END_HOLD_MS) });
    } else if (!combo && h) {
      clearTimeout(h.timer); holds.delete(pad.ev);
      sess.log(`end-session combo let go after ${((Date.now() - h.at) / 1000).toFixed(1)} s, needs ${END_HOLD_MS / 1000} s (${pad.name} ${pad.ev})`);
    }
  });

  const sessState = () => (sess ? { id: sess.id, kind: sess.kind, game: sess.game, players: sess.players, state: sess.state, exit: sess.exit, lines: sess.lines.slice(-200) } : null);

  // The save manager can make a player's prefix before the game was ever started. That can take
  // minutes, so it runs on its own and the page asks how it is going.
  let prep = null;   // { id, n, proc, pfx, done, error }
  function startPrepare({ id, n }) {
    if (sess && sess.state !== 'ended') throw new Error('End the session first');
    if (prep && !prep.done) throw new Error('A player is already being set up');
    const s = saves.list(id);
    if (!s.supported || !s.missing.includes(n)) throw new Error('That player can not be set up here');
    const args = [CLI, 'prepare', id, '-n', String(n)];
    if ((((loadSettings().games || {})[id]) || {}).noProtonfixes) args.push('--no-protonfixes');
    const p = prep = { id, n, pfx: saves.prefixOf(id, n), done: false, error: null };
    let out = '';
    p.proc = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    for (const st of [p.proc.stdout, p.proc.stderr]) { st.setEncoding('utf8'); st.on('data', (d) => { out = (out + d).slice(-20000); process.stderr.write(d); }); }
    const end = (error) => { if (!p.done) { p.done = true; p.error = p.stopped ? 'Setup was stopped' : error; } };
    p.proc.on('error', (e) => end(e.message));
    p.proc.on('exit', (code) => end(code === 0 ? null : (out.split('nucleus-linux: ')[1] || `Setup failed (code ${code})`).trim()));
  }
  function stopPrepare() {
    if (!prep || prep.done) return;
    prep.stopped = true;
    prep.proc.kill('SIGKILL');
    for (const pid of session.usingPrefixes([prep.pfx])) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }

  function startSession(body) {
    if (prep && !prep.done) throw new Error('A player is still being set up in the save manager');
    if (sess && sess.state !== 'ended') throw new Error('a session is already running');
    const meta = session.installedHandlers().find((h) => h.id === body.id);
    if (!meta) throw new Error('no such game');
    // Each entry is a gamepad's event node, or 'kbm' for the keyboard-and-mouse player.
    const padsWanted = (body.pads || []).filter(Boolean);
    if (!padsWanted.length) throw new Error('no players have joined');
    if (padsWanted.filter((p) => p === 'kbm').length > 1) throw new Error('only one player can use the keyboard and mouse');
    const st = loadSettings();
    st.games = st.games || {};
    st.games[meta.id] = { options: body.options || {}, layout: body.layout || 'auto', noProtonfixes: !!body.noProtonfixes, hostNetwork: !!body.hostNetwork };
    saveSettings(st);
    infoCache.delete(meta.id);
    const args = [CLI, 'play', meta.id, '-n', String(padsWanted.length)];
    padsWanted.forEach((ev, i) => { if (ev === 'kbm') args.push('--keyboard', String(i + 1)); else args.push('--pad', `${i + 1}=${ev}`); });
    for (const [k, v] of Object.entries(body.options || {})) args.push('-o', `${k}=${v}`);
    if (body.layout && body.layout !== 'auto') args.push('--layout', body.layout);
    if (body.noProtonfixes) args.push('--no-protonfixes');
    if (body.hostNetwork) args.push('--host-network');
    if (body.dryRun && process.env.NL_GUI_DEBUG === '1') args.push('--dry-run');
    log(`starting: ${args.slice(1).join(' ')}`);
    if (!body.dryRun) settings.setPlayed(meta.id);
    follow(args, { id: meta.id, kind: 'split', game: meta.game, players: padsWanted.length });
  }

  // Play a game the normal way, through Steam or Lutris (lib/run.js).
  function startRun(key) {
    if (sess && sess.state !== 'ended') throw new Error('a game is already running');
    if (prep && !prep.done) throw new Error('A player is still being set up in the save manager');
    const g = detected(key);
    if (!g.playWith) throw new Error(`${g.name} can only be played in split screen here`);
    settings.setPlayed(key);
    follow([CLI, 'run', key], { id: key, kind: 'run', game: g.name, players: 1 });
  }

  // Run the command line program as the current session, and show its output.
  function follow(args, about) {
    const proc = spawn(process.execPath, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NL_GUI: '1' } });
    sess = { proc, ...about, lines: [], state: 'running', exit: null };
    const s = sess;
    const slog = sessionLog(about.id);
    slog(`starting: ${args.slice(1).join(' ')}`);
    s.log = slog;
    const onLine = (line) => {
      line = line.replace(/\x1b\[[0-9;]*m/g, '');
      if (!line.trim()) return;
      s.lines.push(line);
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
    guiWindow('w.keepBelow = true;');
    send('session', { session: sessState() });
    proc.on('exit', (code, signal) => {
      clearTimeout(s.killTimer);
      // The CLI's error is its "nucleus-linux: ..." line plus any lines after it.
      const at = s.lines.map((l) => l.startsWith('nucleus-linux: ')).lastIndexOf(true);
      const err = at < 0 ? null : s.lines.slice(at).filter((l, i) => i === 0 || !/^(\[p\d+\]|:: )/.test(l)).join('\n');
      s.state = 'ended';
      s.exit = { code, signal, stopped: !!s.stopReason, error: err ? err.slice(15) : (code && !s.stopReason ? `exited with code ${code}` : null) };
      log(`session ended (${signal || 'code ' + code})`);
      slog(`session ended (${signal || 'code ' + code}); ${s.stopReason ? 'stopped by: ' + s.stopReason : 'nobody stopped it: the games exited by themselves'}`);
      guiWindow('w.keepBelow = false; w.minimized = false; workspace.activeWindow = w;');
      send('session', { session: sessState() });
      if (quitting) shutdown();
    });
  }

  function stopSession(reason) {
    if (!sess || sess.state !== 'running') return;
    sess.state = 'stopping';
    sess.stopReason = reason;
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
      out.push({ key: g.key, name: g.name, source: g.source, playWith: g.playWith || null, exe: g.exe && g.root ? path.relative(g.root, g.exe) : null, root: g.root, antiCheat: g.antiCheat,
        hidden: hidden.isHidden(g.key, g.hiddenBy), hiddenBy: g.hiddenBy, hero: !!(g.appid && library.steamHero(g.appid)),
        poster: library.posterFor(g) ? `/poster/${g.key}` : cover ? `/art/${cover.m.id}` : null, igdb: h ? h.cover : null,
        ids: own.map(({ m }) => m.id), handlers: hub_.filter((x) => !ids.has(x.id)),
        lastPlayed: Math.max(g.lastPlayed || 0, played[g.key] || 0, ...own.map(({ m }) => played[m.id] || 0)) });
    }
    for (const { m, info } of mine) if (!taken.has(m.id)) out.push({ key: m.id, name: m.game, source: null, playWith: null, exe: null, root: null, hidden: hidden.isHidden(m.id, null), hiddenBy: null, hero: false,
      poster: info.hasCover ? `/art/${m.id}` : null, igdb: null, ids: [m.id], handlers: [], lastPlayed: played[m.id] || 0 });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };
  const withHidden = (m, info) => { const g = gameOf(m, info); return { ...info, key: g ? g.key : m.id, hidden: hidden.isHidden(g ? g.key : m.id, g && g.hiddenBy) }; };
  const detected = (key) => { const g = library.detect().find((x) => x.key === key); if (!g) throw new Error('That game is no longer there'); return g; };

  const routes = {
    'GET /api/settings': () => ({ settings: settings.get() }),
    'POST /api/settings': (q, body) => {
      const s = settings.set(body);
      if ('folders' in body || 'steam' in body || 'lutris' in body || 'followHidden' in body) { library.detect(true); infoCache.clear(); }
      return { settings: s };
    },
    'GET /api/library': (q) => ({ games: allGames(q.get('refresh') === '1') }),
    'POST /api/run': (q, body) => { startRun(body.key); return { session: sessState() }; },
    // The programs in a game's folder: a found game (key) or one in the list (id).
    'GET /api/programs': (q) => {
      const m = q.get('id') && session.installedHandlers().find((h) => h.id === q.get('id') && h.solo);
      const g = m ? { root: m.root, name: m.game } : detected(q.get('key'));
      return { programs: library.programs(g.root, g.name).slice(0, 40).map(({ rel, likely }) => ({ rel, likely })) };
    },
    // Set up solo split screen for a found game (key), a game in the list (id), or change its program (rel).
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
    'GET /api/saves/setup': () => (prep ? { done: prep.done, failed: prep.error } : { done: true, failed: 'Setup was stopped' }),
    'POST /api/saves/setup/stop': () => { stopPrepare(); return { ok: true }; },
    'POST /api/saves/give': savesRoute((b) => saves.give(b.id, b.from, b.to, b.character)),
    'POST /api/saves/swap': savesRoute((b) => saves.swap(b.id, b.a, b.b)),
    'POST /api/saves/fresh': savesRoute((b) => saves.fresh(b.id, b.key)),
    'POST /api/saves/keep': savesRoute((b) => saves.keep(b.id, b.key, b.name)),
    'POST /api/saves/import': savesRoute((b) => saves.importFolder(b.id, b.path, b.name)),
    'POST /api/saves/export': savesRoute((b) => saves.exportFolder(b.id, b.key, b.path)),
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
      return { path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), dirs, hasExe, places };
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
    'POST /api/stop': () => { stopSession('menu'); return { ok: true }; },
    'POST /api/dismiss': () => { if (sess && sess.state === 'ended') sess = null; return { ok: true }; },
    'POST /api/quit': () => { setTimeout(() => quit(), 100); return { ok: true }; },
    // For testing without a controller: inject a button press.
    'POST /api/debug/input': (q, body) => {
      if (process.env.NL_GUI_DEBUG !== '1') throw new Error('set NL_GUI_DEBUG=1');
      send('input', { pad: body.pad || 'debug', btn: body.btn, down: body.down !== false }); return { ok: true }; },
    'POST /api/debug/pad': (q, body) => {
      if (process.env.NL_GUI_DEBUG !== '1') throw new Error('set NL_GUI_DEBUG=1');
      fakePads.push({ ev: body.ev, name: body.name || 'Test pad' }); send('pads', { pads: padList() }); return { ok: true };
    },
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', pads: padList(), session: sessState() })}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      const poster = /^\/poster\/([0-9a-f]{12})$/.exec(url.pathname);
      if (poster) {
        const g = library.detect().find((x) => x.key === poster[1]), f = g && library.posterFor(g);
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' });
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

  function shutdown() {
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
    stopPrepare();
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
    if (browser) browserProc = launchBrowser(url, log, windowed, savesOnly ? 'saves-browser' : 'gui-browser', () => { browserProc = null; if (!sess || sess.state === 'ended') quit(); else log('browser closed; the session keeps running'); });
  });
  return server;
}

// A fullscreen app window (or a normal resizable one when windowed).
// NL_BROWSER picks the browser (chromium, firefox or a path).
function launchBrowser(url, log, windowed, profileName, onExit) {
  const which = (c) => { try { return require('child_process').execFileSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).trim(); } catch { return ''; } };
  const want = process.env.NL_BROWSER || '';
  const profile = path.join(P.DATA, profileName);
  fs.mkdirSync(profile, { recursive: true });
  let cmd, args;
  const chromium = (want && !/firefox/.test(want) && (which(want) || want)) || (!want && ['chromium-browser', 'chromium', 'google-chrome-stable', 'google-chrome', 'brave-browser'].map(which).find(Boolean));
  if (chromium) {
    cmd = chromium;
    args = [`--app=${url}`, ...(windowed ? ['--window-size=1280,720'] : ['--kiosk']), `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
      '--password-store=basic', '--disable-features=Translate,MediaRouter', '--disable-session-crashed-bubble',
      '--hide-crash-restore-bubble', '--noerrdialogs', '--disable-pinch', '--overscroll-history-navigation=0',
      '--autoplay-policy=no-user-gesture-required', '--ozone-platform-hint=auto', '--class=nucleus-linux'];
  } else {
    cmd = (want && (which(want) || want)) || which('firefox');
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
