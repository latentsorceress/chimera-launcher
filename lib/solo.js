// Solo split screen: several copies of any Windows game side by side, each player in their own game
// with their own saves. No Nucleus handler is needed: this writes a small one for the game, so it is
// started, listed and has its saves managed like the others.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./paths');
const games = require('./games');

// Files games like to write next to their program: each player gets their own copy.
const OWN_FILES = ['.ini', '.cfg', '.conf', '.sav', '.save', '.log'];

function hasSteamApi(dir, n = 8) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  return ents.some((e) => (e.isDirectory() ? n > 0 && hasSteamApi(path.join(dir, e.name), n - 1) : /^steam_api(64)?\.dll$/i.test(e.name)));
}

// { name, root, exe, appid (when it is the user's Steam copy) } -> the game's meta.json contents.
// The same game always gets the same id, so its saves are found again after removing and adding it.
function create({ name, root, exe, appid }) {
  root = path.resolve(root); exe = path.resolve(exe);
  if (!exe.startsWith(root + '/') || !fs.existsSync(exe)) throw new Error('The program must be inside the game folder');
  const id = 'solo' + crypto.createHash('sha1').update(fs.realpathSync(root)).digest('hex').slice(0, 13);
  const dir = path.join(P.handlers, id), file = path.join(dir, 'meta.json');
  let old = {}; try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
  // Steam copies look for the Steam client, which is not inside the players' sandboxes, so Goldberg
  // stands in for it as with other handlers. Other copies start without Steam already.
  const goldberg = !!appid && hasSteamApi(root);
  const js = {
    GameName: name, GUID: id, SoloPrefix: id, ExecutableName: path.basename(exe), BinariesFolder: path.relative(root, path.dirname(exe)).replace(/\//g, '\\') || undefined,
    SteamID: appid ? String(appid) : undefined, MaxPlayers: 4, MaxPlayersOneMonitor: 4, PauseBetweenStarts: 5,
    SymlinkGame: true, SymlinkFolders: false, SymlinkExe: false, KeepSymLinkOnExit: true, FileSymlinkCopyInstead: OWN_FILES,
    UseGoldberg: goldberg, GoldbergNoLocalSave: goldberg || undefined,
    Description: 'Everyone plays their own game, with their own saves. The players do not see each other in the game.',
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'handler.js'), '// Written by chimera-launcher (lib/solo.js).\n' + Object.entries(js).filter(([, v]) => v !== undefined).map(([k, v]) => `Game.${k} = ${JSON.stringify(v)};\n`).join(''));
  const meta = { ...old, id, title: 'Solo split screen', game: name, version: 1, maintainer: 'chimera-launcher', cover: '', maxPlayers: 4,
    script: 'handler.js', scriptFolder: '', solo: true, root, exe, appid: appid || null, installed: old.installed || new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(meta, null, 2));
  games.remember(id, exe);
  return meta;
}

module.exports = { create };
