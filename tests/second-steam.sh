#!/usr/bin/env bash
# A test, not part of the app yet: does a second, real Steam client work beside the user's own, and does
# No Man's Sky stay open on it? If so, a player can play on it (a second --steam-player).
#
#   tests/second-steam.sh                          open player 2's Steam, in its own window
#   tests/second-steam.sh --pad /dev/input/eventX  with this controller, and no other
#   tests/second-steam.sh --pads                   list the controllers
#   tests/second-steam.sh --check                  only test the sandbox: starts no Steam and no game
#
# Player 2's Steam has its own home folder, which stays: signing in is needed once. Your own is not visible
# to it. The game is your install, not a copy: it is only read, and what player 2's side writes to it goes
# in their folder. Everything is in ~/.local/share/chimera-launcher/steam-homes/2; delete that to undo it all.
# Env: APPID (another game), WIDTH and HEIGHT (of the window), CHIMERA_DATA, STEAM_ROOT.
set -euo pipefail

APP=$(dirname "$(dirname "$(realpath "$0")")")
APPID=${APPID:-275850}
WIDTH=${WIDTH:-1280} HEIGHT=${HEIGHT:-720}
STEAM_ROOT=$(realpath "${STEAM_ROOT:-$HOME/.local/share/Steam}")
TOP=${CHIMERA_DATA:-$HOME/.local/share/chimera-launcher}/steam-homes/2
DNS=169.254.1.53   # pasta answers here with the PC's own DNS (as in lib/session.js)
die() { echo "$*" >&2; exit 1; }

# Prints "event js hidraw..." of each controller, or of one, and its name after a tab.
pads() {
  node -e '
    for (const p of require(process.argv[1] + "/lib/desktop").listPads(() => {}, { virtual: "all" }))
      if (!process.argv[2] || p.ev === process.argv[2]) console.log([p.ev, p.js || "-", ...p.hidraw].join(" ") + "\t" + p.name);
  ' "$APP" "${1:-}"
}

PAD= CHECK=0
while (($#)); do
  case $1 in
    --pad) PAD=${2:?--pad needs a device, see --pads}; shift ;;
    --pads) pads; exit ;;
    --check) CHECK=1 ;;
    -h|--help) sed -n '2,/^set /{/^set /d;s/^# \{0,1\}//;p}' "$0"; exit ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
  shift
done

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

# Player 2's side. What they change in the game belongs to one version of it: after an update they start clean.
P2=$TOP/home P2APPS=$TOP/home/.local/share/Steam/steamapps
OVER=$TOP/game-$APPID/$BUILD
mkdir -p "$P2APPS/common/$DIR" "$OVER"/{changes,work}
exec 9>"$TOP/lock"; flock -n 9 || die "player 2's Steam is open already"
if [[ $(cat "$TOP/game-$APPID/build" 2>/dev/null) != "$BUILD" ]]; then   # so that their Steam finds it installed
  cp "$MANIFEST" "$P2APPS/"; echo "$BUILD" > "$TOP/game-$APPID/build"
fi
printf 'nameserver %s\n' "$DNS" > "$TOP/resolv.conf"

