// Plays a game the normal way: through Steam or Lutris, or with Proton if it is in neither, with the
// user's own saves. Steam and Lutris hand the start over to a program that is already running, so the
// game is followed by what is in its environment.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const P = require('./paths');
const { freeze, thaw } = require('./freeze');

const START_LIMIT = Number(process.env.NL_START_LIMIT || 600) * 1000;   // Steam may have to update the game first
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
  let cmd, mine, own = null, started = null;   // started: is it the game itself, not only what starts it?
  if (g.playWith === 'Steam') {
    cmd = [...program('steam', 'com.valvesoftware.Steam'), '-silent', `steam://rungameid/${g.appid}`];
    mine = (env, args) => env.includes(`SteamAppId=${g.appid}`) || env.includes(`SteamGameId=${g.appid}`) || (args.includes('SteamLaunch') && args.includes(`AppId=${g.appid}`));
  } else if (g.playWith === 'Lutris') {
    cmd = [...program('lutris', 'net.lutris.Lutris'), g.lutrisId ? `lutris:rungameid/${g.lutrisId}` : `lutris:rungame/${g.slug}`];
    const uuid = (env) => env.find((v) => v.startsWith('LUTRIS_GAME_UUID='));
    const before = new Set(); processes((env) => { if (uuid(env)) before.add(uuid(env)); return false; });
    mine = (env) => !!uuid(env) && !before.has(uuid(env));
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
  log(`starting ${g.name} with ${g.playWith}`);
  // On its own, so the Steam or Lutris that this may start stays open afterwards.
  const child = spawn(cmd[0], cmd.slice(1), own ? { detached: true, stdio: ['ignore', 'inherit', 'inherit'], cwd: own.cwd, env: own.env } : { detached: true, stdio: 'ignore' });
  child.on('error', (e) => { failed = e.message; });
  child.on('exit', (code) => { if (code || own) failed = `${g.playWith} could not start the game (code ${code})`; });
  child.unref();

  const t0 = Date.now(); let seen = false, last = 0;
  while (!stopping) {
    const n = processes(seen || !started ? mine : started).length;
    if (n) { if (!seen) log('the game is running'); seen = true; last = Date.now(); }
    else if (seen ? Date.now() - last > GONE : failed || Date.now() - t0 > START_LIMIT) break;
    await sleep(seen ? 1500 : 500);
  }
  if (!seen && !stopping) throw new Error(failed || `${g.playWith} did not start the game. Open ${g.playWith} to see why.`);
  if (stopping) {
    log(`closing ${g.name}`);
    const end = (sig) => { for (const pid of processes(mine)) try { process.kill(pid, sig); } catch { /* gone */ } };
    end('SIGTERM'); end('SIGCONT');
    for (let i = 0; i < 16 && processes(mine).length; i++) await sleep(500);
    end('SIGKILL');
  }
  log('the game has ended');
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
// Opens Big Picture and returns once it is closed there, or closes it on SIGTERM.
async function bigPicture(log) {
  const steam = program('steam', 'com.valvesoftware.Steam');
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
  while (!stopping) {
    if (canSee && !win) { win = bigPictureWindow(); if (win) log('Big Picture is open'); }
    else if (canSee) { if (bigPictureWindow(win)) gone = 0; else if (++gone > 1) break; }
    if (!win && (failed || (canSee && Date.now() - t0 > START_LIMIT))) throw new Error(failed || 'Steam did not open Big Picture');
    await sleep(1000);
  }
  if (stopping) {
    log('closing Big Picture');
    tell('steam://close/bigpicture');
    for (let i = 0; i < 10 && win && bigPictureWindow(win); i++) await sleep(500);
  }
  log('Big Picture is closed');
}
const steamInstalled = () => { try { return !!program('steam', 'com.valvesoftware.Steam'); } catch { return false; } };

module.exports = { run, bigPicture, steamInstalled };
