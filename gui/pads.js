// Button names by kind of controller, shared by the main page and the players' menus.
'use strict';
const GLYPHS = {
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', start: '☰ MENU', select: '⧉ VIEW', lb: 'LB', rb: 'RB', ls: 'LS', rs: 'RS' },
  playstation: { a: '✕', b: '○', x: '□', y: '△', start: 'OPTIONS', select: 'CREATE', lb: 'L1', rb: 'R1', ls: 'L3', rs: 'R3' },
  nintendo: { a: 'A', b: 'B', x: 'X', y: 'Y', start: '+', select: '−', lb: 'L', rb: 'R', ls: 'L stick', rs: 'R stick' },
};
let padType = 'xbox';   // the controller that was used last
const glyph = (b) => {
  const k = b === 'dpad' ? '✥' : (GLYPHS[padType] || GLYPHS.xbox)[b] || b;
  return `<span class="btn-glyph ${b} ${padType}${k.length > 1 ? ' wide' : ''}">${k}</span>`;
};
