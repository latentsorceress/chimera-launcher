# Game fixes

What a few games need beyond their handler. One file (`name.js`) or folder (`name/index.js`) per game; nothing else in the app knows about particular games.

Your own fixes go in `~/.config/nucleus-linux/fixes/`, in the same form. One with the same file name as a fix here replaces it. They are programs that run with your rights, so only add ones you trust.

```js
module.exports = {
  name: 'Example Game',                   // shown in the log
  match: { exe: ['example.exe'], steamId: [123] },   // the handler's Game.ExecutableName or Game.SteamID; either is enough
  // Everything below is optional.
  protons: ['GE-Proton10-34'],            // versions that work, best first; the first one installed is used
  prefix: 'example',                      // own Wine prefixes instead of the shared ones
  launch({ exe, log, resolveCI, toWin }) { return { args: ['-windowed'], readOnly: ['/folder/to/protect'] }; },
  prepare({ instRoot, i, hostIp, origUser, userDir, log, resolveCI, materialize }) {},   // for each player, before the start
  patches: [{ name, manual, find: Buffer, put: Buffer }],   // changes to the player's copy of the program (lib/patch.js)
  saves: 'Documents/Example',             // the save folder, if the handler names none
  character(file) { return { id, name, at }; },   // whose save a file is, for games with several characters
  companion: /\.extra$/i,                 // files that belong to a save and are not counted
  accountId: /^\d{16}$/,                  // folder names that are a player's account, besides Steam IDs
};
```

`prepare`: `instRoot` is the player's copy of the game folder, `i` the player's number from 0, `hostIp` player 1's address, and `userDir` and `origUser` the Windows user folders of the player and of your own Steam copy (`null` if there is none). Files in `instRoot` can be links to the real game: call `materialize(instRoot, file)` before writing to one.

If several fixes match a game, all of them apply.
