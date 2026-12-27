// The user's own Steam account, for a player who plays on the real Steam client
// instead of Goldberg (so that their progress, achievements and online sign-ins count).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const P = require('./paths');

// The account Steam last logged in with: { steamId64, accountId, persona }, or null.
function currentAccount() {
  let vdf;
  try { vdf = fs.readFileSync(path.join(P.steamRoot, 'config/loginusers.vdf'), 'utf8'); } catch { return null; }
  const users = [];
  const re = /"(\d{17})"\s*\{([^}]*)\}/g;
  for (let m; (m = re.exec(vdf));) {
    const field = (k) => (new RegExp(`"${k}"\\s*"([^"]*)"`, 'i').exec(m[2]) || [])[1];
    users.push({ steamId64: m[1], persona: field('PersonaName') || field('AccountName') || 'Player', mostRecent: field('MostRecent') === '1' });
  }
  const u = users.find((x) => x.mostRecent) || users[0];
  if (!u) return null;
  return { steamId64: u.steamId64, accountId: String(BigInt(u.steamId64) - 76561197960265728n), persona: u.persona };
}

// Whether the Steam client is running (its pid file names a live steam process).
function steamRunning() {
  for (const f of [path.join(os.homedir(), '.steam/steam.pid'), path.join(P.steamRoot, 'steam.pid')]) {
    try {
      const pid = Number(fs.readFileSync(f, 'utf8').trim());
      if (pid && /steam/i.test(fs.readFileSync(`/proc/${pid}/comm`, 'utf8'))) return true;
    } catch { /* no such file or process */ }
  }
  return false;
}

module.exports = { currentAccount, steamRunning };
