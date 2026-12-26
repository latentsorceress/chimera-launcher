// Locate a handler's game executable: remembered path, then the Steam app folder for
// Game.SteamID, then every Steam library. Matching follows Nucleus: the file name equals
// Game.ExecutableName (case-insensitive) and every Game.ExecutableContext entry exists
// next to it.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');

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

function findExe(root, name, ctx, depth = 8) {
  const want = name.toLowerCase();
  const hits = [];
  (function walk(d, n) {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && n > 0) walk(p, n - 1);
      else if (e.isFile() && e.name.toLowerCase() === want && contextMatches(p, ctx)) hits.push(p);
    }
  })(root, depth);
  // Prefer the shallowest match (the real binary over copies in redist/tool folders).
  return hits.sort((a, b) => a.split('/').length - b.split('/').length)[0] || null;
}

// Game.ExecutableNames lists alternatives (e.g. Steam and Epic builds); the first found wins
// and becomes Game.ExecutableName.
function locate(game, explicitPath) {
  const names = Array.isArray(game.ExecutableNames) && game.ExecutableNames.length ? game.ExecutableNames : [game.ExecutableName];
  for (const name of names) {
    const exe = locateOne(Object.assign(Object.create(game), { ExecutableName: name }), explicitPath);
    if (exe) { game.ExecutableName = path.basename(exe); return exe; }
  }
  return null;
}

function locateOne(game, explicitPath) {
  if (explicitPath) {
    const p = path.resolve(explicitPath);
    const exe = fs.statSync(p).isDirectory() ? findExe(p, game.ExecutableName, game.ExecutableContext) : p;
    if (exe) remember(game.GUID, exe);
    return exe;
  }
  const saved = loadSaved()[game.GUID];
  if (saved && fs.existsSync(saved)) return saved;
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
  return null;
}

module.exports = { locate, steamAppDir, steamLibraries, remember };
