// Plays a game the normal way: through Steam or Lutris, or with Proton if it is in neither, with the
// user's own saves. Steam and Lutris hand the start over to a program that is already running, so the
// game is followed by what is in its environment.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const P = require('./paths');
const { freeze, thaw } = require('./freeze');
const { reconnect } = require('./documents');
const desktop = require('./desktop');
const late = require('./late');
const emulators = require('./emulators');
const { soloScreen } = require('./screens');

const START_LIMIT = Number(process.env.NL_START_LIMIT || 600) * 1000;   // Steam may have to update the game first
const BIG_LIMIT = Number(process.env.NL_BIG_MS || 90000);                // Steam may have to start and sign in first
const GONE = Number(process.env.NL_GONE_MS || 6000);                    // a launcher can end just before its game starts
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (c) => spawnSync('sh', ['-c', `command -v ${c}`], { stdio: 'ignore' }).status === 0;
const flatpak = (app) => has('flatpak') && spawnSync('flatpak', ['info', app], { stdio: 'ignore' }).status === 0;

function program(name, app) {
  if (has(name)) return [name];
  if (flatpak(app)) return ['flatpak', 'run', app];
  throw new Error(`${name === 'steam' ? 'Steam' : 'Lutris'} is not installed`);
}

function processes(wanted) {
  const out = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try { if (wanted(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0'), fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'))) out.push(Number(pid)); } catch { /* gone, or not ours */ }
  }
  return out;
}

// How to start a game that is in neither Steam nor Lutris: in the Wine prefix it is installed in, with
// the Proton that prefix was last used with, else in a prefix of its own.
function protonStart(g) {
  const { umuPath } = require('./session');
  const at = g.exe.indexOf('/drive_c/');
  const pfx = at > 0 ? g.exe.slice(0, at).replace(/\/pfx$/, '') : path.join(P.prefixes, `own-${g.key}`);
  let proton = P.protonPath;
  try {
    const used = fs.readFileSync(path.join(pfx, 'config_info'), 'utf8').split('\n').map((l) => l.split('/files/')).find((x) => x.length > 1);
    if (used && !process.env.PROTONPATH && fs.existsSync(path.join(used[0], 'proton'))) proton = used[0];
  } catch { /* a new prefix */ }
  fs.mkdirSync(pfx, { recursive: true });
  return { cmd: [umuPath(), g.exe], cwd: path.dirname(g.exe), env: { ...process.env, WINEPREFIX: pfx, PROTONPATH: proton, GAMEID: 'umu-default', STORE: 'none', NL_RUN: g.key } };
}

