// Finds the games on this PC (Steam, Lutris, the user's game folders) and the Nucleus handlers for
// them. The hub's whole list is downloaded and compared here, so the hub never learns what is installed.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const P = require('./paths');
const hub = require('./hub');
const settings = require('./settings');
const { steamLibraries } = require('./games');
const { lutrisGames } = require('./lutris');

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const subdirs = (d) => { try { return fs.readdirSync(d).filter((n) => !n.startsWith('.')).map((n) => path.join(d, n)).filter(isDir); } catch { return []; } };

// ---------------------------------------------------------------- names
const ROMAN = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
// The words that identify a game: "Halo: The Master Chief Collection" and "Halo - Master Chief
// Collection" give the same ones.
function words(name) {
  return new Set(String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/([\p{Ll}])['’]([\p{Ll}])/gu, '$1$2').toLowerCase()
    .replace(/[™®©]/g, '').replace(/\b(black|special|deluxe|definitive|complete|ultimate|enhanced|gold|legendary|anniversary|standard)\s+edition\b|\bgame of the year\b|\bgoty\b|\bedition\b/g, ' ')
    .split(/[^\p{L}\p{N}]+/u).filter((w) => w && !['the', 'of', 'and', 'a', 'an'].includes(w)).map((w) => ROMAN[w] || w));
}
const same = (a, b) => a.size > 0 && a.size === b.size && [...a].every((w) => b.has(w));
const cleanName = (dir) => path.basename(dir).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[._]+/g, ' ').replace(/\sv?\d+(\s\d+)+.*$|\sv\d\S*.*$/i, '').replace(/\s+/g, ' ').trim() || path.basename(dir);

// ---------------------------------------------------------------- a game's program
const NOT_GAME = /unins|setup|install|redist|dxweb|directx|dotnet|crash|report|launcher|loader|updater|patcher|helper|prereq|anticheat|battleye|beservice|cefsubprocess|cefhost|subprocess|webhelper|touchup|cleanup|config|settings|server|editor|benchmark|quickbms|modding|7z|ffmpeg|unitycrash/i;
const SIDE = /(^|\/)(_?commonredist|redists?|tools?|mods?|extras?|support|installers?|easyanticheat|battleye|thirdparty|prerequisites|data|bodyslide|cef)(\/|$)/i;

// Every program in a game folder, the most likely one first: [{ exe, rel, likely }].
function programs(root, name) {
  const found = [];
  (function walk(d, rel, n) {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    const names = new Set(ents.map((e) => e.name.toLowerCase()));
    for (const e of ents) {
      const p = path.join(d, e.name), r = rel + e.name;
      if (e.isDirectory()) { if (n > 0 && !/^(windows|users|dosdevices)$/i.test(e.name)) walk(p, r + '/', n - 1); }
      else if (e.isFile() && /\.exe$/i.test(e.name)) {
        const stem = e.name.slice(0, -4);
        found.push({ exe: p, rel: r, stem, size: fs.statSync(p).size, unity: names.has(stem.toLowerCase() + '_data') });
      }
    }
  })(root, '', 7);
  const plain = (s) => [...words(s)].join('');
  const ws = [...words(name)], full = plain(name), initials = ws.map((w) => w[0]).join('');
  for (const f of found) {
    const stem = f.stem.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const dirs = path.dirname(f.rel).split('/').filter((x) => x !== '.' && !/^(binaries|bin|win64|win32|x64|x86|bin64|game)$/i.test(x));
    f.score = Math.min(7, Math.log2(1 + f.size / 1e6)) * 3 - dirs.length * 8;
    if (f.unity) f.score += 60;
    if (/-shipping$/i.test(f.stem)) f.score += 50;
    if (plain(f.stem) === full) f.score += 40;
    else if (ws.some((w) => w.length > 3 && stem.includes(w)) || (initials.length > 2 && stem.startsWith(initials))) f.score += 25;
    if (SIDE.test(path.dirname(f.rel))) f.score -= 60;
    f.likely = !NOT_GAME.test(f.stem);
    if (!f.likely) f.score -= 200;
  }
  return found.sort((a, b) => b.score - a.score).map(({ exe, rel, likely }) => ({ exe, rel, likely }));
}

// ---------------------------------------------------------------- games
const CONTAINER = /^(games?|common|drive_c|program files( \(x86\))?|gog games|epic games)$/i;
// The top folder of the game a program belongs to, or null if it can't be told.
function rootOf(exe, folders) {
  const stop = new Set([os.homedir(), ...folders]);
  let cur = path.dirname(exe);
  if (CONTAINER.test(path.basename(cur)) || stop.has(cur)) return null;
  for (let p = path.dirname(cur); p !== '/' && !CONTAINER.test(path.basename(p)) && !stop.has(p); p = path.dirname(p)) cur = p;
  return path.dirname(cur) === '/' ? null : cur;
}

