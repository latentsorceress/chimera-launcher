// Where a handler says its game keeps saves and settings, and the first copy of the user's own settings.
'use strict';
const fs = require('fs');
const path = require('path');
const W = require('./winpath');

const slash = (p) => String(p).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

// [{ rel, noCopy, save }]: folders relative to the Windows user folder, settings before saves.
function profileFolders(game) {
  return [
    { rel: game.UserProfileConfigPath, noCopy: game.UserProfileConfigPathNoCopy },
    { rel: game.UserProfileSavePath, noCopy: game.UserProfileSavePathNoCopy, save: true },
    { rel: game.DocumentsConfigPath && 'Documents/' + slash(game.DocumentsConfigPath), noCopy: game.DocumentsConfigPathNoCopy },
    { rel: game.DocumentsSavePath && 'Documents/' + slash(game.DocumentsSavePath), noCopy: game.DocumentsSavePathNoCopy, save: true },
  ].filter((f) => f.rel).map((f) => ({ ...f, rel: slash(f.rel) }));
}

const isSettings = (rel) => /\.(ini|cfg)$/i.test(rel) || /^rendererinfo\.txt$/i.test(rel);

// Copy the user's own settings to a player who has none yet (Nucleus: unless ...NoCopy). Unlike
// Nucleus, saves are left out: those are only copied when asked, in the save manager (lib/saves.js).
function copyOwnSettings(game, origUser, userDir, log) {
  const folders = profileFolders(game);
  const saveDirs = folders.filter((f) => f.save).map((f) => W.resolveCI(path.join(origUser, f.rel)));
  // Some games keep settings files next to the saves.
  const filter = (src) => saveDirs.every((d) => !src.startsWith(d + '/') || (path.dirname(src) === d && isSettings(path.basename(src))));
  for (const { rel, noCopy } of folders) {
    if (noCopy) continue;
    const src = W.resolveCI(path.join(origUser, rel));
    const dst = W.resolveCI(path.join(userDir, rel));
    if (!fs.existsSync(src) || fs.existsSync(dst)) continue;
    fs.cpSync(src, dst, { recursive: true, preserveTimestamps: true, filter });
    log(`copied your own settings from ${rel}`);
  }
}

module.exports = { profileFolders, copyOwnSettings, isSettings };
