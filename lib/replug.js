// Gives a running split screen game the controller of a player again after it was disconnected. Each game sees only
// its player's controller, as the device it was when the game started. One that comes back is a new device, even
// under the same name, and the game does not hear of it (runtime/replug.py).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { gameProcesses } = require('./freeze');
const desktop = require('./desktop');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const comm = (pid) => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return ''; } };
// Wine's process that reads the controllers. Only the game gets it again, not a player's own Steam around it.
const reader = (pids) => pids.find((p) => comm(p) === 'winedevice.exe');
const reads = (pid, ev) => { try { return fs.readdirSync(`/proc/${pid}/fd`).some((fd) => { try { return fs.readlinkSync(`/proc/${pid}/fd/${fd}`) === ev; } catch { return false; } }); } catch { return false; } };

// window: the pid in the player's file (lib/session.js), ev: '/dev/input/eventN'. Resolves to { taken: whether the
// game opened it, stop() } and keeps running until the game ends or stop() is called; rejects if it did not work.
async function replug(window, ev) {
  const pids = gameProcesses(window), game = reader(pids); if (!game) throw new Error('the game is not running yet');
  const pad = desktop.listPads().find((p) => p.ev === ev), names = [ev, pad && pad.js].filter(Boolean).map((f) => path.basename(f));
  const p = spawn('python3', ['-I', path.join(__dirname, '../runtime/replug.py'), String(window), String(game), ...names], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => { try { p.kill('SIGKILL'); } catch { /* gone */ } };
  await new Promise((resolve, reject) => {
    let out = '', err = ''; const late = setTimeout(() => { stop(); reject(new Error('it took too long')); }, 10000);
    p.stdout.on('data', (d) => { out += d; if (/^ok$/m.test(out)) { clearTimeout(late); resolve(); } });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(late); reject(e); });
    p.on('exit', () => { clearTimeout(late); reject(new Error(err.trim().split('\n').pop() || 'the game ended')); });
  });
  const file = `${process.env.NL_INPUT_DIR || '/dev/input'}/${path.basename(ev)}`;
  for (let i = 0; i < 16; i++) { if (gameProcesses(window).some((x) => reads(x, file))) return { taken: true, stop }; await sleep(500); }
  return { taken: false, stop };
}
module.exports = { replug };
