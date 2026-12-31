// The GUI's settings file: per-game choices (games), where to look for games (detect), looks (ui),
// games hidden or shown by hand (hide), when games were last started here (played).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const P = require('./paths');

const FILE = path.join(P.CONFIG, 'gui.json');
const THEMES = ['midnight', 'black', 'ember', 'forest', 'arcade', 'light'];
const BROWSERS = ['auto', 'chromium', 'firefox'];
const POSTERS = ['small', 'medium', 'large', 'huge'];
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function load() { try { return { games: {}, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { games: {} }; } }
function save(s) { fs.mkdirSync(P.CONFIG, { recursive: true }); fs.writeFileSync(FILE + '.new', JSON.stringify(s, null, 2)); fs.renameSync(FILE + '.new', FILE); }

// A "Games" folder in the home folder and at the top of every other drive.
function defaultFolders() {
  const home = os.homedir(), out = [];
  const tops = [home];
  for (const d of ['/mnt', '/media', path.join('/run/media', os.userInfo().username), path.join('/media', os.userInfo().username)]) {
    try { for (const e of fs.readdirSync(d)) tops.push(path.join(d, e)); } catch { /* no such place */ }
  }
  for (const t of tops) for (const n of ['Games', 'games']) {
    const p = path.join(t, n);
    if (isDir(p) && !out.some((o) => fs.realpathSync(o) === fs.realpathSync(p))) out.push(p);
  }
  return out;
}

const EXPORTS = path.join(os.homedir(), 'Game Saves');
// { steam, lutris, followHidden, folders, defaults, theme, posters, exports: where exported saves go }
function get() {
  const s = load(), d = s.detect || {}, ui = s.ui || {};
  return { steam: d.steam !== false, lutris: d.lutris !== false, followHidden: d.followHidden !== false,
    folders: Array.isArray(d.folders) ? d.folders : defaultFolders(), defaults: !Array.isArray(d.folders),
    shaders: s.shaders !== false,   // may the Steams of split-screen players download them?
    exports: s.exports || EXPORTS, exportsDefault: !s.exports,
    browser: BROWSERS.includes(ui.browser) ? ui.browser : 'auto',
    theme: THEMES.includes(ui.theme) ? ui.theme : 'midnight',
    posters: POSTERS.includes(ui.posters) ? ui.posters : 'medium' };
}

// Change some of them. folders: null goes back to the defaults.
function set(c) {
  const s = load(); s.detect = s.detect || {}; s.ui = s.ui || {};
  for (const k of ['steam', 'lutris', 'followHidden']) if (typeof c[k] === 'boolean') s.detect[k] = c[k];
  if (typeof c.shaders === 'boolean') s.shaders = c.shaders;
  if (c.folders === null) delete s.detect.folders;
  else if (Array.isArray(c.folders)) {
    const list = [...new Set(c.folders.map((f) => path.resolve(String(f))))];
    for (const f of list) if (['/', '/home', '/mnt', '/media', '/run/media', os.homedir()].includes(f)) throw new Error('Pick the folder your games are in, not a whole drive or your home folder');
    s.detect.folders = list;
  }
  if (c.exports === null) delete s.exports;
  else if (c.exports !== undefined) {
    const dir = path.resolve(String(c.exports));
    if (!isDir(dir)) throw new Error('That folder is gone');
    try { fs.accessSync(dir, fs.constants.W_OK); } catch { throw new Error('Nothing can be saved in that folder. Pick another one.'); }
    s.exports = dir;
  }
  if (c.posters !== undefined) { if (!POSTERS.includes(c.posters)) throw new Error('unknown poster size'); s.ui.posters = c.posters; }
  if (c.browser !== undefined) { if (!BROWSERS.includes(c.browser)) throw new Error('unknown browser'); s.ui.browser = c.browser; }
  if (c.theme !== undefined) { if (!THEMES.includes(c.theme)) throw new Error('unknown theme'); s.ui.theme = c.theme; }
  save(s);
  return get();
}

function setPlayed(...keys) { const s = load(); s.played = { ...s.played }; for (const k of keys) if (k) s.played[k] = Date.now(); save(s); }

module.exports = { setPlayed, THEMES, load, save, get, set, POSTERS };
