// The Fixes screen of a game: runs the scripts and adds the saves in its fixes folder (lib/fixes.js),
// for one player or the user's own copy, and puts new ones in it.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const P = require('./paths');
const fixes = require('./fixes');
const emulators = require('./emulators');
const desktop = require('./desktop');
const saves = require('./saves');
const session = require('./session');
const { loadHandler } = require('./handler-api');

const MAX_LINES = 400;

// The user's downloads folder, or '' for the home folder.
function downloads() {
  let d = ''; try { d = spawnSync('xdg-user-dir', ['DOWNLOAD'], { encoding: 'utf8', timeout: 3000 }).stdout.trim(); } catch { /* not there */ }
  return [d, path.join(os.homedir(), 'Downloads')].find((x) => x && fs.existsSync(x)) || '';
}

function manualFixes({ allGames, detected, idle, log }) {
  let run = null;   // the script that runs or ran last: { title, lines, done, code, proc }

  // Everything known about a game in the library.
  function gameOf(key) {
    const e = allGames().find((x) => x.key === key); if (!e) throw new Error('That game is no longer there');
    const found = detected(key), handlers = session.installedHandlers().filter((m) => e.ids.includes(m.id));
    const of = handlers.map((m) => {
      if (m.solo) return { ExecutableName: path.basename(m.exe), SteamID: m.appid };
      const dir = path.join(P.handlers, m.id);
      try { return loadHandler(fs.readFileSync(path.join(dir, m.script), 'utf8'), { scriptFolder: path.join(dir, m.scriptFolder || ''), log: () => {} }).game; } catch { return {}; }
    });
    const game = { key, name: e.name, root: found && found.root, exe: found && found.exe, exes: [found && found.exe, ...of.map((g) => g.ExecutableName)], ids: [found && found.appid, ...of.map((g) => g.SteamID)] };
    return { e, found, handlers, game, folders: fixes.foldersFor(game) };
  }

  // Where a fix can go: [{ id, to, label, sub, has (saves are there), characters }]. id is for lib/saves.js.
  function targets({ found, handlers, e }) {
    const out = [], lists = handlers.map((m) => { try { return { m, l: saves.list(m.id) }; } catch { return null; } }).filter(Boolean);
    const own = (id, l) => { const p = l.places.find((x) => x.key === 'own'); if (!out.some((x) => x.to === 'own')) out.push({ id, to: 'own', label: 'Your own game', sub: l.own, count: p ? p.count : 0, characters: p ? p.characters : [] }); };
    if (found && found.root && found.exe && found.playWith) try { own(`lib-${e.key}`, saves.list(`lib-${e.key}`)); } catch { /* no prefix */ }
    for (const { m, l } of lists) {
      if (found && found.playWith) own(m.id, l);
      for (const p of l.places) if (p.key !== 'own') out.push({ id: m.id, to: p.key, label: p.person ? `${p.label} (${p.person})` : p.label, sub: m.solo ? 'Side by side' : m.title, count: p.count, characters: p.characters });
    }
    return out;
  }
  const pick = (x, id, to) => { const t = targets(x).find((y) => y.id === id && y.to === to); if (!t) throw new Error('That player is no longer there'); return t; };
  const show = ({ title, about, id, own }) => ({ title, about, id, own });
  const showSave = (s) => ({ ...show(s), source: s.source, missing: !!s.missing, linked: !!s.get, get: s.get || null, place: s.missing ? fixes.placeFor(s) : null });
  function state(key) {
    const x = gameOf(key), hand = fixes.byHand(x.folders);
    return { name: x.e.name, needsYear: !x.folders.length, folders: x.folders.map((f) => f.folder), dir: path.join(P.CONFIG, 'fixes'), downloads: downloads(), auto: x.folders.filter((f) => Object.keys(f.fix).length).map((f) => f.name),
      scripts: hand.scripts.map(show), saves: hand.saves.map(showSave), targets: targets(x) };
  }
  const item = (x, kind, id) => { const i = fixes.byHand(x.folders)[kind].find((y) => y.id === id); if (!i) throw new Error('That is no longer there'); return i; };
  const changed = (key, result) => { fixes.reload(); return { result: result === undefined ? null : result, fixes: state(key) }; };

  function start(x, script, t) {
    const own = t.to === 'own', prefix = own ? saves.ownPrefix(t.id) : saves.prefixOf(t.id, Number(t.to.slice(1)));
    const env = { ...process.env, NL_GAME: x.game.name, NL_GAME_DIR: x.game.root || '', NL_GAME_EXE: x.game.exe || '', NL_STEAM_ID: String(x.game.ids.find(Boolean) || ''),
      NL_PLAYER: own ? 'own' : t.to.slice(1), NL_PREFIX: prefix || '', NL_USER_DIR: prefix ? path.join(prefix, 'drive_c/users/steamuser') : '', NL_SAVES: saves.folderOf(t.id, t.to) || '' };
    if (prefix) Object.assign(env, { WINEPREFIX: prefix, GAMEID: `umu-${env.NL_STEAM_ID || 'default'}`, PROTONPATH: P.protonPath });
    launch(script, env, own ? 'your own game' : t.label);
  }
  function launch(script, env, whom) {
    if (run && !run.done) throw new Error('Another script is still running');
    const r = run = { title: script.title, lines: [], done: false, code: null, stopped: false, proc: null };
    const add = (b) => { r.lines.push(...String(b).split('\n').map((l) => l.replace(/\r/g, '').slice(0, 300)).filter(Boolean)); r.lines.splice(0, r.lines.length - MAX_LINES); };
    log(`fix: ${script.path} for ${whom}`);
    r.proc = spawn(fixes.RUN[path.extname(script.path).toLowerCase()], [script.path], { cwd: path.dirname(script.path), env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    r.proc.stdout.on('data', add); r.proc.stderr.on('data', add);
    r.proc.on('error', (e) => { add(e.message); r.done = true; r.code = 1; });
    r.proc.on('exit', (code, signal) => { r.done = true; r.code = signal ? -1 : code; log(`fix ended (${signal || code})`); });
  }
  // The scripts of an emulator are for all its games, not for one player.
  const emulatorOf = (key) => { const g = detected(key); if (!g || !g.emulator) throw new Error('This game does not use an emulator'); return g.emulator.name; };
  const emuState = (name) => ({ emulator: { name, dir: emulators.userDir(name), scripts: emulators.scripts(name).map(show) } });
  const emuScript = (name, id) => { const s = emulators.scripts(name).find((x) => x.id === id); if (!s) throw new Error('That is no longer there'); return s; };
  const stop = () => { if (run && !run.done) try { run.stopped = true; process.kill(-run.proc.pid, 'SIGTERM'); } catch { /* gone */ } };

  return { stop, routes: {
    'GET /api/fixes': (q) => ({ fixes: state(q.get('key')) }),
    'GET /api/fixes/run': () => (run ? { title: run.title, lines: run.lines, done: run.done, code: run.code, stopped: run.stopped } : { title: '', lines: [], done: true, code: 0 }),
    'POST /api/fixes/run': (q, b) => { idle(); const x = gameOf(b.key); start(x, item(x, 'scripts', b.script), pick(x, b.id, b.to)); return { ok: true }; },
    'GET /api/emulator': (q) => emuState(emulatorOf(q.get('key'))),
    'POST /api/emulator/run': (q, b) => { idle(); const name = emulatorOf(b.key); launch(emuScript(name, b.script), { ...process.env, NL_EMULATOR: name, NL_PADS: String(desktop.listPads().length) }, name); return { ok: true }; },
    'POST /api/emulator/script': (q, b) => { const name = emulatorOf(b.key); emulators.add(name, String(b.path)); return emuState(name); },
    'POST /api/emulator/remove': (q, b) => { const name = emulatorOf(b.key); fixes.remove(emuScript(name, b.script)); return emuState(name); },
    'POST /api/fixes/stop': () => { stop(); return { ok: true }; },
    'POST /api/fixes/inject': (q, b) => { idle(); const x = gameOf(b.key), s = item(x, 'saves', b.save); if (s.missing) throw new Error('Download this save first'); pick(x, b.id, b.to); return changed(b.key, saves.inject(b.id, b.to, s.path, s.get ? 'a save' : s.title)); },
    'POST /api/fixes/injectfrom': (q, b) => { idle(); const x = gameOf(b.key); pick(x, b.id, b.to); const r = saves.injectFrom(b.id, b.to, String(b.path), !!b.dry); return b.dry ? { plan: r } : changed(b.key, r); },
    'POST /api/fixes/download': (q, b) => { const x = gameOf(b.key); fixes.addDownload(item(x, 'saves', b.save), String(b.path)); return changed(b.key); },
    'POST /api/fixes/script': (q, b) => { const x = gameOf(b.key); return changed(b.key, fixes.addScript(fixes.userFolder(x.folders, x.game, b.year), String(b.path))); },
    'POST /api/fixes/save': (q, b) => {
      idle(); const x = gameOf(b.key); if (!b.path) pick(x, b.id, b.to);
      const dir = fixes.userFolder(x.folders, x.game, b.year);
      fixes.addSave(dir, b.name, String(b.about || ''), (tmp) => saves.collect(b.id, b.path ? { path: String(b.path) } : { key: b.to }, tmp, { char: b.character, newest: b.newest }));
      return changed(b.key);
    },
    'POST /api/fixes/remove': (q, b) => { const x = gameOf(b.key); fixes.remove(item(x, b.kind === 'scripts' ? 'scripts' : 'saves', b.item)); return changed(b.key); },
  } };
}
module.exports = { manualFixes };
