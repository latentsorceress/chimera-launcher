// Plays a game the normal way: through Steam or Lutris, with the user's own saves. Both hand the start
// over to a program that is already running, so the game is followed by what they put in its environment.
'use strict';
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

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

// g: a game from lib/library.js. Returns once the game has ended.
async function run(g, log) {
  let cmd, mine;
  if (g.playWith === 'Steam') {
    cmd = [...program('steam', 'com.valvesoftware.Steam'), '-silent', `steam://rungameid/${g.appid}`];
    mine = (env, args) => env.includes(`SteamAppId=${g.appid}`) || env.includes(`SteamGameId=${g.appid}`) || (args.includes('SteamLaunch') && args.includes(`AppId=${g.appid}`));
  } else if (g.playWith === 'Lutris') {
    cmd = [...program('lutris', 'net.lutris.Lutris'), g.lutrisId ? `lutris:rungameid/${g.lutrisId}` : `lutris:rungame/${g.slug}`];
    const uuid = (env) => env.find((v) => v.startsWith('LUTRIS_GAME_UUID='));
    const before = new Set(); processes((env) => { if (uuid(env)) before.add(uuid(env)); return false; });
    mine = (env) => !!uuid(env) && !before.has(uuid(env));
  } else throw new Error(`${g.name} can only be played in split screen here`);
  if (g.playWith === 'Steam' && processes(mine).length) throw new Error(`${g.name} is already running`);

  let stopping = false, failed = null;
  const stop = () => { stopping = true; };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  log(`starting ${g.name} with ${g.playWith}`);
  // On its own, so the Steam or Lutris that this may start stays open afterwards.
  const child = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: 'ignore' });
  child.on('error', (e) => { failed = e.message; });
  child.on('exit', (code) => { if (code) failed = `${g.playWith} could not start the game (code ${code})`; });
  child.unref();

  const t0 = Date.now(); let seen = false, last = 0;
  while (!stopping) {
    const n = processes(mine).length;
    if (n) { if (!seen) log('the game is running'); seen = true; last = Date.now(); }
    else if (seen ? Date.now() - last > GONE : failed || Date.now() - t0 > START_LIMIT) break;
    await sleep(seen ? 1500 : 500);
  }
  if (!seen && !stopping) throw new Error(failed || `${g.playWith} did not start the game. Open ${g.playWith} to see why.`);
  if (stopping) {
    log(`closing ${g.name}`);
    const end = (sig) => { for (const pid of processes(mine)) try { process.kill(pid, sig); } catch { /* gone */ } };
    end('SIGTERM');
    for (let i = 0; i < 16 && processes(mine).length; i++) await sleep(500);
    end('SIGKILL');
  }
  log('the game has ended');
}

module.exports = { run };
