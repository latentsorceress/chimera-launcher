#!/usr/bin/env bash
# Runs inside a private user + network namespace (started by chimera-launcher with
# `unshare --user --map-root-user --net --mount`, or under pasta when the LAN needs the
# internet), where it is root and owns the network. It creates a bridge and starts one
# bubblewrap sandbox per instance, each in its own network namespace wired to the bridge,
# then waits for them.
#
# Plan directory ($1), written by chimera-launcher:
#   config          shell vars: N STAGGER GAMESCOPE HOSTNET SUBNET HOST_UID HOST_GID RUNTIME DRY
#                   INTERNET (1: the LAN reaches the internet through pasta's interface, NATed)
#                   DNS (with INTERNET: the address pasta forwards DNS queries from)
#   inst.I/env      NUL-separated NAME=VALUE pairs for the instance
#   inst.I/argv     NUL-separated command run in the sandbox (after the gamescope wrapper)
#   inst.I/ro       NUL-separated paths bound read-only (the original game install)
#   inst.I/pad      shell vars PAD_EV PAD_JS PAD_HIDRAW=(...)
#   inst.I/size     "WIDTH HEIGHT"
#   inst.I/steam    present for a player on the real Steam client: no PID namespace, so the
#                   Steam client and KWin see the game's real process IDs
# It writes gs.I (pid of the instance's window process) for window placement.
set -euo pipefail
RUN=$1
source "$RUN/config"

if [[ $HOSTNET != 1 ]]; then
  ip link set lo up
  ip link add br0 type bridge
  ip addr add "$SUBNET.1/24" dev br0
  ip link set br0 up
fi

INTERNET=${INTERNET:-0}
RESOLV=
if [[ $HOSTNET != 1 && $INTERNET == 1 ]]; then
  # pasta gave this namespace an interface with a default route to the internet: route and
  # masquerade the players' LAN through it. DNS: the host's resolver is a loopback address
  # (systemd-resolved), so the players ask pasta's DNS forwarder instead.
  echo 1 > /proc/sys/net/ipv4/ip_forward
  nft -f - <<NFT
table ip nucleus {
  chain post { type nat hook postrouting priority srcnat; ip saddr $SUBNET.0/24 oifname != "br0" masquerade; }
}
NFT
  RESOLV=$RUN/resolv.conf
  printf 'nameserver %s\n' "$DNS" > "$RESOLV"
fi

pids=()
trap 'kill "${pids[@]}" 2>/dev/null; exit 0' TERM INT

