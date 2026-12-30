// Host-side desktop integration: gamepads, screen size, split layout, KWin window tiling.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };

// Whose button names a controller has: 'xbox' (also anything unknown), 'playstation' or 'nintendo'.
function padType(dev, name) {
  let vendor = ''; try { vendor = fs.readFileSync(path.join(dev, 'id/vendor'), 'utf8').trim().toLowerCase(); } catch { /* unknown */ }
  if (vendor === '054c' || /playstation|dualshock|dualsense|\bps[2345]\b|sony/i.test(name)) return 'playstation';
  if (vendor === '057e' || /nintendo|joy-?con|switch/i.test(name)) return 'nintendo';
  return 'xbox';
}

// Gamepads in event-number order: { ev, js, hidraw: [], name, type, virtual }.
// Virtual pads are skipped by default, since Steam Input's would duplicate real ones.
// Streaming pads (Sunshine/libvirtualhid, i.e. Moonlight's controllers) are kept.
// NL_VIRTUAL_PADS=all keeps every virtual pad, =none drops them all.
const STREAMING_PAD = /sunshine|libvirtualhid|inputtino/i;
function isJoystick(ev) {
  try {
    const [maj, min] = fs.readFileSync(`/sys/class/input/${ev}/dev`, 'utf8').trim().split(':');
    return /^E:ID_INPUT_JOYSTICK=1$/m.test(fs.readFileSync(`/run/udev/data/c${maj}:${min}`, 'utf8'));
  } catch {
    return /^ID_INPUT_JOYSTICK=1$/m.test(sh('udevadm', ['info', '-q', 'property', '-n', `/dev/input/${ev}`]));
  }
}
function listPads(log = () => {}, { virtual = process.env.NL_VIRTUAL_PADS || 'streaming' } = {}) {
  const base = '/sys/class/input';
  const evs = fs.readdirSync(base).filter((e) => /^event\d+$/.test(e)).sort((a, b) => +a.slice(5) - +b.slice(5));
  const pads = [];
  for (const ev of evs) {
    if (!isJoystick(ev)) continue;
    const dev = path.join(base, ev, 'device');
    let name = '';
    try { name = fs.readFileSync(path.join(dev, 'name'), 'utf8').trim(); } catch { continue; }
    // Steam Input / streaming pads are uinput devices under /devices/virtual/. Bluetooth LE controllers
    // (e.g. Xbox Wireless) also live there, under BlueZ's uhid, but they are real: keep those.
    const real = fs.realpathSync(path.join(base, ev));
    let bus = '';
    try { bus = fs.readFileSync(path.join(dev, 'id', 'bustype'), 'utf8').trim(); } catch { /* unknown */ }
    const isVirtual = real.includes('/devices/virtual/') && !(real.includes('/misc/uhid/') && bus === '0005');
    if (isVirtual && !(virtual === 'all' || (virtual === 'streaming' && STREAMING_PAD.test(name)))) {
      log(`skipping virtual pad /dev/input/${ev} (${name})`); continue;
    }
    const js = fs.readdirSync(dev).find((e) => /^js\d+$/.test(e));
    let hidraw = [];
    try { hidraw = fs.readdirSync(path.join(fs.realpathSync(path.join(dev, 'device')), 'hidraw')).map((h) => '/dev/' + h); } catch { /* not HID (xpad over USB) */ }
    pads.push({ ev: `/dev/input/${ev}`, js: js ? `/dev/input/${js}` : '', hidraw, name, type: padType(dev, name), virtual: isVirtual });
  }
  return pads;
}

function screenSize() {
  try {
    const d = JSON.parse(sh('kscreen-doctor', ['-j']));
    for (const o of d.outputs) if (o.enabled) { const m = o.modes.find((x) => x.id === o.currentModeId).size; return { w: m.width, h: m.height }; }
  } catch { /* not KDE */ }
  const m = /current (\d+) x (\d+)/.exec(sh('xrandr', []));
  return m ? { w: +m[1], h: +m[2] } : { w: 1920, h: 1080 };
}

