// Emulators: which one a game in Lutris uses, and what is in the fixes folder of that emulator (fixes/emu/<name>/, and
// the user's own in ~/.config/chimera-launcher/fixes/emu/<name>/). See fixes/README.md. No other code is about one emulator.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('./paths');
const settings = require('./settings');
const fixes = require('./fixes');

const HOME = os.homedir(), OWN = path.join(__dirname, '../fixes/emu'), USER = path.join(P.CONFIG, 'fixes/emu');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const ls = (d) => { try { return fs.readdirSync(d).sort(); } catch { return []; } };

let all = null;
// [{ name, runner, programs, flatpak, fullscreen, fix (index.js), dirs }]
function load() {
  if (all) return all;
  const out = new Map();
  for (const top of [OWN, USER]) for (const name of ls(top)) {
    const dir = path.join(top, name); if (!isDir(dir)) continue;
    try {
      const info = JSON.parse(read(path.join(dir, 'emu.json')) || 'null'), old = out.get(name), index = path.join(dir, 'index.js');
      if (!info && !old) throw new Error('it needs an emu.json');
      out.set(name, { runner: [], programs: [], flatpak: [], fix: {}, ...old, ...info, ...(fs.existsSync(index) ? { fix: require(index) } : {}), name, dirs: [...(old ? old.dirs : []), dir] });
    } catch (e) { console.error(`:: the emulator fixes in ${dir} are left out: ${e.message}`); }
  }
  return (all = [...out.values()]);
}
const named = (name) => load().find((e) => e.name === name) || null;
// The emulator of a game in Lutris ({ runner, start: the program it starts, appid: the Flatpak }), as { name, direct }:
// direct if it is not started with Lutris' runner for it, but is a title of its own. A start script is looked into.
function of({ runner, start, appid }) {
  const by = load().find((e) => e.runner.includes(runner)); if (by) return { name: by.name, direct: false };
  if (/\.exe$/i.test(start || '')) return null;
  const flat = appid && load().find((e) => e.flatpak.includes(appid)); if (flat) return { name: flat.name, direct: true };
  if (!start) return null;
  const file = path.basename(start).toLowerCase(), hit = load().find((e) => e.programs.some((p) => file.startsWith(p)));
  if (hit) return { name: hit.name, direct: true };
  let text = ''; try { if (fs.statSync(start).size < 1e5) text = read(start) || ''; } catch { return null; }
  if (!text.startsWith('#!') && !/\.(sh|desktop)$/i.test(start)) return null;
  text = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const inside = load().find((e) => e.flatpak.some((f) => text.includes(f)) || e.programs.some((p) => new RegExp(`(^|[\\s/"'=])${p}[\\w.-]*(["'\\s]|$)`, 'im').test(text)));
  return inside ? { name: inside.name, direct: true } : null;
}

// ---------------------------------------------------------------- before a start
// A runner's settings in Lutris with the option on, or null if it is in there already (also when it is off).
function withOption(text, runner, option) {
  const lines = (text || '').split('\n').filter((l) => l.trim() && l.trim() !== '{}');
  const at = lines.findIndex((l) => l.startsWith(runner + ':'));
  if (at < 0) lines.push(`${runner}:`, `  ${option}: true`);
  else {
    const rest = lines[at].slice(runner.length + 1).trim();
    if (rest && rest !== '{}' && rest !== 'null') return null;   // written in a way this does not know
    for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) if (lines[i].trim().startsWith(option + ':')) return null;
    lines[at] = `${runner}:`; lines.splice(at + 1, 0, `  ${option}: true`);
  }
  return lines.join('\n') + '\n';
}
// Does something once: who undoes it later wants it so. act returns false if it could not be done yet.
function once(what, act) {
  const done = settings.load().emulators || []; if (done.includes(what)) return;
  if (act() === false) return;
  const s = settings.load(); s.emulators = [...done, what]; settings.save(s);
}
function lutrisFullscreen(runner, option, flatpak, log) {
  const own = flatpak ? path.join(HOME, '.var/app/net.lutris.Lutris') : null;
  const config = path.join(own ? own + '/config' : process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'lutris');
  const dir = isDir(config) ? config : path.join(own ? own + '/data' : process.env.XDG_DATA_HOME || path.join(HOME, '.local/share'), 'lutris');
  const file = path.join(dir, 'runners', runner + '.yml'), text = withOption(read(file), runner, option); if (!text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.new', text); fs.renameSync(file + '.new', file);
  log(`${runner} opens in fullscreen from now on. This can be turned off in Lutris, in the settings of that runner`);
}
// g: a game from lib/library.js. Returns true if KWin should make its window fullscreen.
function prepare(g, { flatpak = false, log }) {
  const e = g.emulator && named(g.emulator.name); if (!e) return false;
  const { direct } = g.emulator, attempt = (f) => { try { f(); } catch (err) { log(`${e.name} was not set up: ${err.message}`); } };
  if (!direct && e.fullscreen && e.fullscreen !== 'window') attempt(() => once(g.runner, () => lutrisFullscreen(g.runner, e.fullscreen, flatpak, log)));
  if (e.fix.prepare) attempt(() => e.fix.prepare({ log, direct, once: (what, act) => once(`${e.name}: ${what}`, act) }));
  return direct ? !e.fix.ownFullscreen : e.fullscreen === 'window';
}

// ---------------------------------------------------------------- by hand: the scripts in its folder
// index.js and names that start with _ are not for the menu.
function scripts(name) {
  const e = named(name); if (!e) return [];
  return e.dirs.flatMap((dir) => ls(dir).filter((n) => fixes.RUN[path.extname(n).toLowerCase()] && n !== 'index.js' && !/^[_.]/.test(n)).map((n) => {
    const own = dir.startsWith(USER + '/'); return { id: `${own ? 'user' : 'app'}/${n}`, ...fixes.headOf(path.join(dir, n)), path: path.join(dir, n), own };
  }));
}
function add(name, file) {
  if (!named(name)) throw new Error('unknown emulator');
  const title = fixes.addScript(path.join(USER, name), file, ''); all = null; return title;
}
module.exports = { of, prepare, scripts, add, withOption, userDir: (name) => path.join(USER, name) };
