#!/usr/bin/env bash
# Builds dist/chimera-launcher-x86_64.AppImage and dist/chimera-saves-x86_64.AppImage from the working
# tree. They hold the same program; the second one opens the save manager.
# Needs gcc, curl, tar with xz, sha256sum and mksquashfs (squashfs-tools).
# Downloads are pinned by checksum and kept in ~/.cache/chimera-launcher-build.
set -euo pipefail

NODE_VERSION=22.24.0
NODE_SHA256=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2
RUNTIME_VERSION=20251108
RUNTIME_SHA256=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d

here=$(dirname "$(readlink -f "$0")")
root=$(readlink -f "$here/../..")
cache=${XDG_CACHE_HOME:-$HOME/.cache}/chimera-launcher-build
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$cache" "$root/dist"

fetch() {  # URL FILE SHA256
  [[ -f $2 ]] || { curl -fL --retry 3 -o "$2.part" "$1"; mv "$2.part" "$2"; }
  echo "$3  $2" | sha256sum -c --quiet || { echo "wrong checksum: $2 (delete it to download it again)" >&2; exit 1; }
}
node=node-v$NODE_VERSION-linux-x64
fetch "https://nodejs.org/dist/v$NODE_VERSION/$node.tar.xz" "$cache/$node.tar.xz" "$NODE_SHA256"
fetch "https://github.com/AppImage/type2-runtime/releases/download/$RUNTIME_VERSION/runtime-x86_64" "$cache/runtime-$RUNTIME_VERSION" "$RUNTIME_SHA256"

app=$work/AppDir
share=$app/usr/share/chimera-launcher
mkdir -p "$app/usr/bin" "$share" "$app/usr/share/doc/node"
tar -xJf "$cache/$node.tar.xz" -C "$work" "$node/bin/node" "$node/LICENSE"
install -m755 "$work/$node/bin/node" "$app/usr/bin/node"
install -m644 "$work/$node/LICENSE" "$app/usr/share/doc/node/LICENSE"
"$root/runtime/speed/build.sh"
cp -r "$root"/{bin,lib,gui,runtime,fixes,docs,README.md,LICENSE} "$share/"
install -m755 "$here/AppRun" "$app/AppRun"
install -m644 "$root/gui/icon.png" "$app/chimera-launcher.png"
ln -s chimera-launcher.png "$app/.DirIcon"
# AppImageLauncher takes the menu icon from here, not from the copy above.
install -Dm644 "$root/gui/icon.png" "$app/usr/share/icons/hicolor/512x512/apps/chimera-launcher.png"
version=$(git -C "$root" describe --tags --always --dirty 2>/dev/null || echo unknown)
{ cat "$here/chimera-launcher.desktop"; echo "X-AppImage-Version=$version"; } > "$app/chimera-launcher.desktop"

pack() {  # NAME
  local out=$root/dist/$1-x86_64.AppImage
  mksquashfs "$app" "$work/$1" -root-owned -noappend -comp zstd -Xcompression-level 19 -quiet -no-progress
  cat "$cache/runtime-$RUNTIME_VERSION" "$work/$1" > "$out.part"
  chmod 755 "$out.part"
  mv "$out.part" "$out"   # by rename, so a running copy is not corrupted
  echo "built $out ($(du -h "$out" | cut -f1), version $version)"
}
pack chimera-launcher

# The save manager: other name, and `saves` instead of `gui` when started without arguments.
rm "$app/chimera-launcher.desktop"
{ cat "$here/chimera-saves.desktop"; echo "X-AppImage-Version=$version"; } > "$app/chimera-saves.desktop"
sed -i 's/set -- gui$/set -- saves/' "$app/AppRun"
grep -q 'set -- saves$' "$app/AppRun"
pack chimera-saves
