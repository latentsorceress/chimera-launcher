// Tools Nucleus ships in its utils folder, fetched from the Nucleus repo at a pinned commit.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');

const COMMIT = '0e687f4459123cbbe8587a22621281b47f818699';
const BASE = `https://raw.githubusercontent.com/SplitScreen-Me/splitscreenme-nucleus/${COMMIT}/Master/NucleusCoopTool/copyoutput/utils/`;

const GOLDBERG = [
  'GoldbergEmu/steam_api.dll',
  'GoldbergEmu/steam_api64.dll',
  'GoldbergEmu/experimental/steam_api.dll',
  'GoldbergEmu/experimental/steam_api64.dll',
  'GoldbergEmu/experimental/steamclient.dll',
  'GoldbergEmu/experimental/steamclient64.dll',
  'GoldbergEmu/experimental_steamclient/steamclient.dll',
  'GoldbergEmu/experimental_steamclient/steamclient64.dll',
  'GoldbergEmu/experimental_steamclient/steamclient_loader.exe',
];

async function fetchTo(rel) {
  const out = path.join(P.utils, rel);
  if (fs.existsSync(out)) return out;
  const res = await fetch(BASE + rel.split('/').map(encodeURIComponent).join('/'));
  if (!res.ok) throw new Error(`download failed (${res.status}): ${rel}`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out + '.part', Buffer.from(await res.arrayBuffer()));
  fs.renameSync(out + '.part', out);
  return out;
}

async function ensureGoldberg(log = () => {}) {
  const missing = GOLDBERG.filter((f) => !fs.existsSync(path.join(P.utils, f)));
  if (missing.length) log(`downloading Goldberg from the Nucleus repo (${missing.length} files)`);
  for (const f of missing) await fetchTo(f);
  return path.join(P.utils, 'GoldbergEmu');
}

module.exports = { ensureGoldberg, COMMIT };
