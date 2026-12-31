// PCSX2's settings file and the buttons in it, for index.js and the scripts here.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const CONFIG = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const files = () => [...new Set([path.join(CONFIG, 'PCSX2'), path.join(os.homedir(), '.var/app/net.pcsx2.PCSX2/config/PCSX2')])].map((d) => path.join(d, 'inis/PCSX2.ini')).filter((f) => fs.existsSync(f));
// It writes its settings itself while it is open.
const isOpen = () => fs.readdirSync('/proc').some((p) => /^\d+$/.test(p) && /pcsx2/i.test(read(`/proc/${p}/comm`) || ''));
// change(text) returns the new text, or null for no change. The file from before is kept beside it under the ending `keep`.
// Returns how many files were changed.
function edit(change, keep) {
  let n = 0;
  for (const f of files()) {
    const old = read(f), text = old && change(old); if (!text || text === old) continue;
    if (keep) fs.copyFileSync(f, f + keep);
    fs.writeFileSync(f + '.new', text, { mode: fs.statSync(f).mode & 0o777 }); fs.renameSync(f + '.new', f); n++;
  }
  return n;
}

// Controller N is SDL-N. SDL names the four face buttons by their place, so Cross is always the lowest one.
const BUTTONS = { Up: 'DPadUp', Right: 'DPadRight', Down: 'DPadDown', Left: 'DPadLeft', Triangle: 'FaceNorth', Circle: 'FaceEast', Cross: 'FaceSouth', Square: 'FaceWest',
  Select: 'Back', Start: 'Start', L1: 'LeftShoulder', L2: '+LeftTrigger', R1: 'RightShoulder', R2: '+RightTrigger', L3: 'LeftStick', R3: 'RightStick',
  LUp: '-LeftY', LRight: '+LeftX', LDown: '+LeftY', LLeft: '-LeftX', RUp: '-RightY', RRight: '+RightX', RDown: '+RightY', RLeft: '-RightX',
  Analog: 'Guide', LargeMotor: 'LargeMotor', SmallMotor: 'SmallMotor' };
const key = (l) => (/^\s*(\w+)\s*=/.exec(l) || [])[1];
const bound = (l) => { const m = /^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(l); return m && (m[1] in BUTTONS || m[1] === 'Pressure') ? m[2] : null; };
function part(lines, name) {
  const from = lines.findIndex((l) => l.trim() === `[${name}]`); if (from < 0) return null;
  let to = from + 1; while (to < lines.length && !lines[to].startsWith('[')) to++;
  return { from, to, list: lines.slice(from + 1, to).filter((l) => l.trim()) };
}
const has = (text, n) => { const p = part(text.split('\n'), `Pad${n}`); return !!p && p.list.some(bound); };
// Player n's buttons: a map like BUTTONS, on controller `sdl`. Their other settings, such as the dead zone, stay.
function setPad(text, n, sdl, map = BUTTONS) {
  const lines = text.split('\n'), p = part(lines, `Pad${n}`) || { from: lines.length, to: lines.length, list: [] };
  const rest = p.list.filter((l) => !bound(l) && key(l) !== 'Type');
  lines.splice(p.from, p.to - p.from, `[Pad${n}]`, 'Type = DualShock2', ...rest, ...Object.entries(map).map(([k, v]) => `${k} = SDL-${sdl}/${v}`), '');
  return lines.join('\n');
}
// For the scripts: the same buttons for every controller that is connected, and at least for two.
function applyToAll(what, map = BUTTONS) {
  if (isOpen()) { console.log('PCSX2 is open. Close it first, or it undoes the change.'); process.exitCode = 1; return; }
  if (!files().length) { console.log('PCSX2 has no settings yet. Start it once, then run this again.'); process.exitCode = 1; return; }
  const count = Math.min(8, Math.max(2, Number(process.env.NL_PADS) || 0));
  const n = edit((t) => { for (let i = 1; i <= count; i++) t = setPad(t, i, i - 1, map); return t; }, '.before-mapping');
  if (!n) return console.log(`Players 1 to ${count} have the ${what} mapping already.`);
  console.log(`Players 1 to ${count} now have the ${what} mapping, each on their own controller.`);
  console.log('Your settings from before are kept as PCSX2.ini.before-mapping.');
  if (count > 2) console.log('For more than 2 players, also turn on the multitap in PCSX2, in its controller settings.');
}
module.exports = { BUTTONS, files, isOpen, edit, part, bound, has, setPad, applyToAll };