// g: a game from lib/library.js. Returns once the game has ended.
async function run(g, log) {
  late.stop(g.key);   // from a start of this game that was cancelled
  let cmd, waiter = null, windowed = false, mine, installing = null, asks = () => null, own = null, started = null;   // started: is it the game itself, not only what starts it?
  if (g.playWith === 'Steam') {
    cmd = [...program('steam', 'com.valvesoftware.Steam'), '-silent', `steam://rungameid/${g.appid}`];
    mine = (env, args) => env.includes(`SteamAppId=${g.appid}`) || env.includes(`SteamGameId=${g.appid}`) || (args.includes('SteamLaunch') && args.includes(`AppId=${g.appid}`));
    // Before a game's first start, Steam runs what it needs to install the same way (Install=1). That is not the game.
    installing = (env, args) => args.includes('SteamLaunch') && args.includes(`AppId=${g.appid}`) && args.includes('Install=1');
    asks = steamAsks(g.appid);
    waiter = { key: g.key, appid: g.appid, from: late.logSize(), flatpak: cmd[0] === 'flatpak' };
  } else if (g.playWith === 'Lutris') {
    cmd = [...program('lutris', 'net.lutris.Lutris'), g.lutrisId ? `lutris:rungameid/${g.lutrisId}` : `lutris:rungame/${g.slug}`];
    try { reconnect(g, log); } catch (e) { log(`its save folder was not checked: ${e.message}`); }
    windowed = emulators.prepare(g, { flatpak: cmd[0] === 'flatpak', log });
    const uuid = (env) => env.find((v) => v.startsWith('LUTRIS_GAME_UUID='));
    const before = new Set(); processes((env) => { if (uuid(env)) before.add(uuid(env)); return false; });
    mine = (env) => !!uuid(env) && !before.has(uuid(env));
    waiter = { key: g.key, name: g.name, before: [...before] };
  } else if (g.exe) {
    own = protonStart(g); cmd = own.cmd;
    const exe = path.basename(g.exe).toLowerCase(), marked = (env) => env.includes(`NL_RUN=${g.key}`);
    mine = (env, args) => marked(env) && !/wineserver$/.test(args[0]);
    started = (env, args) => marked(env) && args[0].toLowerCase().endsWith('\\' + exe);
  } else throw new Error(`No program was found for ${g.name}`);
  if (g.playWith === 'Steam' && processes(mine).length) throw new Error(`${g.name} is already running`);

  let stopping = false, failed = null;
  const stop = () => { stopping = true; };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  // The pause menu (lib/gui.js) freezes and thaws the game through these.
  process.on('SIGUSR2', () => {
    freeze(() => processes(mine));
    if (process.env.NL_PLAYERS) try { fs.writeFileSync(path.join(process.env.NL_PLAYERS, '1'), JSON.stringify({ pids: processes(mine) })); } catch { /* the app is closing */ }
  });
  process.on('SIGHUP', () => thaw(() => processes(mine)));
  const before = g.playWith === 'Steam' ? steamWindow() : null;
  const spot = keepOnScreen(log), full = windowed ? fullscreenWindows() : { follow() {}, end() {} }, hidden = g.playWith === 'Steam' ? hideBigPicture() : { end() {} };
  try {
  // Steam's own menus over the game work with a controller only in Big Picture. Only those are wanted, so
  // its window is minimized. It closes again after the game.
  const big = g.playWith === 'Steam' && await enterBigPicture(log, () => stopping);
  if (stopping) { if (big) await leaveBigPicture(before); return; }
  log(`starting ${g.name} with ${g.playWith}`);
  // On its own, so the Steam or Lutris that this may start stays open afterwards.
  const child = spawn(cmd[0], cmd.slice(1), own ? { detached: true, stdio: ['ignore', 'inherit', 'inherit'], cwd: own.cwd, env: own.env } : { detached: true, stdio: 'ignore' });
  child.on('error', (e) => { failed = e.message; });
  child.on('exit', (code) => { if (code || own) failed = `${g.playWith} could not start the game (code ${code})`; });
  child.unref();

  const t0 = Date.now(); let seen = false, last = 0, asked = null;
  while (!stopping) {
    let setup = false;   // found in the same look as the game, or it could start in between
    const found = processes((env, args) => { if (!seen && installing && installing(env, args)) setup = true; return (seen || !started ? mine : started)(env, args); });
    const pids = setup ? [] : found, n = pids.length;
    // Steam can wait for an answer first, in the window that was put out of sight.
    const q = !seen && !n && asks();
    if (q && q !== asked) {
      hidden.end(); showSteam();
      log(q === 'syncfailed' ? 'Steam could not sync your saves with the Steam Cloud and asks what to do. If it is offline, choose Steam > Go Online first' : 'Steam asks something before it starts the game');
    }
    if (!seen) asked = q || asked;
    if (n) { full.follow(pids); spot.follow(pids); }
    if (n) { if (!seen) { log('the game is running'); hidden.end(); } seen = true; last = Date.now(); }
    else if (seen ? Date.now() - last > GONE : failed || Date.now() - t0 > START_LIMIT) break;
    await sleep(seen ? 1500 : 500);
  }
  if (!seen && !stopping && big) await leaveBigPicture(before);
  if (!seen && !stopping) throw new Error(failed || `${g.playWith} did not start the game. Open ${g.playWith} to see why.`);
  if (stopping && !seen && waiter) {
    log(`cancelled. If ${g.playWith} still opens ${g.name}, it is closed at once`);
    late.start(waiter);
  } else if (stopping) {
    log(`closing ${g.name}`);
    const end = (sig) => { for (const pid of processes(mine)) try { process.kill(pid, sig); } catch { /* gone */ } };
    end('SIGTERM'); end('SIGCONT');
    for (let i = 0; i < 16 && processes(mine).length; i++) await sleep(500);
    end('SIGKILL');
  }
  if (big) await leaveBigPicture(before);
  if (seen || !stopping) log('the game has ended');
  } finally { hidden.end(); full.end(); spot.end(); }
}

