// Fast-forward: a player's game sees its clocks run faster (runtime/speed/speed.c).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const P = require('./paths');

const SRC = path.join(__dirname, '../runtime/speed'), LIBS = ['speed64.so', 'speed32.so'];
const fileFor = (pfx) => path.join(pfx, '.nl-speed');
function set(file, speed) {
  const r = spawnSync('python3', ['-I', path.join(SRC, 'speed.py'), file, String(speed)], { encoding: 'utf8', timeout: 5000 });
  if (r.status !== 0) throw new Error(`fast-forward: ${(r.stderr || '').trim().split('\n').pop() || 'could not set the speed'}`);
}
// Puts the libraries in the data folder and returns it, or null if they were not built.
function install() {
  if (!LIBS.every((f) => fs.existsSync(path.join(SRC, f)))) return null;
  const dir = path.join(P.DATA, 'speed');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of LIBS) {
    const now = fs.readFileSync(path.join(SRC, f)), to = path.join(dir, f);
    if (fs.existsSync(to) && fs.readFileSync(to).equals(now)) continue;
    fs.writeFileSync(to + '.new', now); fs.renameSync(to + '.new', to);   // a running game keeps the old one
  }
  return dir;
}
// The environment for a game that starts in this prefix, or {} if the libraries were not built. They
// are used from the data folder: Proton's container may not see where this program is.
function envFor(pfx) {
  const dir = install(), file = fileFor(pfx);
  if (!dir) return {};
  fs.rmSync(file, { force: true });   // each start begins with the real time
  set(file, 1);
  return { NL_SPEED_FILE: file, NL_SPEED_LIBS: LIBS.map((f) => path.join(dir, f)).join(':') };
}
// ---- a game that Steam or Lutris started: the library is loaded into it while it runs (inject.py)
const RUN = path.join(P.DATA, 'speed', 'run.speed');
const newRun = () => { if (install()) { fs.rmSync(RUN, { force: true }); set(RUN, 1); } };
const isWine = (pid) => { try { return /\/(ntdll\.so|wineserver)$/m.test(fs.readFileSync(`/proc/${pid}/maps`, 'utf8')); } catch { return false; } };
const loaded = (pids) => pids.some((pid) => { try { return isWine(pid) && /\/speed(64|32)\.so$/m.test(fs.readFileSync(`/proc/${pid}/maps`, 'utf8')); } catch { return false; } });
// Why it can't be done for these processes, or null if it can.
function problem(pids, antiCheat) {
  if (antiCheat) return 'Not for games with anti-cheat';
  if (!install()) return 'Its libraries are not built';
  let scope = '0'; try { scope = fs.readFileSync('/proc/sys/kernel/yama/ptrace_scope', 'utf8').trim(); } catch { /* no such limit */ }
  if (scope !== '0') return 'This system does not allow it (kernel.yama.ptrace_scope)';
  return pids.some(isWine) ? null : 'Only for Windows games';
}
function inject(pids) {
  return new Promise((resolve, reject) => {
    const p = spawn('python3', ['-I', path.join(SRC, 'inject.py'), install(), ...pids.filter(isWine).map(String)], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject); p.on('exit', (code) => (code ? reject(new Error(err.trim().split('\n').pop().replace(/^\d+: /, '') || 'it did not work')) : resolve()));
  });
}
module.exports = { set, envFor, RUN, newRun, loaded, problem, inject };
