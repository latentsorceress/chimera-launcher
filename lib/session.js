// A split-screen session: what Nucleus's GenericGameHandler does, on Linux.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync, execFileSync } = require('child_process');
const P = require('./paths');
const hub = require('./hub');
const W = require('./winpath');
const games = require('./games');
const desktop = require('./desktop');
const { linkGame, removeTree } = require('./instance');
const { loadHandler, regFile } = require('./handler-api');
const { setupGoldberg, useRealSteam } = require('./goldberg');
const { patchGame } = require('./game-patches');
const steamAccount = require('./steam-account');
const { ensureGoldberg } = require('./assets');
const { splitWinArgs } = require('./cmdline');

const RUNTIME = path.join(__dirname, '..', 'runtime');
const FIRST_STEAM_ID = 76561199023125438n;   // Nucleus's default player SteamIDs start here
// With a real-Steam player, the players' LAN gets the internet through pasta. Its DNS forwarder
// answers queries sent to this (otherwise unused, link-local) address.
const LAN_DNS = '169.254.1.53';

// ---------------------------------------------------------------- handlers on disk
function installedHandlers() {
  if (!fs.existsSync(P.handlers)) return [];
  return fs.readdirSync(P.handlers).map((id) => {
    try { return JSON.parse(fs.readFileSync(path.join(P.handlers, id, 'meta.json'), 'utf8')); } catch { return null; }
  }).filter(Boolean);
}

