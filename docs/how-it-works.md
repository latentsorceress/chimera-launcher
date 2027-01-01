# How it works

Chimera starts normal games through Steam or Lutris. For split screen, it downloads handlers from the hub as they are and runs their JavaScript through a Linux implementation of the Nucleus handler API. It then starts one sandboxed Proton instance per player, each with its own window, controller, save folder and LAN address.

Each part follows what Nucleus does on Windows:

| Nucleus on Windows | Chimera |
|---|---|
| Jint runs `handler.js` | node `vm` with a `Game` / `Context` / `Nucleus.*` / `System.IO` API (`lib/handler-api.js`). Windows paths are mapped to `Z:\…` and resolved case-insensitively. |
| Symlinked game copy per player (`Instance0..N`) | The same symlink farm, with the same exclusion and copy rules, in `~/.local/share/chimera-launcher/content/` (`lib/instance.js`). Anything a handler edits is turned into a private copy first, so the original install is never written to. |
| Goldberg emulator per player | The same Goldberg build, pinned from the Nucleus repo. Nucleus' default SteamIDs and nicknames are kept (`lib/goldberg.js`). |
| Per-player Windows user profile | One Wine prefix per player (`prefixes/pN`), prepared once per game. A few games get their own ([`fixes/`](../fixes/README.md)). |
| Registry edits and extra programs from handlers | Collected into a `.reg` file and pre-launch commands that run inside the player's prefix. |
| ProtoInput / x360ce / DevReorder input isolation | Each bwrap sandbox sees only its own `/dev/input/eventX` and js node. Other gamepads' hidraw nodes are masked. |
| Window positioning | One gamescope window per player, placed by a KWin script that tiles by pid. |
| Separate LAN peers | Each sandbox has its own network namespace with its own IP (10.77.0.1x) on a private bridge, so broadcast discovery works between instances. |

## What comes from where