a=(--dev-bind / / --unshare-user --uid "$(id -u)" --gid "$(id -g)" --unshare-pid --proc /proc --unshare-ipc --die-with-parent)
# Steam finds a copy of itself through these, so player 2 has their own. The network is separate too (pasta).
a+=(--tmpfs /tmp --perms 1777 --dir /tmp/.X11-unix --perms 1777 --tmpfs /dev/shm)
a+=(--perms 0700 --tmpfs "$XDG_RUNTIME_DIR" --unsetenv DISPLAY --unsetenv DBUS_SESSION_BUS_ADDRESS)
for s in "$WAYLAND_DISPLAY" pipewire-0 pulse/native; do
  [[ $s != /* ]] || die "WAYLAND_DISPLAY is a path, which this test does not handle"
  [[ -S $XDG_RUNTIME_DIR/$s ]] && a+=(--bind "$XDG_RUNTIME_DIR/$s" "$XDG_RUNTIME_DIR/$s")
done
a+=(--ro-bind "$TOP/resolv.conf" "$(realpath /etc/resolv.conf)")
# Only their controller. Without uinput their Steam makes no virtual one, which your game would see.
a+=(--tmpfs /dev/input); [[ -e /dev/uinput ]] && a+=(--ro-bind /dev/null /dev/uinput)
mine=()
if [[ -n $PAD ]]; then
  found=$(pads "$PAD"); [[ -n $found ]] || die "$PAD is not a controller (see --pads)"
  read -ra mine <<< "${found%%$'\t'*}"
  for d in "${mine[@]}"; do [[ $d == - ]] || a+=(--dev-bind "$d" "$d"); done
fi
for h in /dev/hidraw*; do [[ -e $h && " ${mine[*]} " != *" $h "* ]] && a+=(--ro-bind /dev/null "$h"); done
# Your library first, in case it is in your home or theirs would be; then their home, and the game in it.
a+=(--ro-bind "$LIB" "$LIB" --bind "$P2" "$HOME")
a+=(--overlay-src "$GAME" --overlay "$OVER/changes" "$OVER/work" "$HOME/.local/share/Steam/steamapps/common/$DIR")
a+=(--chdir "$HOME" --setenv PROTON_LOG 1)   # writes steam-<appid>.log in their home

net=(pasta --foreground --quiet --config-net -4 --no-pidns --dns-forward "$DNS" -t none -u none -T none -U none --)

# pasta's output has to be a pipe, hence the "| cat": it swaps a file for /dev/null.
if ((CHECK)); then
  # shellcheck disable=SC2016
  "${net[@]}" bwrap "${a[@]}" -- bash -c '
    game=$HOME/.local/share/Steam/steamapps/common/$1 real=$2 ok=0
    t() { if eval "$2" >/dev/null 2>&1; then echo "ok      $1"; else echo "FAILED  $1"; ok=1; fi; }
    t "their own home folder"          "[[ ! -e \$HOME/.config/chimera-launcher && -w \$HOME ]]"
    t "the game is there"              "[[ -n \$(ls -A \"\$game\") ]]"
    t "the game can be written to"     "echo x > \"\$game/.chimera-test\""
    t "your install does not change"   "[[ ! -e \$real/.chimera-test ]]"
    rm -f "$game/.chimera-test"
    t "your install is read-only"      "! touch \"\$real/.chimera-test\""
    t "a sandbox in it (for Proton)"   "bwrap --ro-bind / / --unshare-pid --proc /proc --dev /dev true"
    t "graphics"                       "ls /dev/dri/renderD*"
    t "the desktop (Wayland)"          "[[ -S \$XDG_RUNTIME_DIR/\$WAYLAND_DISPLAY ]]"
    t "sound"                          "[[ -S \$XDG_RUNTIME_DIR/pulse/native ]]"
    t "names on the internet"          "getent ahostsv4 store.steampowered.com"
    t "the internet"                   "curl -sfm 15 -o /dev/null https://store.steampowered.com/"
    echo "        controllers: $(ls /dev/input | tr "\n" " ")"
    exit $ok' check "$DIR" "$GAME" 2>&1 | cat
  exit
fi

LOG=$TOP/steam.log
cat <<T
Player 2's Steam opens in its own window. The first time it downloads itself.
  1. Player 2 signs in with their own account, which needs its own copy of the game.
  2. Start the game there. It is installed already; Steam may first get Proton and its runtime.
     If Steam wants to download the whole game (about 30 GB), stop it: then it did not accept the install.
  3. See if it stays open, then start it in your own Steam as well.
To end: Power > Exit in that Steam, or Ctrl+C here.
Logs: $LOG
      $P2/steam-$APPID.log
T
"${net[@]}" bwrap "${a[@]}" -- dbus-run-session -- \
  gamescope -W "$WIDTH" -H "$HEIGHT" -w "$WIDTH" -h "$HEIGHT" -e -- steam -gamepadui 2>&1 | cat > "$LOG" || { r=$?; echo "ended with code $r; the last lines of the log:" >&2; tail -n 15 "$LOG" >&2; exit "$r"; }
