// Small fixes to a game's own program, for things no setting, save file or launch option can do.
// Only the player's private copy in the instance folder is changed, never the install. Each patch
// must match exactly once: after a game update that moved the code, it is skipped with a message.
'use strict';
const fs = require('fs');
const path = require('path');
const { materialize } = require('./instance');

const hex = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

const PATCHES = {
  // Halo: The Master Chief Collection
  976730: [{
    name: 'network set to LAN',
    manual: 'choose LAN in Settings > Network in every window',
    // Halo never saves Settings > Network: the constructor of its session object always writes 0
    // (Xbox Live), and only the menu changes it. Start it at 1 (LAN); the menu still works.
    //   mov [rsi+0xe88], r12d (0)      ->  mov qword [rsi+0xe88], 1   (also clears 0xe8c)
    //   mov [rsi+0xe8c], r12b (0)          mov [rsi+0xe90], r12d
    //   mov [rsi+0xe90], r12d (0)          nop
    find: hex('4489a6880e0000 4488a68c0e0000 4489a6900e0000'),
    put: hex('48c786880e000001000000 4489a6900e0000 0f1f00'),
  }],
};

function patchGame(game, instRoot, exePath, log) {
  for (const p of PATCHES[game.SteamID] || []) {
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

module.exports = { patchGame, PATCHES };
