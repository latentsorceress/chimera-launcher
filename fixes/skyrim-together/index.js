// Skyrim Together Reborn maps SkyrimSE.exe over its own program, and loads SKSE by itself.
'use strict';
const fs = require('fs');
const path = require('path');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

module.exports = {
  name: 'Skyrim Together Reborn',
  match: { exe: ['skyrimtogether.exe'] },
  // GE-Proton11-5 then no longer finds the launcher's exception handlers, and the game ends
  // seconds after it starts (exit code 0x406D1388). These versions work; the first one found is used.
  protons: ['GE-Proton11-20-x86_64', 'GE-Proton10-34'],
  // Another game's setup can put old Visual C++ files in the shared prefixes, and SKSE plugins
  // such as RaceMenu crash with those. Separate prefixes also keep the shared ones on one Proton.
  prefix: 'skyrimtogether',
  // --exePath: without it the launcher opens a file dialog, which a controller can't use.
  // The game then runs in the real Skyrim folder, so that is made read-only as well.
  launch({ exe, log, resolveCI, toWin }) {
    const data = path.resolve(path.dirname(exe), '..');          // <Skyrim>/Data/SkyrimTogetherReborn/
    const skyrim = [path.join(data, '..', 'SkyrimSE.exe'), path.join(path.dirname(exe), 'SkyrimSE.exe')]
      .map((p) => resolveCI(p)).find(isFile);
    if (skyrim) return { args: ['--exePath', toWin(skyrim)], readOnly: [path.dirname(skyrim)] };
    log('  SkyrimSE.exe was not found near Skyrim Together, so its launcher will ask for it in every window');
    return {};
  },
  prepare({ instRoot, i, hostIp, origUser, userDir, log, resolveCI, materialize }) {
    // Skyrim keeps the list of enabled mods here, not in Documents. Without it every .esp is off,
    // SkyrimTogether.esp too. Copied each time, so all players always have the same mods as the user.
    const list = 'AppData/Local/Skyrim Special Edition/Plugins.txt';
    const from = origUser && resolveCI(path.join(origUser, list));
    if (from && isFile(from)) {
      const to = resolveCI(path.join(userDir, list));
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
    fs.copyFileSync(path.join(__dirname, 'autojoin.js'), path.join(instRoot, 'UI/nucleus-autojoin.js'));
    fs.writeFileSync(html, page.replace(mark, `<script>window.NUCLEUS_JOIN = ${to};</script><script src="nucleus-autojoin.js"></script>${mark}`));
    log(`player ${i + 1}: joins the server by itself once a game is loaded`);
  },
};
