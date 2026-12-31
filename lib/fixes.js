// What a few games need beyond their handler, and what the user can do to a game by hand. Everything
// for one game is in one folder, "<name> (<year>)", see fixes/README.md. The app's own are in fixes/,
// sorted by first letter (fixes/S/Skyrim ...); the user's are in ~/.config/chimera-launcher/fixes/, not sorted.
// Folders of the same name count as one.
// No other code is about one game.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const P = require('./paths');
const W = require('./winpath');
const { materialize } = require('./instance');

const OWN = path.join(__dirname, '../fixes'), USER = path.join(P.CONFIG, 'fixes');
const FOLDER = /^(.+) \((\d{4})\)$/;
const LETTER = /^([A-Z]|0-9)$/;   // the folders the app's own are sorted into
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
// A mod's files, downloaded once and kept. files: { name: [url, sha256] }, so that only the version that was
// tested is ever used. Returns their folder, or null if they could not be had.
function download(name, files, log) {
  const dir = path.join(P.DATA, 'mods', name), tmp = `${dir}.${process.pid}`;
  const good = (d) => Object.entries(files).every(([f, [, sum]]) => { try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(d, f))).digest('hex') === sum; } catch { return false; } });
  if (good(dir)) return dir;
  log(`downloading ${name}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    for (const [f, [url]] of Object.entries(files)) if (spawnSync('curl', ['-sfL', '--proto', '=https', '-m', '60', '-o', path.join(tmp, f), url], { stdio: 'ignore' }).status !== 0) throw new Error('no connection to its site');
    if (!good(tmp)) throw new Error('it is not the file that was tested');
    fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
    return dir;
  } catch (e) { log(`warning: ${name} was not downloaded (${e.message}), so the game starts without it`); return null; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
// Change values in the text of an .ini file: { Key: value }. Comments and all else stay.
const setIni = (text, values) => Object.entries(values).reduce((t, [k, v]) => t.replace(new RegExp(`^(${k}[ \\t]*=[ \\t]*)[^;/\\s]*`, 'm'), `$1${v}`), text);
const tools = { resolveCI: W.resolveCI, toWin: W.toWin, materialize, download, setIni };
const warned = new Set();
const warn = (t) => { if (!warned.has(t)) { warned.add(t); console.error(`:: ${t}`); } };

let all = null;
// [{ folder, name, year, exe, steamId, key, dirs: [the app's, the user's], fix }]
function load() {
  if (all) return all;
  const out = new Map();
  for (const top of [OWN, USER]) {
    let ents; try { ents = fs.readdirSync(top); } catch { continue; }
    if (top === OWN) ents = ents.flatMap((n) => (LETTER.test(n) && isDir(path.join(top, n)) ? fs.readdirSync(path.join(top, n)).map((g) => path.join(n, g)) : [n]));
    for (const ent of ents.filter((n) => n !== 'emu').sort()) {   // emu: lib/emulators.js
      const dir = path.join(top, ent), folder = path.basename(ent), m = FOLDER.exec(folder);
      if (!isDir(dir)) { if (/\.js$/.test(folder)) warn(`${dir} is left out: each game's fixes go in a folder "Name (Year)"`); continue; }
      try {   // one bad folder must not stop the rest
        const info = readJson(path.join(dir, 'game.json')), old = out.get(folder), index = path.join(dir, 'index.js');
        if (!m) throw new Error('its name has to be "Name (Year)"');
        if (!info && !old) throw new Error('it needs a game.json');
        const g = old || { folder, dirs: [], fix: {} };
        const fix = isFile(index) ? require(index) : g.fix;
        out.set(folder, { ...g, name: m[1], year: Number(m[2]), exe: [], steamId: [], ...g, ...(info || {}), dirs: [...g.dirs, dir], fix });
      } catch (e) { warn(`the game fixes in ${dir} are left out: ${e.message}`); }
    }
  }
  return (all = [...out.values()]);
}
const reload = () => { all = null; };

