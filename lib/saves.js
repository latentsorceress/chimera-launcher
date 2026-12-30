// Save manager: moves a game's saves between the players, named people and folders (a USB stick),
// and copies the user's own (Steam) saves to them. The user's own are never changed. Anything that is about to be replaced is copied to backups/ first.
//
// A place is written as a key: 'own', 'p1', 'p2'..., 'person:<name>' or 'backup:<folder>'.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const W = require('./winpath');
const games = require('./games');
const session = require('./session');
const { prefixName } = require('./game-setup');
const { profileFolders, copyOwnSettings, isSettings } = require('./profile');
const { currentAccount } = require('./steam-account');
const { lutrisGames } = require('./lutris');
const { loadHandler } = require('./handler-api');
const { words } = require('./library');

// Games whose handler does not say where the saves are, by Game.ExecutableName in lower case.
const KNOWN = { 'speed.exe': 'Documents/NFS Most Wanted' };
const SKIP = new Set(['steam_autocloud.vdf']);   // Steam's own marker, not a save
const STEAM_BASE = 76561197960265728n;
const MAX_FILES = 20000, MAX_BYTES = 8e9;

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.new', JSON.stringify(o, null, 2)); fs.renameSync(f + '.new', f); };

// ---------------------------------------------------------------- a game
function openGame(id) {
  const meta = session.installedHandlers().find((h) => h.id === id);
  if (!meta) throw new Error('no such game');
  const dir = path.join(P.handlers, meta.id);
  const { game } = loadHandler(fs.readFileSync(path.join(dir, meta.script), 'utf8'), { scriptFolder: path.join(dir, meta.scriptFolder || ''), log: () => {} });
  const declared = profileFolders(game).find((f) => f.save);
  const store = path.join(P.saves, String(game.GUID || meta.id).replace(/[\\/]/g, '_').replace(/^\.+/, '_'));
  const g = { meta, game, rel: declared ? declared.rel : KNOWN[String(game.ExecutableName).toLowerCase()], store };
  if (meta.solo) { g.folders = saveFolders(g); g.rel = g.folders.includes(meta.saveRel) ? meta.saveRel : g.folders[0]; }
  g.goldberg = /goldberg steamemu saves/i.test(g.rel || '');
  return g;
}

// Solo games have no handler to say where the saves are. But each has its own prefixes, so whatever
// folders appeared in the usual places are the game's. The likely save folder comes first.
const PLACES = ['Documents/My Games', 'Documents', 'Saved Games', 'AppData/LocalLow', 'AppData/Roaming', 'AppData/Local'];
const NOT_SAVES = /^(microsoft.*|temp|cache|caches|dxvk|cef|bifrost|unrealengine|unreal engine|crash.*|goldberg steamemu saves|gse saves|my games|my (music|pictures|videos)|downloads|music|pictures|videos|templates|nvidia.*|amd|vulkan|openvr|d3dscache|fonts|mozilla|packages|programs|steam|wine.*|protonfixes|umu.*|publishers|connecteddevicesplatform|virtualstore|history|temporary internet files|application data)$/i;
function saveFolders(g) {
  const score = new Map(), title = [...words(g.meta.game)].filter((w) => w.length > 2);
  const players = []; for (let n = 1; n <= 16; n++) if (isDir(userDir(g, n))) players.push(userDir(g, n));
  const check = (user, rel, base) => {
    let files; try { files = scan(path.join(user, rel), true).filter((f) => !isSettings(f.rel)); } catch { return; }
    if (!files.length) return;
    const all = rel + '/' + files.map((f) => f.rel).join('\n');
    score.set(rel, Math.max(score.get(rel) || 0, base + (title.some((w) => all.toLowerCase().includes(w)) ? 50 : 0) + (/sav(e|egames?)?s?\b/i.test(all) ? 30 : 0)));
  };
  const look = (user, known) => {
    for (const [i, place] of PLACES.entries()) {
      let ds = []; try { ds = fs.readdirSync(W.resolveCI(path.join(user, place)), { withFileTypes: true }); } catch { continue; }
      for (const d of ds) if (d.isDirectory() && !NOT_SAVES.test(d.name)) check(user, `${place}/${d.name}`, known ? 40 - i : 20 - i);
    }
  };
  for (const u of players) {
    look(u, true);
    if (g.game.SteamID) check(u, `AppData/Roaming/Goldberg SteamEmu Saves/${g.game.SteamID}/remote`, 60);
  }
  // The user's own Steam prefix is this game's alone too, so it already tells before the first start.
  const app = g.game.SteamID ? games.steamAppDir(g.game.SteamID) : null;
  if (app) look(path.join(app.compatdata, 'pfx/drive_c/users/steamuser'), false);
  return [...score].sort((a, b) => b[1] - a[1]).map(([rel]) => rel);
}
function setFolder(id, rel) {
  const g = openGame(id);
  if (!g.meta.solo || !g.folders.includes(rel)) throw new Error('no such save folder');
  const file = path.join(P.handlers, g.meta.id, 'meta.json');
  writeJson(file, { ...readJson(file, g.meta), saveRel: rel });
}

