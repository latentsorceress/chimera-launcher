// What the app does by itself before a game starts in PCSX2.
'use strict';
const pads = require('./_pads');

module.exports = {
  prepare({ log, direct, once }) {
    if (pads.isOpen()) return;
    // PCSX2 connects a second controller, but gives it no buttons until somebody does. Player 2 gets the usual ones, on
    // the controller that player 1 does not use.
    const second = (t) => {
      if (pads.has(t, 2)) return null;
      const one = pads.part(t.split('\n'), 'Pad1'), of = one && one.list.map((l) => /\bSDL-(\d+)\//.exec(pads.bound(l) || '')).find(Boolean);
      return pads.setPad(t, 2, of ? (of[1] === '1' ? 0 : 1) : one && one.list.some(pads.bound) ? 0 : 1);
    };
    if (pads.edit(second, '.before-chimera')) log('PCSX2: the second controller had no buttons and now has the usual ones');
    // Started without Lutris' PCSX2 runner, there is no option there: PCSX2 has its own.
    if (direct) once('start fullscreen', () => {
      if (pads.edit((t) => t.replace(/^(StartFullscreen[ \t]*=[ \t]*)false/m, '$1true'))) log('PCSX2 opens games in fullscreen from now on. This can be turned off in PCSX2, in its interface settings');
      return pads.files().length > 0;
    });
  },
  ownFullscreen: true,   // for games that start it directly, so the app leaves the window alone
};
