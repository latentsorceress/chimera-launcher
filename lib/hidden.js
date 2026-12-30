// Which games are hidden: the user's own choice here, else what they hid in Steam or Lutris.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const settings = require('./settings');
const { currentAccount } = require('./steam-account');
const { lutrisGames, lutrisDatabases, query } = require('./lutris');

// Steam keeps its Hidden collection with the other collections; older versions in sharedconfig.vdf.
function steamHidden() {
  const a = currentAccount(), out = new Set(); if (!a) return out;
  const dir = path.join(P.steamRoot, 'userdata', a.accountId);
  try {
    for (const [k, v] of JSON.parse(fs.readFileSync(path.join(dir, 'config/cloudstorage/cloud-storage-namespace-1.json'), 'utf8'))) {
      if (k === 'user-collections.hidden' && !v.is_deleted && v.value) for (const id of JSON.parse(v.value).added || []) out.add(String(id));
    }
    return out;
  } catch { /* an older Steam */ }
  try {
    const t = fs.readFileSync(path.join(dir, '7/remote/sharedconfig.vdf'), 'utf8');
    for (const m of t.matchAll(/"(\d+)"\s*\{(?:[^{}]|\{[^{}]*\})*?"hidden"\s+"1"/gi)) out.add(m[1]);
  } catch { /* nothing hidden */ }
  return out;
}

// The config names (the .yml files) of the games hidden in Lutris.
function lutrisHidden() {
  const out = new Set();
  for (const file of lutrisDatabases()) for (const sql of [
    "SELECT g.configpath AS id FROM games g JOIN games_categories gc ON gc.game_id = g.id JOIN categories c ON c.id = gc.category_id WHERE c.name = '.hidden'",
    'SELECT configpath AS id FROM games WHERE hidden = 1',   // older Lutris
  ]) try { for (const { id } of query(file, sql)) if (id) out.add(String(id)); } catch { /* the other version's layout */ }
  return out;
}

const under = (p, dir) => !!p && !!dir && (p === dir || p.startsWith(dir + '/'));
// Adds hiddenBy ('Steam', 'Lutris' or null) to found games ({ appid, root }).
function mark(games) {
  const steam = steamHidden(), names = lutrisHidden();
  const lutris = names.size ? lutrisGames().filter((e) => names.has(e.config)) : [];
  return games.map((g) => ({ ...g, hiddenBy: g.appid ? (steam.has(String(g.appid)) ? 'Steam' : null)
    : (g.config && names.has(g.config)) || lutris.some((e) => under(e.exe, g.root) || (!!e.prefix && under(g.root, e.prefix))) ? 'Lutris' : null }));
}

// key: a found game's key, or the id of a game in the list.
function isHidden(key, hiddenBy) {
  const s = settings.load(), own = (s.hide || {})[key];
  return typeof own === 'boolean' ? own : !!hiddenBy && settings.get().followHidden;
}
function setHidden(key, hidden) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(key)) || key === '__proto__') throw new Error('no such game');
  const s = settings.load(); s.hide = { ...s.hide, [key]: !!hidden }; settings.save(s);
}

module.exports = { mark, isHidden, setHidden, steamHidden, lutrisHidden };