const playerDir = (g, n) => path.join(P.prefixes, prefixName(g.game, n));
const userDir = (g, n) => path.join(playerDir(g, n), 'drive_c/users/steamuser');
const playerNo = (key) => { const m = /^p([1-9]\d?)$/.exec(key); return m ? Number(m[1]) : 0; };

// The user's own copy of the game: { source: 'Steam' | 'Lutris' | 'Your own install', dir }.
// dir is its save folder, or null if there is none.
function own(g) {
  const app = g.game.SteamID ? games.steamAppDir(g.game.SteamID) : null;
  let source = app || g.goldberg ? 'Steam' : 'Your own install';
  if (g.goldberg) {   // stand-in for Steam Cloud, so the user's own are in Steam's cloud folder
    const a = currentAccount();
    const d = a && path.join(P.steamRoot, 'userdata', a.accountId, String(g.game.SteamID), 'remote');
    return { source, dir: d && isDir(d) ? d : null };
  }
  const prefixes = app ? [path.join(app.compatdata, 'pfx')] : [];
  if (!app) {
    let exe = null; try { exe = games.locate(g.game, null, g.meta.game); } catch { /* unreadable library */ }
    if (exe && exe.includes('/drive_c/')) prefixes.push(exe.slice(0, exe.indexOf('/drive_c/')));
    if (exe) for (const e of lutrisGames()) if (e.exe === exe && e.prefix) { prefixes.push(e.prefix); source = 'Lutris'; }
  }
  for (const p of prefixes) {
    const users = path.join(p, 'drive_c/users');
    let names = []; try { names = fs.readdirSync(users).filter((n) => n !== 'Public'); } catch { continue; }
    for (const n of names) { const d = W.resolveCI(path.join(users, n, g.rel)); if (isDir(d)) return { source, dir: d }; }
  }
  return { source, dir: null };
}

const personDir = (g, name) => path.join(g.store, 'people', encodeURIComponent(name).replace(/\./g, '%2E'));
function people(g) {
  let ds = []; try { ds = fs.readdirSync(path.join(g.store, 'people')); } catch { /* none yet */ }
  return ds.map((d) => readJson(path.join(g.store, 'people', d, 'info.json'))).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}
const findPerson = (g, name) => people(g).find((p) => p.name.toLowerCase() === name.toLowerCase());

const seatsFile = (g) => path.join(g.store, 'seats.json');
const seats = (g) => readJson(seatsFile(g), {});   // { p1: 'Alex' }: whose saves a player has

