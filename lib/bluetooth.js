'use strict';
// Bluetooth gamepads: mark paired controllers as trusted, so BlueZ lets them reconnect on their own
// (an untrusted pad has to be connected by hand every time it is switched on).
const { execFile } = require('child_process');

const GAMEPAD_APPEARANCE = new Set([0x03c3, 0x03c4]); // HID joystick, HID gamepad

const busctl = (args) => new Promise((resolve) => {
  execFile('busctl', ['--system', ...args], { encoding: 'utf8', timeout: 5000 }, (err, out) => resolve(err ? null : out));
});

async function trustPads(log = () => {}) {
  const out = await busctl(['call', 'org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects', '--json=short']);
  if (!out) return [];
  let objects;
  try { objects = JSON.parse(out).data[0]; } catch { return []; }
  const trusted = [];
  for (const [objPath, ifaces] of Object.entries(objects)) {
    const d = ifaces['org.bluez.Device1'];
    if (!d) continue;
    const v = (k) => d[k] && d[k].data;
    const pad = v('Icon') === 'input-gaming' || GAMEPAD_APPEARANCE.has(v('Appearance'));
    if (!pad || !v('Paired') || v('Trusted')) continue;
    if (await busctl(['set-property', 'org.bluez', objPath, 'org.bluez.Device1', 'Trusted', 'b', 'true']) !== null) {
      log(`trusted Bluetooth pad ${v('Name') || ''} (${v('Address')}) so it reconnects by itself`);
      trusted.push(v('Address'));
    }
  }
  return trusted;
}

// Trust now and keep watching for newly paired pads. Returns a stop function.
function watchPads(log, everyMs = 15000) {
  trustPads(log);
  const t = setInterval(() => trustPads(log), everyMs);
  t.unref();
  return () => clearInterval(t);
}

module.exports = { trustPads, watchPads };
