// Lutris used to link a prefix's Documents to the user's own. It removes that link the first time it runs
// the game with Proton and leaves an empty folder, so a game that saves in Documents starts from the
// beginning. This links the game's own folder there back to the user's, where its saves still are.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const W = require('./winpath');
const { foldersFor } = require('./savedb');
const { lutrisGames } = require('./lutris');

const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const hasFiles = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? hasFiles(path.join(d, e.name)) : true)); } catch { return false; } };
function ownDocuments() {
  const r = spawnSync('xdg-user-dir', ['DOCUMENTS'], { encoding: 'utf8' }), d = (r.stdout || '').trim();
  return d && d !== os.homedir() ? d : path.join(os.homedir(), 'Documents');
}

// g: a Lutris game from lib/library.js. Call it before the game starts.
function reconnect(g, log, own = ownDocuments()) {
  const at = (g.exe || '').indexOf('/drive_c/');
  const entry = at < 0 ? lutrisGames().find((e) => e.prefix && (e.config === g.config || (g.exe && e.exe === g.exe))) : null;
  const pfx = at > 0 ? g.exe.slice(0, at) : entry && entry.prefix;
  if (!pfx) return;
  // The game's folder in Documents: "NFS Most Wanted" or "My Games/X", with its settings as well as its saves.
  const rels = new Set(foldersFor({ appid: g.appid, name: g.name, root: g.root, exe: g.exe, slug: g.slug }).map((r) => r.split('/')).filter((p) => p.shift() === 'Documents')
    .map((p) => p.slice(0, /^my games$/i.test(p[0]) ? 2 : 1).join('/')));
  const found = [...rels].map((rel) => ({ rel, from: W.resolveCI(path.join(own, rel)) })).filter((x) => isDir(x.from) && hasFiles(x.from));
  if (!found.length) return;
  const users = path.join(pfx, 'drive_c/users');
  let names = []; try { names = fs.readdirSync(users).filter((n) => n !== 'Public' && !(lstat(path.join(users, n)) || { isSymbolicLink: () => true }).isSymbolicLink()); } catch { return; }
  for (const n of names) {
    const docs = path.join(users, n, 'Documents'), st = lstat(docs);
    if (!st) continue;
    if (st.isSymbolicLink()) {   // still linked: Lutris would remove it now, but leaves a real folder alone
      if (!isDir(docs) || fs.realpathSync(docs) !== fs.realpathSync(own)) continue;
      fs.unlinkSync(docs); fs.mkdirSync(docs);
    }
    for (const { rel, from } of found) {
      const to = W.resolveCI(path.join(docs, rel)), there = lstat(to);
      if (there && there.isSymbolicLink()) continue;
      if (there && hasFiles(to)) { log(`this game has files in two places: ${to} (used) and ${from}`); continue; }
      if (there) fs.rmSync(to, { recursive: true });   // only empty folders
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.symlinkSync(from, to);
      log(`the game uses its saves in ${from} again`);
    }
  }
}
module.exports = { reconnect };
