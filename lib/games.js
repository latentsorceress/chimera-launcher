// Locate a handler's game executable: remembered path, then the Steam app folder for
// Game.SteamID, then every Steam library, the user's game folders and the games in Lutris. Matching follows Nucleus:
// the file name equals Game.ExecutableName (case-insensitive) and every Game.ExecutableContext
// entry exists next to it (findInLutris and findInChosen say when that is relaxed).
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const { lutrisGames } = require('./lutris');
const settings = require('./settings');

const savedFile = path.join(P.CONFIG, 'games.json');
const loadSaved = () => { try { return JSON.parse(fs.readFileSync(savedFile, 'utf8')); } catch { return {}; } };
function remember(guid, exePath) {
  const s = loadSaved(); s[guid] = exePath;
  fs.mkdirSync(P.CONFIG, { recursive: true });
  fs.writeFileSync(savedFile, JSON.stringify(s, null, 2));
}

function steamLibraries() {
  const libs = new Set([P.steamRoot]);
  try {
    const vdf = fs.readFileSync(path.join(P.steamRoot, 'steamapps/libraryfolders.vdf'), 'utf8');
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.add(m[1]);
  } catch { /* no Steam */ }
  return [...libs].filter((l) => fs.existsSync(path.join(l, 'steamapps')));
}

function steamAppDir(appid) {
  for (const lib of steamLibraries()) {
    const acf = path.join(lib, 'steamapps', `appmanifest_${appid}.acf`);
    if (!fs.existsSync(acf)) continue;
    const m = /"installdir"\s+"([^"]+)"/.exec(fs.readFileSync(acf, 'utf8'));
    if (m) return { dir: path.join(lib, 'steamapps/common', m[1]), compatdata: path.join(lib, 'steamapps/compatdata', String(appid)) };
  }
  return null;
}

function contextMatches(exe, ctx) {
  const dir = path.dirname(exe);
  return (ctx || []).every((c) => {
    const parts = String(c).replace(/\\/g, '/').split('/').filter(Boolean);
    let cur = dir;
    for (const part of parts) {
      if (part === '..') { cur = path.dirname(cur); continue; }
      let found;
      try { found = fs.readdirSync(cur).find((e) => e.toLowerCase() === part.toLowerCase()); } catch { return false; }
      if (!found) return false;
      cur = path.join(cur, found);
    }
    return true;
  });
}

function findExe(root, name, ctx, depth = 8, skip = []) {
  const want = name.toLowerCase();
  const hits = [];
  (function walk(d, n) {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (n > 0 && !skip.includes(p)) walk(p, n - 1); }
      else if (e.isFile() && e.name.toLowerCase() === want && contextMatches(p, ctx)) hits.push(p);
    }
  })(root, depth);
  // Prefer the shallowest match (the real binary over copies in redist/tool folders).
  return hits.sort((a, b) => a.split('/').length - b.split('/').length)[0] || null;
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// A game's Lutris entry names its exe. Some installs lack the ExecutableContext files, so an entry
// with the same title as the handler's game is accepted without them. An entry can also start a
// launcher or have no exe, so the Wine prefixes are searched after that.
function findInLutris(game, hubTitle) {
  const entries = lutrisGames();
  const want = game.ExecutableName.toLowerCase();
  const named = entries.filter((e) => e.exe && path.basename(e.exe).toLowerCase() === want && isFile(e.exe));
  const hit = named.find((e) => contextMatches(e.exe, game.ExecutableContext))
    || named.find((e) => plain(e.name) && [game.GameName, hubTitle].some((t) => plain(t) === plain(e.name)));
  if (hit) return hit.exe;
  for (const prefix of new Set(entries.map((e) => e.prefix).filter(Boolean))) {
    const c = path.join(prefix, 'drive_c');
    const exe = findExe(c, game.ExecutableName, game.ExecutableContext, 9, [path.join(c, 'windows')]);
    if (exe) return exe;
  }
  return null;
}

// The folder the user picked. An exe directly in it is what they pointed at, so it counts even
// when the ExecutableContext files are missing; below it, those files still tell games apart.
function findInChosen(dir, game) {
  const exe = findExe(dir, game.ExecutableName, game.ExecutableContext);
  return exe || findExe(dir, game.ExecutableName, [], 0);
}

// Game.ExecutableNames lists alternatives (e.g. Steam and Epic builds); the first found wins
// and becomes Game.ExecutableName. hubTitle is the game's title on the Nucleus hub (meta.game).
function locate(game, explicitPath, hubTitle) {
  const names = Array.isArray(game.ExecutableNames) && game.ExecutableNames.length ? game.ExecutableNames : [game.ExecutableName];
  for (const name of names) {
    const exe = locateOne(Object.assign(Object.create(game), { ExecutableName: name }), explicitPath, hubTitle);
    if (exe) { game.ExecutableName = path.basename(exe); return exe; }
  }
  return null;
}

// Searching all libraries takes a while, so what was found is kept while the app runs.
const found = new Map();
function locateOne(game, explicitPath, hubTitle) {
  if (explicitPath) {
    const p = path.resolve(explicitPath);
    const exe = fs.statSync(p).isDirectory() ? findInChosen(p, game) : p;
    if (exe) remember(game.GUID, exe);
    return exe;
  }
  const saved = loadSaved()[game.GUID];
  if (saved && fs.existsSync(saved)) return saved;
  const key = `${game.GUID}|${game.ExecutableName}`;
  if (found.has(key) && fs.existsSync(found.get(key))) return found.get(key);
  const exe = search(game, hubTitle);
  if (exe) found.set(key, exe); else found.delete(key);
  return exe;
}

function search(game, hubTitle) {
  if (game.SteamID) {
    const app = steamAppDir(game.SteamID);
    if (app) {
      const exe = findExe(app.dir, game.ExecutableName, game.ExecutableContext);
      if (exe) return exe;
    }
  }
  for (const lib of steamLibraries()) {
    const exe = findExe(path.join(lib, 'steamapps/common'), game.ExecutableName, game.ExecutableContext, 9);
    if (exe) return exe;
  }
  for (const dir of settings.get().folders) {
    const exe = findExe(dir, game.ExecutableName, game.ExecutableContext, 9);
    if (exe) return exe;
  }
  return findInLutris(game, hubTitle);
}

module.exports = { locate, findExe, steamAppDir, steamLibraries, remember };