// What Steam waits for before it starts the game, from its log: a function that returns a word, or null.
function steamAsks(appid) {
  const f = path.join(P.steamRoot, 'logs/console_log.txt'); let from = 0;
  try { from = fs.statSync(f).size; } catch { /* no log yet */ }
  let since = 0, was = null;
  return () => {
    let text = ''; try { const b = fs.readFileSync(f); text = b.subarray(b.length < from ? 0 : from).toString(); } catch { return null; }
    const last = text.split('\n').filter((l) => l.includes(`GameAction [AppID ${appid},`)).pop();
    const m = last && /waiting for user response to (\w+) "(\w*)"/.exec(last), now = m ? m[2] || m[1] : null;
    if (now !== was) { was = now; since = Date.now(); }
    return now && Date.now() - since > 1500 ? now : null;   // it answers some of them itself, at once
  };
}
// Brings Steam's window to the front.
function showSteam() {
  if (!desktop.kwinAvailable()) return;
  const dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher-steam.'));
  desktop.kwinRun(dir, `(function () { const all = workspace.windowList().filter(function (w) { return String(w.resourceClass).toLowerCase() === 'steam' && w.normalWindow; });
    const w = all.filter(function (w) { return w.fullScreen || /big picture/i.test(w.caption); })[0] || all[0]; if (w) { w.minimized = false; workspace.activeWindow = w; } })();`);
  setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 2500).unref();
}

