// Save manager: moves a game's saves between the players, named people and folders (a USB stick),
// and copies the user's own (Steam) saves to them. The user's own are never changed. Anything that is about to be replaced is copied to backups/ first.
//
// A place is written as a key: 'own', 'p1', 'p2'..., 'person:<name>' or 'backup:<folder>'.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const settings = require('./settings');
const W = require('./winpath');
const games = require('./games');
const session = require('./session');
const { prefixName, fixFor, isSaveFile, isArchive, unpack } = require('./fixes');
const { profileFolders, copyOwnSettings, isSettings } = require('./profile');
const { currentAccount } = require('./steam-account');
const { lutrisGames } = require('./lutris');
const { loadHandler } = require('./handler-api');
const { words, detect } = require('./library');
const { foldersFor, IN_GAME } = require('./savedb');

const SKIP = new Set(['steam_autocloud.vdf']);   // Steam's own marker, not a save
const STEAM_BASE = 76561197960265728n;
const MAX_FILES = 20000, MAX_BYTES = 8e9;

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.new', JSON.stringify(o, null, 2)); fs.renameSync(f + '.new', f); };

// ---------------------------------------------------------------- a game
// id: a game in the list, or 'lib-<key>' for a found game that has no split screen (the user's own copy only).
function openGame(id) {
  let meta, game;
  if (/^lib-/.test(id)) {
    const f = detect().find((x) => x.key === id.slice(4)); if (!f || !f.root || !f.exe) throw new Error('no such game');
    meta = { id, game: f.name, root: f.root, exe: f.exe, appid: f.appid || null, solo: true };
    game = { GameName: f.name, GUID: id, SoloPrefix: 'solo' + f.key, ExecutableName: path.basename(f.exe), SteamID: f.appid };
  } else {
    meta = session.installedHandlers().find((h) => h.id === id);
    if (!meta) throw new Error('no such game');
    const dir = path.join(P.handlers, meta.id);
    ({ game } = loadHandler(fs.readFileSync(path.join(dir, meta.script), 'utf8'), { scriptFolder: path.join(dir, meta.scriptFolder || ''), log: () => {} }));
  }
  const declared = profileFolders(game).find((f) => f.save);
  const store = path.join(P.saves, String(game.GUID || meta.id).replace(/[\\/]/g, '_').replace(/^\.+/, '_'));
  const fix = fixFor(game);
  const g = { meta, game, fix, rel: declared ? declared.rel : fix.saves, store };
  // Set by hand (setLocation): { dir: the user's own save folder, folder: the same place for a player }.
  const set = readJson(path.join(store, 'location.json'), {});
  if (set.dir) g.ownDir = set.dir;
  if (meta.solo) {
    g.folders = saveFolders(g);
    if (set.folder && !g.folders.includes(set.folder)) g.folders.unshift(set.folder);
    g.folder = set.folder || (g.folders.includes(meta.saveRel) ? meta.saveRel : g.folders[0]);
    g.inGame = !!g.folder && g.folder.startsWith(IN_GAME);
    g.rel = g.inGame ? g.folder.slice(IN_GAME.length) : g.folder;
  } else if (!g.rel) g.rel = set.folder || foldersFor({ appid: game.SteamID, name: meta.game, exe: game.ExecutableName }).find((r) => !r.startsWith(IN_GAME));
  g.goldberg = /goldberg steamemu saves/i.test(g.rel || '');
  return g;
}

