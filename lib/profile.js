// Where a handler says its game keeps saves and settings, and the first copy of the user's own.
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

// Copy the user's own settings and saves to a player who has none yet (Nucleus: unless ...NoCopy).
// Dates are kept: games use them to decide which save "Continue" loads.
function copyOwnProfile(game, origUser, userDir, log) {
  for (const { rel, noCopy } of profileFolders(game)) {
    if (noCopy) continue;
    const src = W.resolveCI(path.join(origUser, rel));
    const dst = W.resolveCI(path.join(userDir, rel));
    if (!fs.existsSync(src) || fs.existsSync(dst)) continue;
    fs.cpSync(src, dst, { recursive: true, preserveTimestamps: true });
    log(`copied ${rel} from your own profile`);
  }
}

module.exports = { profileFolders, copyOwnProfile };
