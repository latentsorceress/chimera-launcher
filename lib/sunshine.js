// Adds the GUI to Sunshine's app list, so Moonlight can launch straight into it.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const P = require('./paths');

const ROOT = path.join(__dirname, '..');
const NAME = 'Chimera', OLD_NAME = 'Nucleus Co-op';   // an entry under the old name is renamed

function appsFile() {
  const conf = path.join(os.homedir(), '.config/sunshine/sunshine.conf');
  try {
    const m = /^\s*file_apps\s*=\s*(.+?)\s*$/m.exec(fs.readFileSync(conf, 'utf8'));
    if (m) return m[1];
  } catch { /* defaults */ }
  return path.join(os.homedir(), '.config/sunshine/apps.json');
}

// A 600x800 box-art PNG, rendered from gui/sunshine-cover.html by headless Chromium.
function makeCover(log) {
  const out = path.join(P.DATA, 'sunshine-cover.png');
  const browser = ['chromium-browser', 'chromium', 'google-chrome-stable', 'google-chrome']
    .map((c) => spawnSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim()).find(Boolean);
  if (!browser) { log('no Chromium found, so the app has no cover image'); return ''; }
  fs.mkdirSync(P.DATA, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-cover-'));
  spawnSync(browser, ['--headless', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${tmp}`, `--screenshot=${out}`,
    '--window-size=600,800', 'file://' + path.join(ROOT, 'gui/sunshine-cover.html')], { stdio: 'ignore', timeout: 30000 });
  fs.rmSync(tmp, { recursive: true, force: true });
  return fs.existsSync(out) ? out : '';
}

// What Sunshine should run. An AppImage's own files are at a temporary mount point, so there it is
// the AppImage itself; otherwise the script, whose #!/usr/bin/env node survives node upgrades.
function command() {
  const c = process.env.APPIMAGE || path.join(ROOT, 'bin/chimera-launcher');
  return /\s/.test(c) ? `"${c}"` : c;
}

function installApp({ remove = false, log = () => {} } = {}) {
  const file = appsFile();
  if (!fs.existsSync(file)) throw new Error(`Sunshine's app list was not found at ${file}. Start Sunshine once first.`);
  const raw = fs.readFileSync(file, 'utf8');
  const cfg = JSON.parse(raw);
  cfg.apps = cfg.apps || [];
  const i = Math.max(cfg.apps.findIndex((a) => a.name === NAME), cfg.apps.findIndex((a) => a.name === OLD_NAME));
  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  if (remove) {
    if (i < 0) return `${NAME} is not in Sunshine's app list`;
    fs.writeFileSync(backup, raw);
    cfg.apps.splice(i, 1);
    fs.writeFileSync(file, JSON.stringify(cfg, null, 4));
    return `removed from ${file} (backup: ${backup})`;
  }
  const app = {
    name: NAME,
    cmd: `${command()} gui`,
    'image-path': makeCover(log) || undefined,
    'auto-detach': false,
    'wait-all': true,
    'exit-timeout': 20,
    elevated: false,
    output: '',
  };
  fs.writeFileSync(backup, raw);
  if (i >= 0) cfg.apps[i] = { ...cfg.apps[i], ...app }; else cfg.apps.push(app);
  fs.writeFileSync(file, JSON.stringify(cfg, null, 4));
  return `${i >= 0 ? 'updated' : 'added'} "${NAME}" in ${file} (backup: ${backup}). Restart Sunshine if Moonlight doesn't list it.`;
}

module.exports = { installApp };