// Solo games have no handler to say where the saves are. The online list (lib/savedb.js) knows most
// games. Also, each has its own prefixes, so whatever
// folders appeared in the usual places are the game's. The likely save folder comes first.
const PLACES = ['Documents/My Games', 'Documents', 'Saved Games', 'AppData/LocalLow', 'AppData/Roaming', 'AppData/Local'];
const NOT_SAVES = /^(microsoft.*|temp|cache|caches|dxvk|cef|bifrost|unrealengine|unreal engine|crash.*|goldberg steamemu saves|gse saves|my games|my (music|pictures|videos)|downloads|music|pictures|videos|templates|nvidia.*|amd|vulkan|openvr|d3dscache|fonts|mozilla|packages|programs|steam|wine.*|protonfixes|umu.*|publishers|connecteddevicesplatform|virtualstore|history|temporary internet files|application data)$/i;
function saveFolders(g) {
  const score = new Map(), title = [...words(g.meta.game)].filter((w) => w.length > 2);
  const players = []; for (let n = 1; n <= 16; n++) if (isDir(userDir(g, n))) players.push(userDir(g, n));
  const check = (user, rel, base, key = rel) => {
    let files; try { files = scan(path.join(user, rel), true).filter((f) => !isSettings(f.rel)); } catch { return; }
    if (!files.length) return;
    const all = rel + '/' + files.map((f) => f.rel).join('\n');
    score.set(key, Math.max(score.get(key) || 0, base + (title.some((w) => all.toLowerCase().includes(w)) ? 50 : 0) + (/sav(e|egames?)?s?\b/i.test(all) ? 30 : 0)));
  };
  const look = (user, known) => {
    for (const [i, place] of PLACES.entries()) {
      const at = W.resolveCI(path.join(user, place));
      let ds = [], shared; try { ds = fs.readdirSync(at, { withFileTypes: true }); shared = !fs.realpathSync(at).startsWith(fs.realpathSync(user) + '/'); } catch { continue; }
      // Linked to the user's real Documents: that has much more than this game's files.
      // Most of the name must match: Final Fantasy VII Remake is not Crisis Core Final Fantasy VII.
      const mine = (name) => !shared || (title.length > 0 && title.filter((w) => words(name).has(w)).length / title.length >= 0.7);
      for (const d of ds) if (d.isDirectory() && !NOT_SAVES.test(d.name) && mine(d.name)) check(user, `${place}/${d.name}`, known ? 40 - i : 20 - i);
    }
  };
  for (const u of players) {
    look(u, true);
    if (g.game.SteamID) check(u, `AppData/Roaming/Goldberg SteamEmu Saves/${g.game.SteamID}/remote`, 60);
  }
  // The user's own prefix is usually this game's alone too, so it tells before the first start.
  const owners = ownUsers(g).users;
  for (const u of owners) look(u, false);
  const e = lutrisEntry(g);
  for (const key of foldersFor({ ...g.meta, slug: e && e.slug })) {
    const cloud = /goldberg steamemu saves/i.test(key);
    if (cloud && !g.game.UseGoldberg) continue;
    score.set(key, Math.max(score.get(key) || 0, 95));   // known, even if there are no saves yet
    if (key.startsWith(IN_GAME)) for (const d of [g.meta.root, ...players.map((_, i) => instanceDir(g, i + 1))]) check(d, key.slice(IN_GAME.length), 200, key);
    else for (const u of [...players, ...owners]) check(u, key, 200);
    const c = cloud && steamCloud(g); if (c) check(c, '', 200, key);
  }
  return [...score].sort((a, b) => b[1] - a[1]).map(([rel]) => rel);
}
function setFolder(id, rel) {
  const g = openGame(id);
  if (!g.meta.solo || !g.folders.includes(rel)) throw new Error('no such save folder');
  const file = path.join(P.handlers, g.meta.id, 'meta.json');
  writeJson(file, { ...readJson(file, g.meta), saveRel: rel });
  fs.rmSync(path.join(g.store, 'location.json'), { force: true });
}

