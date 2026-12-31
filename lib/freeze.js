// Freezes and thaws a player's game: every process in their sandbox except the window (gamescope and
// its X server), which goes on showing the last picture.
'use strict';
const fs = require('fs');

const KEEP = /^(gamescope|Xwayland|bwrap)/;
// pid -> { ppid, comm }, for every process.
function table() {
  const out = new Map();
  for (const p of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try { const s = fs.readFileSync(`/proc/${p}/stat`, 'utf8'), e = s.lastIndexOf(')'); out.set(Number(p), { comm: s.slice(s.indexOf('(') + 1, e), ppid: Number(s.slice(e + 2).split(' ')[1]) }); } catch { /* gone */ }
  }
  return out;
}
// The processes of the game whose window belongs to pid. Its sandbox starts at the window's parent.
function gameProcesses(pid) {
  const all = table(), me = all.get(pid); if (!me) return [];
  const kids = new Map();
  for (const [p, x] of all) kids.set(x.ppid, [...(kids.get(x.ppid) || []), p]);
  const out = [], todo = [all.get(me.ppid) && /^bwrap/.test(all.get(me.ppid).comm) ? me.ppid : pid];
  while (todo.length) { const p = todo.pop(); if (!KEEP.test(all.get(p).comm)) out.push(p); todo.push(...(kids.get(p) || [])); }
  return out;
}
const signal = (pids, sig) => { for (const p of pids) try { process.kill(p, sig); } catch { /* gone */ } };
// list: a function that gives the processes. More than once: one may start another meanwhile.
function freeze(list) {
  const done = new Set();
  for (let i = 0; i < 5; i++) { const now = list().filter((p) => !done.has(p)); if (!now.length) break; signal(now, 'SIGSTOP'); now.forEach((p) => done.add(p)); }
}
const thaw = (list) => signal(list().reverse(), 'SIGCONT');

module.exports = { table, gameProcesses, freeze, thaw };
