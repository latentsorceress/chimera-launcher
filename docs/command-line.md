# Command line

Games can also be set up and played from a terminal. Saves and game fixes are managed in the GUI. `chimera-launcher` without arguments lists all commands.

```sh
chimera-launcher search borderlands          # find handlers on the hub
chimera-launcher install YztSFvxEtWgjuGwTT   # by hub id (or: install "borderlands 2")
chimera-launcher options "Borderlands 2"     # the handler's options
chimera-launcher pads                        # gamepads, in player order
chimera-launcher play "Borderlands 2" -n 2   # go
chimera-launcher protons                     # the installed Proton versions
chimera-launcher protons 49520               # how they do in a game (its Steam ID), from ProtonDB
chimera-launcher people                      # who has signed in to a Steam of their own here
```

Useful `play` flags:

| Flag | Effect |
|---|---|
| `-n N` | Set the number of players. The default is one per gamepad, minimum 2. |
| `--pad I=/dev/input/eventX` | Assign controllers explicitly. |
| `--keyboard I` | Player I uses keyboard and mouse. |
| `--person I=N` | For games where everyone has their own Steam, such as No Man's Sky: whose player I uses. `chimera-launcher people` lists the numbers; `new` signs in someone new. |
| `--no-shaders` | For the same games: the players' Steams download and prepare no shaders. |
| `--proton NAME` | Use this Proton, by its name in `chimera-launcher protons`. The choice made in the GUI is not used here. |
| `--steam-player I` | Player I plays on your own Steam account through the running Steam client, not Goldberg, so their progress, achievements and online sign-ins (such as Xbox Live in Halo MCC) count. The players' private LAN then also gets internet access, through `pasta`. |
| `-o KEY=VALUE` | Set a handler option. |
| `--game-path PATH` | Use this path when the game isn't found automatically. It is remembered. |
| `--layout rows\|cols` | Choose the tiling for 2 players. |
| `--screens A,A,B` | The screen of each player, e.g. `DP-1,DP-1,HDMI-A-1`. The default is what is set in the GUI. |
| `--split SCREEN=KIND` | How one screen is divided: `auto`, `rows` or `cols`. |
| `--stagger S` | Wait S seconds between starts. The default is the script's pause, but 3 seconds at most: each player is separate here. Use a longer one if a game needs it. |
| `--no-gamescope` | Use plain Wine windows instead of one gamescope window per player. |
| `--host-network` | Use the real network instead of the private LAN. Needed for internet play. |
| `--no-protonfixes` | Skip GE-Proton's per-game fixes, for when one hangs. Borderlands 2's PhysX installer does. |
| `--dry-run` | Prepare the instances and print the sandbox commands without starting anything. |
| `--keep-instances` | Don't delete the per-player game folders afterwards. |

To end a session, close the windows or press Ctrl+C.

`--steam-player` also needs Steam running and logged in, `pasta` (from passt) and `nft` (from nftables).