// { key, dir, id, label }: id is the short Steam ID its folders are named after, if known.
function place(g, key) {
  const n = playerNo(key);
  if (n) {
    if (!isDir(path.join(userDir(g, n)))) throw new Error(`Player ${n} has not played this game yet. Start it once with ${n} players first.`);
    const dir = W.resolveCI(path.join(userDir(g, n), g.rel));
    if (!isDir(dir) && isDir(dir + '.nl-old')) fs.renameSync(dir + '.nl-old', dir);   // a switch cut short (replaceDirs)
    // Never follow a link out of the player's own prefix, e.g. to the real Documents folder.
    let real = dir; while (!fs.existsSync(real)) real = path.dirname(real);
    if (!(fs.realpathSync(real) + '/').startsWith(fs.realpathSync(playerDir(g, n)) + '/')) throw new Error(`Player ${n}'s save folder is linked to a folder outside their own, so it is left alone`);
    return { key, dir, id: String(session.FIRST_STEAM_ID + BigInt(n - 1) - STEAM_BASE), label: `Player ${n}` };
  }
  if (key === 'own') {
    const { source, dir } = own(g); if (!dir) throw new Error('No saves of your own were found for this game');
    const a = currentAccount();
    return { key, dir, id: a && a.accountId, label: source };
  }
  if (key.startsWith('person:')) {
    const p = findPerson(g, key.slice(7)); if (!p) throw new Error(`There are no saves kept for ${key.slice(7)}`);
    const files = path.join(personDir(g, p.name), 'files');
    if (!isDir(files) && isDir(files + '.nl-old')) fs.renameSync(files + '.nl-old', files);
    return { key: 'person:' + p.name, dir: files, id: p.id, label: p.name, person: p.name };
  }
  if (/^backup:[\w-]+$/.test(key)) {
    const d = path.join(g.store, 'backups', key.slice(7)), info = readJson(path.join(d, 'info.json'));
    if (!info) throw new Error('That earlier copy is gone');
    return { key, dir: path.join(d, 'files'), id: info.id, label: 'the earlier copy', person: info.person, info };
  }
  throw new Error(`unknown place ${key}`);
}

// ---------------------------------------------------------------- what is in a folder
function scan(dir, limit = false) {
  const files = []; let bytes = 0;
  (function walk(d, rel) {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    for (const e of ents) {
      if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + '/');
      else if (e.isFile() && !SKIP.has(e.name.toLowerCase())) {
        const st = fs.statSync(path.join(d, e.name));
        files.push({ rel: rel + e.name, size: st.size, mtime: st.mtimeMs });
        bytes += st.size;
        if (limit && (files.length > MAX_FILES || bytes > MAX_BYTES)) throw new Error('That folder is too big to be just game saves. Pick the folder the saves are in.');
      }
    }
  })(dir, '');
  return files;
}

// Skyrim names its files after the character: Save1_<character id>_1_<name in hex>_<place>_<played>_<date>_...
const CHARACTER = /_([0-9A-F]{8})_\d_((?:[0-9A-F]{2})+)_.*?_(\d{14})_/i;
function character(rel) {
  const m = CHARACTER.exec(rel); if (!m) return null;
  const at = m[3].match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/);
  return { id: m[1].toUpperCase(), name: Buffer.from(m[2], 'hex').toString('utf8'), at: Date.UTC(at[1], at[2] - 1, at[3], at[4], at[5], at[6]) };
}

function describe(dir) {
  const files = scan(dir).filter((f) => !isSettings(f.rel));
  const chars = new Map(); let count = 0, newest = 0;
  for (const f of files) {
    const c = character(f.rel);
    if (/\.skse$/i.test(f.rel)) continue;   // belongs to the .ess of the same name
    count++;
    const at = c ? c.at : f.mtime;
    newest = Math.max(newest, at);
    if (!c) continue;
    const o = chars.get(c.id) || { id: c.id, name: c.name, count: 0, newest: 0 };
    o.count++; o.newest = Math.max(o.newest, c.at); chars.set(c.id, o);
  }
  return { count, newest, characters: [...chars.values()].sort((a, b) => b.newest - a.newest) };
}

