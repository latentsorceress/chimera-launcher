# Game fixes

Everything special about one game is in one folder, named `Name (Year)`, inside the folder of its first letter (`0-9` for a number), such as `S/Skyrim Special Edition (2016)`; nothing else in the app knows about particular games. All of it except `game.json` is optional:

```
E/Example Game (2016)/
  game.json          which game it is
  index.js           what the app does by itself when you play together
  scripts/*.sh       scripts for the game's Fixes page (.sh, .py or .js)
  saves/<name>/      saves for the game's Fixes page: the files as they are in the game's save folder
  README.md          notes for people: what to know, and pictures
```

Your own go in `~/.config/chimera-launcher/fixes/`, in the same form but without the letter folders; the app makes the folder when you add something on a game's Fixes page. Folders of the same name count as one, and an `index.js` of yours replaces the one here. Scripts and `index.js` are programs that run with your rights, so only add ones you trust.

`game.json`: a program name or a Steam ID is enough to recognise the game.

```json
{ "name": "Example Game", "year": 2016, "exe": ["example.exe"], "steamId": [123] }
```

`scripts/`: `# Title: ...` and `# About: ...` in the first lines are shown in the menu. A script gets `NL_GAME`, `NL_GAME_DIR`, `NL_GAME_EXE`, `NL_STEAM_ID`, `NL_PLAYER` (`own` or a number), `NL_PREFIX` (the Wine prefix), `NL_USER_DIR` (the Windows user folder in it) and `NL_SAVES`. `WINEPREFIX`, `GAMEID` and `PROTONPATH` are set as well, so `umu-run` works on the same prefix.

`saves/<name>/save.json` can hold a `title` and an `about` for the menu. A save by someone else is better linked than copied: leave its files out, and add

* `source`: the page to download it from,
* `get`: the types of file to take from the download, such as `["ess"]`, or `["*"]`,
* `as`: the name the file needs in the game, if it is one file,

and a `Where to get this save.txt` with the same for people who look in the folder. Call the folder `Inject Save Game`: it is offered under that entry of the Fixes page, which every game has. The page asks for the downloaded file, which goes in the folder of the same name in `~/.config/chimera-launcher/fixes/`.

`index.js`:

```js
module.exports = {
  // Everything below is optional.
  protons: ['GE-Proton10-34'],            // versions that work, best first; the first one installed is used, unless one is picked in the lobby
  prefix: 'example',                      // own Wine prefixes instead of the shared ones
  launch({ exe, log, resolveCI, toWin }) { return { args: ['-windowed'], readOnly: ['/folder/to/protect'] }; },
  prepare({ instRoot, i, options, hostIp, origUser, userDir, log, resolveCI, materialize }) {},   // for each player, before the start
  patches: [{ name, manual, find: Buffer, put: Buffer }],   // changes to the player's copy of the program (lib/patch.js)
  ownSteam: true,                         // side by side: closes without the real Steam, so every player gets their own (lib/player-steam.js), and `protons` is not used
  dlls: ['winmm'],                        // use these files from the game's folder, not Wine's own (for mods)
  options: [{ key: 'ExampleCheats', name: 'Cheats', desc: '', value: false }],   // more choices for the lobby; prepare gets them in options
  saveName(file) { return file; },        // where a file of an injected save goes in the save folder, or null
  saves: 'Documents/Example',             // the save folder, if the handler names none
  character(file) { return { id, name, at }; },   // whose save a file is, for games with several characters
  companion: /\.extra$/i,                 // files that belong to a save and are not counted
  accountId: /^\d{16}$/,                  // folder names that are a player's account, besides Steam IDs
};
```

`prepare`: `instRoot` is the player's copy of the game folder, `i` the player's number from 0, `hostIp` player 1's address, and `userDir` and `origUser` the Windows user folders of the player and of your own Steam copy (`null` if there is none). Files in `instRoot` can be links to the real game: call `materialize(instRoot, file)` before writing to one. `setIni(text, { Key: value })` changes values in an .ini, and `download(name, { file: [url, sha256] }, log)` gets a mod's files once and returns their folder, or `null` without internet.

If several fixes match a game, all of them apply.

## Emulators

Fixes for an emulator count for every game that uses it. They are in `emu/`, in a folder with the emulator's name, not sorted by letter:

```
emu/PCSX2/
  emu.json                                        how to recognise it
  index.js                                        what the app does by itself before a game starts in it
  apply_ps5_mapping_to_all_controllers.js         scripts for its menu on a game's page (.sh, .py or .js)
  _pads.js                                        names that start with _ are not in the menu
```

Your own go in `~/.config/chimera-launcher/fixes/emu/<name>/`; for an emulator that is here already, only the scripts are needed.

`emu.json`: only `runner` or `programs` is needed.

```json
{ "runner": ["pcsx2"], "programs": ["pcsx2"], "flatpak": ["net.pcsx2.PCSX2"], "fullscreen": "fullscreen" }
```

* `runner`: its runners in Lutris, by their short name.
* `programs` and `flatpak`: how a title that does not use that runner starts it. A program counts if its file name begins like this.
* `fullscreen`: the name of the option for it in Lutris' runner, or `window` to have KWin do it. Leave it out if Lutris opens it in fullscreen anyway.

Scripts have `# Title: ...` and `# About: ...` like those of games. They get `NL_EMULATOR` (its name) and `NL_PADS` (how many controllers are connected). They should refuse to run while the emulator is open, if it writes its settings when it closes, and keep a copy of what they change.

`index.js`:

```js
module.exports = {
  prepare({ log, direct, once }) {},   // direct: the game starts the emulator itself, without its runner in Lutris.
                                       // once('name', act) does something only the first time, so it can be undone by hand
  ownFullscreen: true,                 // prepare takes care of fullscreen for direct games, so KWin does not
};
```
