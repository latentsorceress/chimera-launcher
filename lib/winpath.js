// Windows <-> Linux path translation for handler scripts.
//
// Handlers build paths the Windows way ("folder" + "\\sub\\file.ini") and some write
// those paths into game config files, so they are given Wine-visible Windows paths:
// Z:\home\... for anything on the Linux filesystem, C:\... for the player's prefix.
// Every file operation translates back and resolves each component case-insensitively,
// as NTFS would.
'use strict';
const fs = require('fs');
const path = require('path');

// Linux absolute path -> Windows path as Wine sees it.
function toWin(linuxPath) {
  if (!linuxPath) return linuxPath;
  return 'Z:' + path.resolve(linuxPath).replace(/\//g, '\\');
}

// Windows (or already-Linux) path -> Linux path, without touching the disk.
// cDrive: drive_c of the player's prefix, used for C:\ paths.
function toLinuxRaw(p, cDrive) {
  if (p === undefined || p === null) return p;
  let s = String(p).replace(/\\/g, '/');
  let m;
  if ((m = /^([a-zA-Z]):(\/|$)(.*)$/.exec(s))) {
    const drive = m[1].toLowerCase();
    if (drive === 'z') s = '/' + m[3];
    else if (drive === 'c' && cDrive) s = path.join(cDrive, m[3]);
    else throw new Error(`path on drive ${m[1]}: has no Linux mapping: ${p}`);
  }
  return s.replace(/\/{2,}/g, '/');
}

// Case-insensitive resolution: the longest existing prefix is matched component by
// component ignoring case; components that do not exist yet are kept as written.
function resolveCI(linuxPath) {
  const abs = path.resolve(linuxPath);
  if (fs.existsSync(abs)) return abs;
  const parts = abs.split('/').filter(Boolean);
  let cur = '/';
  for (let i = 0; i < parts.length; i++) {
    const want = parts[i];
    const exact = path.join(cur, want);
    if (fs.existsSync(exact)) { cur = exact; continue; }
    let found = null;
    try {
      const lw = want.toLowerCase();
      found = fs.readdirSync(cur).find((e) => e.toLowerCase() === lw) || null;
    } catch { /* cur is not a readable directory */ }
    if (!found) return path.join(cur, ...parts.slice(i));
    cur = path.join(cur, found);
  }
  return cur;
}

// Windows drops spaces and dots at the end of a path ("saves\\NAME " is the folder NAME), and some
// handlers rely on that. A Linux file whose name really ends that way is still found.
function toLinux(p, cDrive) {
  const lp = resolveCI(toLinuxRaw(p, cDrive));
  const trimmed = lp.replace(/([^/ .])[ .]+$/, '$1');
  return trimmed === lp || fs.existsSync(lp) ? lp : resolveCI(trimmed);
}

module.exports = { toWin, toLinux, toLinuxRaw, resolveCI };