// Nucleus-like auto layout: 2 players stacked, 3-4 in a 2x2 grid, more in a square-ish grid.
function layout(n, kind = 'auto') {
  if (kind === 'rows') return { cols: 1, rows: n };
  if (kind === 'cols') return { cols: n, rows: 1 };
  if (n <= 2) return { cols: 1, rows: n };
  const cols = Math.ceil(Math.sqrt(n));
  return { cols, rows: Math.ceil(n / cols) };
}

// KWin (Plasma 6): load a small script that puts the window owned by `pid` into its tile, and keeps
// it there: borderless, not fullscreen or maximized, kept above (so Plasma's panels do not cover it),
// at its tile's geometry. Games and gamescope can
// change these after the window first appears, so every change is undone (up to a limit, so a window
// that refuses its size is not fought forever).
function kwinAvailable() { return !!sh('gdbus', ['introspect', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting']); }
function kwinPlace(dir, name, pid, slot, cols, rows) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  const PID = ${pid}, SLOT = ${slot}, COLS = ${cols}, ROWS = ${rows}, MAX_FIXES = 200;
  function tile() {
    const a = workspace.clientArea(KWin.FullScreenArea, workspace.activeScreen, workspace.currentDesktop);
    const cw = Math.floor(a.width / COLS), ch = Math.floor(a.height / ROWS);
    return { x: a.x + (SLOT % COLS) * cw, y: a.y + Math.floor(SLOT / COLS) * ch, width: cw, height: ch };
  }
  function enforce(w) {
    if (w.nlBusy || w.nlFixes > MAX_FIXES) return;
    w.nlBusy = true;
    try {
      let fixed = false;
      if (w.fullScreen) { w.fullScreen = false; fixed = true; }
      if (w.maximizeMode && typeof w.setMaximize === 'function') { w.setMaximize(false, false); fixed = true; }
      if (!w.noBorder) { w.noBorder = true; fixed = true; }
      if (!w.keepAbove) { w.keepAbove = true; fixed = true; }
      const t = tile(), g = w.frameGeometry;
      if (Math.round(g.x) !== t.x || Math.round(g.y) !== t.y || Math.round(g.width) !== t.width || Math.round(g.height) !== t.height) { w.frameGeometry = t; fixed = true; }
      if (fixed) w.nlFixes = (w.nlFixes || 0) + 1;
    } finally { w.nlBusy = false; }
  }
  function place(w) {
    if (!w || !w.normalWindow || w.pid !== PID || w.nlPlaced) return;
    w.nlPlaced = true;
    w.nlFixes = 0;
    enforce(w);
    const again = function () { enforce(w); };
    ['frameGeometryChanged', 'fullScreenChanged', 'maximizedChanged', 'noBorderChanged', 'decorationChanged', 'keepAboveChanged']
      .forEach(function (s) { if (w[s] && w[s].connect) w[s].connect(again); });
    if (SLOT === 0) workspace.activeWindow = w;
  }
  workspace.windowList().forEach(place);
  workspace.windowAdded.connect(place);
})();`);
  return kwinLoad(f, name);
}
// Puts a player's menu or keyboard (the window whose title is `title`) over the whole of their tile,
// above the game. at: { slot, cols, rows }, or null for the whole screen.
function kwinPanel(dir, name, title, at) {
  const f = path.join(dir, name + '.js'), { slot, cols, rows } = at || { slot: 0, cols: 1, rows: 1 };
  fs.writeFileSync(f, `(function () {
  const before = workspace.activeWindow;
  let mine = null;
  function place(w) {
    if (w.nlPlaced || w.caption.indexOf(${JSON.stringify(title)}) !== 0) return;
    w.nlPlaced = true;
    const a = workspace.clientArea(KWin.FullScreenArea, workspace.activeScreen, workspace.currentDesktop);
    const cw = Math.floor(a.width / ${cols}), ch = Math.floor(a.height / ${rows});
    mine = w;
    w.fullScreen = false; w.noBorder = true; w.keepBelow = false; w.keepAbove = true; w.skipTaskbar = true; w.skipSwitcher = true;
    w.frameGeometry = { x: a.x + ${slot % cols} * cw, y: a.y + ${Math.floor(slot / cols)} * ch, width: cw, height: ch };
    ${at ? 'if (before) workspace.activeWindow = before;' : 'w.fullScreen = true; workspace.activeWindow = w;'}
    workspace.raiseWindow(w);
  }
  // Whatever gets the focus is raised, such as the game under it.
  workspace.windowActivated.connect(function () { if (mine) workspace.raiseWindow(mine); });
  workspace.windowRemoved.connect(function (w) {
    if (w !== mine) return;
    mine = null;
    ${at ? '' : 'if (before) workspace.activeWindow = before;'}
  });
  function watch(w) { if (!w || !w.normalWindow) return; place(w); w.captionChanged.connect(function () { place(w); }); }
  workspace.windowList().forEach(watch);
  workspace.windowAdded.connect(watch);
})();`);
  return kwinLoad(f, name);
}
// During split screen the app's own window covers the desktop, its panels and other windows, and only
// the games and the players' menus are above it. gui: JavaScript that tells whether w is that window.
function kwinBackdrop(dir, name, gui) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  const isGui = function (w) { return !!w && (${gui}); };
  const isGame = function (w) { return /gamescope/i.test(String(w.resourceClass)); };
  const isPanel = function (w) { return w.caption.indexOf('Nucleus player') === 0; };
  function order() {
    const all = workspace.windowList();
    all.filter(isGui).forEach(function (w) { w.minimized = false; w.keepBelow = false; w.keepAbove = true; workspace.raiseWindow(w); });
    all.filter(isGame).forEach(function (w) { workspace.raiseWindow(w); });
    all.filter(isPanel).forEach(function (w) { workspace.raiseWindow(w); });
  }
  order();
  // A fullscreen window with the focus is above everything, so it may not keep it once there is a game.
  function activated(w) {
    const games = workspace.windowList().filter(isGame);
    if (!games.length || (w && (isGame(w) || isPanel(w)))) return;
    workspace.activeWindow = games[0];
    order();
  }
  workspace.windowActivated.connect(activated);
  workspace.windowAdded.connect(function (w) { if (w && isGame(w)) { order(); activated(workspace.activeWindow); } });
})();`);
  return kwinLoad(f, name);
}
function kwinLoad(f, name) {
  const out = sh('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting', '--method', 'org.kde.kwin.Scripting.loadScript', f, name]);
  const id = (/-?\d+/.exec(out) || [])[0];
  if (id === undefined || id === '-1') return false;
  kwinStart();
  return true;
}
// Run every loaded script that is not running yet. KWin reuses script ids, so a new script can
// share its id, and its /Scripting/ScriptN path, with one still loaded: calling run() on that path
// would reach the old script and the new one would never run.
function kwinStart() {
  sh('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting', '--method', 'org.kde.kwin.Scripting.start']);
}
// Run a one-off KWin script (loaded, run, then unloaded).
function kwinRun(dir, js) {
  const name = `nucleus-linux-oneshot-${process.pid}-${Date.now()}`;
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, js);
  const out = sh('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting', '--method', 'org.kde.kwin.Scripting.loadScript', f, name]);
  const id = (/-?\d+/.exec(out) || [])[0];
  if (id !== undefined && id !== '-1') kwinStart();
  setTimeout(() => { kwinUnload(name); try { fs.unlinkSync(f); } catch { /* gone */ } }, 1500);
  return id !== undefined && id !== '-1';
}
function kwinUnload(name) {
  spawnSync('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting', '--method', 'org.kde.kwin.Scripting.unloadScript', name], { stdio: 'ignore' });
}

module.exports = { listPads, screenSize, layout, kwinAvailable, kwinPlace, kwinPanel, kwinBackdrop, kwinUnload, kwinRun };
