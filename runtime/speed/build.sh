#!/usr/bin/env bash
# Builds the fast-forward libraries next to this file. Needs gcc; no 32-bit packages.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
flags=(-O2 -Wall -Wextra -fPIC -shared -ffreestanding -fno-stack-protector -nostdlib -s -Wl,-Bsymbolic-functions)   # its own functions, not the system's, when loaded late
gcc "${flags[@]}" -o speed64.so speed.c
gcc -m32 "${flags[@]}" -o speed32.so speed.c