// ---------------------------------------------------------------- copying
// Some games name folders after the player's Steam ID, long or short, or their Xbox ID (Halo on
// the user's own account). Returns a function that
// gives a file's path at the target (null: leave it out), and the ID that was found.
function renamer(files, from, toId) {
  const known = new Set([from, toId, (currentAccount() || {}).accountId].filter(Boolean).map(String));
  for (let i = 0; i < 16; i++) known.add(String(session.FIRST_STEAM_ID + BigInt(i) - STEAM_BASE));
  const idOf = (part) => (/^7656119\d{10}$/.test(part) ? String(BigInt(part) - STEAM_BASE) : known.has(part) || /^253\d{13}$/.test(part) ? part : null);
  const found = new Map();
  for (const f of files) for (const part of f.rel.split('/').slice(0, -1)) { const id = idOf(part); if (id) found.set(id, Math.max(found.get(id) || 0, f.mtime)); }
  const id = !found.size ? null : from && found.has(String(from)) ? String(from) : [...found].sort((a, b) => b[1] - a[1])[0][0];
  const to = toId && String(toId);
  const map = (rel) => {
    if (!id || !to || id === to) return rel;
    const parts = rel.split('/'), last = parts.pop();
    if (parts.some((p) => idOf(p) === to)) return null;   // someone else's under the target's ID
    return [...parts.map((p) => (idOf(p) !== id ? p : p.length === 17 ? String(BigInt(to) + STEAM_BASE) : to)), last].join('/');
  };
  return { id, map };
}

function copyFiles(src, files, dst, map = (r) => r) {
  let n = 0;
  for (const f of files) {
    const rel = map(f.rel); if (rel === null) continue;
    const to = W.resolveCI(path.join(dst, rel));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(src, f.rel), to, fs.constants.COPYFILE_FICLONE);
    fs.utimesSync(to, new Date(f.mtime), new Date(f.mtime));
    if (fs.statSync(to).size !== f.size) throw new Error(`${rel} was not copied completely`);
    n++;
  }
  return n;
}

// Fill new folders next to the old ones, and only then switch: a failed copy changes nothing.
// jobs: [{ dir, fill(tmp) }]
function replaceDirs(jobs) {
  // Left over from a crash or power cut. place() has already put back an .nl-old that was still needed.
  for (const { dir } of jobs) for (const x of ['.nl-old', '.nl-new']) fs.rmSync(dir + x, { recursive: true, force: true });
  const done = [];
  try {
    for (const { dir, fill } of jobs) { fs.mkdirSync(dir + '.nl-new', { recursive: true }); fill(dir + '.nl-new'); }
    for (const { dir } of jobs) {
      const had = isDir(dir);
      if (had) fs.renameSync(dir, dir + '.nl-old');
      done.push({ dir, had });
      fs.renameSync(dir + '.nl-new', dir);
    }
  } catch (e) {
    for (const { dir, had } of done) { fs.rmSync(dir, { recursive: true, force: true }); if (had) fs.renameSync(dir + '.nl-old', dir); }
    for (const { dir } of jobs) fs.rmSync(dir + '.nl-new', { recursive: true, force: true });
    throw e;
  }
  for (const { dir } of jobs) fs.rmSync(dir + '.nl-old', { recursive: true, force: true });
}

function backup(g, pl, why) {
  const files = scan(pl.dir); if (!files.length) return;
  const base = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
  let d; for (let i = 0; ; i++) { d = path.join(g.store, 'backups', `${base}-${i}`); if (!fs.existsSync(d)) break; }
  fs.mkdirSync(path.join(d, 'files'), { recursive: true });
  copyFiles(pl.dir, files, path.join(d, 'files'));
  // Written last: a copy without it is incomplete and is not offered.
  writeJson(path.join(d, 'info.json'), { slot: pl.key, label: pl.label, person: pl.person || seats(g)[pl.key], id: pl.id, at: Date.now(), why });
}

