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
// For tests: only controllers whose name matches, so that one in use by another Chimera is left alone.
const ONLY = process.env.NL_PAD_NAMES ? new RegExp(process.env.NL_PAD_NAMES) : null;
function listPads(log = () => {}, { virtual = process.env.NL_VIRTUAL_PADS || 'streaming' } = {}) {
  const base = '/sys/class/input';
  const evs = fs.readdirSync(base).filter((e) => /^event\d+$/.test(e)).sort((a, b) => +a.slice(5) - +b.slice(5));
  const pads = [];
  for (const ev of evs) {
    if (!isJoystick(ev)) continue;
    const dev = path.join(base, ev, 'device');
    let name = '';
    try { name = fs.readFileSync(path.join(dev, 'name'), 'utf8').trim(); } catch { continue; }
    if (ONLY && !ONLY.test(name)) continue;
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

// For KWin scripts: the area of a screen, or of the one in use if name is null or it is gone.
const areaOf = (name, ws = 'workspace') => `${ws}.clientArea(KWin.FullScreenArea, ${name ? `${ws}.screens.find(function (s) { return s.name === ${JSON.stringify(name)}; }) || ` : ''}${ws}.activeScreen, ${ws}.currentDesktop)`;

// KWin (Plasma 6): load a small script that puts the window owned by `pid` into its tile, and keeps
// it there: borderless, not fullscreen or maximized, kept above (so Plasma's panels do not cover it),
// at its tile's geometry. Games and gamescope can
// change these after the window first appears, so every change is undone (up to a limit, so a window
// that refuses its size is not fought forever).
// The bus itself answers this. KWin can be too busy to, while games start.
function kwinAvailable() { return /true/.test(sh('gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.kde.KWin'])); }
function kwinPlace(dir, name, pid, { slot, cols, rows, screen }, focus) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  const PID = ${pid}, SLOT = ${slot}, COLS = ${cols}, ROWS = ${rows}, MAX_FIXES = 200;
  function tile() {
    const a = ${areaOf(screen)};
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
    if (${!!focus}) workspace.activeWindow = w;
  }
  workspace.windowList().forEach(place);
  workspace.windowAdded.connect(place);
})();`);
  return kwinLoad(f, name);
}
// Minimizes Steam's Big Picture window as soon as it appears, and again if Steam brings it back while
// this is loaded (a few times, so that it can still be opened by hand).
function kwinMinimizeBigPicture(dir, name) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  function watch(w) {
    if (!w || String(w.resourceClass).toLowerCase() !== 'steam' || w.nlHide !== undefined) return;
    w.nlHide = 0;
    const hide = function () {
      if (w.minimized || w.nlHide >= 8 || !(w.fullScreen || /big picture/i.test(w.caption))) return;
      w.nlHide++; w.minimized = true;
    };
    ['captionChanged', 'fullScreenChanged', 'minimizedChanged'].forEach(function (s) { if (w[s] && w[s].connect) w[s].connect(hide); });
    hide();
  }
  workspace.windowList().forEach(watch);
  workspace.windowAdded.connect(watch);
})();`);
  return kwinLoad(f, name);
}
// After Big Picture, Steam opens its normal window. This puts it away again: minimized, or closed to
// the tray (close). What else Steam opens meanwhile is minimized. Windows that were open stay.
function kwinHideSteam(dir, name, close) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  const steam = function (w) { return w && String(w.resourceClass).toLowerCase() === 'steam'; };
  function put(w, isNew) {
    if (!steam(w) || w.nlAway !== undefined) return;
    w.nlAway = 0;
    const away = function () {
      const main = w.caption === 'Steam';
      if (w.minimized || w.fullScreen || w.nlAway >= 4 || !(main || (isNew && w.caption)) || /big picture/i.test(w.caption)) return;
      if (!w.normalWindow && !w.dialog) return;
      w.nlAway++;
      if (main && ${!!close}) w.closeWindow(); else w.minimized = true;
    };
    ['captionChanged', 'fullScreenChanged', 'minimizedChanged'].forEach(function (s) { if (w[s] && w[s].connect) w[s].connect(away); });
    away();
  }
  workspace.windowList().forEach(function (w) { put(w, false); });
  workspace.windowAdded.connect(function (w) { put(w, true); });
})();`);
  return kwinLoad(f, name);
}
// Puts a player's menu or keyboard (the window whose title is `title`) over the whole of their tile,
// above the game. at: { slot, cols, rows, screen }, or null for the whole screen. full: at is a whole screen.
function kwinPanel(dir, name, title, at) {
  const f = path.join(dir, name + '.js'), { slot, cols, rows, screen } = at || { slot: 0, cols: 1, rows: 1 }, tile = at && !at.full;
  fs.writeFileSync(f, `(function () {
  const before = workspace.activeWindow;
  let mine = null, spot = null, fixes = 0;
  // The browser opens the window as big as the screen, without a title, and it is stretched while its size
  // changes. So it is only shown once it has been in place for a moment, or after 2.5 s in any case.
  const app = workspace.windowList().find(function (w) { return w.caption.indexOf('Chimera Launcher') === 0; });
  const hidden = [], timers = [];
  function after(ms, f) { const t = new QTimer(); t.singleShot = true; t.interval = ms; t.timeout.connect(f); timers.push(t); t.start(); return t; }
  function show(w) { const i = hidden.indexOf(w); if (i >= 0) { hidden.splice(i, 1); w.opacity = 1; } }
  function hide(w) { if (hidden.indexOf(w) >= 0 || w === app) return; hidden.push(w); w.opacity = 0; after(2500, function () { show(w); }); }
  let ready = null;
  function there() { const g = mine.frameGeometry; return Math.abs(g.x - spot.x) < 1 && Math.abs(g.y - spot.y) < 1 && Math.abs(g.width - spot.width) < 1 && Math.abs(g.height - spot.height) < 1; }
  function settled() { if (ready) ready.stop(); if (mine && ${tile ? '!mine.fullScreen && there()' : 'true'}) ready = after(250, function () { if (mine) show(mine); }); }
  // Firefox gives its window a size of its own after it is placed.
  function keep() {
    settled();
    if (!mine || there() || ++fixes > 50) return;
    mine.frameGeometry = spot;
  }
  function place(w) {
    if (w.nlPlaced || w.caption.indexOf(${JSON.stringify(title)}) !== 0) return;
    w.nlPlaced = true;
    const a = ${areaOf(screen)};
    const cw = Math.floor(a.width / ${cols}), ch = Math.floor(a.height / ${rows});
    mine = w; hide(w);
    w.fullScreen = false; w.noBorder = true; w.keepBelow = false; w.keepAbove = true; w.skipTaskbar = true; w.skipSwitcher = true;
    spot = { x: a.x + ${slot % cols} * cw, y: a.y + ${Math.floor(slot / cols)} * ch, width: cw, height: ch };
    w.frameGeometry = spot;
    ${tile ? 'w.frameGeometryChanged.connect(keep); w.fullScreenChanged.connect(settled); if (before) workspace.activeWindow = before;' : 'w.fullScreen = true; workspace.activeWindow = w;'}
    workspace.raiseWindow(w); settled();
  }
  // Whatever gets the focus is raised, such as the game under it.
  workspace.windowActivated.connect(function () { if (mine) workspace.raiseWindow(mine); });
  workspace.windowRemoved.connect(function (w) {
    if (w !== mine) return;
    mine = null;
    ${tile ? '' : 'if (before) workspace.activeWindow = before;'}
  });
  function watch(w) { if (!w || !w.normalWindow) return; place(w); w.captionChanged.connect(function () { place(w); }); }
  workspace.windowList().forEach(watch);
  workspace.windowAdded.connect(function (w) { if (app && w.normalWindow && w.pid === app.pid) hide(w); watch(w); });
})();`);
  return kwinLoad(f, name);
}
// Keeps the windows of a normally started game on one screen: those of the processes pids, and those that Wine
// or Steam name like a game. big: also Steam Big Picture.
function kwinToScreen(dir, name, screen, pids, big) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  const PIDS = ${JSON.stringify(pids)};
  const target = function () { return workspace.screens.find(function (s) { return s.name === ${JSON.stringify(screen)}; }); };
  const isGame = function (w) { const c = String(w.resourceClass).toLowerCase(); return PIDS.indexOf(w.pid) >= 0 || /^steam_app_|^steam_proton|^gamescope|\\.exe$/.test(c)${big ? " || (c === 'steam' && w.fullScreen)" : ''}; };
  function move(w) {
    const to = target();
    if (!to || !w || w.deleted || !w.normalWindow || !isGame(w) || w.output === to || (w.nlMoves || 0) > 30) return;
    w.nlMoves = (w.nlMoves || 0) + 1;
    workspace.sendClientToScreen(w, to);
  }
  function watch(w) {
    if (!w || !w.normalWindow) return;
    move(w);
    ['outputChanged', 'fullScreenChanged', 'windowClassChanged'].forEach(function (s) { if (w[s] && w[s].connect) w[s].connect(function () { move(w); }); });
  }
  workspace.windowList().forEach(watch);
  workspace.windowAdded.connect(watch);
})();`);
  return kwinLoad(f, name);
}
// Makes the windows of the processes pids fullscreen when they appear, not again if somebody undoes it.
function kwinFullscreen(dir, name, pids) {
  const f = path.join(dir, name + '.js');
  fs.writeFileSync(f, `(function () {
  const PIDS = ${JSON.stringify(pids)};
  function watch(w) {
    if (!w || !w.normalWindow || w.transient || PIDS.indexOf(w.pid) < 0 || !w.fullScreenable) return;
    w.fullScreen = true;
  }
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
  const isPanel = function (w) { return w.caption.indexOf('Chimera player') === 0; };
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
function kwinLoad(f, name, how = 'loadScript') {
  const out = sh('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting', '--method', `org.kde.kwin.Scripting.${how}`, f, name]);
  const id = (/-?\d+/.exec(out) || [])[0];
  if (id === undefined || id === '-1') return false;
  kwinStart();
  return true;
}
// A pulsing frame around a player's tile, or the whole screen (at: null), with a badge at its top. KWin draws
// it itself: it is above fullscreen games, never gets the focus and lets everything through.
function kwinBadge(dir, name, title, text, at) {
  // In a folder of its own: KWin does not see files that are added to one it has read before.
  const f = path.join(fs.mkdtempSync(path.join(dir, 'badge-')), 'badge.qml'), { slot, cols, rows, screen } = at || { slot: 0, cols: 1, rows: 1 };
  fs.writeFileSync(f, `import QtQuick
import org.kde.kwin
import org.kde.plasma.core as PlasmaCore
PlasmaCore.Dialog {
  id: badge
  readonly property rect area: ${areaOf(screen, 'Workspace')}
  readonly property int cw: Math.floor(area.width / ${cols})
  readonly property int ch: Math.floor(area.height / ${rows})
  x: area.x + ${slot % cols} * cw
  y: area.y + ${Math.floor(slot / cols)} * ch
  type: PlasmaCore.Dialog.OnScreenDisplay
  location: PlasmaCore.Types.Floating
  backgroundHints: PlasmaCore.Types.NoBackground
  flags: Qt.X11BypassWindowManagerHint | Qt.FramelessWindowHint | Qt.WindowTransparentForInput | Qt.WindowDoesNotAcceptFocus
  outputOnly: true
  visible: true
  mainItem: Item {
    id: tile
    readonly property real u: Math.max(20, badge.area.height / 30)
    width: badge.cw; height: badge.ch
    Rectangle {
      anchors.fill: parent; color: "transparent"; border.color: "#ffb020"; border.width: Math.round(tile.u / 4)
      SequentialAnimation on opacity { loops: Animation.Infinite; NumberAnimation { to: 0.35; duration: 600 } NumberAnimation { to: 1; duration: 600 } }
    }
    Rectangle {
      anchors.horizontalCenter: parent.horizontalCenter; y: tile.u * 0.6
      width: row.width + tile.u * 1.6; height: tile.u * 1.9; radius: height / 2
      color: "#ffb020"; border.color: "#141414"; border.width: 3
      Row {
        id: row
        anchors.centerIn: parent; spacing: tile.u * 0.5
        Text { text: ${JSON.stringify(title)}; color: "#141414"; font.pixelSize: tile.u; font.bold: true; anchors.verticalCenter: parent.verticalCenter }
        Text { text: ${JSON.stringify(text)}; color: "#141414"; font.pixelSize: tile.u * 0.6; font.bold: true; anchors.verticalCenter: parent.verticalCenter }
      }
    }
  }
}
`);
  return kwinLoad(f, name, 'loadDeclarativeScript');
}
// A screen's number, on that screen: in the middle, or small at the top of the one the app itself is on.
function kwinNumber(dir, name, screen, number, label) {
  const f = path.join(fs.mkdtempSync(path.join(dir, 'number-')), 'number.qml');
  fs.writeFileSync(f, `import QtQuick
import org.kde.kwin
import org.kde.plasma.core as PlasmaCore
PlasmaCore.Dialog {
  id: plate
  readonly property rect area: ${areaOf(screen, 'Workspace')}
  readonly property bool small: Workspace.activeScreen.name === ${JSON.stringify(screen)}
  readonly property real u: area.height / (small ? 14 : 3)
  x: area.x + Math.round((area.width - width) / 2)
  y: area.y + (small ? Math.round(area.height / 100) : Math.round((area.height - height) / 2))
  type: PlasmaCore.Dialog.OnScreenDisplay
  location: PlasmaCore.Types.Floating
  backgroundHints: PlasmaCore.Types.NoBackground
  flags: Qt.X11BypassWindowManagerHint | Qt.FramelessWindowHint | Qt.WindowTransparentForInput | Qt.WindowDoesNotAcceptFocus
  outputOnly: true
  visible: true
  mainItem: Rectangle {
    width: Math.max(col.width + plate.u * 0.4, height); height: col.height + plate.u * 0.15
    radius: plate.u * 0.15; color: "#ffb020"; border.color: "#141414"; border.width: Math.max(2, plate.u / 40)
    Column {
      id: col
      anchors.centerIn: parent
      Text { text: "${Number(number)}"; color: "#141414"; font.pixelSize: plate.u * 0.8; font.bold: true; anchors.horizontalCenter: parent.horizontalCenter }
      Text { visible: !plate.small; text: ${JSON.stringify(label)}; color: "#141414"; font.pixelSize: plate.u * 0.12; font.bold: true; anchors.horizontalCenter: parent.horizontalCenter }
    }
  }
}
`);
  return kwinLoad(f, name, 'loadDeclarativeScript');
}
// Run every loaded script that is not running yet. KWin reuses script ids, so a new script can
// share its id, and its /Scripting/ScriptN path, with one still loaded: calling run() on that path
// would reach the old script and the new one would never run.
function kwinStart() {
  sh('gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/Scripting', '--method', 'org.kde.kwin.Scripting.start']);
}
// Run a one-off KWin script (loaded, run, then unloaded).
function kwinRun(dir, js) {
  const name = `chimera-launcher-oneshot-${process.pid}-${Date.now()}`;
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

module.exports = { listPads, kwinAvailable, kwinToScreen, kwinFullscreen, kwinMinimizeBigPicture, kwinHideSteam, kwinPlace, kwinPanel, kwinBadge, kwinNumber, kwinBackdrop, kwinUnload, kwinRun };
