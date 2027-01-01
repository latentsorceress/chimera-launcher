<p align="center"><img src="gui/icon.png" width="160" alt="A lion with goat horns and a snake"></p>
<h1 align="center">Chimera</h1>
<p align="center"><b>A game library for the couch, with split screen for games that never had it.</b><br>For Linux. Works entirely with controllers, on the PC itself or streamed with Sunshine and Moonlight.</p>

Chimera puts the games you have in Steam, Lutris and your own folders in one fullscreen library.

* **Play** any of them the normal way, with your own saves. Emulators from Lutris open in fullscreen, with their own menu of fixes such as controller mappings
* **Play together** in split screen, with the community's [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) scripts
* **Play side by side**, everyone in their own copy with their own saves, in games without LAN play or a script 
* **Everyone on their own Steam account**, in games that need the real Steam such as No Man's Sky: each player has their own sign-in and their own copy of the game
* **Pick the Proton version** for each game, in split screen or alone (SteamTinkerLaunch included), with a recommendation from what people report on [ProtonDB](https://www.protondb.com)
* **Pause everything** with Select + Start (or your controller's variant), for an on-screen keyboard and fast-forward through scenes that can't be skipped
* **Choose the screens**: one for each player, or several players sharing a big one
* **Manage saves**: copy, swap, keep and export them, or inject one you downloaded

## Requirements

* The games themselves, installed through Steam or Lutris, or in a folder of your own
* [umu-launcher](https://github.com/Open-Wine-Components/umu-launcher) and [GE-Proton](https://github.com/GloriousEggroll/proton-ge-custom), by default `GE-Proton11-5-x86_64` in `~/.local/share/Steam/compatibilitytools.d/` (pick another one per game in its lobby, or set `PROTONPATH`)
* bubblewrap, util-linux, iproute2, curl, unzip, sqlite and python3
* For saves in .7z or .rar files: 7zip or unrar
* Chromium (or Firefox), for the interface
* node 18 or newer, unless you use the AppImage

Recommended: **KDE Plasma**, which places the players' windows and is needed to choose screens, **xprop**, which keeps Steam's Big Picture out of the way, and **gamescope**, which gives each player their own window. Games where everyone has their own Steam need gamescope and **pasta** (from passt).

## Install

```sh
git clone https://github.com/latentsorceress/chimera-launcher.git
cd chimera-launcher
runtime/speed/build.sh       # for fast-forward; needs gcc
bin/chimera-launcher gui
```

Or build an AppImage, one file that includes node, with `packaging/appimage/build.sh` (needs gcc, curl, xz and squashfs-tools). It ends up in `dist/`.

**For Moonlight**, run `bin/chimera-launcher sunshine-app` once and restart Sunshine. Chimera is then in Moonlight's list. Do this again if you move the folder or the AppImage.

## Quick start

1. Open a game and choose **Play**, or one of the choices under **Split screen**. **Get a Nucleus script** downloads one if there is one for the game.
2. For split screen, press **A** on each controller to join, then start.
3. Hold **View + Menu** for a moment to pause. The menu can also end the game.

## More

* [Using Chimera](docs/guide.md): controls, screens, saves, game fixes, notes on some games and troubleshooting
* [Command line](docs/command-line.md)
* [Tested games](docs/tested-games.md)
* [How it works](docs/how-it-works.md), what was tested and what is not supported yet
* [Adding fixes for a game](fixes/README.md)

## Support

If you like Chimera, you can [buy me a coffee on Ko-fi](https://ko-fi.com/latentsorceress). Please also support [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) and the script authors, whose work makes playing together possible.

## License

Copyright (C) 2026 latentsorceress. Chimera is free software under the [GNU General Public License, version 3](LICENSE), the license Nucleus Co-op uses too. It comes without any warranty.

What Chimera downloads or starts, such as scripts, Proton, the Goldberg emulator and [ThirteenAG's widescreen fix](https://github.com/ThirteenAG/WidescreenFixesPack), has its own licenses. Saves by others are linked, not included.

`lib/protondb.json.gz` is made from [ProtonDB's reports](https://github.com/bdefore/protondb-data), © ProtonDB and its contributors, and is available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## Credits

**Playing together is the work of [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus) and its community.** The idea, the script ("handler") format and the way games are split into instances are theirs, and the scripts on [hub.splitscreen.me](https://hub.splitscreen.me) belong to their authors. Chimera adds the Linux side of running them. On Windows, use the original.

Chimera is not made, endorsed or supported by the Nucleus Co-op team. **Please don't report problems you have here to them or to the script authors**, unless the same problem happens with Nucleus on Windows.

Which Proton works for a game comes from the reports people write on [ProtonDB](https://www.protondb.com). Chimera is not affiliated with it.

Thanks also to the authors of the Goldberg Steam emulator, Proton, GE-Proton, umu-launcher, gamescope, bubblewrap and Wine, and to [PCGamingWiki](https://www.pcgamingwiki.com) and the [Ludusavi manifest](https://github.com/mtkennerly/ludusavi-manifest) for where games keep their saves.

This repository contains no games, handlers or emulator files. Game names and trademarks belong to their owners, who are not affiliated with this project.
