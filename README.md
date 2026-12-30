<img src="gui/icon.png" width="128" alt="">

# Chimera

**A controller-first game library for Linux, with split screen through [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) scripts.**

It shows the games you have in Steam, Lutris and your own folders in one fullscreen library, made for the couch: on the PC itself or streamed with Sunshine and Moonlight. From there you can:

* **Play** a game the normal way, through Steam or Lutris (or with Proton, if it is in neither)
* **Play together** in split screen, for games the Nucleus community has written a script for
* **Play side by side**: everyone in their own copy of a game, with their own saves, for games without LAN play or a script
* **Manage saves**: copy, swap and keep the saves of split screen players

(It used to be called nucleus-linux. Data from then is still in `~/.local/share/nucleus-linux/` and `~/.config/nucleus-linux/`, and is not used any more.)

> [!IMPORTANT]
> **Playing together is the work of Nucleus Co-op and its community.** The idea, the script ("handler") format and the way games are split into instances come from [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus). The per-game scripts are written by its community and published on [hub.splitscreen.me](https://hub.splitscreen.me); this project neither writes nor hosts any. What it adds is the Linux side of running them, with Proton and sandboxes.
>
> **On Windows, use the original Nucleus Co-op.**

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

It finds your installed games and starts them through Steam or Lutris. For split screen, it downloads handlers from the hub as they are and runs their JavaScript through a Linux implementation of the Nucleus handler API. It then starts one sandboxed Proton instance per player, each with its own window, controller, save folder and LAN address.

It has a fullscreen GUI that works entirely with controllers, on the PC itself or streamed through Sunshine and Moonlight, and a command-line interface.

## Contents

* [Requirements](#requirements)
* [Installation](#installation)
* [Quick start](#quick-start)
* [GUI](#gui-controller-first-mouse-and-keyboard-work-too)
* [Finding games and settings](#finding-games-and-settings)
* [Side by side](#side-by-side-solo-split-screen)
* [Saves](#saves)
* [Command line](#command-line)
* [Game fixes](#game-fixes) and [game notes](#game-notes)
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
git clone git@gitlab.com:latentsorceress/nucleus-linux.git chimera-launcher
ln -s "$PWD/chimera-launcher/bin/chimera-launcher" ~/.local/bin/chimera-launcher
```

### AppImage

`packaging/appimage/build.sh` builds `dist/chimera-launcher-x86_64.AppImage`, a single file that includes node, and `dist/chimera-saves-x86_64.AppImage`, which is the same but opens the [save manager](#saves). The other [requirements](#requirements) (umu-launcher, GE-Proton, bubblewrap, gamescope, a browser and so on) still come from your system.

```sh
packaging/appimage/build.sh
./dist/chimera-launcher-x86_64.AppImage              # opens the GUI
./dist/chimera-launcher-x86_64.AppImage play ...     # any other command works as below
```

If you use `sunshine-app`, put the AppImage where it will stay first, and run it again if you move the file.

## Quick start

1. Run `chimera-launcher gui`. Your Steam and Lutris games are already there.
2. Open a game and choose **Play**, or one of the choices under **Split screen**. **Get a Nucleus script** downloads one if there is one for the game.
3. For split screen, press **A** on each controller to join, then start it.
4. During a game, hold **View + Menu** for a moment on any controller: it pauses, and the [pause menu](#during-a-game) can end it.

With one player, a game always starts the normal way, with your own saves. **Menu → Steam Big Picture** opens Big Picture; hold View + Menu to come back. Steam games also start in Big Picture, which closes again after the game unless it was already open.

## GUI (controller first; mouse and keyboard work too)

```sh
chimera-launcher gui            # fullscreen, driven entirely by gamepads
chimera-launcher gui --windowed # in a normal resizable window (or set NL_WINDOWED=1)
chimera-launcher sunshine-app   # add "Chimera" to Sunshine's app list (backs up apps.json first)
```

After `sunshine-app`, restart Sunshine once so that it re-reads its app list. Launching "Chimera" from Moonlight then opens the GUI. Quitting the app in Moonlight ends any running session and closes the GUI.

| Screen | Controls |
|---|---|
| **Games**: everything, recently played first | A opens a game's page, Y searches, X changes the poster size, LB/RB switch to **Saves**, Menu (Start) opens the menu |
| **Saves** tab: the [save manager](#saves) | A opens a game's saves |
| **A game's page** | Play, split screen, saves, and hiding the game |
| **Game lobby** | Everyone presses **A on their own controller** to join, in player order. One person can play with the keyboard and mouse instead: pick **Keyboard & mouse player** or click the empty join slot. B leaves (player 1's B goes back). The d-pad changes the handler's options, the screen split, private LAN or real network, and Proton game fixes. Start starts the game. Settings are remembered per game. |
| **Get scripts**: the hub's most-downloaded handlers | Y searches with an on-screen keyboard, A shows details and downloads |
| **Find the game folder** (when a game isn't found automatically) | A opens a folder, X goes up, LB/RB jump between home, Steam libraries and drives, Y uses the current folder |
| **Session** | Hold View + Menu together (the two small middle buttons) for the [pause menu](#during-a-game). All other controller input goes to the games. Afterwards, A continues |

Details:

* The GUI reads the controllers directly from `/dev/input` (never grabbing them), so each "A to join" press identifies the exact device that player's sandbox gets.
* Moonlight controllers are virtual devices created by Sunshine (`libvirtualhid`). Virtual pads are normally skipped because Steam Input's would duplicate real ones, but Sunshine's are kept, and so are Bluetooth LE controllers (such as Xbox Wireless), which BlueZ also creates as virtual `uhid` devices. Set `NL_VIRTUAL_PADS=all` to keep every virtual pad, or `none` to drop them all.
* Paired Bluetooth gamepads are marked trusted automatically (when `gui` starts, every 15 s while it runs, and when `play` starts), so they reconnect by themselves when switched on.
* The page is a local web server (`lib/gui.js`) shown in a Chromium `--kiosk` app window. `NL_BROWSER` picks another browser, and `NL_GUI_PORT` fixes the port. A session runs `chimera-launcher play` with `--pad` set for each joined player. On KDE, the GUI window is kept below the game windows while a session runs and brought back afterwards.
* Mouse: hovering focuses, left click is A, right click (or a click outside a dialog) is B, and the button hints at the bottom can be clicked. The pointer hides again on controller input.
* Keyboard: arrow keys, Enter (A), Esc (B), X, Y, Tab (Start). The on-screen keyboard also takes typing.

## Finding games and settings

The library shows every game installed in Steam, everything installed in Lutris (emulated and Linux games too), and the Windows games in your game folders. Posters come from Steam and Lutris, or else from the hub. The hub's list of scripts is downloaded once a day and compared on your PC, so the hub is not told which games you have. It covers the 600 most downloaded scripts; **Get scripts** searches all of them.

### During a game

* **Pause menu:** hold **View + Menu** (Create + Options on PlayStation, − and + on Nintendo) for half a second. Every player's game is frozen, and the menu fills the part of the screen of the player who opened it: resume, keyboard, fast-forward, or end the session. If the games are still starting, it ends the session. It works the same for games started the normal way.
* **Keyboard:** choose it in the pause menu, or hold both sticks in. It fills that player's part of the screen, with their number and colour and its own text field, and only their game is frozen. **Done** puts the text in the game's field; the **Replace / Add** key says whether what is there is removed first.
* **Screens** (Settings > Which screens to play on, also in a game's lobby): the screen that games open on when you play alone, and a screen for each player in split screen, such as two players sharing a big one and a third on a small one. Each number of players has its own setup. Every monitor shows its number while the page is open. If a chosen screen is not connected, the main one is used. KDE Plasma only. Moonlight shows only the screen that Sunshine is set to capture.
* **Fast-forward** is a switch in the pause menu: on, the game runs 2, 4 or 8 times as fast, sound included, for scenes that cannot be skipped. It stays on, also after pausing, until you switch it off there. A yellow frame shows while it is on. Games on a shared LAN may need **Everyone**. It needs `runtime/speed/build.sh` to have been run when used from the source folder (the AppImage has it).
* For a game that Steam or Lutris started, fast-forward is added to the running game the first time it is used, and nothing is changed before that. It is for Windows games only and not offered for games with EasyAntiCheat or BattlEye. **Do not use it in online games**: they can see it as cheating. It needs `kernel.yama.ptrace_scope` 0, the default on Fedora and SteamOS.
* In a game started the normal way, the keyboard types through a virtual keyboard, which needs write access to `/dev/uinput` (Steam and Sunshine set that up).
* Freezing one player for long can make the others lose the connection in LAN games.
* With KDE Plasma, the app covers the desktop, its panels and other windows while split screen runs.
* **Controllers:** Xbox, PlayStation and Nintendo controllers show their own button names. Others are treated as Xbox ones.

**Menu → Settings** has six themes, the poster size (also X on the main screen), what to look in, and your game folders. By default those are a `Games` folder in your home folder and on each mounted drive. Handlers also look for their game in these folders.

**Hidden games**: games you hid in Steam or Lutris are hidden here too (Settings can turn that off). **Hide from the library** on a game's page hides any other. **Menu → Settings → What to show** lists every game to hide or bring back into view.

## Side by side (solo split screen)

For games without LAN play or a handler: everyone plays their own copy of the game side by side, with their own saves. Players don't see each other in the game. Choose **Set up side by side** on the game's page.

* The game's program is picked automatically. If the wrong one opens, such as a launcher, change **Game program** before starting.
* Every solo game has its own Wine prefix per player. Files a game writes in its own folder are kept per player too, in `~/.local/share/chimera-launcher/content/`; your installed game is never changed.
* The save manager looks for the saves in the players' folders and in your own copy's Wine prefix (Steam or Lutris). If it finds none, play and save once. If it picked the wrong folder, change **Save folder** there.
* Each copy needs its own share of memory and graphics power.
* Games with anti-cheat, online-only games and games with extra copy protection may not start this way. Native Linux versions are not supported; install the Windows version (in Steam: force Proton).

## Saves

The **Saves** tab on the main screen (press RB), **Saves** on a game's page, `chimera-launcher saves`, or the portable `chimera-saves-x86_64.AppImage` opens the save manager. It works with controllers only, and uses the same players and games as the GUI. For each game you can:

* **Play with other saves**: give a player your Steam saves, another player's or a person's. In Skyrim you can pick one character.
* **Swap** two players' saves, for when people change places.
* **Keep** saves under a person's name, and give them to any player later. Their latest progress is put back in their set when someone else takes their place in the save manager.
* **Export** saves. All exports go to one place, `~/Game Saves`, with a folder for each game and the player and date in the name. Change the place under **Settings → Folder for exported saves**, or pick another folder or a USB stick for one export.
* **Add someone's saves** from your exports, a folder or a USB stick.
* **Set up players before the first start**: a player who is **Not set up yet** gets their Wine prefix when you pick them, so saves can be copied in before the game was ever started. The first time can take a few minutes; B stops it.
* **Delete all saves**: removes every save a player has, so they begin a new game. Settings stay, and a copy is kept under **Earlier copies**, where it can be deleted too.

Every set of saves is marked **Steam** or **Not Steam**. Steam saves are only copied to players, never changed.

Details:

* Starting a game gives a new player your own settings, but no saves: those are only copied here.
* Whatever is about to be replaced is first kept under **Earlier copies**, where it can be put back. These copies stay until you delete them. They and people's saves are in `~/.local/share/chimera-launcher/saves/`.
* Nothing is changed while a game that uses those saves is running.
* Folders named after a Steam ID (Borderlands 2, Halo) are renamed for the player who gets them. A game that also checks the ID inside the file may still refuse it.
* Saves come from the folder the handler names, else from a game fix in [`fixes/`](fixes/README.md) or the Ludusavi manifest.
* Where solo games keep their saves comes from the [Ludusavi manifest](https://github.com/mtkennerly/ludusavi-manifest), downloaded once a week and searched on your PC. For games that aren't from Steam, **Save folder → Choose the folder myself** sets your own save folder by hand.
* Lutris links a game's Documents folder to yours with its own Wine, but cuts that link when it first runs the game with Proton, and the game starts without saves. **Play** links that game's folder back if its saves are in your Documents. If there are files in both places, nothing is changed and the log says where they are.
* Portal 2's Steam saves are not found yet: Steam keeps them in the game's folder, not in its cloud folder.
* A player who has never played a game is listed as **Not set up yet** until they are set up.

## Command line

```sh
chimera-launcher search borderlands          # find handlers on the hub
chimera-launcher install YztSFvxEtWgjuGwTT   # by hub id (or: install "borderlands 2")
chimera-launcher options "Borderlands 2"     # the handler's options
chimera-launcher pads                        # gamepads, in player order
chimera-launcher play "Borderlands 2" -n 2   # go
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
| `--screens A,A,B` | The screen of each player, e.g. `DP-1,DP-1,HDMI-A-1`. The default is what is set in the GUI. |
| `--split SCREEN=KIND` | How one screen is divided: `auto`, `rows` or `cols`. |
| `--stagger S` | Wait S seconds between starts. The default is the script's pause, but 3 seconds at most: each player is separate here. Use a longer one if a game needs it. |
| `--host-network` | Use the real network instead of the private LAN. Needed for internet play. |
| `--no-protonfixes` | Skip GE-Proton's per-game fixes, for when one hangs. Borderlands 2's PhysX installer does. |
| `--dry-run` | Prepare the instances and print the sandbox commands without starting anything. |
| `--keep-instances` | Don't delete the per-player game folders afterwards. |

To end a session, close the windows or press Ctrl+C.

## Game fixes

Everything special about one game is in one folder, `Name (Year)`, in [`fixes/`](fixes/README.md): what the app does by itself, saves to add and scripts to run. Your own go in `~/.config/chimera-launcher/fixes/`, in folders of the same form.

**A game's page > Fixes** shows them:

* **Saves to add:** adds a save to a player or to your own game. The saves that are there stay, and a player's are also kept under **Earlier copies**. **Keep a save here…** puts one of a player's, your own or a folder's saves in the game's folder. Skyrim comes with one from shortly before you choose your appearance, which needs only the base game. It is [this save from Nexus Mods](https://www.nexusmods.com/skyrim/mods/41998), whose author allows any use of it as long as it is free.
* **Scripts:** runs a `.sh`, `.py` or `.js` file for the player you pick, and shows what it says. **Add a script…** copies one into the folder. Scripts can do anything you can do, so only add ones you trust.

## Game notes

### Halo: The Master Chief Collection

* Both copies start with **Settings > Network** on **LAN**. Halo itself always starts on Xbox Live and does not save this choice, so the value is changed in each player's temporary copy of the program (`fixes/halo-mcc.js`), never in your install. The menu setting still works.
* To play together, press **X** for the roster, choose the other player under **LAN Players**, then **Join Player**.
* If a game update moves that code, the patch is skipped and the log says so. Choose LAN by hand in every window then.
* Known problem: with `--steam-player`, that player's copy has closed itself shortly after starting. The cause is not known yet.

### Skyrim Together Reborn

* Skyrim Together loads SKSE and its plugins by itself. The launcher is given `SkyrimSE.exe`, so it does not ask for it.
* It needs GE-Proton11-20 (`GE-Proton11-20-x86_64`) or GE-Proton10-34, and picks one of those by itself (`fixes/Skyrim Together Reborn (2022)`). With GE-Proton11-5 it closes seconds after starting. Setting `PROTONPATH` overrides the choice.
* Each player gets a Wine prefix only for this game (`prefixes/skyrimtogether-pN`): old Visual C++ files in the shared ones crash SKSE plugins such as RaceMenu.
* **No keyboard needed:** the server starts with player 1, and each player joins it a few seconds after loading a save or starting a new game. A failed or lost connection is retried. This is a small script added to each player's temporary copy of the Skyrim Together UI (`runtime/skyrim-together-autojoin.js`), never to your install.
* All players get the mods enabled in your own game: `Plugins.txt` is copied from the Steam prefix at each start.
* If a Skyrim Together update changes its UI, the log says joining by itself could not be set up. Then press Right Ctrl and connect by hand: player 1 to `127.0.0.1`, the others to `10.77.0.11` (with `--host-network`, all use `127.0.0.1`).

## Troubleshooting

* **Logs:** the GUI writes one log per session to `~/.local/share/chimera-launcher/logs/` and keeps the last 20. The last line says what ended the session: a controller, the menu, or the games by themselves. Controller disconnects are listed too.
* **The pause menu does not open:** hold View and Menu on the *same* controller for half a second. The log lists each press, and says when they were let go too early.
* **Lag or stuck input with Bluetooth controllers:** try USB cables first. A weak Bluetooth link looks just like a slow game.
* **A game hangs while it starts for the first time:** try `--no-protonfixes`.
* **Players can't find each other:** use the private LAN (the default), not `--host-network`.

## How it works

Each part follows what Nucleus does on Windows:

| Nucleus on Windows | Chimera |
|---|---|
| Jint runs `handler.js` | node `vm` with a `Game` / `Context` / `Nucleus.*` / `System.IO` API (`lib/handler-api.js`). Windows paths are mapped to `Z:\…` and resolved case-insensitively. |
| Symlinked game copy per player (`Instance0..N`) | The same symlink farm, with the same exclusion and copy rules, in `~/.local/share/chimera-launcher/content/` (`lib/instance.js`). Anything a handler edits is turned into a private copy first, so the original install is never written to. |
| Goldberg emulator per player | The same Goldberg build, pinned from the Nucleus repo. Nucleus' default SteamIDs and nicknames are kept (`lib/goldberg.js`). |
| Per-player Windows user profile | One Wine prefix per player (`prefixes/pN`), prepared once per game. A few games get their own ([`fixes/`](fixes/README.md)). |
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
* Every handler author on [hub.splitscreen.me](https://hub.splitscreen.me). The GUI and `chimera-launcher search` show who made each handler.
* The authors of the Goldberg Steam emulator, Proton, GE-Proton, umu-launcher, gamescope, bubblewrap and Wine.
* [PCGamingWiki](https://www.pcgamingwiki.com) and the [Ludusavi manifest](https://github.com/mtkennerly/ludusavi-manifest) (MIT), for where games keep their saves.
* The app icon combines the Nucleus Co-op logo with Tux, the Linux penguin, by Larry Ewing (lewing@isc.tamu.edu) and [The GIMP](https://www.gimp.org).

If you like what this does, please support Nucleus Co-op and the handler authors.

Game names and trademarks belong to their owners. This project is not affiliated with them, with Valve or with Microsoft.