// The folders for a game: exes are names of its program, ids Steam IDs, key its key in the library.
function foldersFor({ exes = [], ids = [], key = null }) {
  const names = exes.filter(Boolean).map((x) => path.basename(String(x)).toLowerCase()), nums = ids.map(Number).filter(Boolean);
  return load().filter((f) => (key && f.key === key) || f.exe.some((x) => names.includes(x.toLowerCase())) || f.steamId.some((x) => nums.includes(Number(x))));
}

// The fixes for a handler's game, put together. Lists are joined, of anything else the first one counts.
function fixFor(game) {
  const hits = foldersFor({ exes: [game.ExecutableName], ids: [game.SteamID] }).filter((f) => Object.keys(f.fix).length).map((f) => ({ ...f.fix, name: f.name }));
  const first = (k) => (hits.find((f) => f[k]) || {})[k];
  return {
    names: hits.map((f) => f.name), protons: first('protons'), prefix: first('prefix'), saves: first('saves'), character: first('character') || (() => null),
    companion: first('companion'), ownSteam: hits.some((f) => f.ownSteam), saveName: first('saveName'), accountIds: hits.map((f) => f.accountId).filter(Boolean), patches: hits.flatMap((f) => f.patches || []),
    options: hits.flatMap((f) => f.options || []), dlls: [...new Set(hits.flatMap((f) => f.dlls || []))], launch: hits.filter((f) => f.launch), prepare: hits.filter((f) => f.prepare),
  };
}
// Adds the fixes' own choices to those of a handler, for the lobby.
function addOptions(game) { game.Options = [...(game.Options || []), ...fixFor(game).options]; return game; }
// The folder name of player n's Wine prefix (under P.prefixes) for a game.
// Solo games (lib/solo.js) have their own, so everything new in one is that game's saves.
function prefixName(game, n) {
  const prefix = fixFor(game).prefix || (/^solo\w+$/.test(game.SoloPrefix) ? game.SoloPrefix : '');
  return prefix ? `${prefix}-p${n}` : `p${n}`;
}

// { protonPath, prefixName(n), args, readOnly, dlls, patches, ownSteam, prepare(info) } for a game. exe is the game's
// program in the real install, and readOnly lists more folders to protect.
function gameSetup(game, exe, log) {
  const s = fixFor(game);
  if (s.names.length) log(`game fixes: ${s.names.join(', ')}`);
  let protonPath = P.protonPath;
  if (s.protons && !process.env.PROTONPATH) {   // the user's own choice always wins
    const found = s.protons.map((v) => path.join(P.steamRoot, 'compatibilitytools.d', v)).find((d) => isFile(path.join(d, 'proton')));
    if (found) { protonPath = found; log(`using ${path.basename(found)} for this game`); }
    else log(`warning: this game is known to work with ${s.protons.join(' or ')}, and neither is installed; it may close right after it starts`);
  }
  const extra = s.launch.map((f) => f.launch({ exe, log, ...tools }) || {});
  return { protonPath, prefixName: (n) => prefixName(game, n), args: extra.flatMap((x) => x.args || []), readOnly: extra.flatMap((x) => x.readOnly || []),
    dlls: s.dlls, patches: s.patches, ownSteam: s.ownSteam, prepare: (info) => { for (const f of s.prepare) f.prepare({ ...info, log, ...tools }); } };
}

