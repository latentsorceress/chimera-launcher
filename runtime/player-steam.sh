#!/usr/bin/env bash
# A player's own, real Steam client beside the user's, in a sandbox, for games that do not start without Steam.
# lib/player-steam.js starts one per player for side by side. They belong to people, not to player numbers: who
# is player 2 differs from evening to evening. Each has a number, which is the name of their folder.
#
#   runtime/player-steam.sh                          open the first person's Steam, to sign in and test the game
#   runtime/player-steam.sh --person 2               open that person's Steam instead
#   runtime/player-steam.sh --play                   for lib/player-steam.js: closes Steam when the game ends
#   runtime/player-steam.sh --pad /dev/input/eventX  with this controller, and no other
#   runtime/player-steam.sh --pads                   list the controllers
#   runtime/player-steam.sh --check                  only test the sandbox: starts no Steam and no game
#
# Each person's Steam has its own home folder, which stays: signing in is needed once. Of the rest of the PC it
# sees only the system's programs and settings (read-only), the graphics card, the desktop, sound and the
# network. The game is your install, not a copy: it is only read, and what a player's side writes to it goes
# in their folder. Everything is in ~/.local/share/chimera-launcher/steam-homes/<number>; delete that to undo it.
# Env: APPID (another game), SHADERS=0 (none are downloaded), PROTON_TOOL and PROTON_DIR (see below), WIDTH and HEIGHT (of the window), CHIMERA_DATA, STEAM_ROOT.
set -euo pipefail

APP=$(dirname "$(dirname "$(realpath "$0")")")
APPID=${APPID:-275850}
WIDTH=${WIDTH:-1280} HEIGHT=${HEIGHT:-720}
STEAM_ROOT=$(realpath "${STEAM_ROOT:-$HOME/.local/share/Steam}")
PERSON=1
DNS=169.254.1.53   # pasta answers here with the PC's own DNS (as in lib/session.js)
die() { echo "$*" >&2; exit 1; }

# Prints "event js hidraw..." of each controller, or of one, and its name after a tab.
pads() {
  node -e '
    for (const p of require(process.argv[1] + "/lib/desktop").listPads(() => {}, { virtual: "all" }))
      if (!process.argv[2] || p.ev === process.argv[2]) console.log([p.ev, p.js || "-", ...p.hidraw].join(" ") + "\t" + p.name);
  ' "$APP" "${1:-}"
}

PAD= CHECK=0 PLAY=0
while (($#)); do
  case $1 in
    --pad) PAD=${2:?--pad needs a device, see --pads}; shift ;;
    --pads) pads; exit ;;
    --person) PERSON=${2:?--person needs a number}; shift ;;
    --check) CHECK=1 ;;
    --play) PLAY=1 ;;
    -h|--help) sed -n '2,/^set /{/^set /d;s/^# \{0,1\}//;p}' "$0"; exit ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
  shift
done
[[ $PERSON =~ ^[1-9][0-9]{0,3}$ ]] || die "not a person's number: $PERSON"
TOP=${CHIMERA_DATA:-$HOME/.local/share/chimera-launcher}/steam-homes/$PERSON

for c in bwrap pasta gamescope steam node flock dbus-run-session; do command -v "$c" >/dev/null || die "$c is needed"; done
[[ -n ${WAYLAND_DISPLAY:-} && -n ${XDG_RUNTIME_DIR:-} ]] || die "run this in a terminal on the desktop (Wayland)"

# The game in the user's own Steam libraries.
LIB=
while IFS= read -r l; do [[ -f $l/steamapps/appmanifest_$APPID.acf ]] && { LIB=$(realpath "$l"); break; }; done \
  < <(sed -n 's/^[[:space:]]*"path"[[:space:]]*"\(.*\)"$/\1/p' "$STEAM_ROOT/steamapps/libraryfolders.vdf")
