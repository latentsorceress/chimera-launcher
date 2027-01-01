# Using Chimera

* [Controls](#controls)
* [Your library](#your-library)
* [Emulators](#emulators)
* [During a game](#during-a-game)
* [Screens](#screens)
* [Network](#network)
* [Side by side](#side-by-side)
* [Steam accounts](#steam-accounts)
* [Proton version](#proton-version)
* [Saves](#saves)
* [Game fixes](#game-fixes)
* [Notes on some games](#notes-on-some-games)
* [Troubleshooting](#troubleshooting)

## Controls

```sh
chimera-launcher gui            # fullscreen, driven entirely by gamepads
chimera-launcher gui --windowed # in a normal resizable window (or set NL_WINDOWED=1)
chimera-launcher sunshine-app   # add "Chimera" to Sunshine's app list (backs up apps.json first)
```

After `sunshine-app`, restart Sunshine once so that it re-reads its app list. Launching "Chimera" from Moonlight then opens the GUI. Quitting the app in Moonlight ends any running session and closes the GUI.

| Screen | Controls |
|---|---|
| **Games**: everything, recently played first | A opens a game's page, Y searches, X changes the poster size, LB/RB switch to **Saves**, Menu (Start) opens the menu |
| **Saves** tab: the [save manager](#saves) | A opens a game's saves. Above the games, [**Steam accounts**](#steam-accounts) opens a list of the players' accounts in games where everyone has their own Steam |
| **A game's page** | Play, split screen, saves, and hiding the game |
| **Game lobby** | Everyone presses **A on their own controller** to join, in player order. One person can play with the keyboard and mouse instead: pick **Keyboard & mouse player** or click the empty join slot. B leaves (player 1's B goes back). The d-pad changes the handler's options, the screen split, private LAN or real network, the [Proton version](#proton-version) and Proton game fixes. Start starts the game. **Set up players** makes the players' Wine prefixes without starting it. **How to play** shows all of the script's own instructions, such as how to join each other. Settings are remembered per game. |
| **Get scripts**: the hub's most-downloaded handlers | Y searches with an on-screen keyboard, A shows details and downloads |
| **Find the game folder** (when a game isn't found automatically) | A opens a folder, X goes up, LB/RB jump between home, Steam libraries and drives, Y uses the current folder |
| **Session** | Hold View + Menu together (the two small middle buttons) for the [pause menu](#during-a-game). All other controller input goes to the games. Afterwards, A continues |

Details:

* The GUI reads the controllers directly from `/dev/input` (never grabbing them), so each "A to join" press identifies the exact device that player's sandbox gets.
* Moonlight controllers are virtual devices created by Sunshine (`libvirtualhid`). Virtual pads are normally skipped because Steam Input's would duplicate real ones, but Sunshine's are kept, and so are Bluetooth LE controllers (such as Xbox Wireless), which BlueZ also creates as virtual `uhid` devices. Set `NL_VIRTUAL_PADS=all` to keep every virtual pad, or `none` to drop them all.
* Paired Bluetooth gamepads are marked trusted automatically (when `gui` starts, every 15 s while it runs, and when `play` starts), so they reconnect by themselves when switched on.
* The page is a local web server (`lib/gui.js`) shown in a Chromium `--kiosk` app window. **Settings > Browser** picks Chromium or Firefox from the next start, `NL_BROWSER` any other browser, and `NL_GUI_PORT` fixes the port. A session runs `chimera-launcher play` with `--pad` set for each joined player. On KDE, the GUI window is kept below the game windows while a session runs and brought back afterwards.
* Steam games start with Steam's Big Picture open but minimized (on KDE), so that the guide button opens Steam's controller menus over the game. After the game it closes again, and Steam's normal window goes back to how it was. **Steam Big Picture** in the menu opens it in full.
* Mouse: hovering focuses, left click is A, right click (or a click outside a dialog) is B, and the button hints at the bottom can be clicked. The pointer hides again on controller input.
* Keyboard: arrow keys, Enter (A), Esc (B), X, Y, Tab (Start). The on-screen keyboard also takes typing.

## Your library

The library shows every game installed in Steam, everything installed in Lutris (emulated and Linux games too), and the Windows games in your game folders. Posters come from Steam and Lutris, or else from the hub. The hub's list of scripts is downloaded once a day and compared on your PC, so the hub is not told which games you have. It covers the 600 most downloaded scripts; **Get scripts** searches all of them.

**Menu → Settings** has six themes, the poster size (also X on the main screen), what to look in, and your game folders. By default those are a `Games` folder in your home folder and on each mounted drive. Handlers also look for their game in these folders.

**Hidden games**: games you hid in Steam or Lutris are hidden here too (Settings can turn that off). **Hide from the library** on a game's page hides any other. **Menu → Settings → What to show** lists every game to hide or bring back into view.

## Emulators

Games that Lutris runs with an emulator open in fullscreen when you start them here. That counts for games that use Lutris' runner for the emulator, and for titles of their own that start it themselves: its program, its Flatpak or a start script with either in it.

* Where Lutris has a fullscreen option for the emulator, such as PCSX2, Chimera turns it on the first time you start a game with it. It then also counts for games started in Lutris. If you turn it off there, in the settings of that runner, it stays off. A game with its own setting in Lutris keeps it. For titles that start PCSX2 themselves, its own setting is turned on instead, also once.
* Dolphin, DuckStation, openMSX, RPCS3, Ryujinx and Vita3K have no such option in Lutris. Chimera makes their windows fullscreen itself, which needs KDE Plasma. It does the same for titles that start another emulator than PCSX2 themselves.
* **Second controller in PCSX2:** PCSX2 finds a second controller but gives it no buttons, so it does nothing. If player 2 has none, Chimera gives them the usual ones before the game starts. Buttons you have set yourself are left alone, and your settings from before are kept next to it as `PCSX2.ini.before-chimera`. Close PCSX2 first if it is open.

**The emulator's name on a game's page**, such as **PCSX2**, lists the fixes for that emulator. They change the emulator itself, so they count for every game that uses it.

* **Apply Xbox One / PS5 / Switch Pro mapping to all controllers** gives every player of PCSX2 the same buttons, each on their own controller: players 1 and 2, and more if more controllers are connected. Buttons you have set yourself are replaced; the settings from before are kept as `PCSX2.ini.before-mapping`. PCSX2 goes by where a button is, not by its name, so these three come out the same today.
* **Add a script…** copies one of yours into `~/.config/chimera-launcher/fixes/emu/`, in the folder of that emulator. Only add scripts you trust.

## During a game

* **Pause menu:** hold **View + Menu** (Create + Options on PlayStation, − and + on Nintendo) for half a second. Every player's game is frozen, and the menu fills the part of the screen of the player who opened it: resume, keyboard, fast-forward, or end the session. If the games are still starting, it ends the session. It works the same for games started the normal way.
* **Cancelling a start:** Steam and Lutris cannot be told to stop preparing a game. If one still opens after you cancelled it, Chimera closes it at once, also when Chimera itself was closed. That lasts up to 10 minutes for Steam and 2 for Lutris, and ends when you start the game again.
* **Reconnect controller** in the pause menu, in split screen: a controller that lost its connection and came back still opens the menu, but its game does not notice it. This gives it to the game again, without restarting anything. If it came back as another device, the menu offers **Play with this controller as player …** instead, for each player whose controller is gone. In games where everyone has their own Steam, only the game gets it back, not Steam's own menus; start the game again for those.
* **Keyboard:** choose it in the pause menu, or hold both sticks in. It fills that player's part of the screen, with their number and colour and its own text field, and only their game is frozen. **Done** puts the text in the game's field; the **Replace / Add** key says whether what is there is removed first.
* **Fast-forward** is a switch in the pause menu: on, the game runs 2, 4 or 8 times as fast, sound included, for scenes that cannot be skipped. It stays on, also after pausing, until you switch it off there. A yellow frame shows while it is on. Games on a shared LAN may need **Everyone**, which the menu then remembers, so switching it off is for everyone too. It needs `runtime/speed/build.sh` to have been run when used from the source folder (the AppImage has it).
* For a game that Steam or Lutris started, fast-forward is added to the running game the first time it is used, and nothing is changed before that. It is for Windows games only and not offered for games with EasyAntiCheat or BattlEye. **Do not use it in online games**: they can see it as cheating. It needs `kernel.yama.ptrace_scope` 0, the default on Fedora and SteamOS.
* In a game started the normal way, the keyboard types through a virtual keyboard, which needs write access to `/dev/uinput` (Steam and Sunshine set that up).
* Freezing one player for long can make the others lose the connection in LAN games.
* With KDE Plasma, the app covers the desktop, its panels and other windows while split screen runs.
* **Controllers:** Xbox, PlayStation and Nintendo controllers show their own button names. Others are treated as Xbox ones.

## Screens

**Settings > Which screens to play on**, also in a game's lobby. KDE Plasma only.

* Choose the screen that games open on when you play alone, and a screen for each player in split screen, such as two players sharing a big one and a third on a small one.
* Each number of players has its own setup.
* Every monitor shows its number while the page is open.
* If a chosen screen is not connected, the main one is used.
* Moonlight shows only the screen that Sunshine is set to capture.

## Network

**Every split screen game starts on a private LAN**, where the players find each other like PCs at a LAN party, without the internet. **Network** in a game's lobby changes it to the real network, for games that need the internet. The choice is remembered for that game. Games you play alone use your normal network.

## Side by side

For games without LAN play or a handler: everyone plays their own copy of the game side by side, with their own saves. Players don't see each other in the game. Choose **Set up side by side** on the game's page.

* The game's program is picked automatically. If the wrong one opens, such as a launcher, change **Game program** before starting.
* Every solo game has its own Wine prefix per player. Files a game writes in its own folder are kept per player too, in `~/.local/share/chimera-launcher/content/`; your installed game is never changed.
* The save manager looks for the saves in the players' folders and in your own copy's Wine prefix (Steam or Lutris). If it finds none, play and save once. If it picked the wrong folder, change **Save folder** there.
* Each copy needs its own share of memory and graphics power.
* Games with anti-cheat, online-only games and games with extra copy protection may not start this way. Native Linux versions are not supported; install the Windows version (in Steam: force Proton).
* Some games, such as No Man's Sky, do not start without the real Steam. In those, everyone plays on [their own Steam account](#steam-accounts).

## Steam accounts

In games that need the real Steam, side by side opens a separate Steam for each player, next to your own. Everyone needs their own account with their own copy of the game, which is installed once.

* **Start game** asks **Who is playing?** for every player. Pick someone who has signed in here before, or **Someone new**, who then signs in to Steam in their part of the screen. Accounts belong to people, not to player numbers, and work in every game of this kind.
* The first time, Steam and Proton are downloaded for that person: a bit over 1 GB, which takes up about 6 GB.

**Steam accounts**, above the games in the **Saves** tab once somebody has signed in, lists them all. Your PC's own Steam is not in it and is never changed. There you can:

* **Remove a game's saves** of one person, or **remove the account** from this PC. The Steam account itself and what is in the Steam Cloud stay.
* **Clear shaders**, for one person or everyone. That can free several GB, and saves are not touched. Games can stutter at first, until the shaders are made again.
* Turn **Shader downloads** off, for all of these accounts, from the next start. Steam then neither downloads shaders nor prepares them before a game. Those already there stay until you clear them.

Nothing can be removed or cleared while a game is running.

## Proton version

**Proton** in a game's lobby picks what runs the game in split screen, from the versions installed on this PC. It is remembered per game. For playing alone, see [below](#playing-alone).

* Every version shows for how many people it worked, from the reports on [ProtonDB](https://www.protondb.com) of the last two years. **Recommended** is the installed one that most surely works: many good reports count for more than a few perfect ones. Versions that did better but are not installed are named above the list.
* GE-Proton has many versions with few reports each, so they are counted together per series, such as GE-Proton10. **Steam's stable Proton** is whichever one was stable when the report was written.
* **Automatic** is Chimera's usual version, or the one a [game fix](#game-fixes) asks for. In games where everyone has their own Steam, Steam decides.
* In those games, a Proton by Valve is downloaded by each player's Steam if it is not there yet, and a GE-Proton is shared from your own.
* The reports come with Chimera, so they are as old as the date in the list. Only the overall rating is asked from protondb.com when you open the list, which tells the site the game's Steam ID. Without internet it is left out.

### Playing alone

**More > Proton** on a Steam game's own page picks what Steam runs it with, with the same recommendation. It is the same setting as **Properties > Compatibility** in Steam, so it also counts when you start the game there.

* Steam only takes this over while it is closed. Chimera asks first, then closes Steam, saves the choice and opens Steam again. It does not do that while Steam runs a game.
* **SteamTinkerLaunch** is in the list if it is installed in Steam. It runs the game with its own settings, such as a script extender (SKSE, F4SE, NVSE). Picking a Proton instead stops using it for that game, and mods that need the script extender stop working. Chimera says so first.
* **Proton inside SteamTinkerLaunch** changes the version and keeps the rest. Steam can stay open. It is there once the game was started with SteamTinkerLaunch.
* The files from before the last change are kept next to them as `config.vdf.before-chimera` and `<Steam ID>.conf.before-chimera`.
* Games in Lutris use the version set in Lutris.

## Saves

The **Saves** tab on the main screen (press RB), **Saves** on a game's page, `chimera-launcher saves`, or the portable `chimera-saves-x86_64.AppImage` opens the save manager. It works with controllers only, and uses the same players and games as the GUI. For each game you can:

* **Play with other saves**: give a player your Steam saves, another player's or a person's. In Skyrim you can pick one character.
* **Swap** two players' saves, for when people change places.
* **Keep** saves under a person's name, and give them to any player later. Their latest progress is put back in their set when someone else takes their place in the save manager.
* **Export** saves. All exports go to one place, `~/Game Saves`, with a folder for each game. You can change the suggested name, which is the player and the date. Change the place under **Settings → Folder for exported saves**, or pick another folder or a USB stick for one export.
* **Exported saves** lists this game's exports: rename one, delete one or all of them, or use one again.
* **Add someone's saves** from your exports, a folder or a USB stick.
* **Set up players before the first start**: a player who is **Not set up yet** gets their Wine prefix when you pick them, so saves can be copied in before the game was ever started. **Set up players** in the game's lobby does this for several players at once. The first time can take a few minutes; B stops it.
* **Delete all saves**: removes every save a player has, so they begin a new game. Settings stay, and a copy is kept under **Earlier copies**, where it can be deleted too.

Every set of saves is marked **Steam** or **Not Steam**. Steam saves are only copied to players, never changed.

Details:

* Starting a game gives a new player your own settings, but no saves: those are only copied here.
* Whatever is about to be replaced is first kept under **Earlier copies**, where it can be put back. These copies stay until you delete them. They and people's saves are in `~/.local/share/chimera-launcher/saves/`.
* Nothing is changed while a game that uses those saves is running.
* Folders named after a Steam ID (Borderlands 2, Halo) are renamed for the player who gets them. A game that also checks the ID inside the file may still refuse it.
* Saves come from the folder the handler names, else from a game fix in [`fixes/`](../fixes/README.md) or the Ludusavi manifest.
* Where solo games keep their saves comes from the [Ludusavi manifest](https://github.com/mtkennerly/ludusavi-manifest), downloaded once a week and searched on your PC. For games that aren't from Steam, **Save folder → Choose the folder myself** sets your own save folder by hand.
* Lutris links a game's Documents folder to yours with its own Wine, but cuts that link when it first runs the game with Proton, and the game starts without saves. **Play** links that game's folder back if its saves are in your Documents. If there are files in both places, nothing is changed and the log says where they are.
* Portal 2's Steam saves are not found yet: Steam keeps them in the game's folder, not in its cloud folder.
* A player who has never played a game is listed as **Not set up yet** until they are set up.

## Game fixes

Everything special about one game is in one folder, `Name (Year)`, in [`fixes/`](../fixes/README.md), sorted by first letter: what the app does by itself, saves to inject and scripts to run. Your own go in `~/.config/chimera-launcher/fixes/`, in folders of the same form. Fixes for an [emulator](#emulators) are in `emu/`, by its name.

**A game's page > Fixes** shows them:

* **Inject Save Game** is there for every game: pick a file, an archive or a folder and a player, and it goes in the folder where that game keeps its saves. The saves that are there stay, and a player's are also kept under **Earlier copies**. Some games also have **Recommended save for this game…**. Saves by others are not included, so it shows where to download it once and then takes the file as it is: for Skyrim [shortly before you choose your appearance](https://www.nexusmods.com/skyrim/mods/41998), for Need for Speed: Most Wanted [a finished career](https://www.nexusmods.com/needforspeedmostwanted2005/mods/225).
* **Keep a save here…** puts one of a player's, your own or a folder's saves in the game's fixes folder under a name, to add to any player later.
* **Scripts:** runs a `.sh`, `.py` or `.js` file for the player you pick, and shows what it says. **Add a script…** copies one into the folder. Scripts can do anything you can do, so only add ones you trust.

## Notes on some games

Only games that need something special are listed here. All others use the same defaults, the private LAN included.

### Halo: The Master Chief Collection

* Both copies start with Halo's own **Settings > Network** on **LAN**. Halo itself always starts on Xbox Live and does not save this choice, so the value is changed in each player's temporary copy of the program (`fixes/Halo - The Master Chief Collection (2019)`), never in your install. The menu setting still works.
* To play together, press **X** for the roster, choose the other player under **LAN Players**, then **Join Player**.
* If a game update moves that code, the patch is skipped and the log says so. Choose LAN by hand in every window then.

### Need for Speed: Most Wanted (2005)

* **Player 1:** **LAN Play**, **Create Server**, enter a name, then **Quick Race**, a race type, and **Create Game** when no match is found.
* **Player 2:** **LAN Play**, pick player 1's server, enter another name, then **Quick Race** and the same race type. The race starts by itself after a countdown.
* **Unlock everything** in the game's lobby opens all cars, parts and tracks for everyone. Turn it off for a normal career; progress saved while it was on can keep them.
* The picture fills each part of the screen, side by side too, with [ThirteenAG's widescreen fix](https://github.com/ErjonKurti/NFS-MW-Widescreen). It is downloaded at the first start, so that one needs internet.

### No Man's Sky

Every player needs their own Steam account and copy of the game. See [its own page](../fixes/N/No%20Man's%20Sky%20(2016)/README.md).

### Skyrim Together Reborn

* Skyrim Together loads SKSE and its plugins by itself. The launcher is given `SkyrimSE.exe`, so it does not ask for it.
* It needs GE-Proton11-20 (`GE-Proton11-20-x86_64`) or GE-Proton10-34, and picks one of those by itself (`fixes/S/Skyrim Together Reborn (2022)`). With GE-Proton11-5 it closes seconds after starting. Picking a **Proton** in the lobby or setting `PROTONPATH` overrides the choice.
* Each player gets a Wine prefix only for this game (`prefixes/skyrimtogether-pN`): old Visual C++ files in the shared ones crash SKSE plugins such as RaceMenu.
* **No keyboard needed:** the server starts with player 1, and each player joins it a few seconds after loading a save or starting a new game. A failed or lost connection is retried. This is a small script added to each player's temporary copy of the Skyrim Together UI (`autojoin.js` in the same folder), never to your install.
* All players get the mods enabled in your own game: `Plugins.txt` is copied from the Steam prefix at each start.
* If a Skyrim Together update changes its UI, the log says joining by itself could not be set up. Then press Right Ctrl and connect by hand: player 1 to `127.0.0.1`, the others to `10.77.0.11` (with `--host-network`, all use `127.0.0.1`).

## Troubleshooting

* **Logs:** the GUI writes one log per session to `~/.local/share/chimera-launcher/logs/` and keeps the last 20. The last line says what ended the session: a controller, the menu, or the games by themselves. Controller disconnects are listed too.
* **The pause menu does not open:** hold View and Menu on the *same* controller for half a second. The log lists each press, and says when they were let go too early.
* **A controller stopped working in the middle of a game:** switch it on again, hold View and Menu, and choose [**Reconnect controller**](#during-a-game).
* **Lag or stuck input with Bluetooth controllers:** try USB cables first. A weak Bluetooth link looks just like a slow game.
* **A game closes right after it starts, or does not start:** try the recommended [Proton version](#proton-version).
* **The second controller does nothing in a PS2 game:** close PCSX2 and start the game from Chimera. See [Emulators](#emulators).
* **A game hangs while it starts for the first time:** try `--no-protonfixes`.
* **Players can't find each other:** use the private LAN (the default), not `--host-network`.
