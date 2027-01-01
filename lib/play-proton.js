// What Steam runs a game with when it is played alone: a Proton or SteamTinkerLaunch, the same choice as under
// Compatibility in Steam's own properties of the game. Steam writes its config again when it closes, so it has to
// be closed while this is changed. SteamTinkerLaunch has a Proton of its own per game, in a file it reads at each start.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const P = require('./paths');
const protondb = require('./protondb');
const config = require('./steam-config');
const { steamRunning } = require('./steam-account');
const { program } = require('./run');

const CLOSE_LIMIT = Number(process.env.NL_STEAM_CLOSE_MS) || 45000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const vdf = () => path.join(P.steamRoot, 'config/config.vdf');

// SteamTinkerLaunch, where it is one of Steam's compatibility tools: { id, label, tool }, or null.
function tinker() {
  const own = path.join(P.steamRoot, 'compatibilitytools.d'); let all = []; try { all = fs.readdirSync(own); } catch { /* none */ }
  const id = all.find((x) => fs.existsSync(path.join(own, x, 'steamtinkerlaunch')));
  return id ? { id, label: 'SteamTinkerLaunch', tool: protondb.toolName(path.join(own, id), id) } : null;
}
const tinkerDir = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'steamtinkerlaunch');
const tinkerFile = (appid) => path.join(tinkerDir(), 'gamecfgs/id', `${appid}.conf`);
const value = (text, name) => (new RegExp(`^${name}="(.*)"$`, 'm').exec(text) || [])[1] || '';
// Its name for a Proton: Valve's go by what is in their version file, others by Steam's name for them.
const tinkerName = (p) => (p.kind === 'GE' ? p.tool : read(path.join(p.dir, 'version')).trim().split(/\s+/)[1] || p.tool);

// { now: the id of what is set ('' = Steam decides), other: its name if it is none of the known ones, tinker }
// tinker: { id, label, ready (it has settings for this game), uses: its Proton's id, usesName, starts } or null.
function state(appid) {
  let tool = ''; try { tool = config.getTool(vdf(), appid); } catch { /* Steam was never started */ }
  const have = protondb.installed(), t = tinker(), conf = t ? read(tinkerFile(appid)) : '', name = value(conf, 'USEPROTON');
  const now = have.find((p) => p.tool === tool) || (t && t.tool === tool ? t : null), uses = have.find((p) => tinkerName(p) === name);
  return { now: now ? now.id : '', other: tool && !now ? tool : '',
    tinker: t && { id: t.id, label: t.label, ready: !!conf, uses: uses ? uses.id : '', usesName: uses ? uses.label : name,
      starts: value(conf, 'USECUSTOMCMD') === '1' ? path.basename(value(conf, 'CUSTOMCMD')) : '' } };
}

const steamGame = () => fs.readdirSync('/proc').some((pid) => /^\d+$/.test(pid) && /\0SteamLaunch\0AppId=\d+/.test(read(`/proc/${pid}/cmdline`)));
function steam(...args) { const s = program('steam', 'com.valvesoftware.Steam'), c = spawn(s[0], [...s.slice(1), ...args], { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref(); }

// Sets what Steam uses (id, '' = Steam decides). Returns false, with nothing changed, if Steam has to be closed
// for it and restart is not set. A Steam that was open is opened again.
async function set(appid, id, restart, log = () => {}) {
  const t = tinker(), use = id ? (t && t.id === id ? t : protondb.find(id)) : null;
  if (id && !use) throw new Error('That is no longer installed');
  const file = vdf(), tool = use ? use.tool : '';
  if (!fs.existsSync(file)) throw new Error('Start Steam once and sign in first');
  if (config.getTool(file, appid) === tool) return true;
  const open = steamRunning();
  if (open) {
    if (!restart) return false;
    if (steamGame()) throw new Error('Steam is still running a game. Close it first');
    log('closing Steam to change what a game runs with');
    steam('-shutdown');
    for (const t0 = Date.now(); steamRunning(); await sleep(500)) if (Date.now() - t0 > CLOSE_LIMIT) throw new Error('Steam did not close, so nothing was changed');
    await sleep(1000);
  }
  try {
    fs.copyFileSync(file, file + '.before-chimera'); fs.chmodSync(file + '.before-chimera', 0o600);
    config.setTool(file, appid, tool);
  } finally { if (open) steam('-silent'); }
  return true;
}
// Sets the Proton that SteamTinkerLaunch runs the game with. Steam can stay open.
function setTinker(appid, id) {
  const p = protondb.find(id), file = tinkerFile(appid), text = read(file);
  if (!p) throw new Error('That is no longer installed');
  if (!/^USEPROTON=".*"$/m.test(text)) throw new Error('Start the game once with SteamTinkerLaunch first');
  const next = text.replace(/^USEPROTON=".*"$/m, () => `USEPROTON="${tinkerName(p)}"`);
  if (next === text) return;
  fs.copyFileSync(file, file + '.before-chimera'); fs.writeFileSync(file, next);
}
module.exports = { state, set, setTinker };