// ---------------------------------------------------------------- by hand: scripts and saves in a folder
const RUN = { '.sh': 'bash', '.py': 'python3', '.js': process.execPath };
// "# Title: ..." and "# About: ..." in the first lines of a script say what the menu shows.
function headOf(file) {
  const head = fs.readFileSync(file, 'utf8').slice(0, 2000).split('\n').slice(0, 15).join('\n');
  const say = (k) => (new RegExp(`^\\s*(?:#|//)\\s*${k}:\\s*(.+)$`, 'im').exec(head) || [])[1];
  return { title: say('title') || path.basename(file).replace(/\.\w+$/, '').replace(/[-_]+/g, ' '), about: say('about') || '' };
}
// Some saves are not ours to pass on. Their folder has only this note and a save.json with "get": the types of
// file to look for in the download ("*" for any). It goes in the folder of the same name in the user's fixes.
const NOTE = 'Where to get this save.txt', ARCHIVE = /\.(zip|7z|rar)$/i;
const isSaveFile = (rel) => rel !== 'save.json' && rel !== NOTE && !ARCHIVE.test(rel);
function filesIn(dir) {
  const out = [];
  (function walk(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(d, e.name), `${rel}${e.name}/`); else if (e.isFile()) out.push(rel + e.name); })(dir, '');
  return out;
}
function unpack(file, to) {
  const tools = [...(/\.zip$/i.test(file) ? [['unzip', '-q', file, '-d', to]] : []), ['7z', 'x', '-y', '-p', `-o${to}`, file], ...(/\.rar$/i.test(file) ? [['unrar', 'x', '-y', '-p-', file, `${to}/`]] : [])];
  return tools.some(([c, ...args]) => spawnSync(c, args, { stdio: 'ignore', timeout: 60000 }).status === 0);
}
// Puts what is in the folder, unpacked or not, under the names the game needs. True if there is a save then.
function settle(dir, info, fix) {
  const where = (rel) => {
    if (!info.get.includes('*') && !info.get.includes(path.extname(rel).slice(1).toLowerCase())) return null;
    return info.as || (fix.saveName ? fix.saveName(rel) : path.basename(rel));
  };
  const move = (from, rels) => {
    let n = 0;
    for (const rel of rels) {
      const to = where(rel); if (!to || (info.as && n)) continue;
      n++; if (from === dir && rel === to) continue;
      // By way of another name: a file X can have to go to X/X.
      const tmp = path.join(dir, `.move-${process.pid}`); fs.copyFileSync(path.join(from, rel), tmp); fs.rmSync(path.join(from, rel));
      fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true }); fs.renameSync(tmp, path.join(dir, to));
    }
    return n;
  };
  const all = filesIn(dir);
  if (move(dir, all.filter(isSaveFile))) return true;
  for (const a of all.filter((f) => ARCHIVE.test(f))) {
    const tmp = fs.mkdtempSync(path.join(dir, '.unpack-')), file = path.join(dir, a);
    try {
      if (!unpack(file, tmp)) continue;
      if (move(tmp, filesIn(tmp))) return true;
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  return false;
}
// The user's folder for such a save, with the note in it.
function placeFor(item) {
  const to = path.join(USER, item.folder, 'saves', path.basename(item.home));
  fs.mkdirSync(to, { recursive: true });
  try { fs.copyFileSync(path.join(item.home, NOTE), path.join(to, NOTE)); } catch { /* it has none */ }
  return to;
}
// The downloaded file, picked in the app. One that has no save in it is not kept.
function addDownload(item, file) {
  if (!item.get) throw new Error('This save is there already');
  if (!isFile(file) || fs.statSync(file).size > 500e6) throw new Error('That is not a save');
  const dir = placeFor(item), to = path.join(dir, freeName(dir, path.basename(file)));
  fs.copyFileSync(file, to);
  let ok = false;
  try { ok = settle(dir, item.info, item.fix); } finally { if (!ok || ARCHIVE.test(to)) fs.rmSync(to, { force: true }); }
  if (!ok) throw new Error('There is no save for this game in that file');
}
const ls = (d) => { try { return fs.readdirSync(d).filter((n) => !n.startsWith('.')).sort((a, b) => a.localeCompare(b)); } catch { return []; } };
// { scripts, saves }: [{ id, title, about, path, own (the user's, so it can be removed) }]
function byHand(folders) {
  const scripts = [], saves = [];
  for (const f of folders) for (const dir of f.dirs) {
    const own = dir.startsWith(USER + '/');
    for (const n of ls(path.join(dir, 'scripts'))) {
      const p = path.join(dir, 'scripts', n);
      if (RUN[path.extname(n).toLowerCase()] && isFile(p)) scripts.push({ id: `${own ? 'user' : 'app'}/${f.folder}/${n}`, ...headOf(p), path: p, own });
    }
    for (const n of ls(path.join(dir, 'saves'))) {
      const p = path.join(dir, 'saves', n); if (!isDir(p)) continue;
      let info = {}; try { info = readJson(path.join(p, 'save.json')) || {}; } catch { /* its name is enough */ }
      if (own && saves.some((s) => s.get && s.home !== p && s.folder === f.folder && [path.basename(s.home), ...(s.info.was || [])].includes(n))) continue;   // the place for a download, below
      const s = { id: `${own ? 'user' : 'app'}/${f.folder}/${n}`, title: info.title || n, about: info.about || '', source: info.source || null, path: p, own };
      if (Array.isArray(info.get) && !filesIn(p).some(isSaveFile)) {
        Object.assign(s, { get: info.get, home: p, folder: f.folder, info, fix: f.fix, missing: true });
        const mine = path.join(USER, f.folder, 'saves', n);
        // Its names in older versions.
        for (const w of info.was || []) { const old = path.join(USER, f.folder, 'saves', w); if (isDir(old) && !isDir(mine)) try { fs.renameSync(old, mine); } catch (e) { warn(`${old}: ${e.message}`); } }
        try { if (isDir(mine) && settle(mine, info, f.fix)) Object.assign(s, { path: mine, missing: false }); } catch (e) { warn(`${mine}: ${e.message}`); }
      }
      saves.push(s);
    }
  }
  return { scripts, saves };
}

const clean = (s) => String(s || '').replace(/\s*:\s*/g, ' - ').replace(/[<>"/\\|?*\x00-\x1f]+/g, '').replace(/\s+/g, ' ').replace(/^\.+|[. ]+$/g, '').trim();
// The user's folder for a game, made if needed: beside the app's own for it, or a new one with its year.
function userFolder(folders, game, year) {
  const have = folders.find((f) => f.dirs.some((d) => d.startsWith(USER + '/'))) || folders.find((f) => (game.ids || []).map(Number).some((n) => f.steamId.includes(n))) || folders[0];
  if (have) { const d = path.join(USER, have.folder); fs.mkdirSync(d, { recursive: true }); return d; }
  year = Number(year);
  if (!Number.isInteger(year) || year < 1970 || year > new Date().getFullYear() + 1) throw new Error('Type the year the game came out, for example 2016');
  const d = path.join(USER, `${clean(game.name).slice(0, 80) || 'Game'} (${year})`);
  if (fs.existsSync(path.join(d, 'game.json'))) throw new Error(`${d} is there already, for another game`);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'game.json'), JSON.stringify({ name: game.name, year, key: game.key, exe: (game.exes || []).filter(Boolean).map((x) => path.basename(x)), steamId: (game.ids || []).filter(Boolean).map(Number) }, null, 2) + '\n');
  reload();
  return d;
}
// A name that is free in dir, for a new file or folder.
function freeName(dir, name) {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  for (let i = 1; ; i++) { const n = i === 1 ? name : `${stem} ${i}${ext}`; if (!fs.existsSync(path.join(dir, n))) return n; }
}
function addScript(dir, file, sub = 'scripts') {
  if (!RUN[path.extname(file).toLowerCase()]) throw new Error('Scripts are .sh, .py or .js files');
  if (!isFile(file) || fs.statSync(file).size > 5e6) throw new Error('That is not a script');
  const to = path.join(dir, sub); fs.mkdirSync(to, { recursive: true });
  const n = freeName(to, path.basename(file)); fs.copyFileSync(file, path.join(to, n));
  return headOf(path.join(to, n)).title;
}
// fill(tmp) puts the files in a new folder, which only gets its name when that worked.
function addSave(dir, title, about, fill) {
  title = clean(title).slice(0, 60); if (!title) throw new Error('Type a name first');
  const top = path.join(dir, 'saves'); fs.mkdirSync(top, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(top, '.new-'));
  try {
    fill(tmp);
    fs.writeFileSync(path.join(tmp, 'save.json'), JSON.stringify({ title, about }, null, 2) + '\n');
    fs.chmodSync(tmp, 0o755); fs.renameSync(tmp, path.join(top, freeName(top, title)));
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
function remove(item) {
  if (!item.own || !item.path.startsWith(USER + '/')) throw new Error('This one comes with the app');
  fs.rmSync(item.path, { recursive: true });
}

module.exports = { gameSetup, addOptions, prefixName, fixFor, foldersFor, byHand, userFolder, addScript, addSave, addDownload, placeFor, isSaveFile, headOf, isArchive: (f) => ARCHIVE.test(f), unpack, remove, reload, RUN };
