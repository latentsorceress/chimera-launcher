// Per-player game folders, built the way Nucleus does it (WinDirectoryUtil.LinkDirectory
// and LinkFiles), plus a write guard so nothing ever writes through a link into the
// real install.
'use strict';
const fs = require('fs');
const path = require('path');

const lc = (s) => String(s).toLowerCase();
const norm = (s) => String(s).replace(/\\/g, '/').replace(/\/+$/, '');

function linkOrCopyFile(src, dst, mode) {
  if (mode === 'copy') return fs.copyFileSync(src, dst);
  if (mode === 'hardlink') {
    try { return fs.linkSync(src, dst); } catch (e) { if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e; }
  }
  fs.symlinkSync(src, dst);
}

// opts: { dirExclusions (DirSymlinkExclusions), dirSkip (DirExclusions), fileExclusions,
//         fileCopyInstead, symlinkFolders, mode: 'symlink' | 'hardlink' | 'copy',
//         noLink: folders to leave out, by exact path,
//         keepOwn: dest may exist; its links are made anew and the player's own files stay }
function linkGame(root, dest, opts) {
  root = path.resolve(root);
  // Nucleus: exclusion paths are Path.Combine(root, exclusion).ToLower(); a folder is
  // "special" (must be a real folder) when that string contains the folder's path, and
  // is skipped entirely for DirExclusions entries.
  const special = (opts.dirExclusions || []).map((e) => lc(path.join(root, norm(e))));
  const skips = (opts.dirSkip || []).map((e) => lc(path.join(root, norm(e))));
  const noLink = (opts.noLink || []).map((e) => lc(path.join(root, norm(e))));
  const fileEx = (opts.fileExclusions || []).map(lc);
  const fileCopy = (opts.fileCopyInstead || []).map(lc);
  const mode = opts.mode || 'symlink';
  let files = 0, dirs = 0;
  if (opts.keepOwn) removeLinks(dest);

  (function walk(cur, dst, first) {
    const curL = lc(cur);
    if (!first && skips.some((s) => s.includes(curL))) return;
    if (!first && noLink.includes(curL)) return;
    const isSpecial = special.some((s) => s.includes(curL));
    if (opts.symlinkFolders && mode !== 'copy' && !isSpecial && !first) {
      fs.symlinkSync(cur, dst); dirs++; return;
    }
    fs.mkdirSync(dst, { recursive: true });
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const src = path.join(cur, ent.name), out = path.join(dst, ent.name);
      const isDir = ent.isDirectory() || (ent.isSymbolicLink() && fs.statSync(src).isDirectory());
      if (isDir) { walk(src, out, false); continue; }
      const name = lc(ent.name);
      if (fileEx.some((x) => name.includes(x))) continue;
      if (opts.keepOwn && fs.existsSync(out)) {
        if (!/\.(exe|dll)$/i.test(name)) continue;   // the player's version; programs follow game updates
        fs.unlinkSync(out);
      }
      linkOrCopyFile(src, out, fileCopy.some((x) => name.includes(x)) ? 'copy' : mode);
      files++;
    }
  })(root, dest, true);
  return { files, dirs };
}

function removeLinks(dir) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) fs.unlinkSync(p); else if (e.isDirectory()) removeLinks(p);
  }
}

// Make `p` safe to write: every symlinked folder between `base` and p becomes a real
// folder of links, and a linked file at p (symlink, or hardlink shared with the
// original) is replaced by a private copy with the same content, so read-modify-write
// edits still see the original data. Returns true if p is inside base.
function materialize(base, p) {
  base = path.resolve(base);
  const abs = path.resolve(p);
  if (abs !== base && !abs.startsWith(base + '/')) return false;
  const parts = path.relative(base, abs).split('/').filter(Boolean);
  let cur = base;
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]);
    let st;
    try { st = fs.lstatSync(cur); } catch { return true; }  // rest does not exist yet
    const isLast = i === parts.length - 1;
    if (st.isSymbolicLink()) {
      const target = fs.realpathSync(cur);
      if (fs.statSync(target).isDirectory()) {
        fs.unlinkSync(cur);
        fs.mkdirSync(cur);
        for (const e of fs.readdirSync(target)) fs.symlinkSync(path.join(target, e), path.join(cur, e));
      } else if (isLast) {
        privateCopy(target, cur);
      }
    } else if (isLast && st.isFile() && st.nlink > 1) {
      privateCopy(cur, cur);
    }
  }
  return true;
}
function privateCopy(src, dst) {
  const tmp = dst + '.nl-tmp';
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, dst);
}

function removeTree(p) { fs.rmSync(p, { recursive: true, force: true }); }

module.exports = { linkGame, materialize, removeTree };
