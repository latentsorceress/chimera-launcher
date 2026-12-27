# nucleus-linux

Runs [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) handlers on Linux, so that hub.splitscreen.me games can be played split-screen without Windows.

The tool downloads handler scripts from the hub as they are and runs their JavaScript through a Linux implementation of the Nucleus handler API. It then starts one sandboxed Proton instance per player. Each instance gets its own window, controller, save folder and LAN address.

It has a controller-only fullscreen GUI, made for playing through Sunshine and Moonlight, and a command-line interface.

## Requirements

* node ≥ 18, bubblewrap (`bwrap`), `unshare` and `ip` (util-linux, iproute2), unzip
* For `--steam-player`: Steam running and logged in, `pasta` (passt) and `nft` (nftables)
* [umu-launcher](https://github.com/Open-Wine-Components/umu-launcher) (`umu-run`)
* GE-Proton. The default is `~/.local/share/Steam/compatibilitytools.d/GE-Proton11-5-x86_64`; set `PROTONPATH` to use another.
* gamescope (optional; use `--no-gamescope` without it)
* KDE Plasma (optional; on Plasma the windows are tiled automatically)
* For the GUI: Chromium (or Firefox) and python3
* The games themselves, installed normally through Steam (any library) or anywhere else with `--game-path`

## Usage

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

## GUI (controller first; mouse and keyboard work too)

```sh
nucleus-linux gui            # fullscreen, driven entirely by gamepads
nucleus-linux gui --windowed # in a normal resizable window (or set NL_WINDOWED=1)
nucleus-linux sunshine-app   # add "Nucleus Co-op" to Sunshine's app list (backs up apps.json first)
```

After `sunshine-app`, restart Sunshine once so that it re-reads its app list. Launching "Nucleus Co-op" from Moonlight then opens the GUI. Quitting the app in Moonlight ends any running session and closes the GUI.

| Screen | Controls |
|---|---|
| **Library**: your installed games, with cover art | A opens a game, Start opens the menu (reload, exit) |
| **Game lobby** | Everyone presses **A on their own controller** to join, in player order. One person can play with the keyboard and mouse instead: pick **Keyboard & mouse player** or click the empty join slot. B leaves (player 1's B goes back). The d-pad changes the handler's options, which player uses your Steam account, the screen split, private LAN or real network, and Proton game fixes. Start starts the game. Settings are remembered per game. |
| **Get games**: the hub's most-downloaded handlers | Y searches with an on-screen keyboard, A shows details and downloads |
| **Find the game folder** (when a game isn't found automatically) | A opens a folder, X goes up, LB/RB jump between home, Steam libraries and drives, Y uses the current folder |
| **Session** | **Hold Select + Start, or the Guide button, for 2 seconds on any controller to end the session.** This works while the games have focus. |

How it works:

* The GUI reads the controllers directly from `/dev/input` (never grabbing them), so each "A to join" press identifies the exact device that player's sandbox gets.
* Moonlight controllers are virtual devices created by Sunshine (`libvirtualhid`). Virtual pads are normally skipped because Steam Input's would duplicate real ones, but Sunshine's are kept, and so are Bluetooth LE controllers (such as Xbox Wireless), which BlueZ also creates as virtual `uhid` devices. Set `NL_VIRTUAL_PADS=all` to keep every virtual pad, or `none` to drop them all.
* Paired Bluetooth gamepads are marked trusted automatically (when `gui` starts, every 15 s while it runs, and when `play` starts), so they reconnect by themselves when switched on.
* The page is a local web server (`lib/gui.js`) shown in a Chromium `--kiosk` app window. `NL_BROWSER` picks another browser, and `NL_GUI_PORT` fixes the port. A session runs `nucleus-linux play` with `--pad` set for each joined player. On KDE, the GUI window is kept below the game windows while a session runs and brought back afterwards.
* Mouse: hovering focuses, left click is A, right click (or a click outside a dialog) is B, and the button hints at the bottom can be clicked. The pointer hides again on controller input.
* Keyboard: arrow keys, Enter (A), Esc (B), X, Y, Tab (Start). The on-screen keyboard also takes typing.

## How it works

| Nucleus on Windows | nucleus-linux |
|---|---|
| Jint runs `handler.js` | node `vm` with a `Game` / `Context` / `Nucleus.*` / `System.IO` API (`lib/handler-api.js`). Windows paths are mapped to `Z:\…` and resolved case-insensitively. |
| Symlinked game copy per player (`Instance0..N`) | The same symlink farm, with the same exclusion and copy rules, in `~/.local/share/nucleus-linux/content/` (`lib/instance.js`). Anything a handler edits is turned into a private copy first, so the original install is never written to. |
| Goldberg emulator per player | The same Goldberg build, pinned from the Nucleus repo. Nucleus' default SteamIDs and nicknames are kept (`lib/goldberg.js`). |
| Per-player Windows user profile | One Wine prefix per player (`prefixes/pN`), prepared once per game. |
| Registry edits and extra programs from handlers | Collected into a `.reg` file and pre-launch commands that run inside the player's prefix. |
| ProtoInput / x360ce / DevReorder input isolation | Each bwrap sandbox sees only its own `/dev/input/eventX` and js node. Other gamepads' hidraw nodes are masked. |
| Window positioning | One gamescope window per player, placed by a KWin script that tiles by pid. |
| Separate LAN peers | Each sandbox has its own network namespace with its own IP (10.77.0.1x) on a private bridge, so broadcast discovery works between instances. |

## Status

* All 600 most-downloaded hub handlers load and run their setup code without errors.
* **Halo MCC:** 2 players, end to end. Both instances run in separate sandboxes and network namespaces, are tiled by KWin, and shut down cleanly. The game install was untouched.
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