async function installHandler(id, log) {
  const { handler, zipUrl } = await hub.fetchHandler(id);
  const dir = path.join(P.handlers, handler._id);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-pkg-'));
  try {
    log(`downloading "${handler.title}" v${handler.currentVersion} for ${handler.gameName}`);
    const res = await fetch(zipUrl);
    if (!res.ok) throw new Error(`package download failed: ${res.status}`);
    fs.writeFileSync(path.join(tmp, 'pkg.zip'), Buffer.from(await res.arrayBuffer()));
    removeTree(dir);
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('unzip', ['-q', '-o', path.join(tmp, 'pkg.zip'), '-d', dir]);
  } finally { removeTree(tmp); }
  const js = fs.readdirSync(dir).find((f) => /\.js$/i.test(f));
  if (!js) throw new Error('package has no .js handler');
  // Nucleus keeps a handler's extra files in a folder next to its script (Context.ScriptFolder).
  const sub = fs.readdirSync(dir, { withFileTypes: true }).find((e) => e.isDirectory());
  const meta = { id: handler._id, title: handler.title, game: handler.gameName, version: handler.currentVersion,
    maintainer: handler.ownerName, cover: handler.gameCover || '', maxPlayers: handler.maxPlayers || 0, script: js, scriptFolder: sub ? sub.name : '', installed: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

// A handler by hub id, or by (part of) its game name among installed handlers.
function findInstalled(ref) {
  const all = installedHandlers();
  const r = String(ref).toLowerCase();
  return all.find((h) => h.id === ref) || all.find((h) => h.game.toLowerCase() === r) ||
    all.find((h) => h.game.toLowerCase().includes(r) || h.title.toLowerCase().includes(r));
}

// ---------------------------------------------------------------- prefixes
const which = (c) => spawnSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim();
function umuPath() {
  const u = P.umuRun.includes('/') ? P.umuRun : which(P.umuRun) || path.join(os.homedir(), '.local/bin/umu-run');
  if (!fs.existsSync(u)) throw new Error('umu-run not found (install umu-launcher or set UMU_RUN)');
  return u;
}
const gameId = (game) => (game.SteamID ? String(game.SteamID) : 'umu-' + String(game.GUID).replace(/[^A-Za-z0-9]/g, '').toLowerCase());

// Build or update a player's prefix for a game, with internet (outside any sandbox):
// GE-Proton's per-game fixes may download winetricks components on first run.
function ensurePrefix(n, game, log, opts = {}) {
  const pfx = path.join(P.prefixes, `p${n}`);
  const stamp = path.join(pfx, `.nl-ready-${gameId(game)}`);
  if (fs.existsSync(stamp) || opts.dryRun) return pfx;
  const limit = Number(process.env.NL_PREFIX_TIMEOUT || 900);
  log(`preparing Wine prefix for player ${n} (first time for this game: can take minutes, gives up after ${limit}s)`);
  fs.mkdirSync(pfx, { recursive: true });
  const env = { ...process.env, WINEPREFIX: pfx, GAMEID: gameId(game), STORE: game.SteamID ? 'steam' : 'none', PROTONPATH: P.protonPath };
  if (opts.noProtonfixes) env.PROTONFIXES_DISABLE = '1';
  // own session/process group, so a hung installer (protonfixes' winetricks) can be killed as a whole
  const r = spawnSync('setsid', ['-w', 'timeout', '-k', '10', String(limit), umuPath(), 'wineboot', '-u'], { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', env });
  if (r.status === 124 || r.status === 137) {
    spawnSync('sh', ['-c', 'WINEPREFIX="$1" "$2" -k', '-', pfx, path.join(P.protonPath, 'files/bin/wineserver')], { stdio: 'ignore', env });
    throw new Error(`prefix setup for player ${n} hung for ${limit}s, most likely a GE-Proton game fix (protonfixes) installer.\n` +
      `Retry with --no-protonfixes to skip those fixes, or raise NL_PREFIX_TIMEOUT.`);
  }
  if (r.status !== 0) throw new Error(`prefix setup failed for player ${n}:\n${(r.stderr || '').split('\n').slice(-8).join('\n')}`);
  fs.writeFileSync(stamp, opts.noProtonfixes ? 'no-protonfixes\n' : '');
  return pfx;
}

// ---------------------------------------------------------------- options
function resolveOptions(game, given, log) {
  const out = {};
  for (const o of game.Options) {
    let v;
    if (Object.prototype.hasOwnProperty.call(given, o.key)) {
      v = given[o.key];
      if (o.values && !o.values.map(String).includes(String(v))) throw new Error(`option ${o.key}: "${v}" is not one of ${o.values.join(', ')}`);
      if (o.values) v = o.values.find((x) => String(x) === String(v));
      else if (typeof o.value === 'boolean') v = /^(1|true|yes)$/i.test(v);
      else if (typeof o.value === 'number') v = Number(v);
    } else if (o.defaultValue !== undefined) v = o.defaultValue;
    else v = o.values ? o.values[0] : o.value;
    out[o.key] = v;
    log(`option ${o.key} = ${v}   (${o.name})`);
  }
  return out;
}

// ---------------------------------------------------------------- the session
async function play(ref, opts, log) {
  const meta = findInstalled(ref);
  if (!meta) throw new Error(`no installed handler matches "${ref}" (see: nucleus-linux search / install)`);
  const hdir = path.join(P.handlers, meta.id);
  const scriptFolder = path.join(hdir, meta.scriptFolder || '');
  const H = loadHandler(fs.readFileSync(path.join(hdir, meta.script), 'utf8'), { scriptFolder, log });
  const game = H.game;
  log(`${meta.game}: handler "${meta.title}" v${meta.version} by ${meta.maintainer}`);

  const exe = games.locate(game, opts.gamePath);
  if (!exe) throw new Error(`${game.ExecutableName} not found. Point to it once with --game-path /path/to/${game.ExecutableName}`);
  const origExeDir = path.dirname(exe);
  let origRoot = origExeDir;
  if (game.BinariesFolder) {
    const bin = String(game.BinariesFolder).replace(/\\/g, '/').replace(/\/+$/, '');
    if (origExeDir.toLowerCase().endsWith('/' + bin.toLowerCase())) origRoot = origExeDir.slice(0, -bin.length - 1);
  }
  game._origExePath = exe;
  log(`game: ${exe}`);

  const options = resolveOptions(game, opts.options || {}, log);

  // Players: one per gamepad (at least 2), plus keyboard/mouse players for the rest.
  const pads = desktop.listPads(log);
  const n = opts.players || Math.max(2, pads.length);
  const max = Number(game.MaxPlayersOneMonitor || game.MaxPlayers || 16);
  if (n > max) throw new Error(`this handler supports at most ${max} players on one screen`);

  // A player on the user's own Steam account (real Steam client, no Goldberg).
  let account = null;
  if (opts.steamPlayer) {
    if (!(opts.steamPlayer >= 1 && opts.steamPlayer <= n)) throw new Error(`--steam-player ${opts.steamPlayer}: there are only ${n} players`);
    if (!game.SteamID) throw new Error('this handler is not for a Steam game, so no player can use a Steam account');
    account = steamAccount.currentAccount();
    if (!account) throw new Error('no Steam account found (log in to Steam once first)');
    if (!opts.dryRun && !steamAccount.steamRunning()) throw new Error('Steam is not running: start Steam and log in, then try again');
  }
  const assigned = new Map(Object.entries(opts.pads || {}).map(([k, v]) => [Number(k), v]));
  const free = pads.filter((p) => ![...assigned.values()].includes(p.ev));
  const players = [];
  let kb = 0;
  for (let i = 0; i < n; i++) {
    let pad = null;
    if (assigned.has(i + 1)) pad = pads.find((p) => p.ev === assigned.get(i + 1)) || desktop.listPads(() => {}, { virtual: 'all' }).find((p) => p.ev === assigned.get(i + 1)) || { ev: assigned.get(i + 1), js: '', hidraw: [], name: '?' };
    else if (opts.keyboardPlayer !== i + 1) pad = free.shift() || null;
    if (!pad) kb++;
    players.push({
      PlayerID: i, Nickname: account && opts.steamPlayer === i + 1 ? account.persona : `Player${i + 1}`,
      SteamID: account && opts.steamPlayer === i + 1 ? account.steamId64 : String(FIRST_STEAM_ID + BigInt(i)),
      IsKeyboardPlayer: !pad, IsController: !!pad, IsXInput: !!pad, IsDInput: false, GamepadId: pad ? i : -1,
      ScreenIndex: 0, ProtoInputInstanceHandle: 0, ProtoController1: 0, ProtoController2: 0, ProtoController3: 0, ProtoController4: 0,
      _pad: pad,
    });
  }
  if (kb > 1) log(`note: ${kb} players have no gamepad; keyboard and mouse go to whichever window has focus`);

  const scr = desktop.screenSize();
  const { cols, rows } = desktop.layout(n, opts.layout);
  const tw = Math.floor(scr.w / cols / 2) * 2, th = Math.floor(scr.h / rows / 2) * 2;

  // Game.UseGoldberg (and NeedsSteamEmulation, which in Nucleus means SmartSteamEmu: Goldberg covers it)
  const useGoldberg = game.UseGoldberg || game.NeedsSteamEmulation;
  const gb = useGoldberg ? await ensureGoldberg(log) : null;
  for (const f of ['UseNemirtingasEpicEmu', 'UseNemirtingasGalaxyEmu', 'UseSteamless', 'SteamlessPatch', 'UseX360ce', 'UseDevReorder'])
    if (game[f]) log(`  (not supported on Linux yet: Game.${f}; the game may still work)`);

  // Instance folders, Goldberg, profile copies, then the handler's Play() per player.
  const linking = game.SymlinkGame || game.HardlinkGame || game.HardcopyGame;
  const contentDir = path.join(P.content, String(game.GUID || meta.id).replace(/[\\/]/g, '_'));
  const steamApp = game.SteamID ? games.steamAppDir(game.SteamID) : null;
  const instances = [];
  for (let i = 0; i < n; i++) {
    const player = players[i];
    const pfx = ensurePrefix(i + 1, game, log, opts);
    const userDir = path.join(pfx, 'drive_c/users/steamuser');
    const instRoot = linking ? path.join(contentDir, `Instance${i}`) : origRoot;
    if (linking && !(game.KeepSymLinkOnExit && fs.existsSync(instRoot))) {
      removeTree(instRoot);
      const fileCopyInstead = [...(game.FileSymlinkCopyInstead || [])];
      if (!game.SymlinkExe) fileCopyInstead.push(game.ExecutableName);   // Nucleus copies the exe unless SymlinkExe
      const dirSpecial = [...(game.DirSymlinkExclusions || [])];
      for (const d of game.DirSymlinkCopyInstead || []) {               // copied folders: their files are copied
        dirSpecial.push(d);
        try { for (const f of fs.readdirSync(W.resolveCI(path.join(origRoot, String(d).replace(/\\/g, '/'))))) fileCopyInstead.push(f); } catch { /* absent */ }
      }
      const r = linkGame(origRoot, instRoot, {
        dirExclusions: dirSpecial, dirSkip: game.DirExclusions, fileExclusions: game.FileSymlinkExclusions,
        fileCopyInstead, symlinkFolders: !!game.SymlinkFolders,
        mode: game.HardcopyGame ? 'copy' : game.HardlinkGame ? 'hardlink' : 'symlink',
      });
      log(`player ${i + 1}: instance folder ready (${r.files} files, ${r.dirs} linked folders)`);
    }
    const rel = path.relative(origRoot, origExeDir);
    const exeDir = W.resolveCI(path.join(instRoot, rel));
    let exePath = W.resolveCI(path.join(exeDir, game.ExecutableName));

    // Copy the player's existing config/saves into their prefix (Nucleus: unless ...NoCopy).
    if (steamApp) {
      const origUser = path.join(steamApp.compatdata, 'pfx/drive_c/users/steamuser');
      const pairs = [[game.UserProfileConfigPath, game.UserProfileConfigPathNoCopy], [game.UserProfileSavePath, game.UserProfileSavePathNoCopy],
        [game.DocumentsConfigPath && 'Documents\\' + game.DocumentsConfigPath, game.DocumentsConfigPathNoCopy],
        [game.DocumentsSavePath && 'Documents\\' + game.DocumentsSavePath, game.DocumentsSavePathNoCopy]];
      for (const [relp, noCopy] of pairs) {
        if (!relp || noCopy) continue;
        const src = W.resolveCI(path.join(origUser, String(relp).replace(/\\/g, '/')));
        const dst = path.join(userDir, String(relp).replace(/\\/g, '/'));
        if (fs.existsSync(src) && !fs.existsSync(dst)) { fs.cpSync(src, dst, { recursive: true }); log(`player ${i + 1}: copied ${relp} from your own profile`); }
      }
    }

    const env = { instRoot, origRoot, exeDir, prefixDrive: path.join(pfx, 'drive_c'), userDir, players, options,
      width: tw, height: th, posX: (i % cols) * tw, posY: Math.floor(i / cols) * th, monitorWidth: scr.w, monitorHeight: scr.h,
      ip: opts.hostNetwork ? '127.0.0.1' : `10.77.0.${11 + i}` };
    const c = H.ctxFor(player, env);

    let gbResult = {};
    const realSteam = opts.steamPlayer === i + 1;
    if (realSteam) useRealSteam(game, { root: instRoot, origRoot, player }, log);
    else if (gb) gbResult = H.withPlayer(c, player, env, () => setupGoldberg(game, { root: instRoot, origRoot, exePath, player, envRoot: userDir, startArguments: game.StartArguments, isolated: !opts.hostNetwork && !account }, gb, log));
    if (gbResult.clearArgs) c.raw.StartArguments = '';

    try { H.runPlay(c, player, env); }
    catch (e) {
      if (e.code === 'ENOENT' && e.path && e.path.startsWith(contentDir)) {
        const rel = path.relative(path.join(contentDir, `Instance${i}`), e.path);
        throw new Error(`the handler expects "${rel}" in the game folder, but your install has no such file.\n` +
          `This handler probably needs a mod or a different game version installed first (see its description: nucleus-linux search "${game.GameName}").`);
      }
      throw e;
    }

    if (linking) patchGame(game, instRoot, exePath, log);

    // What to start: Goldberg's loader > ExecutableToLaunch > LauncherExe > the game exe.
    const toLaunch = c.raw.ExecutableToLaunch || game.ExecutableToLaunch;
    if (gbResult.exePath) exePath = gbResult.exePath;
    else if (toLaunch) exePath = W.resolveCI(path.join(/^[a-z]:|^\\/i.test(toLaunch) ? '/' : instRoot, String(toLaunch).replace(/^[a-z]:/i, '').replace(/\\/g, '/')));
    else if (game.LauncherExe) {
      const l = String(game.LauncherExe).replace(/\\/g, '/');
      exePath = W.resolveCI(l.includes('/') ? path.join(instRoot, l) : path.join(exeDir, l));
    }
    const workDir = game.WorkingFolder ? W.resolveCI(path.join(exeDir, String(game.WorkingFolder).replace(/\\/g, '/'))) : path.dirname(exePath);
    instances.push({ i, player, pfx, instRoot, exePath, workDir, realSteam, args: splitWinArgs(c.raw.StartArguments), actions: c.actions });
    log(`player ${i + 1}: ${player._pad ? player._pad.name + ' ' + player._pad.ev : 'keyboard/mouse'}; ${path.relative(instRoot, exePath)} ${c.raw.StartArguments || ''}`.trimEnd());
  }

  // ---------------------------------------------------------------- launch
  const RUN = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'nucleus-linux.'));
  const umu = umuPath();
  const nul = (list) => list.map((x) => String(x) + '\0').join('');
  const stagger = opts.stagger ?? Math.min(Number(game.PauseBetweenStarts || 10), 30);
  const internet = !!account && !opts.hostNetwork;   // the LAN, plus the internet the Steam player needs
  fs.writeFileSync(path.join(RUN, 'config'), [
    `INTERNET=${internet ? 1 : 0}`, `DNS=${LAN_DNS}`,
    `N=${n}`, `STAGGER=${stagger}`, `GAMESCOPE=${opts.gamescope === false ? 0 : 1}`, `HOSTNET=${opts.hostNetwork ? 1 : 0}`,
    `SUBNET=10.77.0`, `HOST_UID=${process.getuid()}`, `HOST_GID=${process.getgid()}`, `DRY=${opts.dryRun ? 1 : 0}`, '',
  ].join('\n'));
  for (const inst of instances) {
    const d = path.join(RUN, `inst.${inst.i + 1}`);
    fs.mkdirSync(d);
    const pad = inst.player._pad;
    fs.writeFileSync(path.join(d, 'pad'), `PAD_EV=${q(pad ? pad.ev : '')}\nPAD_JS=${q(pad ? pad.js : '')}\nPAD_HIDRAW=(${(pad ? pad.hidraw : []).map(q).join(' ')})\n`);
    fs.writeFileSync(path.join(d, 'size'), `${tw} ${th}\n`);
    if (inst.realSteam) fs.writeFileSync(path.join(d, 'steam'), '');
    // The real install is read-only inside the sandbox when instances are linked copies.
    fs.writeFileSync(path.join(d, 'ro'), nul(linking ? [origRoot] : []));
    const env = {
      WINEPREFIX: inst.pfx, GAMEID: gameId(game), STORE: game.SteamID ? 'steam' : 'none', PROTONPATH: P.protonPath,
      ...(opts.noProtonfixes ? { PROTONFIXES_DISABLE: '1' } : {}),
      UMU_RUN: umu, UMU_RUNTIME_UPDATE: '0', SteamAppId: String(game.SteamID || ''), SteamGameId: String(game.SteamID || ''),
      PRESSURE_VESSEL_FILESYSTEMS_RO: origRoot, NUCLEUS_PLAYER: String(inst.i + 1),
      // Proton copies the Steam client's Windows bridge (steamclient64.dll) into the prefix from here.
      ...(inst.realSteam ? { STEAM_COMPAT_CLIENT_INSTALL_PATH: P.steamRoot } : {}),
    };
    if (inst.actions.reg.length) { env.NL_REG = path.join(d, 'registry.reg'); fs.writeFileSync(env.NL_REG, regFile(inst.actions.reg)); }
    if (inst.actions.preLaunch.length) { env.NL_PRE = path.join(d, 'pre'); fs.writeFileSync(env.NL_PRE, nul(inst.actions.preLaunch.map((a) => a.exe))); }
    fs.writeFileSync(path.join(d, 'env'), nul(Object.entries(env).map(([k, v]) => `${k}=${v}`)));
    fs.writeFileSync(path.join(d, 'argv'), nul([path.join(RUNTIME, 'instance.sh'), inst.workDir, inst.exePath, ...inst.args]));
  }

  const kwin = !opts.dryRun && opts.gamescope !== false && desktop.kwinAvailable();
  const scripts = [];
  let child;
  const cleanup = () => {
    for (const s of scripts) desktop.kwinUnload(s);
    if (!opts.dryRun && linking && !game.KeepSymLinkOnExit && !opts.keepInstances) removeTree(contentDir);
    removeTree(RUN);
  };
  // Stop the hub itself too: under pasta it is not our child, and pasta may not pass the signal on.
  const onSignal = () => {
    spawnSync('pkill', ['-TERM', '-f', `sandbox-hub.sh ${RUN}$`]);
    if (child) child.kill('SIGTERM');
  };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
  try {
    const hubCmd = [path.join(RUNTIME, 'sandbox-hub.sh'), RUN];
    if (internet) {
      // pasta: a user + network namespace with a user-mode link to the internet. Its output must be
      // a pipe (pasta swaps a file for /dev/null), and the host's PID namespace is kept so the
      // Steam client and KWin see real process IDs.
      log('the players\' LAN also has internet access (for the Steam player)');
      child = spawn('pasta', ['--foreground', '--quiet', '--config-net', '-4', '--no-pidns', '--dns-forward', LAN_DNS,
        '-t', 'none', '-u', 'none', '-T', 'none', '-U', 'none', '--', 'unshare', '--mount', '--', ...hubCmd], { stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.pipe(process.stdout);
      child.stderr.pipe(process.stderr);
    } else {
      const unshareArgs = ['--user', '--map-root-user', '--mount', ...(opts.hostNetwork ? [] : ['--net']), '--', ...hubCmd];
      child = spawn('unshare', unshareArgs, { stdio: ['ignore', 'inherit', 'inherit'] });
    }
    const done = new Promise((res) => child.on('exit', res));
    if (!opts.dryRun) log(`starting ${n} instances, ${stagger}s apart. Close the windows or press Ctrl+C to end.`);
    let placed = 0, finished = false;
    done.then(() => { finished = true; });
    while (!finished) {
      while (kwin && placed < n && fs.existsSync(path.join(RUN, `gs.${placed + 1}`))) {
        const pid = Number(fs.readFileSync(path.join(RUN, `gs.${placed + 1}`), 'utf8').trim());
        const name = `nucleus-linux-${process.pid}-${placed + 1}`;
        if (!pid) log(`player ${placed + 1}: its window process was not found, so its window is not tiled`);
        else if (desktop.kwinPlace(RUN, name, pid, placed, cols, rows)) { scripts.push(name); log(`player ${placed + 1}: tiling the window of process ${pid} (${cols}x${rows} grid, tile ${placed + 1})`); }
        else log(`player ${placed + 1}: KWin refused the tiling script, so its window is not tiled`);
        placed++;
      }
      await Promise.race([done, new Promise((r) => setTimeout(r, 500))]);
    }
  } finally {
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    cleanup();
  }
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

module.exports = { installHandler, installedHandlers, findInstalled, play, ensurePrefix };