[[ -n $LIB ]] || die "app $APPID is not installed in your Steam"
MANIFEST=$LIB/steamapps/appmanifest_$APPID.acf
field() { sed -n "s/^[[:space:]]*\"$1\"[[:space:]]*\"\(.*\)\"$/\1/p" "$MANIFEST" | head -1; }
DIR=$(field installdir) BUILD=$(field buildid)
GAME=$LIB/steamapps/common/$DIR
[[ -d $GAME ]] || die "$GAME is not there"
[[ $(field StateFlags) == 4 ]] || die "your Steam is not done installing or updating the game: let it finish first"

# The player's side. What they change in the game belongs to one version of it: after an update they start clean.
PHOME=$TOP/home APPS=$TOP/home/.local/share/Steam/steamapps
OVER=$TOP/game-$APPID/$BUILD
mkdir -p "$APPS/common/$DIR" "$OVER"/{changes,work}
exec 9>"$TOP/lock"; flock -n 9 || die "this person's Steam is open already"
if [[ $(cat "$TOP/game-$APPID/build" 2>/dev/null) != "$BUILD" ]]; then   # so that their Steam finds it installed
  cp "$MANIFEST" "$APPS/"; echo "$BUILD" > "$TOP/game-$APPID/build"
fi
printf 'nameserver %s\n' "$DNS" > "$TOP/resolv.conf"

# The sandbox starts empty: only what is listed here is in it. The system, read-only:
a=(--unshare-user --uid "$(id -u)" --gid "$(id -g)" --unshare-pid --unshare-ipc --unshare-uts --die-with-parent)
a+=(--ro-bind /usr /usr --ro-bind /etc /etc --ro-bind /sys /sys --proc /proc --tmpfs /tmp --tmpfs /var --dir /var/tmp --tmpfs /run)
for d in /bin /sbin /lib /lib64; do
  if [[ -L $d ]]; then a+=(--symlink "$(readlink "$d")" "$d"); elif [[ -d $d ]]; then a+=(--ro-bind "$d" "$d"); fi
done
a+=(--ro-bind-try /run/udev /run/udev --ro-bind-try /var/cache/fontconfig /var/cache/fontconfig)
a+=(--ro-bind "$TOP/resolv.conf" "$(realpath /etc/resolv.conf)" --perms 1777 --dir /tmp/.X11-unix)
# Devices: the graphics card, and only their controller. Without uinput their Steam makes no virtual one,
# which your game would see.
a+=(--dev /dev)
for d in /dev/dri /dev/nvidia* /dev/kfd /dev/ntsync; do [[ -e $d ]] && a+=(--dev-bind "$d" "$d"); done
a+=(--dir /dev/input)
if [[ -n $PAD ]]; then
  found=$(pads "$PAD"); [[ -n $found ]] || die "$PAD is not a controller (see --pads)"
  read -ra mine <<< "${found%%$'\t'*}"
  for d in "${mine[@]}"; do [[ $d == - ]] || a+=(--dev-bind "$d" "$d"); done