// For games that are not from Steam: the user points to their own save folder. Where a player's saves
// go follows from it: the same place in their Wine prefix, or in their copy of the game folder.
function setLocation(id, dir) {
  const g = openGame(id), file = path.join(g.store, 'location.json');
  if (ownSource(g) === 'Steam') throw new Error('The saves of Steam games are found automatically');
  const metaFile = path.join(P.handlers, g.meta.id, 'meta.json');
  if (!dir) {   // automatic again
    fs.rmSync(file, { force: true });
    if (g.meta.solo) { const { saveRel, ...m } = readJson(metaFile, g.meta); writeJson(metaFile, m); }   // eslint-disable-line no-unused-vars
    return;
  }
  dir = path.resolve(dir);
  if (!isDir(dir)) throw new Error('That folder is gone');
  const at = [dir, fs.realpathSync(dir)], inside = (p, top) => !!top && p.startsWith(top + '/');
  if (inside(at[1], fs.realpathSync(P.DATA))) throw new Error("That is a split screen player's folder. Pick the folder of your own game's saves.");
  const root = g.meta.solo ? g.meta.root : null, home = require('os').homedir();
  let folder = null;
  for (const p of at) {
    const wine = /\/drive_c\/(?:users\/[^/]+\/(.+)|(?!users(?:\/|$))(.+))$/.exec(p);
    if (inside(p, root)) folder = IN_GAME + p.slice(root.length + 1);
    else if (wine) folder = wine[1] || '../../' + wine[2];
    else if (inside(p, path.join(home, 'Documents'))) folder = 'Documents/' + p.slice(path.join(home, 'Documents').length + 1);   // Lutris links it
    if (folder) break;
  }
  const wide = (p) => [root, home, path.join(home, 'Documents')].some((x) => x && (x === p || inside(x, p))) || p === '/' || /\/drive_c(\/users(\/[^/]+)?)?$/.test(p);
  if (at.some(wide) || (folder && /^(documents|documents\/my games|saved games|my documents|appdata(\/(roaming|local|locallow))?|application data|desktop)$/i.test(folder))) throw new Error('That folder holds more than this game\'s saves. Open it and pick the save folder itself.');
  if (!scan(dir, true).length) throw new Error('That folder is empty. Pick the folder the saves are in.');
  // From anywhere else, such as a USB stick, only when it is known where the game looks for them.
  if (!folder && !g.rel) throw new Error("It is not known where the game itself looks for its saves. Pick the save folder in the game's Wine prefix, in its own folder or in Documents.");
  writeJson(file, { dir, ...(folder ? { folder } : {}) });
  if (g.meta.solo && folder) writeJson(metaFile, { ...readJson(metaFile, g.meta), saveRel: folder });
}

const playerDir = (g, n) => path.join(P.prefixes, prefixName(g.game, n));
// A player's copy of the game folder, as lib/session.js makes it.
const instanceDir = (g, n) => path.join(P.content, String(g.game.GUID || g.meta.id).replace(/[\\/]/g, '_'), `Instance${n - 1}`);
const userDir = (g, n) => path.join(playerDir(g, n), 'drive_c/users/steamuser');
const playerNo = (key) => { const m = /^p([1-9]\d?)$/.exec(key); return m ? Number(m[1]) : 0; };

function steamCloud(g) {
  const a = currentAccount(), d = a && path.join(P.steamRoot, 'userdata', a.accountId, String(g.game.SteamID), 'remote');
  return d && isDir(d) ? d : null;
}
// The game in Lutris: the same program, or for solo games any program in the same game folder.
function lutrisEntry(g, exe = g.meta.exe) {
  const all = lutrisGames().filter((e) => e.exe);
  return all.find((e) => e.exe === exe) || (g.meta.solo && all.find((e) => e.exe.startsWith(g.meta.root + '/')))
    || (g.meta.solo && lutrisGames().find((e) => e.prefix && g.meta.root.startsWith(e.prefix + '/'))) || null;
}

