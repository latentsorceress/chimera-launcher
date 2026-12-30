// What a few games need beyond their handler. Each has its own file in fixes/ (see fixes/README.md),
// and the user can add more in ~/.config/nucleus-linux/fixes/. No other code is about one game.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const W = require('./winpath');
const { materialize } = require('./instance');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const tools = { resolveCI: W.resolveCI, toWin: W.toWin, materialize };

let all = null;
function load() {
  if (all) return all;
  const byName = new Map();
  for (const dir of [path.join(__dirname, '../fixes'), path.join(P.CONFIG, 'fixes')]) {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (!/\.js$/.test(e.name) && !isFile(path.join(p, 'index.js'))) continue;
      try {
        const fix = require(p);
        if (!fix.name || !fix.match) throw new Error('it needs a name and a match');
        byName.set(e.name.replace(/\.js$/, ''), fix);
      } catch (err) { console.error(`:: the game fix ${p} is left out: ${err.message}`); }   // one bad file must not stop the rest
    }
  }
  return (all = [...byName.values()]);
}

// The fixes for a handler's game, put together. Lists are joined, of anything else the first one counts.
function fixFor(game) {
  const exe = String(game.ExecutableName || '').toLowerCase(), id = Number(game.SteamID);
  const hits = load().filter(({ match: m }) => (m.exe || []).some((x) => x.toLowerCase() === exe) || (m.steamId || []).map(Number).includes(id));
  const first = (k) => (hits.find((f) => f[k]) || {})[k];
  return {
    names: hits.map((f) => f.name), protons: first('protons'), prefix: first('prefix'), saves: first('saves'), character: first('character') || (() => null),
    companion: first('companion'), accountIds: hits.map((f) => f.accountId).filter(Boolean), patches: hits.flatMap((f) => f.patches || []),
    launch: hits.filter((f) => f.launch), prepare: hits.filter((f) => f.prepare),
  };
}

// The folder name of player n's Wine prefix (under P.prefixes) for a game.
// Solo games (lib/solo.js) have their own, so everything new in one is that game's saves.
function prefixName(game, n) {
  const prefix = fixFor(game).prefix || (/^solo\w+$/.test(game.SoloPrefix) ? game.SoloPrefix : '');
  return prefix ? `${prefix}-p${n}` : `p${n}`;
}

// { protonPath, prefixName(n), args, readOnly, patches, prepare(info) } for a game. exe is the game's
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
    patches: s.patches, prepare: (info) => { for (const f of s.prepare) f.prepare({ ...info, log, ...tools }); } };
}

module.exports = { gameSetup, prefixName, fixFor };
