// Games added to Lutris. Each has a YAML file; only its name, game.exe and game.prefix are needed,
// so this reads just those scalars instead of depending on a YAML library.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const { spawnSync } = require('child_process');

const HOME = os.homedir();
const DIRS = [
  path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local/share'), 'lutris/games'),
  path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'lutris/games'),   // older Lutris
  path.join(HOME, '.var/app/net.lutris.Lutris/data/lutris/games'),                        // Flatpak
  path.join(HOME, '.var/app/net.lutris.Lutris/config/lutris/games'),
];

const ESC = { n: '\n', t: '\t', r: '\r', 0: '\0', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
function scalar(s) {
  s = s.trim();
  if (s[0] === "'") return s.slice(1, -1).replace(/''/g, "'");
  if (s[0] !== '"') return s;
  return s.slice(1, -1).replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([^]))/g,
    (m, x, u, U, c) => (c !== undefined ? (c in ESC ? ESC[c] : c) : String.fromCodePoint(parseInt(x || u || U, 16))));
}

// The value of `key` at this indentation. Lutris wraps long values: more deeply indented lines
// continue the value, joined by a space (or by nothing after a backslash in a "quoted" value).
function value(lines, key, indent) {
  const head = ' '.repeat(indent) + key + ':';
  const i = lines.findIndex((l) => l === head || l.startsWith(head + ' '));
  if (i < 0) return '';
  let s = lines[i].slice(head.length).trim();
  for (let j = i + 1; j < lines.length && lines[j].trim() && lines[j].search(/\S/) > indent; j++) {
    s = s[0] === '"' && s.endsWith('\\') ? s.slice(0, -1) + lines[j].trim() : (s ? s + ' ' : '') + lines[j].trim();
  }
  return scalar(s);
}

function parse(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^game:\s*$/.test(l));
  let block = [];
  if (start >= 0) {
    const len = lines.slice(start + 1).findIndex((l) => /^\S/.test(l));
    block = lines.slice(start + 1, len < 0 ? undefined : start + 1 + len);
  }
  const prefix = value(block, 'prefix', 2);
  const exe = value(block, 'exe', 2);
  return { start: exe, flatpak: value(block, 'appid', 2), name: value(lines, 'name', 0), prefix: prefix && path.resolve(prefix), exe: exe && path.resolve(prefix || '/', exe) };
}

function lutrisGames() {
  const out = [];
  for (const dir of new Set(DIRS)) {
    let files; try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files.filter((x) => x.endsWith('.yml')).sort()) {
      try { out.push({ ...parse(fs.readFileSync(path.join(dir, f), 'utf8')), slug: f.replace(/(-\d+)?\.yml$/, ''), config: f.slice(0, -4) }); } catch { /* unreadable */ }
    }
  }
  return out;
}

const lutrisDatabases = () => [...new Set(DIRS.map((d) => path.join(path.dirname(d), 'pga.db')))].filter((f) => fs.existsSync(f));

function query(file, sql) {
  let sqlite = null;
  const warn = process.emitWarning;   // node calls its SQLite experimental on every start
  try { process.emitWarning = () => {}; sqlite = require('node:sqlite'); } catch { /* older node */ } finally { process.emitWarning = warn; }
  if (sqlite) { const db = new sqlite.DatabaseSync(file, { readOnly: true }); try { return db.prepare(sql).all().map((r) => ({ ...r })); } finally { db.close(); } }
  const r = spawnSync('sqlite3', ['-readonly', '-json', file, sql], { encoding: 'utf8', timeout: 5000 });
  if (r.status !== 0) throw new Error(r.stderr || 'no sqlite3');
  return r.stdout.trim() ? JSON.parse(r.stdout) : [];
}

// The installed games as Lutris lists them: { id, name, slug, runner, config, lastPlayed (ms) }, or
// null if its database can't be read.
function lutrisList() {
  const out = []; let ok = false;
  for (const file of lutrisDatabases()) try {
    for (const r of query(file, "SELECT id, name, slug, runner, configpath, lastplayed FROM games WHERE installed = 1 AND COALESCE(service, '') <> 'steam'")) out.push({ id: r.id, name: r.name, slug: r.slug, runner: r.runner, config: r.configpath, lastPlayed: (r.lastplayed || 0) * 1000 });
    ok = true;
  } catch { /* another layout */ }
  return ok ? out : null;
}

// The posters Lutris has, also of games that were removed from it: [{ slug, file }].
const POSTERS = [path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local/share'), 'lutris/coverart'), path.join(HOME, '.cache/lutris/coverart'),
  path.join(HOME, '.var/app/net.lutris.Lutris/data/lutris/coverart'), path.join(HOME, '.var/app/net.lutris.Lutris/cache/lutris/coverart')];
function lutrisPosters() {
  const out = [];
  for (const dir of new Set(POSTERS)) {
    let files; try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      const m = /^(.+)\.(jpe?g|png|webp)$/i.exec(f), file = path.join(dir, f);
      try { if (m && fs.statSync(file).size) out.push({ slug: m[1], file }); } catch { /* broken link */ }
    }
  }
  return out;
}

module.exports = { query, lutrisList, lutrisDatabases, lutrisPosters, lutrisGames, parse };