function writePerson(g, name, src, files) {
  const old = findPerson(g, name);
  if (old) { name = old.name; backup(g, place(g, 'person:' + name), `before ${name}'s saves were updated`); }
  const dir = personDir(g, name);
  replaceDirs([{ dir: path.join(dir, 'files'), fill: (tmp) => copyFiles(src.dir, files, tmp) }]);
  writeJson(path.join(dir, 'info.json'), { name, id: renamer(files, src.id).id || undefined, updated: Date.now() });
  return name;
}

// Whoever sits at a player: put their latest progress back in their own set.
function saveProgress(g, key) {
  const name = seats(g)[key]; if (!name || !findPerson(g, name)) return;
  const pl = place(g, key), files = scan(pl.dir);
  const sum = (fs_, m = (r) => r) => fs_.map((f) => `${m(f.rel)}|${f.size}|${Math.floor(f.mtime / 1000)}`).sort().join('\n');
  const kept = place(g, 'person:' + name);
  const keptFiles = scan(kept.dir);
  if (files.length && sum(files) !== sum(keptFiles, renamer(keptFiles, kept.id, pl.id).map)) writePerson(g, name, pl, files);
}
function setSeat(g, key, name) {
  const s = seats(g);
  if (name) for (const k of Object.keys(s)) if (s[k] === name) delete s[k];
  if (name) s[key] = name; else delete s[key];
  writeJson(seatsFile(g), s);
}

// ---------------------------------------------------------------- is a game using them?
function assertNotRunning(g, places) {
  const roots = places.map((pl) => (playerNo(pl.key) ? playerDir(g, playerNo(pl.key))
    : pl.key === 'own' && pl.dir.includes('/drive_c/') ? pl.dir.slice(0, pl.dir.indexOf('/drive_c/')).replace(/\/pfx$/, '') : null)).filter(Boolean);
  if (!roots.length) return;
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    let env = '', cmd = '';
    try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8'); } catch { /* gone, or not ours */ }
    const session_ = /nucleus-linux\0play\0/.test(cmd) && places.some((pl) => playerNo(pl.key));
    const vars = env.split('\0').filter((v) => /^(WINEPREFIX|STEAM_COMPAT_DATA_PATH)=/.test(v)).map((v) => v.slice(v.indexOf('=') + 1).replace(/\/+$/, '').replace(/\/pfx$/, ''));
    if (session_ || vars.some((v) => roots.includes(v))) throw new Error('A game is still running with these saves. Close it first, then try again.');
  }
}

// ---------------------------------------------------------------- what the user can do
const need = (g) => { if (!g.rel) throw new Error("This game's script does not say where the saves are"); return g; };
const only = (files, char) => (char ? files.filter((f) => (character(f.rel) || {}).id === char) : files);
const seed = (g, key) => {   // settings too, if this player never started the game
  const app = g.game.SteamID ? games.steamAppDir(g.game.SteamID) : null;
  if (app) copyOwnSettings(g.game, path.join(app.compatdata, 'pfx/drive_c/users/steamuser'), userDir(g, playerNo(key)), () => {});
};

// Give the saves at `from` to `to`, a player. char: only that character's (Skyrim).
function give(id, from, to, char) {
  const g = need(openGame(id));
  if (from === to) throw new Error('Those are the same saves');
  let src = place(g, from); const dst = place(g, to);
  if (!playerNo(to)) throw new Error('Saves can only be copied to a player');
  const holder = src.key.startsWith('person:') ? Object.keys(seats(g)).find((k) => seats(g)[k] === src.person) : null;
  assertNotRunning(g, [src, dst, ...(holder ? [place(g, holder)] : [])]);
  if (!only(scan(src.dir), char).length) throw new Error(`${src.label} has no saves to copy`);
  if (holder && holder !== to) { saveProgress(g, holder); src = place(g, from); }   // their latest is with that player
  if (seats(g)[to] && seats(g)[to] !== src.person) saveProgress(g, to);
  const files = only(scan(src.dir), char);
  backup(g, dst, `before getting saves from ${src.label}`);
  const { map } = renamer(files, src.id, dst.id);
  seed(g, to);
  const settings = char ? scan(dst.dir).filter((f) => isSettings(f.rel)) : [];
  replaceDirs([{ dir: dst.dir, fill: (tmp) => { copyFiles(dst.dir, settings, tmp); if (!copyFiles(src.dir, files, tmp, map)) throw new Error('there was nothing to copy'); } }]);
  setSeat(g, to, char ? null : src.person && findPerson(g, src.person) ? src.person : null);
}