fi
# The desktop and sound.
a+=(--perms 0700 --dir "$XDG_RUNTIME_DIR")
[[ $WAYLAND_DISPLAY != /* ]] || die "WAYLAND_DISPLAY is a path, which this does not handle"
for s in "$WAYLAND_DISPLAY" pipewire-0 pulse/native; do
  if [[ -S $XDG_RUNTIME_DIR/$s ]]; then a+=(--bind "$XDG_RUNTIME_DIR/$s" "$XDG_RUNTIME_DIR/$s"); fi
done
# Their home, under the name of yours, and the game in it.
a+=(--bind "$PHOME" "$HOME" --chdir "$HOME")
a+=(--overlay-src "$GAME" --overlay "$OVER/changes" "$OVER/work" "$HOME/.local/share/Steam/steamapps/common/$DIR")
# The Proton the player picked for this game (PROTON_TOOL, empty: Steam's own choice), set just before the game
# starts, with one of yours from compatibilitytools.d if it is not Valve's (PROTON_DIR). A Steam that is new here
# has no settings yet until somebody has signed in, so this happens inside.
if [[ -n ${PROTON_TOOL+x} ]]; then
  a+=(--ro-bind "$(realpath "${NODE:-$(command -v node)}")" /run/chimera/node --ro-bind "$APP/lib/steam-config.js" /run/chimera/steam-config.js)
  if [[ -n ${PROTON_DIR:-} ]]; then a+=(--ro-bind "$PROTON_DIR" "$HOME/.local/share/Steam/compatibilitytools.d/$(basename "$PROTON_DIR")"); fi
fi
# SHADERS=0: Steam neither downloads nor prepares shaders.
NOSHADERS=; [[ ${SHADERS:-1} != 0 ]] || NOSHADERS=-noshaders
# Your environment can hold keys and tokens, so only these. PROTON_LOG writes steam-<appid>.log in
# their home; it slows the game down, so only while testing.
a+=(--clearenv --setenv PATH /usr/local/bin:/usr/bin:/usr/sbin)
((PLAY)) || a+=(--setenv PROTON_LOG 1)
for v in HOME USER LOGNAME SHELL LANG XDG_RUNTIME_DIR XDG_SESSION_TYPE WAYLAND_DISPLAY DRI_PRIME __NV_PRIME_RENDER_OFFLOAD __GLX_VENDOR_LIBRARY_NAME; do
  if [[ -n ${!v:-} ]]; then a+=(--setenv "$v" "${!v}"); fi
done

# --no-map-gw: by default pasta lets it reach the programs that listen on this PC only (127.0.0.1).
# An address of their own: Steam takes two clients on one account with the same local address for one, and signs
# the first out ("Session Replaced"). That is the user's own Steam, when they play here on their own account.
net=(pasta --foreground --quiet --config-net -4 -a "10.83.$((PERSON / 250)).$((PERSON % 250 + 2))" -n 16 -g 10.83.255.254 --no-pidns --no-map-gw --dns-forward "$DNS" -t none -u none -T none -U none --)

# pasta's output has to be a pipe, hence the "| cat": it swaps a file for /dev/null.
if ((CHECK)); then
  # shellcheck disable=SC2016
  "${net[@]}" bwrap "${a[@]}" -- bash -c '
    game=$HOME/.local/share/Steam/steamapps/common/$1 real=$2 ok=0
    t() { if eval "$2" >/dev/null 2>&1; then echo "ok      $1"; else echo "FAILED  $1"; ok=1; fi; }
    t "their own home folder"          "[[ ! -e \$HOME/.config/chimera-launcher && -w \$HOME ]]"
    t "your install is not visible"    "[[ ! -e \$real ]]"
    t "nor are other folders"          "! ls -d /mnt /media /opt /srv /root /boot /run/media"
    t "nor other home folders"           "[[ \$(ls -A /home) == \"\${HOME##*/}\" ]]"
    t "the system is read-only"        "! touch /usr/.chimera-test && ! touch /etc/.chimera-test"
    t "no other programs are visible"  "[[ \$(ls -d /proc/[0-9]* | wc -l) -lt 10 ]]"
    t "the game is there"              "[[ -n \$(ls -A \"\$game\") ]]"
    t "the game can be written to"     "echo x > \"\$game/.chimera-test\""
    rm -f "$game/.chimera-test"
    t "a sandbox in it (for Proton)"   "bwrap --ro-bind / / --unshare-pid --proc /proc --dev /dev true"
    t "graphics"                       "ls /dev/dri/renderD*"
    t "gamescope starts"               "timeout 20 gamescope --backend headless -- touch /tmp/ran; [[ -e /tmp/ran ]]"
    t "the desktop (Wayland)"          "[[ -S \$XDG_RUNTIME_DIR/\$WAYLAND_DISPLAY ]]"
    t "sound"                          "[[ -S \$XDG_RUNTIME_DIR/pulse/native ]]"
    t "names on the internet"          "getent ahostsv4 store.steampowered.com"
    t "the internet"                   "curl -sfm 15 -o /dev/null https://store.steampowered.com/"
    echo "        controllers: $(ls /dev/input | tr "\n" " ")"
    echo "        in /: $(ls / | tr "\n" " ")"
    exit $ok' check "$DIR" "$GAME" 2>&1 | cat || r=1
  [[ ! -e $GAME/.chimera-test ]] || die "FAILED  your install was changed"
  exit "${r:-0}"
fi

LOG=$TOP/steam.log
rm -f "$PHOME/.chimera-stop"
((PLAY)) || cat <<T
This Steam (number $PERSON) opens in its own window.
PLEASE WAIT the first time: Steam downloads and updates itself in a folder of its own, not in yours. That
can take several minutes, and its window can stay black or close and open again. Leave it until it asks to sign in.
  1. Someone signs in with their own account, which needs its own copy of the game: scan the QR code with
     the Steam app on their phone. Steam then closes and opens again, as Big Picture.
  2. The game then starts by itself in that window, as a test. Steam may first get Proton and its runtime: wait.
     Preparing shaders can be skipped. If Steam wants to download the whole game (about 30 GB), stop it.
  3. See if it gets to the main menu and stays open.
After that, they can be picked for any player when the game starts side by side.
To end: Power > Exit in that Steam, or Ctrl+C here.
Logs: $LOG
      $PHOME/steam-$APPID.log
T
# Stopped from outside (by the app, or Ctrl+C): that is fine once the player is signed in.
stopped() {
  trap '' TERM INT
  if grep -qE '"[0-9]{17}"' "$PHOME/.local/share/Steam/config/loginusers.vdf" 2>/dev/null; then
    echo "Closed. They are signed in, so next time this Steam opens without asking."; exit 0
  fi
  echo "Closed before anyone signed in. Nothing is wrong: run it again to sign in."; exit "$PLAY"   # not a failure here
}
trap stopped TERM INT
# Steam has no setting for how to sign in. Its normal window has the QR code beside the password, so that one
# opens until an account is there, and is closed once it is.
# shellcheck disable=SC2016
INNER='
  users=$HOME/.local/share/Steam/config/loginusers.vdf
  scope=(gamescope -W "$1" -H "$2" -w "$1" -h "$2")
  signed_in() { grep -qE "\"[0-9]{17}\"" "$users" 2>/dev/null; }
  stop() { [[ -e $HOME/.chimera-stop ]]; }   # the app asks Steam to close with this file
  if ! signed_in; then
    ( until signed_in || stop; do sleep 1; done; stop || sleep 10; steam -shutdown ) & w=$!
    "${scope[@]}" -- steam $5
    kill "$w" 2>/dev/null
    stop && exit 0
    signed_in || { echo "nobody signed in"; exit 3; }
  fi
  config=$HOME/.local/share/Steam/config/config.vdf
  if [[ -e /run/chimera/node && -f $config ]]; then
    /run/chimera/node /run/chimera/steam-config.js "$config" "$3" "$HOME/.chimera-proton-$3" "$6" || echo "the Proton was not set"
  fi
  if [[ $4 == 1 ]]; then   # playing: Steam closes when the game has ended, or when the app asks for it
    (
      runs() { pgrep -f "SteamLaunch AppId=$1 -- " >/dev/null; }
      until runs "$3" || stop; do sleep 1; done
      until stop; do runs "$3" || { sleep 4; runs "$3" || break; }; sleep 1; done   # it may start itself again
      steam -shutdown
    ) &
  fi
  "${scope[@]}" -e -- steam $5 -gamepadui -applaunch "$3"; r=$?
  # In a sandbox gamescope can crash (134 or 139) when it closes, after everything is done.
  ((r == 139 || r == 134)) && r=0
  exit "$r"'
"${net[@]}" bwrap "${a[@]}" -- dbus-run-session -- bash -c "$INNER" steam "$WIDTH" "$HEIGHT" "$APPID" "$PLAY" "$NOSHADERS" "${PROTON_TOOL:-}" 2>&1 | cat > "$LOG" || { r=$?; ((r != 3 || PLAY)) || stopped; echo "ended with code $r; the last lines of the log:" >&2; tail -n 15 "$LOG" >&2; exit "$r"; }
((PLAY)) || stopped