function steamGames() {
  const out = [];
  for (const lib of steamLibraries()) {
    const dir = path.join(lib, 'steamapps');
    for (const f of fs.readdirSync(dir).filter((x) => /^appmanifest_\d+\.acf$/.test(x))) {
      let t; try { t = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
      const field = (k) => (new RegExp(`"${k}"\\s+"([^"]*)"`).exec(t) || [])[1];
      const name = field('name'), root = path.join(dir, 'common', field('installdir') || '');
      if (!name || !field('installdir') || !isDir(root) || isFile(path.join(root, 'toolmanifest.vdf')) || /^(Proton|Steam Linux Runtime|Steamworks Common)/.test(name)) continue;
      out.push({ name: name.replace(/[™®©]/g, ''), root, source: 'Steam', appid: f.match(/\d+/)[0] });
    }
  }
  return out;
}

const WINE_OWN = /^(windows|users|programdata|common files|internet explorer|windows .*|microsoft.*|nvidia.*|wine.*|proton.*|games|gog games|epic games|program files.*)$/i;
function folderGames(folder) {
  const roots = [];
  if (programs1(folder)) roots.push(folder);
  else for (const d of subdirs(folder)) {
    const c = path.join(d, 'drive_c');
    if (!isDir(c)) { roots.push(d); continue; }
    for (const p of [c, ...subdirs(c).filter((x) => CONTAINER.test(path.basename(x)))]) roots.push(...subdirs(p).filter((x) => !WINE_OWN.test(path.basename(x))));
  }
  return roots.map((root) => ({ name: cleanName(root), root, source: 'Folder' }));
}
const programs1 = (d) => { try { return fs.readdirSync(d).some((f) => /\.exe$/i.test(f) && !NOT_GAME.test(f.slice(0, -4))); } catch { return false; } };

let cache = null;
// [{ key, name, source, root, appid, exe, antiCheat }], by name. exe: the likely program, or null
// (for example a Linux version). refresh: look again instead of using the last result.
function detect(refresh) {
  if (cache && !refresh) return cache;
  const s = settings.get(), all = [];
  if (s.steam) all.push(...steamGames());
  if (s.lutris) for (const e of lutrisGames()) {
    if (!e.exe || !isFile(e.exe) || !/\.exe$/i.test(e.exe) || NOT_GAME.test(path.basename(e.exe, '.exe'))) continue;
    const root = rootOf(e.exe, s.folders);
    if (root) all.push({ name: e.name || cleanName(root), root, source: 'Lutris', exe: e.exe });
  }
  for (const f of s.folders) all.push(...folderGames(f));
  const seen = [], out = [];
  for (const g of all) {
    const r = real(g.root);
    if (seen.some((x) => x === r || r.startsWith(x + '/') || x.startsWith(r + '/'))) continue;
    const best = g.exe ? { exe: g.exe } : programs(g.root, g.name).find((p) => p.likely);
    if (!best && g.source !== 'Steam') continue;
    seen.push(r);
    out.push({ ...g, key: crypto.createHash('sha1').update(r).digest('hex').slice(0, 12), exe: best ? best.exe : null,
      antiCheat: ['EasyAntiCheat', 'BattlEye'].some((a) => subdirs(g.root).some((d) => path.basename(d).toLowerCase() === a.toLowerCase())) });
  }
  return (cache = out.sort((a, b) => a.name.localeCompare(b.name)));
}

// ---------------------------------------------------------------- handlers
const card = (h) => ({ id: h._id, game: h.gameName, title: h.title, downloads: h.downloadCount, verified: !!h.verified, cover: h.gameCover || '', maxPlayers: h.maxPlayers || 0,
  controllers: h.playableControllers !== false, description: String(h.description || '').slice(0, 600), author: h.ownerName, version: h.currentVersion });
const INDEX = path.join(P.DATA, 'hub-index.json');
// The hub's list, at most a day old; an older one if the hub can't be reached.
async function hubIndex(refresh) {
  let old = null; try { old = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch { /* first time */ }
  if (old && !refresh && Date.now() - old.at < 864e5) return old.handlers;
  try {
    const handlers = (await hub.search('', 5000)).filter((h) => !h.private && h.gameName).map(card);
    if (!handlers.length) throw new Error('the hub sent an empty list');
    fs.mkdirSync(P.DATA, { recursive: true });
    fs.writeFileSync(INDEX + '.new', JSON.stringify({ at: Date.now(), handlers })); fs.renameSync(INDEX + '.new', INDEX);
    return handlers;
  } catch (e) { if (old) return old.handlers; throw e; }
}
// The handlers made for a detected game, most downloaded first.
function handlersFor(g, index) {
  const names = [words(g.name), words(cleanName(g.root))];
  return index.filter((h) => { h.words = h.words || words(h.game); return names.some((n) => same(n, h.words)); }).sort((a, b) => b.downloads - a.downloads).map(({ words: w, ...h }) => h);   // eslint-disable-line no-unused-vars
}

// Steam's own poster for a game, from its local cache.
function steamPoster(appid) {
  const d = path.join(P.steamRoot, 'appcache/librarycache', String(appid));
  for (const p of [path.join(d, 'library_600x900.jpg'), d + '_library_600x900.jpg', ...subdirs(d).map((x) => path.join(x, 'library_600x900.jpg'))]) if (isFile(p)) return p;
  return null;
}

module.exports = { detect, programs, hubIndex, handlersFor, steamPoster, card, words, same, cleanName };
