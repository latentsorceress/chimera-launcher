// A player's pause menu and keyboard. It fills their part of the screen while their game is frozen, and
// listens to the controller that opened it only (lib/gui.js).
'use strict';
const N = Number(new URLSearchParams(location.search).get('player'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const api = async (path, body) => {
  const r = await fetch(path, body ? { method: 'POST', body: JSON.stringify({ player: N, ...body }) } : {}), j = await r.json();
  if (!r.ok) throw new Error(j.error); return j;
};
const S = { info: null, screen: 'menu', busy: false, note: '', focus: 0, speed: 4, everyone: false, sure: false, text: '', r: 1, c: 0, shift: 1, symbols: false, replace: true };
const hint = (b, t) => `<span class="hint">${[].concat(b).map(glyph).join('')} ${t}</span>`;
async function act(what, more) {
  if (S.busy) return;
  S.busy = true;
  try { await api('/api/panel', { act: what, ...more }); window.close(); } catch (e) { S.busy = false; S.note = e.message; render(); }
}

// ---------------------------------------------------------------- pause menu
function items() {
  const i = S.info, split = i.kind === 'split', out = [{ label: 'Resume', act: () => act('resume') }];
  if (i.keyboard) out.push({ label: 'Keyboard', sub: 'Type something into your game, such as a name', act: () => { S.screen = 'keyboard'; } });
  for (const n of i.replug || []) {
    out.push({ label: i.own ? 'Reconnect controller' : `Play with this controller as player ${n}`, sub: i.own ? 'If the pause menu works, but your game does not react to your controller' : `Player ${n}'s own controller is disconnected`, act: () => act('replug', { target: n }) });
  }
  if (i.forward) {
    // A switch: it stays on, also after pausing, until it is turned off here.
    const all = Object.keys(i.speeds), who = S.everyone ? all : [String(N)], on = who.some((n) => i.speeds[n] > 1);
    out.push({ label: 'Fast-forward', value: on ? 'On' : 'Off', on, toggle: true, sub: on ? 'Turns it off and resumes' : `Turns it on and resumes. It stays on until you turn it off here${split ? '' : '. Do not use it in online games'}`, act: () => act('forward', { speed: on ? 1 : S.speed, everyone: S.everyone }) });
    out.push({ label: 'Fast-forward speed', value: `${S.speed}×`, change: async (d) => {
      const l = [2, 4, 8]; S.speed = l[(l.indexOf(S.speed) + d + 3) % 3];
      if (on) try { await api('/api/panel', { act: 'forward', speed: S.speed, everyone: S.everyone, stay: true }); for (const n of who) i.speeds[n] = S.speed; } catch (e) { S.note = e.message; render(); }
    } });
    if (split && i.players > 1) out.push({ label: 'Fast-forward for', value: S.everyone ? 'Everyone' : 'Only me', change: () => { S.everyone = !S.everyone; } });
  }
  if (!i.forward && i.forwardNote) out.push({ label: 'Fast-forward', sub: i.forwardNote, off: true, act: () => {} });
  const end = split ? 'End the session' : 'End the game';
  out.push({ label: S.sure ? `Press again: ${end.toLowerCase()}` : end, sub: `${split && i.players > 1 ? 'Closes the game for everyone' : 'Closes the game'}. Progress that is not saved is lost`, danger: true, act: () => { if (S.sure) return act('end'); S.sure = true; } });
  return out;
}
const menu = {
  html: () => `<p class="title"><b>Paused</b> ${esc(S.info.game)}${S.info.kind === 'split' && S.info.players > 1 ? ' · everyone’s game is paused' : ''}</p>
    <div class="menu">${items().map((it, n) => `<div class="row${n === S.focus ? ' focus' : ''}${it.danger ? ' danger' : ''}${it.off ? ' off' : ''}" data-k="${n}"><span class="name">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${it.toggle ? `<span class="switch${it.on ? ' on' : ''}">${esc(it.value)}</span>` : it.value ? `<span class="value"><span class="arrow">◀</span>${esc(it.value)}<span class="arrow">▶</span></span>` : ''}</div>`).join('')}</div>`,
  hints: () => hint('a', 'Select') + hint('dpad', 'Move') + hint('b', 'Resume'),
  pick(k) { S.focus = Number(k); },
  press(btn) {
    const list = items(), it = list[S.focus];
    if (btn === 'up' || btn === 'down') { S.focus = Math.max(0, Math.min(list.length - 1, S.focus + (btn === 'up' ? -1 : 1))); S.sure = false; }
    else if ((btn === 'left' || btn === 'right') && it.change) it.change(btn === 'left' ? -1 : 1);
    else if (btn === 'a') (it.act || it.change)(1);
    else if (btn === 'b' || btn === 'start') act('resume');
  },
};

// ---------------------------------------------------------------- keyboard
const LETTERS = ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm,.-'], SYMBOLS = ['1234567890', '!@#$%^&*()', '_+=[]{}\\|/', '~`"<>;:?,.'];
const LAST = ['Shift', 'Symbols', 'Space', 'Delete', 'Replace', 'Enter', 'Done'];
const rows = () => [...(S.symbols ? SYMBOLS : LETTERS).map((r) => [...r].map((k) => (S.shift && !S.symbols ? k.toUpperCase() : k))), LAST];
const LABEL = { Shift: () => (S.shift === 2 ? 'CAPS' : 'Shift'), Symbols: () => (S.symbols ? 'Letters' : 'Symbols'), Replace: () => (S.replace ? 'Replace' : 'Add'), Enter: () => 'Done + Enter' };
const done = (enter) => (S.text || enter ? act('text', { text: S.text, enter, replace: S.replace }) : act('resume'));
// shift: 0 off, 1 the next letter, 2 stays on
function type(k) { if (S.text.length < 200) { S.text += k; if (S.shift === 1) S.shift = 0; } }
const KEY = {
  Shift: () => { S.shift = (S.shift + 1) % 3; }, Symbols: () => { S.symbols = !S.symbols; }, Space: () => type(' '),
  Delete: () => { S.text = S.text.slice(0, -1); if (!S.text && !S.shift) S.shift = 1; }, Replace: () => { S.replace = !S.replace; }, Enter: () => done(true), Done: () => done(false),
};
const keyboard = {
  html: () => `<div class="osk-text">${esc(S.text)}<span class="caret"></span></div>
    <p class="sub">${S.replace ? 'Replaces what is in the game’s text field' : 'Is added to what is in the game’s text field'}</p>
    <div class="osk">${rows().map((row, r) => `<div class="krow">${row.map((k, c) => `<div class="key${k.length > 1 ? ' wide' : ''}${k === 'Shift' && S.shift ? ' on' : ''}${S.r === r && S.c === c ? ' focus' : ''}" data-k="${r}.${c}">${esc(LABEL[k] ? LABEL[k]() : k)}</div>`).join('')}</div>`).join('')}</div>`,
  hints: () => hint('a', 'Type') + hint('x', 'Delete') + hint('y', 'Space') + hint('lb', 'Shift') + hint('rb', 'Symbols') + hint('start', 'Done') + hint('b', 'Cancel'),
  pick(k) { [S.r, S.c] = k.split('.').map(Number); },
  press(btn) {
    const all = rows(), row = all[S.r];
    if (btn === 'left' || btn === 'right') S.c = (S.c + (btn === 'left' ? -1 : 1) + row.length) % row.length;
    else if (btn === 'up' || btn === 'down') {
      const r = (S.r + (btn === 'down' ? 1 : -1) + all.length) % all.length, n = all[r].length;
      S.c = Math.max(0, Math.min(n - 1, Math.round((S.c + 0.5) * n / row.length - 0.5))); S.r = r;
    } else if (btn === 'a') { const k = row[S.c]; if (KEY[k]) KEY[k](); else type(k); }
    else if (btn === 'x') KEY.Delete();
    else if (btn === 'y') type(' ');
    else if (btn === 'lb') KEY.Shift();
    else if (btn === 'rb') KEY.Symbols();
    else if (btn === 'start') done(false);
    else if (btn === 'b') { if (S.info.mode === 'menu') S.screen = 'menu'; else act('resume'); }
  },
};

const screen = () => (S.screen === 'menu' ? menu : keyboard);
function render() {
  if (!S.info) return;
  const split = S.info.kind === 'split';
  document.getElementById('panel').innerHTML = `<div class="who">${split ? `<span class="num">${N}</span><b>Player ${N}</b>` : ''}<span class="pad">${esc(S.info.pad)}</span><span class="spacer"></span><span class="note">${esc(S.note)}</span></div>
    <div class="body for-${S.screen}">${screen().html()}</div><div class="hints">${screen().hints()}</div>`;
  const f = document.querySelector('.menu .focus'); if (f) f.scrollIntoView({ block: 'nearest' });
}
function press(btn) { if (S.busy || !S.info) return; S.note = ''; screen().press(btn); render(); }

const DIRS = { up: 'up', down: 'down', left: 'left', right: 'right', sup: 'up', sdown: 'down', sleft: 'left', sright: 'right' };
const repeats = new Map();
function input(raw, down) {
  const btn = DIRS[raw] || raw;
  clearTimeout(repeats.get(raw)); repeats.delete(raw);
  if (!down) return;
  press(btn);
  if (DIRS[raw] || (raw === 'x' && S.screen === 'keyboard')) { const tick = (ms) => repeats.set(raw, setTimeout(() => { press(btn); tick(90); }, ms)); tick(400); }
}
addEventListener('mousemove', (e) => { if (e.movementX || e.movementY) document.body.classList.remove('no-pointer'); });
addEventListener('click', (e) => { const k = e.target.closest('[data-k]'); if (!k || S.busy) return; screen().pick(k.dataset.k); const a = e.target.closest('.arrow'); press(a ? (a.textContent === '◀' ? 'left' : 'right') : 'a'); });
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const nav = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Escape: 'b' }[e.key];
  if (nav) press(nav);
  else if (S.screen === 'menu') { if (e.key === 'Enter') press('a'); }
  else if (e.key === 'Enter') press('start'); else if (e.key === 'Backspace') press('x'); else if (e.key.length === 1 && !S.busy) { type(e.key); render(); }
  e.preventDefault();
});

addEventListener('DOMContentLoaded', async () => {
  try {
    const [{ settings }, info] = await Promise.all([api('/api/settings'), api('/api/panel?player=' + N)]);
    document.body.dataset.theme = settings.theme;
    document.body.style.setProperty('--pc', info.kind === 'split' ? `var(--p${((N - 1) % 8) + 1})` : 'var(--accent)');
    const mine = (info.speeds || {})[N]; if (mine > 1) S.speed = mine;
    S.everyone = !!info.everyone;
    S.info = info; S.note = info.note || ''; S.screen = info.mode; padType = info.type || 'xbox'; render();
  } catch { return window.close(); }
  const es = new EventSource('/api/events?panel=' + N);
  es.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === 'input' && ev.pad === S.info.ev) input(ev.btn, ev.down);
    else if (ev.type === 'panel-closed' && ev.player === N) window.close();
  };
});
