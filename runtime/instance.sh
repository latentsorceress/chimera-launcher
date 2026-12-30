#!/usr/bin/env bash
# Runs inside one instance's sandbox: applies the handler's registry edits and
# pre-launch programs in the player's prefix, then starts the game through umu/Proton.
# Usage: instance.sh WORKDIR EXE [ARGS...]
# Env: WINEPREFIX GAMEID STORE PROTONPATH UMU_RUN, optional NL_REG (.reg file) and
#      NL_PRE (file of NUL-separated programs to start first).
set -uo pipefail
cd "$1" || exit 1
shift
if [[ -n ${NL_REG:-} && -s $NL_REG ]]; then
  echo "applying registry edits"
  PROTON_VERB=runinprefix "$UMU_RUN" reg import "$NL_REG" >/dev/null 2>&1 || echo "warning: registry import failed"
fi
if [[ -n ${NL_PRE:-} && -s $NL_PRE ]]; then
  while IFS= read -r -d '' exe; do
    echo "starting pre-launch program: $exe"
    ( cd "$(dirname "$exe")" && PROTON_VERB=runinprefix "$UMU_RUN" "$exe" ) &
  done < "$NL_PRE"
  sleep 3
  # Proton's default (waitforexitandrun) first waits until nothing runs in the prefix any more, so
  # the game would never start while a pre-launch program such as a server is still running.
  export PROTON_VERB=run
fi
# Fast-forward (runtime/speed): only what Proton starts loads it.
if [[ -n ${NL_SPEED_LIBS:-} ]]; then
  export LD_PRELOAD="$NL_SPEED_LIBS${LD_PRELOAD:+:$LD_PRELOAD}"
  unset XDG_CURRENT_DESKTOP XDG_SESSION_DESKTOP   # umu clears LD_PRELOAD if these say gamescope
fi
exec "$UMU_RUN" "$@"
