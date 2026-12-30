// Games added to Lutris. Each has a YAML file; only its name, game.exe and game.prefix are needed,
// so this reads just those scalars instead of depending on a YAML library.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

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
  return { name: value(lines, 'name', 0), prefix: prefix && path.resolve(prefix), exe: exe && path.resolve(prefix || '/', exe) };
}

function lutrisGames() {
  const out = [];
  for (const dir of new Set(DIRS)) {
    let files; try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files.filter((x) => x.endsWith('.yml')).sort()) {
      try { out.push(parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { /* unreadable */ }
    }
  }
  return out;
}

module.exports = { lutrisGames, parse };