| Part | Comes from |
|---|---|
| Concept, handler format and API, instancing method | [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) |
| Game handlers and their assets | Their authors, downloaded unmodified from [hub.splitscreen.me](https://hub.splitscreen.me) when you install one |
| Goldberg Steam emulator | The build shipped in the Nucleus repository, downloaded from there at a pinned commit |
| Running Windows games | [Proton](https://github.com/ValveSoftware/Proton) / [GE-Proton](https://github.com/GloriousEggroll/proton-ge-custom), through [umu-launcher](https://github.com/Open-Wine-Components/umu-launcher) |
| Mods that some games need, such as the widescreen fix for Need for Speed: Most Wanted | Public repositories on GitHub, downloaded at a pinned version when you first play ([`fixes/`](../fixes/README.md)) |
| Which Proton works for a game | Reports on [ProtonDB](https://www.protondb.com), from its [open data](https://github.com/bdefore/protondb-data) (ODbL), counted per version in `lib/protondb.json.gz` |
| Windows, sandboxes | [gamescope](https://github.com/ValveSoftware/gamescope), [bubblewrap](https://github.com/containers/bubblewrap) |
| **This repository** | The Linux implementation of the handler API, the launcher that ties the parts above together, and the GUI |

This repository does not contain Nucleus itself, any handlers, emulator files, games or other people's saves.

## Emulators

`lib/emulators.js` finds out which emulator a game in Lutris uses, from its runner or from what it starts. Before a start it turns on Lutris' own fullscreen option for that runner, once, or has KWin make the window fullscreen if there is none. Everything about one emulator is in [`fixes/emu/<name>/`](../fixes/README.md#emulators): for PCSX2 that also fills in player 2's buttons when there are none.

Tried with a real game in PCSX2 through Lutris' runner. The other emulators, and titles that start one themselves, were only tried with stand-ins.

## Cancelled starts

Steam and Lutris start a game some time after they are asked to, and cannot be told to stop. When a start is cancelled, `lib/late.js` stays behind and ends the game if it opens. For Steam it follows that one start in Steam's `console_log.txt`, so a later start is left alone, and it lets Steam's installers finish.

## A Steam for every player

For games that close without the real Steam, `runtime/player-steam.sh` runs the real Steam client once per player:

* Each has its own home folder in `~/.local/share/chimera-launcher/steam-homes/`, which belongs to a person, not to a player number. The sandbox (bubblewrap) starts empty: it sees the system read-only, that home, the installed game and one controller, but not your files or your own Steam.
* The game is shared read-only. What a player's copy writes goes in a layer of their own.
* Each has its own network address through `pasta`. Steam takes two clients on one account with the same address for one, and signs the first out.
* The Proton picked in the lobby is written to that Steam's `config.vdf` just before it starts the game (`lib/steam-config.js`). **Automatic** takes it back, but leaves what a player chose in their Steam themselves. A GE-Proton is shared read-only from your own Steam.
* With shader downloads off, that Steam starts with `-noshaders`.

## What Steam runs a game with

`lib/play-proton.js` sets the Proton for playing alone in `CompatToolMapping` of Steam's own `config.vdf`. Steam writes that file again when it closes, so Chimera closes it first (`steam -shutdown`) and starts it again afterwards. The Proton inside SteamTinkerLaunch is `USEPROTON` in its `gamecfgs/id/<Steam ID>.conf`, which it reads at every start.

## Which Proton to recommend

`lib/protondb.js` ranks versions by the low end of what their share of good reports can really be (the Wilson score), so that 3 of 3 does not beat 190 of 210. To update the reports, download the newest file from [protondb-data](https://github.com/bdefore/protondb-data/tree/master/reports) and run:

```sh
runtime/protondb-index.py reports_nov1_2026.tar.gz
```

## Reconnecting a controller

A sandbox shows a game one controller, bound in when it starts. After a disconnect that device is dead, even if the controller comes back under the same name. `runtime/replug.py` enters the running sandbox, takes the dead device out, and links to the new one, which a small process in there keeps open until the game ends. The game watches `/dev/input` and opens it. Nothing is restarted.

## Tested so far

* All 600 most-downloaded hub handlers load and run their setup code without errors.
* **Halo MCC:** 2 players, end to end. Both instances run in separate sandboxes and network namespaces, are tiled by KWin, and shut down cleanly. Finding and joining each other over the private LAN works. The game install was untouched.
* **Need for Speed: Most Wanted (2005):** 2 players. Joining over the private LAN and starting a race works side by side. Stacked, menus and single races were tried.
* **Borderlands 2:** 2 players with `--no-protonfixes` (the PhysX fix hangs under Wine). Both instances loaded in separate sandboxes, with separate Goldberg identities. Gameplay and LAN join are not yet verified.
* **Portal 2:** prepares correctly (`--dry-run`) but has not been launched.
* **Fallout: New Vegas:** the hub handler is for the NV Multiplayer mod, which must be installed first. The tool says so.

Without a handler, each player in their own copy:

* **Skyrim Special Edition** works.
* **No Man's Sky** needs the real Steam client, so each player gets their own in a sandbox ([above](#a-steam-for-every-player)), signed in to their own account. One player got to the game's menu while the second was signing in. Two players in the game at once are not yet tested. Neither is starting it with a picked Proton; that Steam skips shaders and finds a shared GE-Proton was checked with the real client.
* Other games that need the real Steam close right after they start, unless their fix says so (`ownSteam`).

## Not supported (yet)

The following are skipped with a log message:

* Epic and GOG emulators (Nemirtingas)
* Steamless
* x360ce and DevReorder (sandboxing already provides input isolation)
* Hook DLLs and ProtoInput

Other gaps:

* Only one keyboard and mouse player. Multiple keyboards and mice aren't routed yet.
* Games without `steam_api*.dll` (e.g. Portal 2) don't get Goldberg. Nucleus behaves the same way. Such games then try to reach the real Steam client from inside the sandbox, which may not work.
* Handlers that rely on Windows-only tools (`.bat` files, AutoHotkey) may only partly work.
