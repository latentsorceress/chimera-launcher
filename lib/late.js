// Ends a game that opens although its start was cancelled: Steam and Lutris cannot be told to stop preparing one,
// so this waits for it on its own, also after the app was closed. lib/run.js starts it.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const P = require('./paths');

const LIMIT = Number(process.env.NL_LATE_MS || 600000), LUTRIS_LIMIT = Number(process.env.NL_LATE_MS || 120000);
const GONE = Number(process.env.NL_GONE_MS || 6000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOG = path.join(P.steamRoot, 'logs/console_log.txt');
const logSize = () => { try { return fs.statSync(LOG).size; } catch { return 0; } };

// Every process: pid -> { parent, args, env() }.
function everything() {
  const all = new Map();
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      all.set(Number(pid), { parent: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]), args: fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'),
        env: () => { try { return fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0'); } catch { return []; } } });
    } catch { /* gone */ }
  }
  return all;
}
const space = (pid) => { try { return fs.readlinkSync(`/proc/${pid}/ns/pid`); } catch { return null; } };

// What Steam started for the game, and all below it. Not its installers (Install=1), which are left to finish, and
// not a split-screen player's own Steam, which is in a sandbox.
function fromSteam(appid, flatpak) {
  const all = everything(), here = space('self');
  const mine = new Set([...all].filter(([pid, p]) => p.args.includes('SteamLaunch') && p.args.includes(`AppId=${appid}`) && !p.args.includes('Install=1') && (flatpak || space(pid) === here)).map(([pid]) => pid));
  for (let n = -1; n !== mine.size;) { n = mine.size; for (const [pid, p] of all) if (mine.has(p.parent)) mine.add(pid); }
  return [...mine];
}
function fromLutris(name, before) {
  return [...everything()].filter(([, p]) => { const e = p.env(), id = e.find((v) => v.startsWith('LUTRIS_GAME_UUID=')); return id && !before.includes(id) && e.includes(`GAME_NAME=${name}`); }).map(([pid]) => pid);
}
// How far Steam is with the first start in its log after `from`: 'none', 'busy', 'done', or 'newer' if the game was started again.
function steamStart(appid, from) {
  let text = ''; try { const b = fs.readFileSync(LOG); text = b.subarray(b.length < from ? 0 : from).toString(); } catch { return 'none'; }
  const lines = [...text.matchAll(new RegExp(`GameAction \\[AppID ${appid}, ActionID (\\d+)\\] : (.*)`, 'g'))];
  if (!lines.length) return 'none';
  if (lines.some((l) => l[1] !== lines[0][1])) return 'newer';
  return lines.some((l) => / changed task to Completed /.test(l[2])) ? 'done' : 'busy';
}

// w: { key, appid, from, flatpak } or { key, name, before }
async function wait(w) {
  const told = new Map(), t0 = Date.now(); let last = 0;   // told: pid -> when it was asked to end
  while (Date.now() - Math.max(t0, last) < (w.appid ? LIMIT : LUTRIS_LIMIT)) {
    const state = w.appid ? steamStart(w.appid, w.from) : null;
    if (state === 'newer') return;
    const pids = w.appid ? fromSteam(w.appid, w.flatpak) : fromLutris(w.name, w.before), now = Date.now();
    for (const pid of pids) {
      if (!told.has(pid)) told.set(pid, now); else if (now - told.get(pid) < 8000) continue;
      const late = told.get(pid) !== now;
      for (const s of late ? ['SIGKILL'] : ['SIGTERM', 'SIGCONT']) try { process.kill(pid, s); } catch { /* gone */ }
    }
    if (pids.length || (state === 'done' && !last)) last = now;
    else if (last && now - last > GONE && state !== 'busy') return;   // Steam may still be about to open it
    await sleep(300);
  }
}
const start = (w) => { spawn(process.execPath, [__filename, w.key, JSON.stringify(w)], { detached: true, stdio: 'ignore' }).unref(); };
// The game is wanted after all: whoever waits for it stops.
function stop(key) {
  for (const [pid, p] of everything()) if (p.args[1] === __filename && p.args[2] === key) try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
}
module.exports = { start, stop, logSize };
if (require.main === module) wait(JSON.parse(process.argv[3]));