// The Windows user folders of the user's own copy of the game.
function ownUsers(g) {
  const app = g.game.SteamID ? games.steamAppDir(g.game.SteamID) : null;
  const prefixes = app ? [path.join(app.compatdata, 'pfx')] : [];
  let source = app ? 'Steam' : 'Your own install';
  if (!app) {
    let exe = null; try { exe = games.locate(g.game, null, g.meta.game); } catch { /* unreadable library */ }
    if (exe && exe.includes('/drive_c/')) prefixes.push(exe.slice(0, exe.indexOf('/drive_c/')));
    const e = exe && lutrisEntry(g, exe);
    if (e) { source = 'Lutris'; if (e.prefix) prefixes.push(e.prefix); }
  }
  const users = [...new Set(prefixes)].flatMap((p) => {
    const d = path.join(p, 'drive_c/users');
    try { return fs.readdirSync(d).filter((n) => n !== 'Public').map((n) => path.join(d, n)).filter(isDir); } catch { return []; }
  });
  return { source, users };
}

const ownSource = (g) => (g.goldberg ? 'Steam' : ownUsers(g).source);
// The user's own copy of the game: { source: 'Steam' | 'Lutris' | 'Your own install', dir }.
// dir is its save folder, or null if there is none.
function own(g) {
  if (g.ownDir) return { source: ownSource(g), dir: isDir(g.ownDir) ? g.ownDir : null };
  if (g.goldberg) {   // stand-in for Steam Cloud, so the user's own are in Steam's cloud folder
    return { source: 'Steam', dir: steamCloud(g) };
  }
  const { source, users } = ownUsers(g);
  // Lutris prefixes can have two Windows users: take the one that was played last.
  const dirs = (g.inGame ? [g.meta.root] : users).map((u) => W.resolveCI(path.join(u, g.rel))).filter(isDir);
  const newest = (d) => Math.max(0, ...scan(d).filter((f) => !isSettings(f.rel)).map((f) => f.mtime));
  return { source, dir: dirs.length > 1 ? dirs.map((d) => [newest(d), d]).sort((a, b) => b[0] - a[0])[0][1] : dirs[0] || null };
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
    if (!isDir(path.join(userDir(g, n)))) throw new Error(`Player ${n} is not set up for this game yet`);
    const top = g.inGame ? instanceDir(g, n) : userDir(g, n), box = g.inGame ? top : playerDir(g, n);
    const dir = W.resolveCI(path.join(top, g.rel));
    if (!isDir(dir) && isDir(dir + '.nl-old')) fs.renameSync(dir + '.nl-old', dir);   // a switch cut short (replaceDirs)
    // Never follow a link out of the player's own prefix, e.g. to the real Documents folder.
    let real = dir; if (g.inGame && !isDir(top)) fs.mkdirSync(top, { recursive: true });
    while (!fs.existsSync(real)) real = path.dirname(real);
    if (!(fs.realpathSync(real) + '/').startsWith(fs.realpathSync(box) + '/')) throw new Error(`Player ${n}'s save folder is linked to a folder outside their own, so it is left alone`);
    // Copies that are not from Steam have a Steam ID of their own, the same for everyone: keep it.
    if (g.meta.solo && !g.game.UseGoldberg) return { key, dir, label: `Player ${n}` };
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

// fix.character tells whose save a file is, in games with several characters.
function describe(g, dir) {
  const files = scan(dir).filter((f) => !isSettings(f.rel));
  const chars = new Map(); let count = 0, newest = 0;
  for (const f of files) {
    const c = g.fix.character(f.rel);
    if (g.fix.companion && g.fix.companion.test(f.rel)) continue;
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
// Some games name folders after the player's Steam ID, long or short, or another account (fix.accountId). Returns a function that
// gives a file's path at the target (null: leave it out), and the ID that was found.
function renamer(g, files, from, toId) {
  const known = new Set([from, toId, (currentAccount() || {}).accountId].filter(Boolean).map(String));
  for (let i = 0; i < 16; i++) known.add(String(session.FIRST_STEAM_ID + BigInt(i) - STEAM_BASE));
  const idOf = (part) => (/^7656119\d{10}$/.test(part) ? String(BigInt(part) - STEAM_BASE) : known.has(part) || g.fix.accountIds.some((re) => re.test(part)) ? part : null);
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
  writeJson(path.join(dir, 'info.json'), { name, id: renamer(g, files, src.id).id || undefined, updated: Date.now() });
  return name;
}

// Whoever sits at a player: put their latest progress back in their own set.
function saveProgress(g, key) {
  const name = seats(g)[key]; if (!name || !findPerson(g, name)) return;
  const pl = place(g, key), files = scan(pl.dir);
  const sum = (fs_, m = (r) => r) => fs_.map((f) => `${m(f.rel)}|${f.size}|${Math.floor(f.mtime / 1000)}`).sort().join('\n');
  const kept = place(g, 'person:' + name);
  const keptFiles = scan(kept.dir);
  if (files.length && sum(files) !== sum(keptFiles, renamer(g, keptFiles, kept.id, pl.id).map)) writePerson(g, name, pl, files);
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
  const playing = places.some((pl) => playerNo(pl.key)) && fs.readdirSync('/proc').some((pid) => {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false;
    try { return /chimera-launcher\0play\0/.test(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')); } catch { return false; }
  });
  if (playing || session.usingPrefixes(roots).length) throw new Error('A game is still running with these saves. Close it first, then try again.');
}

// ---------------------------------------------------------------- what the user can do
const need = (g) => { if (!g.rel) throw new Error("This game's script does not say where the saves are"); return g; };
const only = (g, files, char) => (char ? files.filter((f) => (g.fix.character(f.rel) || {}).id === char) : files);
const seed = (g, key) => {   // settings too, if this player never started the game
  const app = g.game.SteamID ? games.steamAppDir(g.game.SteamID) : null;
  if (app) copyOwnSettings(g.game, path.join(app.compatdata, 'pfx/drive_c/users/steamuser'), userDir(g, playerNo(key)), () => {});
};

// Give the saves at `from` to `to`, a player. char: only that character's.
function give(id, from, to, char) {
  const g = need(openGame(id));
  if (from === to) throw new Error('Those are the same saves');
  let src = place(g, from); const dst = place(g, to);
  if (!playerNo(to)) throw new Error('Saves can only be copied to a player');
  const holder = src.key.startsWith('person:') ? Object.keys(seats(g)).find((k) => seats(g)[k] === src.person) : null;
  assertNotRunning(g, [src, dst, ...(holder ? [place(g, holder)] : [])]);
  if (!only(g, scan(src.dir), char).length) throw new Error(`${src.label} has no saves to copy`);
  if (holder && holder !== to) { saveProgress(g, holder); src = place(g, from); }   // their latest is with that player
  if (seats(g)[to] && seats(g)[to] !== src.person) saveProgress(g, to);
  const files = only(g, scan(src.dir), char);
  backup(g, dst, `before getting saves from ${src.label}`);
  const { map } = renamer(g, files, src.id, dst.id);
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
  replaceDirs([{ dir: pa.dir, fill: (tmp) => copyFiles(pb.dir, fb, tmp, renamer(g, fb, pb.id, pa.id).map) },
    { dir: pb.dir, fill: (tmp) => copyFiles(pa.dir, fa, tmp, renamer(g, fa, pa.id, pb.id).map) }]);
  const s = seats(g), t = s[a]; s[a] = s[b]; s[b] = t;
  writeJson(seatsFile(g), s);
}

// No saves for this player, so the game starts from the beginning. Settings stay.
function fresh(id, key) {
  const g = need(openGame(id)), pl = place(g, key);
  if (!playerNo(key)) throw new Error('only a player\'s saves can be deleted');
  assertNotRunning(g, [pl]);
  seed(g, key); saveProgress(g, key);
  backup(g, pl, 'before deleting all saves');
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
  const parts = g.rel.split('/').filter((x) => x !== '..');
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

const fileName = (n) => n.replace(/[<>:"/\\|?*\x00-\x1f]+/g, '').replace(/[. ]+$/, '').trim() || 'Game';   // also valid on a USB stick
const exportsDir = (g) => path.join(settings.get().exports, fileName(g.meta.game));

// Copy saves out, to the folder for all exports (Settings) or to another one.
// name: the name of the new folder, instead of the player and the date.
function exportFolder(id, from, folder, name) {
  const g = need(openGame(id)), src = place(g, from), files = scan(src.dir);
  if (!files.length) throw new Error(`${src.label} has no saves to copy`);
  const who = src.person && src.person !== src.label ? `${src.label} (${src.person})` : src.label, d = new Date();
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  let base = `${g.meta.game} saves - ${who}`;
  if (folder && !isDir(folder)) throw new Error('That folder is gone');
  assertNotRunning(g, [src]);
  if (!folder) {
    const { exports: top, exportsDefault } = settings.get();
    if (!exportsDefault && !isDir(top)) throw new Error(`${top} is not there. Is the drive plugged in? You can pick another folder in Settings.`);
    folder = exportsDir(g); base = `${who} ${day}`;
    fs.mkdirSync(folder, { recursive: true });
  }
  base = name ? cleanExport(name) : fileName(base);
  let out = path.join(folder, base);
  for (let i = 2; fs.existsSync(out); i++) out = path.join(folder, `${base} (${i})`);
  fs.mkdirSync(out);
  try { copyFiles(src.dir, files, out); } catch (e) { fs.rmSync(out, { recursive: true, force: true }); throw e; }
  return out;
}
function cleanExport(name) {
  const n = fileName(name).replace(/^[. ]+/, '').replace(/\s+/g, ' ').slice(0, 80).replace(/[. ]+$/, '');
  if (!n || (n === 'Game' && !/game/i.test(name))) throw new Error('Type a name first');
  return n;
}
// Only sets that are listed, so nothing else in that folder can be renamed or deleted.
function exportOf(g, label) {
  const e = exported(g).find((x) => x.label === label); if (!e) throw new Error('That export is no longer there');
  return e;
}
function renameExport(id, label, name) {
  const g = need(openGame(id)), e = exportOf(g, label), n = cleanExport(name), to = path.join(exportsDir(g), n);
  if (n === label) return n;
  if (fs.existsSync(to) && n.toLowerCase() !== label.toLowerCase()) throw new Error(`There is already an export named ${n}`);
  fs.renameSync(e.path, to);
  return n;
}
function deleteExports(id, labels) {
  const g = need(openGame(id)), es = labels.map((l) => exportOf(g, l));
  for (const e of es) fs.rmSync(e.path, { recursive: true });
  return es.length;
}
// This game's sets in the folder for exports, newest first.
function exported(g) {
  let ds = []; try { ds = fs.readdirSync(exportsDir(g), { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { /* none yet */ }
  return ds.map((d) => { const p = path.join(exportsDir(g), d.name); return { path: p, label: d.name, at: fs.statSync(p).birthtimeMs, ...describe(g, p) }; })
    .filter((e) => e.count).sort((a, b) => b.at - a.at);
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
  const byHand = { canSet: ownSource(g) !== 'Steam', set: !!g.ownDir, ownDir: g.ownDir || null };
  if (!g.rel) return { ...byHand, supported: false, folder: null, folders: [], own: ownSource(g), missing: [], solo: !!g.meta.solo, places: [], people: [], backups: [], exported: [] };
  const places = [], missing = [];
  const { source, dir } = own(g);
  if (dir) places.push({ key: 'own', label: source, ...describe(g, dir) });
  const max = Math.min(Number(g.game.MaxPlayersOneMonitor || g.game.MaxPlayers || 4), 16);
  for (let n = 1; n <= max; n++) {
    if (!isDir(userDir(g, n))) { missing.push(n); continue; }   // set up when needed (chimera-launcher prepare)
    places.push({ key: `p${n}`, label: `Player ${n}`, person: seats(g)[`p${n}`] || null, ...describe(g, place(g, `p${n}`).dir) });
  }
  let bs = []; try { bs = fs.readdirSync(path.join(g.store, 'backups')); } catch { /* none */ }
  return {
    ...byHand, supported: true, exported: exported(g), own: source, places, missing, folder: g.folder || g.rel, folders: g.folders || [],
    people: people(g).map((p) => ({ key: 'person:' + p.name, label: p.name, seat: Object.keys(seats(g)).find((k) => seats(g)[k] === p.name) || null, ...describe(g, place(g, 'person:' + p.name).dir) })),
    backups: bs.map((b) => ({ key: 'backup:' + b, info: readJson(path.join(g.store, 'backups', b, 'info.json')) })).filter((b) => b.info)
      .map(({ key, info }) => ({ key, of: info.label, person: info.person || null, at: info.at, why: info.why, ...describe(g, path.join(g.store, 'backups', key.slice(7), 'files')) })).sort((a, b) => b.at - a.at),
  };
}

const prefixOf = (id, n) => playerDir(openGame(id), n);
// The user's own prefix: the folder with drive_c, or null.
const ownPrefix = (id) => { const u = ownUsers(openGame(id)).users[0]; return u ? path.dirname(path.dirname(path.dirname(u))) : null; };
const folderOf = (id, key) => { try { return place(openGame(id), key).dir; } catch { return null; } };

// Adds the saves in dir (a game's fixes folder, lib/fixes.js) to those of a player or the user's own
// game. Nothing is taken away, and in the user's own game no file is ever replaced.
function inject(id, to, dir, title) {
  const g = need(openGame(id));
  let dst;
  if (to === 'own') {
    let d = null; try { d = place(g, 'own'); } catch { /* never saved yet */ }
    const u = !d && !g.inGame && !g.goldberg && ownUsers(g).users[0];
    if (!d && !u) throw new Error('Your own save folder for this game was not found. Start the game once first.');
    dst = d || { key: 'own', dir: W.resolveCI(path.join(u, g.rel)), label: ownSource(g) };
  } else if (playerNo(to)) dst = place(g, to);
  else throw new Error('Saves can only be added to a player or your own game');
  assertNotRunning(g, [dst]);
  const files = scan(dir).filter((f) => isSaveFile(f.rel)).map((f) => ({ ...f, mtime: Date.now() }));   // newest, so the game lists it first
  if (!files.length) throw new Error('There are no saves in it');
  const { map } = renamer(g, files, null, dst.id), at = (f) => W.resolveCI(path.join(dst.dir, map(f.rel)));
  const same = (f) => { try { return fs.readFileSync(at(f)).equals(fs.readFileSync(path.join(dir, f.rel))); } catch { return false; } };
  const todo = files.filter((f) => map(f.rel) !== null && !same(f));
  if (!todo.length) return { added: 0 };
  if (to === 'own') { const clash = todo.find((f) => fs.existsSync(at(f))); if (clash) throw new Error(`Your own game already has a different ${path.basename(clash.rel)}, which is left alone`); }
  else { seed(g, to); backup(g, dst, `before adding ${title}`); }
  fs.mkdirSync(dst.dir, { recursive: true });
  return { added: copyFiles(dir, todo, dst.dir, map) };
}

// The same from any file, archive or folder. dry: only tells what would be added, and whether it looks wrong.
const NO_SAVE = /(^|\/)(read ?me|how to|install)[^/]*(\.(txt|md|rtf|pdf))?$|\.(url|nfo|html?|exe|bat|dll)$/i;
function injectFrom(id, to, from, dry) {
  const g = need(openGame(id)), tmp = fs.mkdtempSync(path.join(P.DATA, '.inject-'));
  try {
    let src = from, files;
    if (isDir(from)) files = scan(from, true);
    else {
      if (!fs.existsSync(from) || fs.statSync(from).size > 2e9) throw new Error('That is not a save');
      src = path.dirname(from); files = [{ rel: path.basename(from) }];
      if (isArchive(from)) { src = path.join(tmp, 'in'); fs.mkdirSync(src); if (!unpack(from, src)) throw new Error('That file could not be unpacked'); files = scan(src, true); }
    }
    const rels = files.map((f) => f.rel).filter((r) => isSaveFile(r) && !NO_SAVE.test(r) && !isSettings(r)), here = [];
    for (const s of list(id).places) for (const f of scan(place(g, s.key).dir)) if (!isSettings(f.rel)) here.push(f.rel);
    const plan = arrange(g, rels, here);
    if (!plan.length) throw new Error('There is no save for this game in it');
    const ext = (r) => path.extname(r).toLowerCase(), odd = !g.fix.saveName && here.length > 0 && !plan.some(([, t]) => here.some((h) => ext(h) === ext(t)));
    if (dry) return { files: plan.map(([, t]) => t).slice(0, 5), count: plan.length, folder: g.rel, odd };
    const out = path.join(tmp, 'out');
    for (const [r, t] of plan) { fs.mkdirSync(path.dirname(path.join(out, t)), { recursive: true }); fs.copyFileSync(path.join(src, r), path.join(out, t)); }
    return inject(id, to, out, 'a save');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
// Where files go in the save folder: [[from, to]]. here: the saves that are there already.
function arrange(g, rels, here) {
  if (g.fix.saveName) return rels.map((r) => [r, g.fix.saveName(r)]).filter(([, t]) => t);
  // From the game's own folder, if that is in it, such as "Documents/Example/..." or just "Example/...".
  const want = g.rel.toLowerCase().split('/').filter((x) => x !== '..');
  for (let k = want.length; k > 0; k--) {
    const tail = `/${want.slice(-k).join('/')}/`, hits = rels.map((r) => [r, `/${r.toLowerCase()}`.indexOf(tail)]).filter(([, at]) => at >= 0);
    if (hits.length) return hits.map(([r, at]) => [r, r.slice(at + tail.length - 1)]);
  }
  // A folder around it all, where this game has its saves without one.
  const top = rels.length && rels[0].includes('/') ? rels[0].split('/')[0] + '/' : null;
  if (top && here.length && rels.every((r) => r.startsWith(top)) && here.every((h) => !h.includes('/')) ) return rels.map((r) => [r, r.slice(top.length)]);
  return rels.map((r) => [r, r]);
}

// Copies saves out of a place, or a folder, into dst. char: only that character's; newest: only the last one.
function collect(id, from, dst, { char, newest } = {}) {
  let g = null, dir = from.path, files;
  if (dir) { if (!isDir(dir)) throw new Error('That folder is gone'); files = scan(dir, true); }
  else {
    g = need(openGame(id)); dir = place(g, from.key).dir; files = only(g, scan(dir), char);
    if (newest) {
      const main = files.map((f) => ({ f, c: g.fix.character(f.rel) })).filter((x) => x.c && !(g.fix.companion && g.fix.companion.test(x.f.rel))).sort((a, b) => b.c.at - a.c.at || b.f.mtime - a.f.mtime)[0];
      if (!main) throw new Error('The newest save could not be told');
      const stem = (r) => r.slice(0, r.length - path.extname(r).length);
      files = files.filter((f) => stem(f.rel) === stem(main.f.rel));
    }
  }
  files = files.filter((f) => !isSettings(f.rel));
  if (!files.length) throw new Error('There are no saves there');
  return copyFiles(dir, files, dst);
}

module.exports = { prefixOf, ownPrefix, folderOf, inject, injectFrom, collect, list, give, swap, fresh, keep, importFolder, exportFolder, renameExport, deleteExports, restore, forget, setFolder, setLocation };
