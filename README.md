# nucleus-linux

**An unofficial Linux frontend for [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus).**

> [!IMPORTANT]
> **This project only builds upon the existing Nucleus Co-op. It is just a Linux frontend, not a new split-screen tool and not a replacement for Nucleus.**
>
> * The idea, the design, the handler format and the way games are split into instances all come from **Nucleus Co-op**.
> * The per-game support comes from the **handlers** written by the Nucleus community and published on [hub.splitscreen.me](https://hub.splitscreen.me). This project does not write or host any.
> * What this project adds is the Linux side: it reads those handlers and does on Linux, with Proton and sandboxes, what Nucleus does on Windows.
>
> **On Windows, use the original [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus).** Without Nucleus and its handler authors, this project would do nothing at all.

This project is not made, endorsed or supported by the Nucleus Co-op team. **Please don't report problems you have here to them or to the handler authors**, unless the same problem happens with Nucleus on Windows.

## What comes from where

| Part | Comes from |
|---|---|
| Concept, handler format and API, instancing method | [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) |
| Game handlers and their assets | Their authors, downloaded unmodified from [hub.splitscreen.me](https://hub.splitscreen.me) when you install one |
| Goldberg Steam emulator | The build shipped in the Nucleus repository, downloaded from there at a pinned commit |
| Running Windows games | [Proton](https://github.com/ValveSoftware/Proton) / [GE-Proton](https://github.com/GloriousEggroll/proton-ge-custom), through [umu-launcher](https://github.com/Open-Wine-Components/umu-launcher) |
| Windows, sandboxes | [gamescope](https://github.com/ValveSoftware/gamescope), [bubblewrap](https://github.com/containers/bubblewrap) |
| **This repository** | The Linux implementation of the handler API, the launcher that ties the parts above together, and the GUI |

This repository does not contain Nucleus itself, any handlers, emulator files or games.

## What it does

It downloads handlers from the hub as they are and runs their JavaScript through a Linux implementation of the Nucleus handler API. It then starts one sandboxed Proton instance per player, each with its own window, controller, save folder and LAN address.

It has a fullscreen GUI that works entirely with controllers, on the PC itself or streamed through Sunshine and Moonlight, and a command-line interface.

## Contents

* [Requirements](#requirements)
* [Installation](#installation)
* [Quick start](#quick-start)
* [GUI](#gui-controller-first-mouse-and-keyboard-work-too)
* [Finding games and settings](#finding-games-and-settings)
* [Solo split screen](#solo-split-screen)
* [Saves](#saves)
* [Command line](#command-line)
* [Game notes](#game-notes)
* [Troubleshooting](#troubleshooting)
* [How it works](#how-it-works)
* [Status](#status) and [what is not supported](#not-supported-yet)
* [Credits](#credits)

## Requirements

* node ≥ 18, bubblewrap (`bwrap`), `unshare` and `ip` (util-linux, iproute2), unzip
* For `--steam-player`: Steam running and logged in, `pasta` (passt) and `nft` (nftables)
* [umu-launcher](https://github.com/Open-Wine-Components/umu-launcher) (`umu-run`)
* GE-Proton. The default is `~/.local/share/Steam/compatibilitytools.d/GE-Proton11-5-x86_64`; set `PROTONPATH` to use another.
* gamescope (optional; use `--no-gamescope` without it)
* KDE Plasma (optional; on Plasma the windows are tiled automatically)
* For the GUI: Chromium (or Firefox) and python3
* The games themselves, which you must own, installed normally through Steam (any library) or Lutris, or anywhere else with `--game-path`

## Installation

There is nothing to build and there are no node packages to install. Clone the repository and put the command on your `PATH`:

```sh
git clone git@gitlab.com:latentsorceress/nucleus-linux.git
ln -s "$PWD/nucleus-linux/bin/nucleus-linux" ~/.local/bin/nucleus-linux
```

### AppImage

`packaging/appimage/build.sh` builds `dist/nucleus-linux-x86_64.AppImage`, a single file that includes node, and `dist/nucleus-saves-x86_64.AppImage`, which is the same but opens the [save manager](#saves). The other [requirements](#requirements) (umu-launcher, GE-Proton, bubblewrap, gamescope, a browser and so on) still come from your system.

```sh
packaging/appimage/build.sh
./dist/nucleus-linux-x86_64.AppImage              # opens the GUI
./dist/nucleus-linux-x86_64.AppImage play ...     # any other command works as below
```

If you use `sunshine-app`, put the AppImage where it will stay first, and run it again if you move the file.

## Quick start

1. Install the game through Steam and connect the controllers.
2. Run `nucleus-linux gui`.
3. Choose **Get games**, find your game and download its handler.
4. Open the game, press **A** on each controller to join, then start it.
5. To end the session, hold **View + Menu** for 2 seconds on any controller.

## GUI (controller first; mouse and keyboard work too)

```sh
nucleus-linux gui            # fullscreen, driven entirely by gamepads
nucleus-linux gui --windowed # in a normal resizable window (or set NL_WINDOWED=1)
nucleus-linux sunshine-app   # add "Nucleus Co-op" to Sunshine's app list (backs up apps.json first)
```

After `sunshine-app`, restart Sunshine once so that it re-reads its app list. Launching "Nucleus Co-op" from Moonlight then opens the GUI. Quitting the app in Moonlight ends any running session and closes the GUI.

| Screen | Controls |
|---|---|
| **Library**: your installed games, with cover art | A opens a game, Menu (Start) opens the options (reload, exit) |
| **Saves** tab: the [save manager](#saves) | RB opens it from the library, LB or B goes back to the games, A opens a game's saves |
| **Game lobby** | Everyone presses **A on their own controller** to join, in player order. One person can play with the keyboard and mouse instead: pick **Keyboard & mouse player** or click the empty join slot. B leaves (player 1's B goes back). The d-pad changes the handler's options, the screen split, private LAN or real network, and Proton game fixes. Start starts the game. Settings are remembered per game. |
| **Get games**: the hub's most-downloaded handlers | Y searches with an on-screen keyboard, A shows details and downloads |
| **Find the game folder** (when a game isn't found automatically) | A opens a folder, X goes up, LB/RB jump between home, Steam libraries and drives, Y uses the current folder |
| **Session** | **Hold View + Menu together (Select + Start on other controllers) for 2 seconds on any controller to end the session.** This works while the games have focus. All other controller input goes to the games only. |

Details:

* The GUI reads the controllers directly from `/dev/input` (never grabbing them), so each "A to join" press identifies the exact device that player's sandbox gets.
* Moonlight controllers are virtual devices created by Sunshine (`libvirtualhid`). Virtual pads are normally skipped because Steam Input's would duplicate real ones, but Sunshine's are kept, and so are Bluetooth LE controllers (such as Xbox Wireless), which BlueZ also creates as virtual `uhid` devices. Set `NL_VIRTUAL_PADS=all` to keep every virtual pad, or `none` to drop them all.
* Paired Bluetooth gamepads are marked trusted automatically (when `gui` starts, every 15 s while it runs, and when `play` starts), so they reconnect by themselves when switched on.
* The page is a local web server (`lib/gui.js`) shown in a Chromium `--kiosk` app window. `NL_BROWSER` picks another browser, and `NL_GUI_PORT` fixes the port. A session runs `nucleus-linux play` with `--pad` set for each joined player. On KDE, the GUI window is kept below the game windows while a session runs and brought back afterwards.
* Mouse: hovering focuses, left click is A, right click (or a click outside a dialog) is B, and the button hints at the bottom can be clicked. The pointer hides again on controller input.
* Keyboard: arrow keys, Enter (A), Esc (B), X, Y, Tab (Start). The on-screen keyboard also takes typing.

## Finding games and settings

Under your games, the main screen lists other games **found on this PC**: in Steam, in Lutris and in your game folders. Games marked **Script** have a handler on the Nucleus hub; press A to download it. The rest can be played in [solo split screen](#solo-split-screen). The hub's list of handlers is downloaded once a day and compared on your PC, so the hub is not told which games you have. It covers the 600 most downloaded handlers; **Get games** searches all of them.

**Menu → Settings** has the poster size (also X on the main screen), what to look in, and your game folders. By default those are a `Games` folder in your home folder and on each mounted drive. Handlers also look for their game in these folders.

## Solo split screen

For games without LAN play or a handler: everyone plays their own copy of the game side by side, with their own saves. Players don't see each other in the game. Choose a found game, then **Solo split screen**. Games that have a handler offer it on their page too.

* The game's program is picked automatically. If the wrong one opens, such as a launcher, change **Game program** on the game's page.
* Every solo game has its own Wine prefix per player. Files a game writes in its own folder are kept per player too, in `~/.local/share/nucleus-linux/content/`; your installed game is never changed.
* The save manager looks for the saves in the players' folders after the first save. If it picked the wrong folder, change **Save folder** there. Saves that a game keeps in its own folder stay separate, but can't be moved in the save manager.
* Each copy needs its own share of memory and graphics power.
* Games with anti-cheat, online-only games and games with extra copy protection may not start this way. Native Linux versions are not supported; install the Windows version (in Steam: force Proton).

## Saves

The **Saves** tab on the main screen (press RB), **Saves** on a game's page, `nucleus-linux saves`, or the portable `nucleus-saves-x86_64.AppImage` opens the save manager. It works with controllers only, and uses the same players and games as the GUI. For each game you can:

* **Play with other saves**: give a player your Steam saves, another player's or a person's. In Skyrim you can pick one character.
* **Swap** two players' saves, for when people change places.
* **Keep** saves under a person's name, and give them to any player later. Their latest progress is put back in their set when someone else takes their place in the save manager.
* **Add someone's saves** from a folder or USB stick, and copy saves to one.
* **Start fresh**: no saves, so the player begins a new game. Settings stay.

Every set of saves is marked **Steam** or **Not Steam**. Steam saves are only copied to players, never changed.

Details:

* Starting a game gives a new player your own settings, but no saves: those are only copied here.
* Whatever is about to be replaced is first kept under **Earlier copies**, where it can be put back. These copies stay until you delete them. They and people's saves are in `~/.local/share/nucleus-linux/saves/`.
* Nothing is changed while a game that uses those saves is running.
* Folders named after a Steam ID (Borderlands 2, Halo) are renamed for the player who gets them. A game that also checks the ID inside the file may still refuse it.
* Saves come from the folder the handler names. Need for Speed: Most Wanted's handler names none, so it is listed in `lib/saves.js`; other such games can't be managed.
* Portal 2's Steam saves are not found yet: Steam keeps them in the game's folder, not in its cloud folder.
* A player shows up once they have played with nucleus-linux.

## Command line

```sh
nucleus-linux search borderlands          # find handlers on the hub
nucleus-linux install YztSFvxEtWgjuGwTT   # by hub id (or: install "borderlands 2")
nucleus-linux options "Borderlands 2"     # the handler's options
nucleus-linux pads                        # gamepads, in player order
nucleus-linux play "Borderlands 2" -n 2   # go
```

Useful `play` flags:

| Flag | Effect |
|---|---|
| `-n N` | Set the number of players. The default is one per gamepad, minimum 2. |
| `--pad I=/dev/input/eventX` | Assign controllers explicitly. |
| `--keyboard I` | Player I uses keyboard and mouse. |
| `--steam-player I` | Player I plays on your own Steam account through the running Steam client, not Goldberg, so their progress, achievements and online sign-ins (such as Xbox Live in Halo MCC) count. The players' private LAN then also gets internet access, through `pasta`. |
| `-o KEY=VALUE` | Set a handler option. |
| `--game-path PATH` | Use this path when the game isn't found automatically. It is remembered. |
| `--layout rows\|cols` | Choose the tiling for 2 players. |
| `--stagger S` | Wait S seconds between starts. |
| `--host-network` | Use the real network instead of the private LAN. Needed for internet play. |
| `--no-protonfixes` | Skip GE-Proton's per-game fixes, for when one hangs. Borderlands 2's PhysX installer does. |
| `--dry-run` | Prepare the instances and print the sandbox commands without starting anything. |
| `--keep-instances` | Don't delete the per-player game folders afterwards. |

To end a session, close the windows or press Ctrl+C.

## Game notes

### Halo: The Master Chief Collection

* Both copies start with **Settings > Network** on **LAN**. Halo itself always starts on Xbox Live and does not save this choice, so the value is changed in each player's temporary copy of the program (`lib/game-patches.js`), never in your install. The menu setting still works.
* To play together, press **X** for the roster, choose the other player under **LAN Players**, then **Join Player**.
* If a game update moves that code, the patch is skipped and the log says so. Choose LAN by hand in every window then.
* Known problem: with `--steam-player`, that player's copy has closed itself shortly after starting. The cause is not known yet.

### Skyrim Together Reborn

* Skyrim Together loads SKSE and its plugins by itself. The launcher is given `SkyrimSE.exe`, so it does not ask for it.
* It needs GE-Proton11-20 (`GE-Proton11-20-x86_64`) or GE-Proton10-34, and picks one of those by itself (`lib/game-setup.js`). With GE-Proton11-5 it closes seconds after starting. Setting `PROTONPATH` overrides the choice.
* Each player gets a Wine prefix only for this game (`prefixes/skyrimtogether-pN`): old Visual C++ files in the shared ones crash SKSE plugins such as RaceMenu.
* **No keyboard needed:** the server starts with player 1, and each player joins it a few seconds after loading a save or starting a new game. A failed or lost connection is retried. This is a small script added to each player's temporary copy of the Skyrim Together UI (`runtime/skyrim-together-autojoin.js`), never to your install.
* All players get the mods enabled in your own game: `Plugins.txt` is copied from the Steam prefix at each start.
* If a Skyrim Together update changes its UI, the log says joining by itself could not be set up. Then press Right Ctrl and connect by hand: player 1 to `127.0.0.1`, the others to `10.77.0.11` (with `--host-network`, all use `127.0.0.1`).

## Troubleshooting

* **Logs:** the GUI writes one log per session to `~/.local/share/nucleus-linux/logs/` and keeps the last 20. The last line says what ended the session: a controller, the menu, or the games by themselves. Controller disconnects are listed too.
* **A session does not end with View + Menu:** hold both on the *same* controller for the full 2 seconds. The log lists each press, and says when they were let go too early.
* **Lag or stuck input with Bluetooth controllers:** try USB cables first. A weak Bluetooth link looks just like a slow game.
* **A game hangs while it starts for the first time:** try `--no-protonfixes`.
* **Players can't find each other:** use the private LAN (the default), not `--host-network`.

## How it works

Each part follows what Nucleus does on Windows:

| Nucleus on Windows | nucleus-linux |
|---|---|
| Jint runs `handler.js` | node `vm` with a `Game` / `Context` / `Nucleus.*` / `System.IO` API (`lib/handler-api.js`). Windows paths are mapped to `Z:\…` and resolved case-insensitively. |
| Symlinked game copy per player (`Instance0..N`) | The same symlink farm, with the same exclusion and copy rules, in `~/.local/share/nucleus-linux/content/` (`lib/instance.js`). Anything a handler edits is turned into a private copy first, so the original install is never written to. |
| Goldberg emulator per player | The same Goldberg build, pinned from the Nucleus repo. Nucleus' default SteamIDs and nicknames are kept (`lib/goldberg.js`). |
| Per-player Windows user profile | One Wine prefix per player (`prefixes/pN`), prepared once per game. A few games get their own (`lib/game-setup.js`). |
| Registry edits and extra programs from handlers | Collected into a `.reg` file and pre-launch commands that run inside the player's prefix. |
| ProtoInput / x360ce / DevReorder input isolation | Each bwrap sandbox sees only its own `/dev/input/eventX` and js node. Other gamepads' hidraw nodes are masked. |
| Window positioning | One gamescope window per player, placed by a KWin script that tiles by pid. |
| Separate LAN peers | Each sandbox has its own network namespace with its own IP (10.77.0.1x) on a private bridge, so broadcast discovery works between instances. |

## Status

* All 600 most-downloaded hub handlers load and run their setup code without errors.
* **Halo MCC:** 2 players, end to end. Both instances run in separate sandboxes and network namespaces, are tiled by KWin, and shut down cleanly. Finding and joining each other over the private LAN works. The game install was untouched.
* **Borderlands 2:** 2 players with `--no-protonfixes` (the PhysX fix hangs under Wine). Both instances loaded in separate sandboxes, with separate Goldberg identities. Gameplay and LAN join are not yet verified.
* **Portal 2:** prepares correctly (`--dry-run`) but has not been launched.
* **Fallout: New Vegas:** the hub handler is for the NV Multiplayer mod, which must be installed first. The tool says so.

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

## Credits

All credit for split-screen on PC the Nucleus way goes to the people behind it:

* The [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) developers and contributors, and [splitscreen.me](https://www.splitscreen.me). Nucleus Co-op is licensed under the GPL-3.0.
* Every handler author on [hub.splitscreen.me](https://hub.splitscreen.me). The GUI and `nucleus-linux search` show who made each handler.
* The authors of the Goldberg Steam emulator, Proton, GE-Proton, umu-launcher, gamescope, bubblewrap and Wine.
* The app icon combines the Nucleus Co-op logo with Tux, the Linux penguin, by Larry Ewing (lewing@isc.tamu.edu) and [The GIMP](https://www.gimp.org).

If you like what this does, please support Nucleus Co-op and the handler authors.

Game names and trademarks belong to their owners. This project is not affiliated with them, with Valve or with Microsoft.
