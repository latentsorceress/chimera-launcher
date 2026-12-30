// Where games keep their saves, from the Ludusavi manifest (compiled from PCGamingWiki, MIT licensed).
// The whole list is downloaded and searched here, so nobody learns which games are installed.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const { words, same, cleanName } = require('./library');

const URL_ = process.env.NL_SAVEDB_URL || 'https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/data/data/manifest.yaml';
const FILE = path.join(P.DATA, 'save-locations.json');
const WEEK = 7 * 864e5;
const IN_GAME = '<game>/';   // a folder inside the game's own folder; the others are in the Windows user folder

// "<winDocuments>/My Games/X/<storeUserId>" -> "Documents/My Games/X". null if it can't be used here.
const BASES = { '<base>': '<game>', '<winDocuments>': 'Documents', '<winAppData>': 'AppData/Roaming', '<winLocalAppData>': 'AppData/Local', '<winLocalAppDataLow>': 'AppData/LocalLow', '<home>': '' };
const TOO_WIDE = /^(|<game>|documents|documents\/my games|saved games|appdata|appdata\/(roaming|local|locallow)(\/(packages|programs))?)$/i;
function toFolder(p) {
  const cloud = /^<root>\/userdata\/<storeUserId>\/(\d+)\/remote(\/|$)/.exec(p);
  if (cloud) return `AppData/Roaming/Goldberg SteamEmu Saves/${cloud[1]}/remote`;   // where Goldberg keeps Steam Cloud's files
  const parts = p.split('/'), base = BASES[parts.shift()];
  if (base === undefined) return null;
  const cut = parts.findIndex((x) => /[<>*?[\]]/.test(x) || x === '..');
  if (cut >= 0) parts.length = cut;
  else if (/\.[a-z0-9]{1,5}$/i.test(parts[parts.length - 1] || '')) parts.pop();   // a file
  const rel = [base, ...parts].filter((x) => x && x !== '.').join('/');
  return TOO_WIDE.test(rel) || /(^|\/)packages\//i.test(rel) ? null : rel;
}

// The parts of the YAML that are needed. It is machine-written: two spaces per level, one key per line.
const key = (s) => { const m = /^(.*?):(?: \{\}| \[\])?$/.exec(s); if (!m) return null; if (m[1][0] !== '"') return m[1].replace(/^'(.*)'$/, '$1'); try { return JSON.parse(m[1]); } catch { return null; } };
function parse(text) {
  const games = []; let g = null, section = '', f = null, list = '';
  const endFile = () => { if (f && f.save && (!f.when.length || f.when.some((w) => (!w.os || w.os === 'windows') && w.store !== 'microsoft'))) { const r = toFolder(f.path); if (r && !g.p.includes(r)) g.p.push(r); } f = null; };
  const endGame = () => { endFile(); if (g && g.p.length) games.push(g); };
  for (const line of text.split('\n')) {
    const ind = line.search(/\S/); if (ind < 0) continue;
    const s = line.slice(ind);
    if (ind === 0) { endGame(); g = { n: key(s) || '', s: [], d: [], x: [], p: [] }; section = ''; continue; }
    if (!g) continue;
    if (ind === 2) { endFile(); section = key(s) || ''; list = ''; continue; }
    if (section === 'files') {
      if (ind === 4) { endFile(); f = { path: key(s) || '', save: false, when: [] }; list = ''; }
      else if (f && ind === 6) { if (s.endsWith(':')) list = s.slice(0, -1); else if (list === 'tags' && s === '- save') f.save = true; }
      else if (f && list === 'tags' && s === '- save') f.save = true;
      else if (f && list === 'when') {
        const m = /^(- )?(os|store): (.*)$/.exec(s);
        if (s.startsWith('- ')) f.when.push({});
        if (m && f.when.length) f.when[f.when.length - 1][m[2]] = m[3];
      }
    } else if (section === 'steam') { const m = /^id: (\d+)$/.exec(s); if (m) g.s.push(m[1]); }
    else if (section === 'installDir' && ind === 4) { const k = key(s); if (k) g.d.push(k); }
    else if (section === 'launch' && ind === 4) { const m = /([^/]+\.exe)$/i.exec(key(s) || ''); if (m && !g.x.includes(m[1].toLowerCase())) g.x.push(m[1].toLowerCase()); }
  }
  endGame();
  return games;
}

let mem = null, seen = 0;
function load() {
  let st; try { st = fs.statSync(FILE); } catch { return []; }
  if (!mem || seen !== st.mtimeMs) { try { mem = JSON.parse(fs.readFileSync(FILE, 'utf8')); seen = st.mtimeMs; } catch { mem = null; } }
  return mem ? mem.games : [];
}

// Download it if there is none, or once a week. The old one stays if that fails.
let busy = null;
function update(force) {
  return (busy = busy || (async () => {
    load();
    if (mem && !force && Date.now() - mem.at < WEEK) return false;
    const headers = mem && mem.etag ? { 'if-none-match': mem.etag } : {};
    const res = await fetch(URL_, { headers, signal: AbortSignal.timeout(120000) });
    let games, etag;
    if (res.status === 304) ({ games, etag } = mem);
    else {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      games = parse(await res.text()); etag = res.headers.get('etag');
      if (games.length < Number(process.env.NL_SAVEDB_MIN || 1000)) throw new Error('the list looks incomplete');
    }
    fs.mkdirSync(P.DATA, { recursive: true });
    fs.writeFileSync(FILE + '.new', JSON.stringify({ at: Date.now(), etag, games })); fs.renameSync(FILE + '.new', FILE);
    return true;
  })().finally(() => { busy = null; }));
}

// The likely save folders of a game: { appid, name, root, exe, slug (in Lutris) }.
function foldersFor({ appid, name, root, exe, slug }) {
  const db = load(); if (!db.length) return [];
  const byId = appid ? db.filter((g) => g.s.includes(String(appid))) : [];
  if (byId.length) return byId[0].p;
  const file = exe ? path.basename(exe).toLowerCase() : '', dir = root ? path.basename(root) : '';
  const names = [name, dir && cleanName(root), slug && slug.replace(/-/g, ' ')].filter(Boolean).map(words);
  const hits = db.filter((g) => { g.w = g.w || words(g.n); return names.some((n) => same(n, g.w)) || g.d.includes(dir); });
  const found = hits.find((g) => file && g.x.includes(file)) || hits[0];
  if (found) return found.p;
  // Same program: only if no other game has one of that name.
  const byExe = file ? db.filter((g) => g.x.includes(file)) : [];
  return byExe.length === 1 ? byExe[0].p : [];
}

// Folders inside a solo game's own folder that hold saves. Players must not get links to the user's.
function inGameFolders(meta) {
  return [...foldersFor(meta), meta.saveRel || ''].filter((r) => r.startsWith(IN_GAME)).map((r) => r.slice(IN_GAME.length));
}

module.exports = { update, foldersFor, inGameFolders, parse, toFolder, IN_GAME };