function swap(id, a, b) {
  const g = need(openGame(id));
  if (!playerNo(a) || !playerNo(b) || a === b) throw new Error('pick two different players');
  const pa = place(g, a), pb = place(g, b);
  assertNotRunning(g, [pa, pb]);
  seed(g, a); seed(g, b);
  const fa = scan(pa.dir), fb = scan(pb.dir);
  if (!fa.length && !fb.length) throw new Error('Neither player has saves yet');
  backup(g, pa, `before swapping with ${pb.label}`); backup(g, pb, `before swapping with ${pa.label}`);
  replaceDirs([{ dir: pa.dir, fill: (tmp) => copyFiles(pb.dir, fb, tmp, renamer(fb, pb.id, pa.id).map) },
    { dir: pb.dir, fill: (tmp) => copyFiles(pa.dir, fa, tmp, renamer(fa, pa.id, pb.id).map) }]);
  const s = seats(g), t = s[a]; s[a] = s[b]; s[b] = t;
  writeJson(seatsFile(g), s);
}

// No saves for this player, so the game starts from the beginning. Settings stay.
function fresh(id, key) {
  const g = need(openGame(id)), pl = place(g, key);
  if (!playerNo(key)) throw new Error('only a player can start fresh');
  assertNotRunning(g, [pl]);
  seed(g, key); saveProgress(g, key);
  backup(g, pl, 'before starting fresh');
  const settings = scan(pl.dir).filter((f) => isSettings(f.rel));
  replaceDirs([{ dir: pl.dir, fill: (tmp) => copyFiles(pl.dir, settings, tmp) }]);
  setSeat(g, key, null);
}

const cleanName = (n) => { n = String(n || '').replace(/[\x00-\x1f/\\]/g, '').trim().slice(0, 40); if (!n) throw new Error('Type a name first'); return n; };

// Keep the saves at `from` under a person's name.
function keep(id, from, name) {
  const g = need(openGame(id)), src = place(g, from), files = scan(src.dir);
  name = cleanName(name);
  assertNotRunning(g, [src]);
  if (!files.length) throw new Error(`${src.label} has no saves to keep`);
  const n = writePerson(g, name, src, files);
  if (playerNo(from)) setSeat(g, from, n);
  return n;
}

// Someone's saves from a folder. Accepts the save folder itself or one that contains it.
function importFolder(id, folder, name) {
  const g = need(openGame(id));
  name = cleanName(name);
  if (findPerson(g, name)) throw new Error(`There are already saves for ${name}. Pick another name.`);
  if (!isDir(folder)) throw new Error('That folder is gone');
  const parts = g.rel.split('/');
  let dir = folder;
  for (let k = parts.length; k > 0; k--) { const c = W.resolveCI(path.join(folder, ...parts.slice(-k))); if (isDir(c)) { dir = c; break; } }
  if (dir === folder && /^saves$/i.test(path.basename(folder)) && path.basename(path.dirname(folder)).toLowerCase() === parts[parts.length - 1].toLowerCase()) dir = path.dirname(folder);
  const files = scan(dir, true);
  if (!files.some((f) => !isSettings(f.rel))) throw new Error('There are no saves in that folder');
  // Compare file types with the saves already here, to catch a wrong folder.
  const ext = (f) => path.extname(f.rel).toLowerCase();
  const seen = new Set();
  for (const s of list(id).places) for (const f of scan(place(g, s.key).dir)) if (!isSettings(f.rel)) seen.add(ext(f));
  if (seen.size ? !files.some((f) => !isSettings(f.rel) && seen.has(ext(f))) : files.length > 2000) throw new Error('That folder does not look like saves of this game. Pick the folder the saves are in.');
  return writePerson(g, name, { dir, id: null }, files);
}

