// What a few games need from the outside to run at all: a certain Proton, Wine prefixes of their
// own, an extra launch argument, or a change to a player's copy of the game folder. (lib/game-patches.js changes the game's program itself.)
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const W = require('./winpath');
const { materialize } = require('./instance');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// By the handler's Game.ExecutableName, in lower case.
const SETUPS = {
  // Skyrim Together Reborn maps SkyrimSE.exe over its own program, and loads SKSE by itself.
  'skyrimtogether.exe': {
    // GE-Proton11-5 then no longer finds the launcher's exception handlers, and the game ends
    // seconds after it starts (exit code 0x406D1388). These versions work; the first one found is used.
    protons: ['GE-Proton11-20-x86_64', 'GE-Proton10-34'],
    // Another game's setup can put old Visual C++ files in the shared prefixes, and SKSE plugins
    // such as RaceMenu crash with those. Separate prefixes also keep the shared ones on one Proton.
    prefix: 'skyrimtogether',
    // --exePath: without it the launcher opens a file dialog, which a controller can't use.
    // The game then runs in the real Skyrim folder, so that is made read-only as well.
    launch(exe, log) {
      const data = path.resolve(path.dirname(exe), '..');          // <Skyrim>/Data/SkyrimTogetherReborn/
      const skyrim = [path.join(data, '..', 'SkyrimSE.exe'), path.join(path.dirname(exe), 'SkyrimSE.exe')]
        .map((p) => W.resolveCI(p)).find(isFile);
      if (skyrim) return { args: ['--exePath', W.toWin(skyrim)], readOnly: [path.dirname(skyrim)] };
      log('  SkyrimSE.exe was not found near Skyrim Together, so its launcher will ask for it in every window');
      return {};
    },
    prepare({ instRoot, i, hostIp, origUser, userDir }, log) {
      // Skyrim keeps the list of enabled mods here, not in Documents. Without it every .esp is off,
      // SkyrimTogether.esp too. Copied each time, so all players always have the same mods as the user.
      const list = 'AppData/Local/Skyrim Special Edition/Plugins.txt';
      const from = origUser && W.resolveCI(path.join(origUser, list));
      if (from && isFile(from)) {
        const to = W.resolveCI(path.join(userDir, list));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        log(`player ${i + 1}: enabled the same mods as in your own game`);
      } else log('  your list of enabled mods (Plugins.txt) was not found, so mods with an .esp file are off');

      // Join the server by itself: the game's own way needs a keyboard (Right Ctrl, then an address).
      // The server runs with player 1 (the handler starts it), on its default port.
      const html = path.join(instRoot, 'UI/index.html');
      const mark = '<script src="runtime.js"';
      const page = isFile(html) ? fs.readFileSync(html, 'utf8') : '';
      if (page.split(mark).length !== 2) { log('  could not set up joining by itself (unknown Skyrim Together UI): press Right Ctrl in the game to connect'); return; }
      const to = JSON.stringify({ host: i === 0 ? '127.0.0.1' : hostIp, port: 10578 });
      materialize(instRoot, html);
      fs.copyFileSync(path.join(__dirname, '../runtime/skyrim-together-autojoin.js'), path.join(instRoot, 'UI/nucleus-autojoin.js'));
      fs.writeFileSync(html, page.replace(mark, `<script>window.NUCLEUS_JOIN = ${to};</script><script src="nucleus-autojoin.js"></script>${mark}`));
      log(`player ${i + 1}: joins the server by itself once a game is loaded`);
    },
  },
};

const setupOf = (game) => SETUPS[String(game.ExecutableName).toLowerCase()] || {};
// The folder name of player n's Wine prefix (under P.prefixes) for a game.
// Solo games (lib/solo.js) have their own, so everything new in one is that game's saves.
function prefixName(game, n) {
  const prefix = setupOf(game).prefix || (/^solo\w+$/.test(game.SoloPrefix) ? game.SoloPrefix : '');
  return prefix ? `${prefix}-p${n}` : `p${n}`;
}

// { protonPath, prefixName(n), args, readOnly, prepare } for a game. exe is the game's program in the
// real install, readOnly more folders to protect, and prepare({ instRoot, i, hostIp,
// origUser, userDir }, log) runs for each player: hostIp is player 1's address, origUser and userDir the
// Windows user folders of the user's own game (null if not from Steam) and of the player.
function gameSetup(game, exe, log) {
  const s = setupOf(game);
  let protonPath = P.protonPath;
  if (s.protons && !process.env.PROTONPATH) {   // the user's own choice always wins
    const found = s.protons.map((v) => path.join(P.steamRoot, 'compatibilitytools.d', v)).find((d) => isFile(path.join(d, 'proton')));
    if (found) { protonPath = found; log(`using ${path.basename(found)} for this game`); }
    else log(`warning: this game is known to work with ${s.protons.join(' or ')}, and neither is installed; it may close right after it starts`);
  }
  return { protonPath, prefixName: (n) => prefixName(game, n), args: [], readOnly: [], prepare: s.prepare || (() => {}), ...(s.launch ? s.launch(exe, log) : {}) };
}

module.exports = { gameSetup, prefixName };