start_instance() {
  local i=$1 d=$RUN/inst.$1
  local PAD_EV= PAD_JS= PAD_HIDRAW=()
  source "$d/pad"
  local W H; read -r W H < "$d/size"

  local steam=0; [[ -e $d/steam ]] && steam=1
  local a=(--dev-bind / / --unshare-user --uid "$HOST_UID" --gid "$HOST_GID" --die-with-parent --tmpfs /dev/input)
  ((steam)) || a+=(--unshare-pid --proc /proc)
  [[ -n $RESOLV ]] && a+=(--ro-bind "$RESOLV" "$(realpath /etc/resolv.conf)")
  [[ $HOSTNET == 1 ]] || a+=(--unshare-net)
  # Only this player's controller is visible: its evdev node, joystick node and hidraw.
  [[ -n $PAD_EV ]] && a+=(--dev-bind "$PAD_EV" "$PAD_EV")
  [[ -n $PAD_JS ]] && a+=(--dev-bind "$PAD_JS" "$PAD_JS")
  local h; for h in /dev/hidraw*; do
    [[ -e $h ]] || continue
    [[ " ${PAD_HIDRAW[*]} " == *" $h "* ]] && continue
    a+=(--ro-bind /dev/null "$h")
  done
  local p; while IFS= read -r -d '' p; do a+=(--ro-bind "$p" "$p"); done < "$d/ro"
  local kv; while IFS= read -r -d '' kv; do a+=(--setenv "${kv%%=*}" "${kv#*=}"); done < "$d/env"

  local cmd=()
  if [[ $GAMESCOPE == 1 ]]; then
    # Xwayland in gamescope wants a /tmp/.X11-unix owned by us or root; the host's belongs to
    # real root, which is unmapped here. X display numbers cannot clash: abstract sockets
    # are per network namespace.
    a+=(--tmpfs /tmp/.X11-unix --unsetenv DISPLAY)
    cmd+=(gamescope -W "$W" -H "$H" -w "$W" -h "$H" -S fit --)
  fi
  local arg; while IFS= read -r -d '' arg; do cmd+=("$arg"); done < "$d/argv"

  if [[ $DRY == 1 ]]; then
    echo "# instance $i (ip $SUBNET.$((10 + i)))"; printf '%q ' bwrap "${a[@]}" -- "${cmd[@]}"; echo; echo
    BWRAP_PID=; return
  fi

  local fifo=$RUN/block.$i info=$RUN/info.$i w
  mkfifo "$fifo"
  bwrap "${a[@]}" --info-fd 3 --block-fd 4 -- "${cmd[@]}" 3>"$info" 4<"$fifo" \
    > >(sed -u "/cannot be preloaded (wrong ELF class/d; s/^/[p$i] /") 2>&1 &
  BWRAP_PID=$!
  exec {w}>"$fifo"
  local t=0; until grep -q child-pid "$info" 2>/dev/null; do sleep 0.05; ((++t < 200)) || { echo "sandbox $i did not start" >&2; return 1; }; done
  local pid; pid=$(grep -o '"child-pid": *[0-9]*' "$info" | grep -o '[0-9]*$')

  if [[ $HOSTNET != 1 ]]; then
    # A default route is needed: Windows games broadcast to 255.255.255.255, which
    # fails with ENETUNREACH without one.
    ip link add "vh$i" type veth peer name eth0 netns "$pid"
    ip link set "vh$i" master br0 up
    nsenter -t "$pid" -n sh -c "ip link set lo up && ip addr add $SUBNET.$((10 + i))/24 brd + dev eth0 \
      && ip link set eth0 up && ip route add default via $SUBNET.1"
    # Let the game ping, which a new network does not allow at first. Need for Speed: Most Wanted pings the
    # host before it joins a race, and crashes when it cannot. 0 is the user's own group in here.
    nsenter -t "$pid" -n sh -c 'echo "0 0" > /proc/sys/net/ipv4/ping_group_range' 2>/dev/null || echo "player $i: pings are not allowed" >&2
  fi
  echo go >&"$w"; exec {w}>&-

  # With a PID namespace, bwrap's init is $pid and its first child is gamescope (or the game);
  # without one, $pid is gamescope itself. The compositor sees that pid.
  t=0; local gs=
  if ((steam)); then gs=$pid
  else until gs=$(pgrep -P "$pid" | head -1) && [[ -n $gs ]]; do sleep 0.1; ((++t < 100)) || break; done
  fi
  # Written whole (via rename), so chimera-launcher never reads it half-written.
  echo "${gs:-0}" > "$RUN/gs.$i.tmp" && mv "$RUN/gs.$i.tmp" "$RUN/gs.$i"
}

# Each gamescope takes an X display number with a lock file in /tmp and leaves the file behind when
# it is killed. It only tries 0 to 32, so after 33 of them no game would start. The process ID in the
# file is from inside the sandbox, so look for an X server with that number instead.
free_displays() {
  local f n
  for f in /tmp/.X*-lock; do
    n=${f#/tmp/.X}; n=${n%-lock}
    [[ $n =~ ^[0-9]+$ && -f $f && -O $f && ! -e /tmp/.X11-unix/X$n ]] || continue
    [[ -n $(find "$f" -mmin +1 2>/dev/null) ]] || continue   # its X server may still be starting
    pgrep -f -- "(^|[ /])X[^ ]* (.* )?:$n( |\$)" >/dev/null || rm -f "$f"
  done
}
((DRY == 1)) || free_displays

for ((i = 1; i <= N; i++)); do
  start_instance "$i"
  [[ -n ${BWRAP_PID:-} ]] && pids+=("$BWRAP_PID")
  ((i < N && DRY != 1)) && sleep "$STAGGER"
done
((DRY == 1)) && exit 0
wait "${pids[@]}" 2>/dev/null || true