function exportFolder(id, from, folder) {
  const g = need(openGame(id)), src = place(g, from), files = scan(src.dir);
  if (!files.length) throw new Error(`${src.label} has no saves to copy`);
  if (!isDir(folder)) throw new Error('That folder is gone');
  assertNotRunning(g, [src]);
  const base = `${g.meta.game} saves - ${src.label}`.replace(/[<>:"/\\|?*]+/g, '');   // also valid on a USB stick
  let out = path.join(folder, base);
  for (let i = 2; fs.existsSync(out); i++) out = path.join(folder, `${base} (${i})`);
  fs.mkdirSync(out);
  try { copyFiles(src.dir, files, out); } catch (e) { fs.rmSync(out, { recursive: true, force: true }); throw e; }
  return out;
}

// Put an earlier copy back where it came from.
function restore(id, key) {
  const g = need(openGame(id)), b = place(g, key);
  if (!b.info) throw new Error('not an earlier copy');
  if (!b.info.slot.startsWith('person:')) return give(id, key, b.info.slot);
  writePerson(g, b.info.slot.slice(7), b, scan(b.dir));
}

// Delete a person's set (an earlier copy is kept) or, for good, an earlier copy.
function forget(id, key) {
  const g = need(openGame(id)), pl = place(g, key);
  if (key.startsWith('person:')) {
    const seat = Object.keys(seats(g)).find((k) => seats(g)[k] === pl.person);
    backup(g, pl, `before ${pl.person} was removed`);
    if (seat) setSeat(g, seat, null);
    fs.rmSync(personDir(g, pl.person), { recursive: true });
  } else if (key.startsWith('backup:')) fs.rmSync(path.dirname(pl.dir), { recursive: true });
  else throw new Error('only kept saves can be removed');
}

function list(id) {
  const g = openGame(id);
  if (!g.rel) return { supported: false, solo: !!g.meta.solo, places: [], people: [], backups: [] };
  const places = [];
  const { source, dir } = own(g);
  if (dir) places.push({ key: 'own', label: source, ...describe(dir) });
  const max = Math.min(Number(g.game.MaxPlayersOneMonitor || g.game.MaxPlayers || 4), 16);
  for (let n = 1; n <= max; n++) {
    if (!isDir(userDir(g, n))) continue;
    places.push({ key: `p${n}`, label: `Player ${n}`, person: seats(g)[`p${n}`] || null, ...describe(place(g, `p${n}`).dir) });
  }
  let bs = []; try { bs = fs.readdirSync(path.join(g.store, 'backups')); } catch { /* none */ }
  return {
    supported: true, own: source, places, folder: g.rel, folders: g.folders || [],
    people: people(g).map((p) => ({ key: 'person:' + p.name, label: p.name, seat: Object.keys(seats(g)).find((k) => seats(g)[k] === p.name) || null, ...describe(place(g, 'person:' + p.name).dir) })),
    backups: bs.map((b) => ({ key: 'backup:' + b, info: readJson(path.join(g.store, 'backups', b, 'info.json')) })).filter((b) => b.info)
      .map(({ key, info }) => ({ key, of: info.label, person: info.person || null, at: info.at, why: info.why, ...describe(path.join(g.store, 'backups', key.slice(7), 'files')) })).sort((a, b) => b.at - a.at),
  };
}

module.exports = { list, give, swap, fresh, keep, importFolder, exportFolder, restore, forget, setFolder };
