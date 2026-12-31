// Side by side for games that need the real Steam (ownSteam in their fix): every player has their own Steam
// client, in a sandbox with its own home folder (runtime/player-steam.sh), signed in to their own account.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const P = require('./paths');
const desktop = require('./desktop');
const { table } = require('./freeze');

const SCRIPT = path.join(__dirname, '../runtime/player-steam.sh');
const homeOf = (n) => path.join(P.DATA, 'steam-homes', String(n), 'home');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The Steam ID player n signed in with, or null. Of several, the one used last.
function accountOf(n) {
  let vdf; try { vdf = fs.readFileSync(path.join(homeOf(n), '.local/share/Steam/config/loginusers.vdf'), 'utf8'); } catch { return null; }
  const users = [...vdf.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)].map((m) => {
    const num = (k) => Number((new RegExp(`"${k}"\\s*"(\\d+)"`, 'i').exec(m[2]) || [])[1] || 0);
    return { id: m[1], last: num('MostRecent'), at: num('Timestamp') };
  }).sort((a, b) => b.last - a.last || b.at - a.at);
  return users.length ? users[0].id : null;
}
// Every process started by pid, and by those.
function below(pid) {
  const all = table(), out = [pid];
  for (let i = 0; i < out.length; i++) for (const [p, x] of all) if (x.ppid === out[i]) out.push(p);
  return out.map((p) => ({ pid: p, comm: (all.get(p) || {}).comm || '' }));
}

async function play({ game, players, spots, stagger, dryRun, log }) {
  // The players signed in to the same account, as text, or null.
  const shared = () => {
    const ids = players.map((p, i) => accountOf(i + 1)), b = ids.findIndex((id, i) => id && ids.indexOf(id) !== i);
    return b < 0 ? null : `Players ${ids.indexOf(ids[b]) + 1} and ${b + 1} are signed in to the same Steam account. Each needs their own, with their own copy of the game. To change it, choose Fixes > Set up this player's Steam on the game's page, and switch accounts in the Steam that opens.`;
  };
  if (shared()) throw new Error(shared());
  if (dryRun) { players.forEach((p, i) => log(`player ${i + 1}: own Steam, ${spots[i].w}x${spots[i].h}, ${p._pad ? p._pad.ev : 'keyboard/mouse'}`)); return; }

  const RUN = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher.'));
  const kwin = desktop.kwinAvailable(), scripts = [], running = [];
  let stopping = false, trouble = null;
  // Steam closes by itself when asked, which also closes the game. What is left after a while is ended.
  const stop = () => {
    if (stopping) return; stopping = true;
    for (const r of running) if (!r.done) fs.writeFileSync(path.join(homeOf(r.n), '.chimera-stop'), '');
    setTimeout(() => { for (const r of running) if (!r.done) for (const x of below(r.proc.pid).reverse()) try { process.kill(x.pid, 'SIGTERM'); } catch { /* gone */ } }, 12000).unref();
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);

  async function one(i) {
    const n = i + 1, had = !!accountOf(n), pad = players[i]._pad, { w, h, screen, slot, cols, rows } = spots[i], at = { screen, slot, cols, rows };
    const env = { ...process.env, APPID: String(game.SteamID), WIDTH: String(w), HEIGHT: String(h) };
    const proc = spawn('bash', [SCRIPT, '--play', '--player', String(n), ...(pad ? ['--pad', pad.ev] : [])], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const r = { n, proc, done: false, code: null }; running.push(r);
    for (const s of [proc.stdout, proc.stderr]) { s.setEncoding('utf8'); s.on('data', (d) => process.stdout.write(d.replace(/^(?=.)/gm, `[p${n}] `))); }
    const end = new Promise((res) => { proc.on('error', () => res(1)); proc.on('close', (c) => res(c === null ? 1 : c)); }).then((c) => { r.done = true; r.code = c; });
    if (!had) log(`player ${n}: not signed in to Steam yet. Their window asks for it (a phone with the Steam app can scan the code), and then the game starts. The first time, Steam downloads itself before that.`);
    // Signing in and playing are two windows, one after the other.
    let last = 0, checked = had;
    for (; !r.done; await sleep(500)) {
      if (!checked && accountOf(n)) { checked = true; log(`player ${n}: signed in`); if (shared()) { trouble = shared(); stop(); } }
      const g = below(proc.pid).find((x) => x.comm === 'gamescope-wl');
      if (!g || g.pid === last) continue;
      last = g.pid;
      // For the pause menu and the players' keyboards (lib/gui.js).
      if (process.env.NL_PLAYERS) fs.writeFileSync(path.join(process.env.NL_PLAYERS, String(n)), JSON.stringify({ pid: g.pid, ...at, speed: null }));
      const name = `chimera-launcher-${process.pid}-${n}-${g.pid}`;
      if (kwin && desktop.kwinPlace(RUN, name, g.pid, at, i === 0)) { scripts.push(name); log(`player ${n}: tiling the window of process ${g.pid} (${cols}x${rows} grid, tile ${slot + 1})`); }
    }
    await end;
  }
  try {
    log(`starting ${players.length} instances, each in the player's own Steam. Quit the game in every window, or press Ctrl+C, to end.`);
    const all = [];
    for (let i = 0; i < players.length && !stopping; i++) { if (i) await sleep(stagger * 1000); if (!stopping) all.push(one(i)); }
    await Promise.all(all);
    if (trouble) throw new Error(trouble);
    const out = running.filter((r) => r.code === 3).map((r) => r.n);
    if (out.length && !stopping) throw new Error(`Player ${out.join(' and ')} did not sign in to Steam. Start the game again to try once more.`);
    const bad = running.filter((r) => r.code && r.code !== 3);
    if (bad.length && !stopping) throw new Error(`Player ${bad.map((r) => r.n).join(' and ')}'s Steam did not work. What it said is in ${path.join(P.DATA, 'steam-homes', String(bad[0].n), 'steam.log')}.`);
  } finally {
    process.off('SIGINT', stop); process.off('SIGTERM', stop);
    for (const s of scripts) desktop.kwinUnload(s);
    fs.rmSync(RUN, { recursive: true, force: true });
  }
}

module.exports = { play, accountOf };
