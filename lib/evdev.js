// Gamepad input straight from evdev, for the controller-only GUI.
// Reading /dev/input/eventX directly (instead of the browser's Gamepad API) means
// every button press is tied to the device node a player will get in the game, and
// the GUI still hears controllers while the game windows have focus.
// The games see the same input, except while grab() keeps a controller for its player's keyboard.
'use strict';
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { spawn, spawnSync } = require('child_process');
const desktop = require('./desktop');

const EV_KEY = 1, EV_ABS = 3;
const KEYS = {
  0x130: 'a', 0x131: 'b', 0x133: 'x', 0x134: 'y', 0x136: 'lb', 0x137: 'rb', 0x138: 'lt', 0x139: 'rt',
  0x13a: 'select', 0x13b: 'start', 0x13c: 'guide', 0x13d: 'ls', 0x13e: 'rs',
  // Controllers without a layout the kernel knows: the order most of them number their buttons in.
  0x120: 'x', 0x121: 'a', 0x122: 'b', 0x123: 'y', 0x124: 'lb', 0x125: 'rb', 0x126: 'lt', 0x127: 'rt', 0x128: 'select', 0x129: 'start', 0x12a: 'ls', 0x12b: 'rs',
  0x220: 'up', 0x221: 'down', 0x222: 'left', 0x223: 'right',
};
// The kernel names buttons by place on these: 0x133 is the top one, 0x134 the left one. a is always the
// button that confirms: Cross on PlayStation, A (the right one) on Nintendo.
const BY_TYPE = {
  playstation: { ...KEYS, 0x133: 'y', 0x134: 'x' },
  nintendo: { ...KEYS, 0x130: 'b', 0x131: 'a' },
};
const ABS_X = 0, ABS_Y = 1, ABS_HAT0X = 0x10, ABS_HAT0Y = 0x11;

// Axis ranges need the EVIOCGABS ioctl, which node cannot issue: ask python once per device.
const ABSINFO_PY = `
import fcntl, struct, sys, json
out = {}
with open(sys.argv[1], 'rb') as fd:
    for code in (0, 1, 16, 17):
        buf = bytearray(24)
        try:
            fcntl.ioctl(fd, (2 << 30) | (24 << 16) | (0x45 << 8) | (0x40 + code), buf, True)
            v = struct.unpack('6i', buf); out[code] = [v[1], v[2]]
        except OSError:
            pass
print(json.dumps(out))`;
function absRanges(ev) {
  const r = spawnSync('python3', ['-I', '-c', ABSINFO_PY, ev], { encoding: 'utf8', timeout: 3000 });
  try { return JSON.parse(r.stdout); } catch { return {}; }
}

class Pads extends EventEmitter {
  constructor() {
    super();
    this.devs = new Map();     // ev -> { pad, stream, held:Set, stick:{x,y} }
    this.seen = '';
  }
  start() { this.scan(); this.timer = setInterval(() => this.scan(), 1500); return this; }
  stop() { clearInterval(this.timer); for (const ev of [...this.devs.keys()]) this.drop(ev); }
  list() { return [...this.devs.values()].map((d) => d.pad); }

  scan() {
    let names;
    try { names = fs.readdirSync('/sys/class/input').filter((e) => e.startsWith('event')).sort().join(','); } catch { return; }
    if (names === this.seen) return;
    this.seen = names;
    const pads = desktop.listPads();
    for (const ev of this.devs.keys()) if (!pads.some((p) => p.ev === ev)) this.drop(ev);
    for (const p of pads) if (!this.devs.has(p.ev)) this.open(p);
  }

  open(pad) {
    const d = { pad, held: new Set(), stick: { x: 0, y: 0 }, ranges: absRanges(pad.ev), buf: Buffer.alloc(0) };
    // One helper per device, read through a pipe. Reading the device in node itself would block a
    // libuv thread in read() that cannot be cancelled, and process.exit() then hangs until the next
    // button press (e.g. when Sunshine stops the app).
    try { fs.accessSync(pad.ev, fs.constants.R_OK); }
    catch (e) { this.emit('warn', `cannot read ${pad.ev} (${pad.name}): ${e.code || e.message}`); return; }
    const proc = spawn('python3', ['-I', path.join(__dirname, '../runtime/pad.py'), pad.ev], { stdio: ['pipe', 'pipe', 'ignore'] });
    proc.stdin.on('error', () => {});
    d.proc = proc;
    this.devs.set(pad.ev, d);
    proc.on('error', () => this.drop(pad.ev));
    proc.on('exit', () => this.drop(pad.ev));
    proc.stdout.on('data', (chunk) => {
      d.buf = d.buf.length ? Buffer.concat([d.buf, chunk]) : chunk;
      let off = 0;
      for (; off + 24 <= d.buf.length; off += 24) this.event(d, d.buf.readUInt16LE(off + 16), d.buf.readUInt16LE(off + 18), d.buf.readInt32LE(off + 20));
      d.buf = d.buf.subarray(off);
    });
    this.emit('added', pad);
  }

  drop(ev) {
    const d = this.devs.get(ev);
    if (!d) return;
    this.devs.delete(ev);
    for (const b of d.held) this.emit('button', d.pad, b, false);
    try { d.proc.kill('SIGKILL'); } catch { /* gone */ }
    this.emit('removed', d.pad);
  }

  set(d, btn, down) {
    if (down === d.held.has(btn)) return;
    if (down) d.held.add(btn); else d.held.delete(btn);
    this.emit('button', d.pad, btn, down);
  }
  // Keep a controller's input from the games, or give it back. 'grabbed' (pad, 1 | 0 | 2 failed) follows.
  grab(ev, on) { const d = this.devs.get(ev); if (d) d.proc.stdin.write(on ? 'g' : 'u'); }
  isHeld(ev, btn) { const d = this.devs.get(ev); return !!d && d.held.has(btn); }

  norm(d, code, v) {
    const r = d.ranges[code];
    if (r && r[1] > r[0]) return ((v - r[0]) / (r[1] - r[0])) * 2 - 1;
    return code === ABS_HAT0X || code === ABS_HAT0Y ? Math.sign(v) : v / 32768;   // xpad range when unknown
  }

  event(d, type, code, value) {
    if (type === 0xffff) return this.emit('grabbed', d.pad, value);
    const keys = BY_TYPE[d.pad.type] || KEYS;
    if (type === EV_KEY && keys[code]) return this.set(d, keys[code], value !== 0);
    if (type !== EV_ABS) return;
    if (code === ABS_HAT0X) { const v = this.norm(d, code, value); this.set(d, 'left', v < -0.5); this.set(d, 'right', v > 0.5); }
    else if (code === ABS_HAT0Y) { const v = this.norm(d, code, value); this.set(d, 'up', v < -0.5); this.set(d, 'down', v > 0.5); }
    else if (code === ABS_X || code === ABS_Y) {
      // Left stick as a d-pad, with hysteresis so a resting stick never chatters.
      const v = this.norm(d, code, value);
      const [neg, pos] = code === ABS_X ? ['sleft', 'sright'] : ['sup', 'sdown'];
      const on = (b) => d.held.has(b);
      this.set(d, neg, on(neg) ? v < -0.4 : v < -0.65);
      this.set(d, pos, on(pos) ? v > 0.4 : v > 0.65);
    }
  }
}

module.exports = { Pads };