// For emulators that Lutris cannot open in fullscreen.
function fullscreenWindows() {
  if (!desktop.kwinAvailable()) return { follow() {}, end() {} };
  const dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher-full.'));
  let n = 0, name = null; const known = new Set();
  return { follow(pids) {
    if (pids.every((p) => known.has(p))) return;
    pids.forEach((p) => known.add(p));
    if (name) desktop.kwinUnload(name);
    name = `chimera-launcher-full-${process.pid}-${++n}`; desktop.kwinFullscreen(dir, name, pids);
  }, end() { if (name) desktop.kwinUnload(name); fs.rmSync(dir, { recursive: true, force: true }); } };
}
// Puts what is started on the screen that is set for playing alone. follow(pids): the game's processes so far.
function keepOnScreen(log) {
  const none = { follow() {}, end() {} };
  let screen = null; try { screen = soloScreen(); } catch { /* not KDE */ }
  if (!screen || !desktop.kwinAvailable()) return none;
  const dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher-screen.'));
  let n = 0, name = null, known = '';
  const load = (pids) => {
    const next = `chimera-launcher-screen-${process.pid}-${++n}`;
    if (!desktop.kwinToScreen(dir, next, screen, pids, true)) return;
    if (name) desktop.kwinUnload(name);
    name = next;
  };
  load([]); log(`screen: ${screen}`);
  return { follow(pids) { const k = pids.join(); if (k !== known) { known = k; load(pids); } },
    end() { if (name) desktop.kwinUnload(name); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// ---------------------------------------------------------------- Steam Big Picture
// Its window: { id, title }, or null. The title differs by language, so a fullscreen Steam window counts too.
function bigPictureWindow(known) {
  const x = (...a) => spawnSync('xprop', a, { encoding: 'utf8', timeout: 3000 }).stdout || '';
  for (const id of x('-root', '_NET_CLIENT_LIST').match(/0x[0-9a-f]+/g) || []) {
    if (known && id !== known.id) continue;
    const t = x('-id', id, 'WM_CLASS', '_NET_WM_NAME', '_NET_WM_STATE');
    if (!/^WM_CLASS.*"steam"/m.test(t)) continue;
    const title = (/^_NET_WM_NAME.*? = "(.*)"$/m.exec(t) || [])[1] || '';
    if (known ? title === known.title : /big picture/i.test(title) || /_NET_WM_STATE_FULLSCREEN/.test(t)) return { id, title };
  }
  return null;
}
const steamUrl = (url) => { const s = program('steam', 'com.valvesoftware.Steam'), c = spawn(s[0], [...s.slice(1), url], { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref(); };
// Keeps its window minimized until end(). One that was open already is left as it is.
function hideBigPicture() {
  if (!has('xprop') || bigPictureWindow() || !desktop.kwinAvailable()) return { end() {} };
  const dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher-steam.'));
  let name = `chimera-launcher-steam-${process.pid}`;
  if (!desktop.kwinMinimizeBigPicture(dir, name)) name = null;
  return { end() { if (name) desktop.kwinUnload(name); name = null; fs.rmSync(dir, { recursive: true, force: true }); } };
}
// Before a game: returns true if it was opened here, false if it was open already or did not open.
async function enterBigPicture(log, stopped) {
  const canSee = has('xprop');
  if (canSee && bigPictureWindow()) return false;
  log('opening Steam Big Picture');
  steamUrl('steam://open/bigpicture');
  if (!canSee) { await sleep(5000); return true; }
  for (const t0 = Date.now(); Date.now() - t0 < BIG_LIMIT && !stopped(); await sleep(500)) if (bigPictureWindow()) { await sleep(1000); return true; }
  if (!stopped()) log('Big Picture did not open, so the game starts without it');
  return stopped();
}
async function leaveBigPicture(before) {
  if (has('xprop') && !bigPictureWindow()) return;   // closed by hand
  const back = putSteamBack(before);
  steamUrl('steam://close/bigpicture');
  for (let i = 0; i < 10 && bigPictureWindow(); i++) await sleep(500);
  await back();
}
// Steam's normal window: 'open', 'minimized' or 'none' (in the tray, or Steam is not running). null: unknown.
function steamWindow() {
  if (!has('xprop')) return null;
  const x = (...a) => spawnSync('xprop', a, { encoding: 'utf8', timeout: 3000 }).stdout || '';
  const list = x('-root', '_NET_CLIENT_LIST');
  if (!list) return null;   // no X display. With no windows at all, the list is not there but xprop says so
  for (const id of list.match(/0x[0-9a-f]+/g) || []) {
    const t = x('-id', id, 'WM_CLASS', '_NET_WM_NAME', '_NET_WM_STATE');
    if (/^WM_CLASS.*"steam"/m.test(t) && /^_NET_WM_NAME.*? = "Steam"$/m.test(t)) return /_NET_WM_STATE_HIDDEN/.test(t) ? 'minimized' : 'open';
  }
  return 'none';
}
// Steam opens its normal window when Big Picture closes. This makes it as it was before; call the result
// once Big Picture is closed. An open one just has to be there before Chimera comes to the front again.
function putSteamBack(before) {
  if (!before || !desktop.kwinAvailable()) return async () => {};
  let dir = null, name = null;
  if (before !== 'open') {
    dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher-steam.'));
    name = `chimera-launcher-steam-back-${process.pid}`;
    if (!desktop.kwinHideSteam(dir, name, before === 'none')) name = null;
  }
  return async () => {
    if (before === 'open') { for (let i = 0; i < 6 && steamWindow() !== 'open'; i++) await sleep(500); await sleep(500); }
    else await sleep(2500);
    if (name) desktop.kwinUnload(name);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  };
}
// Opens Big Picture and returns once it is closed there, or closes it on SIGTERM.
async function bigPicture(log) {
  const steam = program('steam', 'com.valvesoftware.Steam'), before = bigPictureWindow() ? null : steamWindow(), spot = keepOnScreen(log);
  let stopping = false, failed = null, win = null;
  process.on('SIGTERM', () => { stopping = true; }); process.on('SIGINT', () => { stopping = true; });
  const tell = (url) => {
    const c = spawn(steam[0], [...steam.slice(1), url], { detached: true, stdio: 'ignore' });
    c.on('error', (e) => { failed = e.message; }); c.on('exit', (code) => { if (code) failed = `Steam could not open Big Picture (code ${code})`; }); c.unref();
  };
  const canSee = has('xprop');   // without it, only View + Menu ends this
  log('opening Steam Big Picture');
  tell('steam://open/bigpicture');
  const t0 = Date.now(); let gone = 0;
  try {
  while (!stopping) {
    if (canSee && !win) { win = bigPictureWindow(); if (win) log('Big Picture is open'); }
    else if (canSee) { if (bigPictureWindow(win)) gone = 0; else if (++gone > 1) break; }
    if (!win && (failed || (canSee && Date.now() - t0 > START_LIMIT))) throw new Error(failed || 'Steam did not open Big Picture');
    await sleep(1000);
  }
  const back = putSteamBack(before);
  if (stopping) {
    log('closing Big Picture');
    tell('steam://close/bigpicture');
    for (let i = 0; i < 10 && win && bigPictureWindow(win); i++) await sleep(500);
  }
  await back();
  log('Big Picture is closed');
  } finally { spot.end(); }
}
const steamInstalled = () => { try { return !!program('steam', 'com.valvesoftware.Steam'); } catch { return false; } };

module.exports = { run, program, bigPicture, steamInstalled };
