// Side by side for games that need the real Steam (ownSteam in their fix): every player has their own Steam
// client, in a sandbox with its own home folder (runtime/player-steam.sh), signed in to their own account.
// Such a Steam belongs to a person, not to player 1 or 2, so that anyone can play in any place. People are known
// by a number, the name of their folder in steam-homes/, and shown with the name they have on Steam.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile, spawn, spawnSync } = require('child_process');
const P = require('./paths');
const desktop = require('./desktop');
const { table } = require('./freeze');

const SCRIPT = path.join(__dirname, '../runtime/player-steam.sh');
const HOMES = path.join(P.DATA, 'steam-homes'), NUMBER = /^[1-9]\d{0,3}$/;
const homeOf = (id) => path.join(HOMES, String(id), 'home');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The account a person signed in with, { id, name }, or null. Of several, the one used last.
function accountOf(person) {
  let vdf; try { vdf = fs.readFileSync(path.join(homeOf(person), '.local/share/Steam/config/loginusers.vdf'), 'utf8'); } catch { return null; }
  const users = [...vdf.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)].map((m) => {
    const field = (k) => (new RegExp(`"${k}"\\s*"([^"]*)"`, 'i').exec(m[2]) || [])[1];
    return { id: m[1], name: field('PersonaName') || '', last: Number(field('MostRecent') || 0), at: Number(field('Timestamp') || 0) };
  }).sort((a, b) => b.last - a.last || b.at - a.at);
  return users.length ? { id: users[0].id, name: users[0].name } : null;
}
const folders = () => { try { return fs.readdirSync(HOMES).filter((d) => NUMBER.test(d)).sort((a, b) => a - b); } catch { return []; } };
// Everyone who is signed in: [{ id, name }].
function people() {
  const seen = new Map();
  return folders().map((id) => ({ id, who: accountOf(id) })).filter((x) => x.who).map(({ id, who }) => {
    const name = who.name || `Steam ${id}`, n = (seen.get(name) || 0) + 1; seen.set(name, n);
    return { id, name: n > 1 ? `${name} (${n})` : name };
  });
}
// Who plays in each of n places: want[i] is a person's number, 'new', or nothing (then the next one who is
// signed in). Someone new gets a folder nobody has signed in to yet: Steam may be downloaded there already.
function assign(n, want = []) {
  const known = people().map((p) => p.id), out = Array(n).fill(null);
  for (let i = 0; i < n; i++) if (known.includes(String(want[i])) && !out.includes(String(want[i]))) out[i] = String(want[i]);
  for (let i = 0; i < n; i++) if (!out[i] && !want[i]) out[i] = known.find((k) => !out.includes(k)) || null;
  const all = folders(), empty = all.filter((d) => !known.includes(d));
  let next = Math.max(0, ...all.map(Number)) + 1;
  for (let i = 0; i < n; i++) if (!out[i]) out[i] = empty.shift() || String(next++);
  return out;
}
// Everyone's Steam, for the Saves tab: [{ id, name (null: nobody signed in), size, shaders (bytes), games: [{ appid, name }] with saves }].
const TOOL = /^(Proton|Steam Linux Runtime|Steamworks)\b/;
async function accounts() {
  const named = new Map(people().map((p) => [p.id, p.name]));
  return Promise.all(folders().map(async (id) => {
    const apps = path.join(homeOf(id), '.local/share/Steam/steamapps'); let ids = [];
    try { ids = fs.readdirSync(path.join(apps, 'compatdata')).filter((d) => /^\d+$/.test(d)); } catch { /* played nothing yet */ }
    const games = ids.map((appid) => { let m = ''; try { m = fs.readFileSync(path.join(apps, `appmanifest_${appid}.acf`), 'utf8'); } catch { /* removed there */ }
      return { appid, name: (/"name"\s+"([^"]*)"/.exec(m) || [])[1] || `Game ${appid}` }; }).filter((g) => !TOOL.test(g.name));
    const du = (d) => new Promise((res) => execFile('du', ['-sB1', d], (e, out) => res(parseInt(out, 10) || 0)));
    const cache = path.join(apps, 'shadercache'), [size, shaders] = await Promise.all([du(path.join(HOMES, id)), fs.existsSync(cache) ? du(cache) : 0]);
    return { id, name: named.get(id) || null, size, shaders, games };
  }));
}
// The folder of a person whose Steam is closed, ready to delete in.
function closed(id) {
  id = String(id); const dir = path.join(HOMES, id);
  if (!NUMBER.test(id) || !fs.existsSync(dir)) throw new Error('That person is no longer there');
  if (fs.existsSync(path.join(dir, 'lock')) && spawnSync('flock', ['-n', path.join(dir, 'lock'), 'true']).status) throw new Error('Their Steam is still open. Close it first.');
  spawnSync('chmod', ['-R', 'u+rwX', dir], { stdio: 'ignore' });   // the overlay leaves a folder nobody may read
  return dir;
}
// Forgets a person: their sign-in, and what their Steam keeps on this PC.
const remove = (id) => fs.rmSync(closed(id), { recursive: true, force: true });
// Removes the shaders their Steam downloaded or made. Without an id: everyone's.
function clearShaders(id) {
  for (const x of id ? [id] : folders()) { closed(x); fs.rmSync(path.join(homeOf(x), '.local/share/Steam/steamapps/shadercache'), { recursive: true, force: true }); }
}
// Removes a person's saves of one game: its Windows folder, what it wrote in its own folder, and what Steam
// remembers of them (userdata). Without that last part Steam would take them for deleted, in the cloud too.
function removeSaves(id, appid) {
  if (!/^\d+$/.test(String(appid))) throw new Error('no such game');
  const dir = closed(id), steam = path.join(homeOf(id), '.local/share/Steam');
  let users = []; try { users = fs.readdirSync(path.join(steam, 'userdata')); } catch { /* none */ }
  for (const d of [...users.map((u) => path.join(steam, 'userdata', u, String(appid))), path.join(steam, 'steamapps/compatdata', String(appid)), path.join(dir, `game-${appid}`)]) fs.rmSync(d, { recursive: true, force: true });
}
// Every process started by pid, and by those.
function below(pid) {
  const all = table(), out = [pid];
  for (let i = 0; i < out.length; i++) for (const [p, x] of all) if (x.ppid === out[i]) out.push(p);
  return out.map((p) => ({ pid: p, comm: (all.get(p) || {}).comm || '' }));
}

// proton: the one to use (lib/protondb.js), or null for Steam's own choice. shaders: may Steam download them?
async function play({ game, players, spots, stagger, dryRun, log, people: want, proton = null, shaders = true }) {
  const who = assign(players.length, want);
  // The players signed in to the same account, as text, or null.
  const shared = () => {
    const ids = who.map((p) => (accountOf(p) || {}).id), b = ids.findIndex((id, i) => id && ids.indexOf(id) !== i);
    return b < 0 ? null : `Players ${ids.indexOf(ids[b]) + 1} and ${b + 1} are signed in to the same Steam account. Each needs their own, with their own copy of the game. Pick someone else for one of them.`;
  };
  if (shared()) throw new Error(shared());
  if (dryRun) { players.forEach((p, i) => log(`player ${i + 1}: Steam ${who[i]}${accountOf(who[i]) ? '' : ' (will sign in)'}, ${spots[i].w}x${spots[i].h}, ${p._pad ? p._pad.ev : 'keyboard/mouse'}`)); return; }

  const RUN = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || require('os').tmpdir(), 'chimera-launcher.'));
  const kwin = desktop.kwinAvailable(), scripts = [], running = [];
  let stopping = false, trouble = null;
  // Steam closes by itself when asked, which also closes the game. What is left after a while is ended.
  const stop = () => {
    if (stopping) return; stopping = true;
    for (const r of running) if (!r.done) fs.writeFileSync(path.join(homeOf(r.id), '.chimera-stop'), '');
    setTimeout(() => { for (const r of running) if (!r.done) for (const x of below(r.proc.pid).reverse()) try { process.kill(x.pid, 'SIGTERM'); } catch { /* gone */ } }, 12000).unref();
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);

  async function one(i) {
    const n = i + 1, id = who[i], had = !!accountOf(id), pad = players[i]._pad, { w, h, screen, slot, cols, rows } = spots[i], at = { screen, slot, cols, rows };
    const env = { ...process.env, APPID: String(game.SteamID), WIDTH: String(w), HEIGHT: String(h), NODE: process.execPath, SHADERS: shaders ? '1' : '0', PROTON_TOOL: proton ? proton.tool : '', PROTON_DIR: proton && proton.kind !== 'official' && !/^proton_/.test(proton.tool) ? proton.dir : '' };
    const proc = spawn('bash', [SCRIPT, '--play', '--person', id, ...(pad ? ['--pad', pad.ev] : [])], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const r = { n, id, had, proc, done: false, code: null }; running.push(r);
    for (const s of [proc.stdout, proc.stderr]) { s.setEncoding('utf8'); s.on('data', (d) => process.stdout.write(d.replace(/^(?=.)/gm, `[p${n}] `))); }
    const end = new Promise((res) => { proc.on('error', () => res(1)); proc.on('close', (c) => res(c === null ? 1 : c)); }).then((c) => { r.done = true; r.code = c; });
    if (!had) log(`player ${n}: not signed in to Steam yet. Their window asks for it (a phone with the Steam app can scan the code), and then the game starts. The first time, Steam downloads itself before that.`);
    // Signing in and playing are two windows, one after the other.
    let last = 0, checked = had;
    for (; !r.done; await sleep(500)) {
      if (!checked && accountOf(id)) { checked = true; log(`player ${n}: signed in as ${accountOf(id).name || 'someone new'}`); if (shared()) { trouble = shared(); stop(); } }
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
    if (proton) log(`Proton: ${proton.label}`);
    if (!shaders) log('shader downloads are off');
    log(`starting ${players.length} instances, each in the player's own Steam. Quit the game in every window, or press Ctrl+C, to end.`);
    const all = [];
    for (let i = 0; i < players.length && !stopping; i++) { if (i) await sleep(stagger * 1000); if (!stopping) all.push(one(i)); }
    await Promise.all(all);
    if (trouble) {   // the account of someone who is there already: do not keep it twice
      for (const r of running) if (!r.had) try { remove(r.id); } catch { /* it stays */ }
      throw new Error(trouble);
    }
    const out = running.filter((r) => r.code === 3).map((r) => r.n);
    if (out.length && !stopping) throw new Error(`Player ${out.join(' and ')} did not sign in to Steam. Start the game again to try once more.`);
    const bad = running.filter((r) => r.code && r.code !== 3);
    if (bad.length && !stopping) throw new Error(`Player ${bad.map((r) => r.n).join(' and ')}'s Steam did not work. What it said is in ${path.join(HOMES, bad[0].id, 'steam.log')}.`);
  } finally {
    process.off('SIGINT', stop); process.off('SIGTERM', stop);
    for (const s of scripts) desktop.kwinUnload(s);
    fs.rmSync(RUN, { recursive: true, force: true });
  }
}

module.exports = { play, people, accounts, assign, remove, removeSaves, clearShaders };
