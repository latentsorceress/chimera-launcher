// Small fixes to a game's own program, for things no setting, save file or launch option can do.
// Only the player's private copy in the instance folder is changed, never the install. Each patch
// must match exactly once: after a game update that moved the code, it is skipped with a message.
'use strict';
const fs = require('fs');
const path = require('path');
const { materialize } = require('./instance');

// patches: [{ name, manual (what to do by hand instead), find, put }], from fixes/.
function patchGame(patches, instRoot, exePath, log) {
  for (const p of patches) {
    try {
      const rel = path.relative(instRoot, exePath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('the program is not in the instance folder');
      materialize(instRoot, exePath);
      const st = fs.lstatSync(exePath);
      if (!st.isFile() || st.nlink > 1) throw new Error('the program is not a private copy');
      const data = fs.readFileSync(exePath);
      const at = data.indexOf(p.find);
      if (at < 0 || data.indexOf(p.find, at + 1) >= 0) throw new Error('this version of the game is not known');
      const fd = fs.openSync(exePath, 'r+');
      try { fs.writeSync(fd, p.put, 0, p.put.length, at); } finally { fs.closeSync(fd); }
      log(`  ${p.name}`);
    } catch (e) { log(`  could not start with ${p.name} (${e.message}): ${p.manual}`); }
  }
}

module.exports = { patchGame };
