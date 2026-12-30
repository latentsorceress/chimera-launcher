// Runs Nucleus Co-op handler scripts (.js) with the API they expect: Game, Context, Player,
// PlayerList, Hub, Handler, Nucleus.*, System.IO/Threading/Environment and ProtoInput.
//
// Paths: handlers see Windows paths (Z:\... for the Linux filesystem, C:\... for the
// current player's prefix) and every file operation translates them back. Writes are
// guarded: inside an instance folder, links are replaced by private copies first, so
// the real install is never written through a link. Writes outside the instance folder
// that hit the original game get the original backed up once.
//
// Windows-only features (input hooks, ProtoInput, focus/window hacks, mutex killing,
// ForceBindIP, x360ce, XInputPlus ...) are accepted and ignored: each instance already
// runs in its own sandbox with its own controller, network and gamescope window.
'use strict';
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const W = require('./winpath');
const T = require('./textfiles');
const { materialize } = require('./instance');
const P = require('./paths');

const Enum = (names) => Object.freeze(Object.fromEntries(names.map((n) => [n, n])));
const Folder = Enum(['Documents', 'MainGameFolder', 'InstancedGameFolder']);
const SaveType = Enum(['None', 'INI', 'CFG', 'SCR']);
const SearchType = { Contains: T.SearchType.Contains, Full: T.SearchType.Full, StartsWith: T.SearchType.StartsWith };
const RegType = { Binary: 3, DWord: 4, ExpandString: 2, MultiString: 7, None: -1, QWord: 11, String: 1, Unknown: 0 };
const DPIHandling = Enum(['True', 'Scaled', 'InvScaled']);

class SaveInfo { constructor(section, key, value) { this.Section = section; this.Key = key; this.Value = value; } }
class IniSaveInfo extends SaveInfo {}
class CfgSaveInfo extends SaveInfo {}

// A value that tolerates any use: property reads, calls, construction. For APIs that have
// no meaning on Linux. Numeric conversion gives 0 so ProtoInput.Values.* ids work.
function inert(name, warn) {
  const fn = function () {};
  return new Proxy(fn, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'toString' || k === 'valueOf') return () => 0;
      if (typeof k === 'symbol') return undefined;
      return inert(`${name}.${String(k)}`, warn);
    },
    apply() { warn(name); return undefined; },
    construct() { warn(name); return inert(name, warn); },
    set() { return true; },
  });
}

// Arrays the runtime hands to handlers (PlayerList, FindFiles results...) come from this
// realm, so they need the C# .Length/.Count here too (non-enumerable, read-only).
for (const k of ['Length', 'Count']) {
  if (!Object.getOwnPropertyDescriptor(Array.prototype, k)) Object.defineProperty(Array.prototype, k, { get() { return this.length; } });
}

const listOf = (a) => (a === undefined || a === null ? [] : Array.isArray(a) ? a : (typeof a === 'object' && 'length' in a) ? Array.from(a) : [a]);

// Load a handler script. Returns { game, ctxFor(player, env) -> Context, runPlay(ctx) }.
function loadHandler(src, { scriptFolder, log = console.log }) {
  const warned = new Set();
  const warnOnce = (what) => { if (!warned.has(what)) { warned.add(what); log(`  (ignored on Linux: ${what})`); } };

  let cur = null;   // current player environment: { ctx, player, cDrive, instRoot, origRoot, actions }
  const L = (p) => W.toLinux(p, cur && cur.cDrive);

  // Prepare a Linux path for writing (see file header).
  function writable(p) {
    const lp = L(p);
    if (cur && materialize(cur.instRoot, lp)) return lp;
    if (cur && cur.origRoot && (lp === cur.origRoot || lp.startsWith(cur.origRoot + '/')) && fs.existsSync(lp)) {
      const bk = path.join(P.backups, cur.game.GUID, path.relative(cur.origRoot, lp));
      if (!fs.existsSync(bk)) {
        fs.mkdirSync(path.dirname(bk), { recursive: true });
        fs.cpSync(lp, bk, { recursive: true });
        log(`  handler writes to the original game: ${lp} (original saved in ${bk})`);
      }
    }
    fs.mkdirSync(path.dirname(lp), { recursive: true });
    return lp;
  }

  // ---------------------------------------------------------------- System.*
  const Path = {
    DirectorySeparatorChar: '\\',
    Combine: (...parts) => {
      let out = '';
      for (let p of parts.flat()) {
        p = String(p);
        if (/^([a-zA-Z]:|\\)/.test(p) || /^\//.test(p)) out = p;
        else out = !out ? p : out.replace(/[\\/]+$/, '') + '\\' + p;
      }
      return out;
    },
    GetDirectoryName: (p) => { const s = String(p).replace(/[\\/]+$/, ''); const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')); return i < 0 ? '' : s.slice(0, i); },
    GetFileName: (p) => String(p).split(/[\\/]/).pop(),
    GetFileNameWithoutExtension: (p) => String(p).split(/[\\/]/).pop().replace(/\.[^.]*$/, ''),
    GetExtension: (p) => { const m = /\.[^.\\/]*$/.exec(String(p)); return m ? m[0] : ''; },
    GetFullPath: (p) => String(p),
  };
  const SearchOption = { TopDirectoryOnly: 0, AllDirectories: 1 };
  const globRe = (pat) => new RegExp('^' + String(pat || '*').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  function listTree(dir, pat, all, wantDirs) {
    const re = globRe(pat), out = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) { try { isDir = fs.statSync(p).isDirectory(); } catch { continue; } }
        if (isDir === !!wantDirs && re.test(e.name)) out.push(W.toWin(p));
        if (isDir && all) walk(p);
      }
    })(L(dir));
    return out;
  }
  const File = {
    Exists: (p) => { try { return fs.statSync(L(p)).isFile(); } catch { return false; } },
    Copy: (s, d, overwrite) => {
      const src = L(s);
      // Some handlers install Nucleus's per-player controller DLLs themselves. They are not
      // downloaded, and each instance only sees its own controller without them.
      const tool = path.relative(P.utils, src).split('/')[0];
      if (/^(xinputplus|devreorder|x360ce)$/i.test(tool) && !fs.existsSync(src)) { warnOnce(`copying ${tool} files`); return; }
      const dst = writable(d);
      if (!overwrite && fs.existsSync(dst)) throw new Error(`File.Copy: ${d} already exists`);
      try { fs.unlinkSync(dst); } catch { /* absent */ }
      fs.copyFileSync(src, dst);
    },
    Delete: (p) => { const lp = writable(p); try { fs.unlinkSync(lp); } catch { /* absent */ } },
    Move: (s, d) => { const src = writable(s), dst = writable(d); fs.renameSync(src, dst); },
    ReadAllText: (p) => fs.readFileSync(L(p), 'utf8'),
    ReadAllLines: (p) => T.readAllLines(L(p)),
    WriteAllText: (p, s) => fs.writeFileSync(writable(p), String(s)),
    WriteAllLines: (p, lines) => T.writeAllLines(writable(p), listOf(lines)),
    AppendAllText: (p, s) => fs.appendFileSync(writable(p), String(s)),
    Create: (p) => { fs.writeFileSync(writable(p), ''); return { Close() {}, Dispose() {} }; },
    GetAttributes: () => 0,
    SetAttributes: () => {},
  };
  const Directory = {
    Exists: (p) => { try { return fs.statSync(L(p)).isDirectory(); } catch { return false; } },
    CreateDirectory: (p) => { const lp = L(p); if (cur) materialize(cur.instRoot, lp); fs.mkdirSync(lp, { recursive: true }); return { FullName: W.toWin(lp) }; },
    Delete: (p, recursive) => { const lp = L(p); if (cur) materialize(cur.instRoot, path.dirname(lp)); fs.rmSync(lp, { recursive: !!recursive, force: true }); },
    GetFiles: (p, pat, opt) => listTree(p, pat, opt === SearchOption.AllDirectories, false),
    GetDirectories: (p, pat, opt) => listTree(p, pat, opt === SearchOption.AllDirectories, true),
    GetParent: (p) => { const d = Path.GetDirectoryName(p); return { FullName: d, Name: Path.GetFileName(d), toString: () => d }; },
    Move: (s, d) => fs.renameSync(writable(s), writable(d)),
  };
  class StreamReader {
    constructor(p) { this.lines = T.readAllLines(L(p)); this.i = 0; this.text = fs.readFileSync(L(p), 'utf8'); }
    ReadLine() { return this.i < this.lines.length ? this.lines[this.i++] : null; }
    ReadToEnd() { return this.text; }
    get EndOfStream() { return this.i >= this.lines.length; }
    Close() {} Dispose() {}
  }
  const System = {
    IO: { File, Directory, Path, SearchOption, StreamReader, FileAttributes: { ReadOnly: 1, Hidden: 2, Normal: 128 } },
    Threading: { Thread: { Sleep: () => {} } },    // setup runs before launch: nothing to wait for
    Environment: { UserName: 'steamuser', NewLine: '\r\n' },
    Windows: { Forms: { MessageBox: { Show: (...a) => log('  handler message: ' + a.filter((x) => typeof x === 'string').join(' - ')) } } },
  };
  const SystemProxy = new Proxy(System, { get: (t, k) => (k in t ? t[k] : inert(`System.${String(k)}`, warnOnce)) });

  // ---------------------------------------------------------------- Game
  const game = {
    Hook: {}, ProtoInput: {}, Options: [], Folder: W.toWin(scriptFolder),
    AddOption(name, desc, key, value, defaultValue) {
      this.Options.push({ name, desc, key, values: Array.isArray(value) ? [...value] : null, value, defaultValue });
    },
    ShowOptionAsStep() {},   // Nucleus UI layout hint
  };

  const Nucleus = new Proxy({ Folder, SaveType, SearchType, RegType, DPIHandling, SaveInfo, IniSaveInfo, CfgSaveInfo },
    { get: (t, k) => (k in t ? t[k] : inert(`Nucleus.${String(k)}`, warnOnce)) });
  const Hub = { Handler: {}, Maintainer: {} };

  // ---------------------------------------------------------------- Context
  function ctxFor(player, env) {
    // env: { instRoot, origRoot, exeDir (instance), origExeDir, prefixDrive (drive_c), userDir,
    //        players, options, width, height, posX, posY, steamLang }
    const winUser = W.toWin(env.userDir);
    const ctx = {};
    for (const [k, v] of Object.entries(game)) if (typeof v !== 'function' && k !== 'Options') ctx[k] = Array.isArray(v) ? [...v] : v;
    const actions = { preLaunch: [], reg: [] };
    Object.assign(ctx, {
      PlayerID: player.PlayerID, Nickname: player.Nickname, PlayerSteamID: String(player.SteamID),
      PlayerSteamIDs: env.players.map((p) => String(p.SteamID)),
      IsKeyboardPlayer: !!player.IsKeyboardPlayer, HasKeyboardPlayer: env.players.some((p) => p.IsKeyboardPlayer),
      GamepadId: player.GamepadId + 1, GamepadGuid: '00000000-0000-0000-0000-000000000000',
      NumberOfPlayers: env.players.length, NumControllers: env.players.filter((p) => !p.IsKeyboardPlayer).length,
      NumKeyboards: env.players.filter((p) => p.IsKeyboardPlayer).length,
      Width: env.width, Height: env.height, PosX: env.posX, PosY: env.posY,
      MonitorWidth: env.monitorWidth, MonitorHeight: env.monitorHeight,
      AspectRatioDecimal: env.width / env.height, OrigAspectRatioDecimal: env.monitorWidth / env.monitorHeight,
      AspectRatio: ratio(env.width, env.height), OrigAspectRatio: ratio(env.monitorWidth, env.monitorHeight),
      IsFullscreen: false, Options: env.options, Arch: env.arch || 'x64',
      SteamLang: env.steamLang || 'english', EpicLang: 'en', GogLang: 'english', UserName: 'steamuser', LocalIP: env.ip,
      ExePath: W.toWin(path.join(env.exeDir, game.ExecutableName)),
      RootInstallFolder: W.toWin(env.origRoot), OrigRootFolder: W.toWin(env.origRoot), RootFolder: W.toWin(env.instRoot),
      NucleusFolder: W.toWin(P.DATA), UtilFolder: W.toWin(P.utils), HandlersFolder: W.toWin(P.handlers),
      ScriptFolder: W.toWin(scriptFolder), HandlerGUID: game.GUID,
      // Each player has their own Wine prefix, so the "Nucleus user environment" of a player is
      // simply the user profile in that prefix; all the Nucleus variants point there.
      NucleusEnvironmentRoot: winUser, NucleusUserRoot: winUser, EnvironmentPlayer: winUser + '\\', EnvironmentRoot: winUser + '\\',
      NucleusDocumentsRoot: winUser + '\\Documents', DocumentsPlayer: winUser + '\\Documents\\', DocumentsRoot: winUser + '\\Documents\\',
      PlayerGameFilesBackupFolder: W.toWin(path.join(P.backups, game.GUID || 'game', player.Nickname)),
      UserProfileConfigPath: game.UserProfileConfigPath ? winUser + '\\' + game.UserProfileConfigPath : undefined,
      UserProfileSavePath: game.UserProfileSavePath ? winUser + '\\' + game.UserProfileSavePath : undefined,
      DocumentsConfigPath: game.DocumentsConfigPath ? winUser + '\\Documents\\' + game.DocumentsConfigPath : undefined,
      DocumentsSavePath: game.DocumentsSavePath ? winUser + '\\Documents\\' + game.DocumentsSavePath : undefined,
      StartArguments: game.StartArguments || '',

      GetFolder: (f) => ({ Documents: winUser + '\\Documents', MainGameFolder: W.toWin(env.origRoot), InstancedGameFolder: W.toWin(env.instRoot) })[f] || '',
      Log: (...a) => log('  handler: ' + a.join(' ')),
      Wait: () => {},
      ProceedSymlink: () => true,
      HideDesktop: () => {}, HideTaskBar: () => {}, SetProtoInputMultipleControllers: () => {},
      KillProcessesMatchingWindowName: () => true, KillProcessesMatchingProcessName: () => true,
      RandomInt: (a, b) => a + Math.floor(Math.random() * (b - a)),
      RandomString: (n, lower) => { const s = crypto.randomBytes(n).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, n); return lower ? s.toLowerCase() : s; },
      ConvertToInt: (x) => parseInt(x, 10), ConvertToString: (x) => String(x),
      ToUpperCase: (x) => String(x).toUpperCase(), ToLowerCase: (x) => String(x).toLowerCase(),
      ConvertToBytes: (x) => { if (typeof x === 'string') return [...Buffer.from(x, 'latin1')]; const b = Buffer.alloc(4); Number.isInteger(x) ? b.writeInt32LE(x) : b.writeFloatLE(x); return [...b]; },
      GetFileName: (p) => Path.GetFileName(p),
      FindFiles: (root, name) => listTree(root, name, true, false),
      FindFilePartialName: (root, parts) => listTree(root, '*', true, false).filter((f) => listOf(parts).some((q) => Path.GetFileName(f).includes(q))),
      SearchSubFolder: (dir, pat) => listTree(dir, '*', false, true).find((d) => d.includes(pat)) || '',
      SearchSubFolders: (dir, pat) => listTree(dir, '*', false, true).filter((d) => d.includes(pat)),
      CopyFolder: (s, d) => { fs.cpSync(L(s), writable(d), { recursive: true, dereference: true }); return true; },
      MoveFolder: (s, d) => { fs.renameSync(writable(s), writable(d)); return true; },
      CopyScriptFolder: (d) => { fs.cpSync(scriptFolder, writable(d), { recursive: true, dereference: true }); return true; },
      BackupFile: () => true,   // instanced files are private copies; originals are backed up on write
      ModifiedDate: (f, y, mo, d, h = 0, mi = 0, s = 0) => { const t = new Date(y, mo - 1, d, h, mi, s); fs.utimesSync(L(f), t, t); },
      CreatedDate: () => {},
      ExtractZip: (zip, dest) => { const d = L(dest); if (cur) materialize(cur.instRoot, d); fs.mkdirSync(d, { recursive: true }); execFileSync('unzip', ['-o', '-q', L(zip), '-d', d]); return true; },
      EditZipFile: () => { warnOnce('Context.EditZipFile'); return false; },

      WriteTextFile: (p, ...lines) => { const lp = writable(p); const ls = lines.flat(); fs.writeFileSync(lp, ls.slice(0, -1).map((l) => l + T.CRLF).join('') + (ls.length ? ls[ls.length - 1] : '')); return true; },
      FindLineNumberInTextFile: (p, value, type) => { const ls = T.readAllLines(L(p)); const i = ls.findIndex((l) => T.matches(l, String(value), type)); return i < 0 ? -1 : i + 1; },
      RemoveLineInTextFile: (p, what, type, encoding) => {
        const ls = T.readAllLines(L(p), typeof type === 'string' ? type : encoding);
        let out;
        if (typeof what === 'number') { if (what < 1 || what > ls.length) return false; const victim = ls[what - 1]; out = ls.filter((l) => l !== victim); }
        else out = ls.filter((l) => !T.matches(l, String(what), type));
        T.writeAllLines(writable(p), out, typeof type === 'string' ? type : encoding);
        return true;
      },
      ReplaceLinesInTextFile: (p, newLines, encoding) => {
        const ls = T.readAllLines(L(p), encoding);
        for (const item of listOf(newLines)) {
          const i = String(item).indexOf('|'); const n = parseInt(String(item).slice(0, i), 10);
          if (n > 0 && n <= ls.length) ls[n - 1] = String(item).slice(i + 1).split('|')[0];
        }
        T.writeAllLines(writable(p), ls, encoding);
        return true;
      },
      ReplacePartialLinesInTextFile: (p, newLines, encoding) => {
        const ls = T.readAllLines(L(p), encoding);
        for (const item of listOf(newLines)) {
          const [n, pat, val] = String(item).split('|');
          if (+n > 0 && +n <= ls.length) ls[+n - 1] = ls[+n - 1].replace(new RegExp(pat, 'g'), val.replace(/\$(\d)/g, '$$$1'));
        }
        T.writeAllLines(writable(p), ls, encoding);
        return true;
      },
      EditTextFile: (p, refLines, newLines, encoding) => {
        const ls = T.readAllLines(L(p), encoding);
        listOf(refLines).forEach((r, k) => { const i = ls.findIndex((l) => l.includes(r)); if (i >= 0) ls[i] = listOf(newLines)[k]; });
        T.writeAllLines(writable(p), ls, encoding);
        return true;
      },
      NewSaveInfo: (s, k, v) => new SaveInfo(s, k, v),
      ModifySaveFile: (installSavePath, saveFullPath, type, ...infos) => {
        const src = L(installSavePath);
        const dst = writable(saveFullPath);
        infos = infos.flat();
        if (type === SaveType.CFG) { for (const i of infos) T.cfgSetProperty(fs.existsSync(dst) ? dst : src, dst, i.Key, i.Value); return true; }
        if (type !== SaveType.INI) throw new Error('ModifySaveFile: unsupported save type ' + type);
        if (src !== dst && fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst);
        for (const i of infos) T.iniWriteValue(dst, i.Section, i.Key, i.Value);
        return true;
      },
      HexEdit: (f, addr, bytes) => T.hexEdit(writable(f), addr, listOf(bytes)),
      PatchFile: (o, p, find, repl) => { const src = L(o); const buf = fs.readFileSync(src); const dst = writable(p); fs.writeFileSync(dst, buf); return T.patchFile(dst, dst, typeof find === 'string' ? find : listOf(find), typeof repl === 'string' ? repl : listOf(repl)); },
      PatchFileFindAll: (o, p, find, repl) => { const buf = fs.readFileSync(L(o)); const dst = writable(p); fs.writeFileSync(dst, buf); return T.patchFileFindAll(dst, dst, listOf(find), listOf(repl)); },
      PatchFileFindPattern: (o, p, a, b, c, d) => { const buf = fs.readFileSync(L(o)); const dst = writable(p); fs.writeFileSync(dst, buf); return T.patchFileFindPattern(dst, dst, a, b, c, d); },
      ChangeXmlNodeInnerTextValue: (p, xp, v) => { const lp = writable(p); return T.setXmlText(lp, xp, String(v)); },
      ChangeXmlNodeValue: (p, xp, v) => { const lp = writable(p); return T.setXmlText(lp, xp, String(v)); },
      ChangeXmlAttributeValue: (p, xp, attr, v) => { const lp = writable(p); return T.setXmlAttr(lp, xp, attr, String(v)); },

      // Registry: collected and imported into the player's prefix right before launch.
      EditRegKey: (base, key, name, value, type) => actions.reg.push({ op: 'set', base, key, name, value, type }),
      EditRegKeyNoBackup: (base, key, name, value, type) => actions.reg.push({ op: 'set', base, key, name, value, type }),
      CreateRegKey: (base, key, sub) => actions.reg.push({ op: 'key', base, key: sub ? `${key}\\${sub}` : key }),
      DeleteRegKey: (base, key, sub) => actions.reg.push({ op: 'del', base, key: sub ? `${key}\\${sub}` : key }),
      DeleteRegKeyValues: (base, key, names) => listOf(names).forEach((name) => actions.reg.push({ op: 'delv', base, key, name })),
      ReadRegKey: () => null,

      // Programs to run in the player's prefix before the game starts.
      StartProcess: (p, args) => { actions.preLaunch.push({ exe: L(p), args: String(args || '') }); return true; },
      RunAdditionalFiles: (files, changeWorkingDir) => {
        for (let f of listOf(files)) {
          f = String(f);
          if (f.includes('|')) { const [who, name] = f.split('|'); if (who.toLowerCase() !== 'all' && +who !== player.PlayerID + 1) continue; f = name; }
          else if (player.PlayerID > 0) continue;
          // A program in the real game folder is started from the player's copy of that folder: the
          // real one is read-only in the sandbox, and servers that write logs next to themselves fail.
          let exe = L(f);
          const own = path.join(env.instRoot, path.relative(env.origRoot, exe));
          if (exe.startsWith(env.origRoot + '/') && fs.existsSync(own)) exe = own;
          actions.preLaunch.push({ exe, args: '' });
        }
      },
    });
    const known = new Set(Object.keys(ctx));
    const proxy = new Proxy(ctx, {
      get(t, k) {
        if (k in t || typeof k === 'symbol') return t[k];
        // Jint resolves .NET members case-insensitively (Context.options == Context.Options)
        const lk = String(k).toLowerCase();
        const alt = Object.keys(t).find((x) => x.toLowerCase() === lk);
        if (alt) return t[alt];
        if (!known.has(k)) warnOnce(`Context.${k}`);
        return undefined;
      },
    });
    return { ctx: proxy, raw: ctx, actions, env };
  }

  // ---------------------------------------------------------------- the script itself
  const sandbox = {
    Game: game, Hub, Nucleus, System: SystemProxy, ProtoInput: inert('ProtoInput', () => {}),
    Handler: new Proxy({}, { get: (t, k) => (k === 'Version' || k === 'Id' ? Hub.Handler[k] : inert(`Handler.${String(k)}`, warnOnce)) }),
    Context: undefined, Player: undefined, PlayerList: [],
    console: { log: (...a) => log('  handler: ' + a.join(' ')) },
  };
  vm.createContext(sandbox);
  // C# idioms used on values from the API: arrays have .Length/.Count, strings have
  // .Contains/.StartsWith/.EndsWith/.ToLower/.ToUpper/.Substring/.Trim.
  vm.runInContext(`
    Object.defineProperty(Array.prototype, 'Length', { get() { return this.length; } });
    Object.defineProperty(Array.prototype, 'Count', { get() { return this.length; } });
    Object.defineProperty(String.prototype, 'Length', { get() { return this.length; } });
    String.prototype.Contains = function (s) { return this.indexOf(s) >= 0; };
    String.prototype.StartsWith = function (s) { return this.startsWith(s); };
    String.prototype.EndsWith = function (s) { return this.endsWith(s); };
    String.prototype.ToLower = function () { return this.toLowerCase(); };
    String.prototype.ToUpper = function () { return this.toUpperCase(); };
    String.prototype.Substring = function (a, n) { return n === undefined ? this.substring(a) : this.substr(a, n); };
    String.prototype.Trim = function () { return this.trim(); };
    String.prototype.Replace = function (a, b) { return this.split(a).join(b); };
    String.prototype.Split = function (c) { return this.split(c); };
    String.prototype.IndexOf = function (s) { return this.indexOf(s); };
  `, sandbox);
  try {
    vm.runInContext(src, sandbox, { filename: 'handler.js' });
  } catch (e) {
    // Nucleus's engine (Jint) accepts a `let` redeclared by `var` in the same scope; V8 does not.
    if (!(e instanceof SyntaxError || e.name === 'SyntaxError') || !/already been declared/.test(e.message)) throw e;
    vm.runInContext(src.replace(/\blet(\s+[A-Za-z_$])/g, 'var$1'), sandbox, { filename: 'handler.js' });
  }
  if (!game.ExecutableName && Array.isArray(game.ExecutableNames)) game.ExecutableName = game.ExecutableNames[0];

  function runPlay(c, player, env) {
    cur = { ctx: c.ctx, player, cDrive: env.prefixDrive, instRoot: env.instRoot, origRoot: env.origRoot, game };
    sandbox.Context = c.ctx;
    sandbox.Player = player;
    sandbox.PlayerList = env.players;
    try {
      if (typeof game.Play === 'function') vm.runInContext('Game.Play()', sandbox, { filename: 'handler.js' });
    } finally { cur = null; }
  }
  function withPlayer(c, player, env, fn) {
    cur = { ctx: c.ctx, player, cDrive: env.prefixDrive, instRoot: env.instRoot, origRoot: env.origRoot, game };
    try { return fn(); } finally { cur = null; }
  }

  return { game, ctxFor, runPlay, withPlayer, ignored: warned };
}

function ratio(w, h) { const g = (a, b) => (b ? g(b, a % b) : a); const d = g(w, h) || 1; return `${w / d}:${h / d}`; }

// .reg file for EditRegKey & co, imported with `reg import` inside the prefix.
function regFile(entries) {
  const hive = (b) => ({ HKEY_CURRENT_USER: 'HKEY_CURRENT_USER', HKCU: 'HKEY_CURRENT_USER', HKEY_LOCAL_MACHINE: 'HKEY_LOCAL_MACHINE', HKLM: 'HKEY_LOCAL_MACHINE', HKEY_USERS: 'HKEY_USERS', HKEY_CLASSES_ROOT: 'HKEY_CLASSES_ROOT' })[String(b).toUpperCase()] || String(b);
  const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const hex = (bytes) => bytes.map((b) => (b & 255).toString(16).padStart(2, '0')).join(',');
  const lines = ['Windows Registry Editor Version 5.00', ''];
  for (const e of entries) {
    const k = `${hive(e.base)}\\${String(e.key).replace(/^\\+/, '')}`;
    if (e.op === 'del') { lines.push(`[-${k}]`, ''); continue; }
    lines.push(`[${k}]`);
    if (e.op === 'delv') lines.push(`${q(e.name)}=-`);
    if (e.op === 'set') {
      const t = +e.type, v = e.value;
      let val;
      if (t === RegType.DWord) val = 'dword:' + (Number(v) >>> 0).toString(16).padStart(8, '0');
      else if (t === RegType.QWord) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); val = 'hex(b):' + hex([...b]); }
      else if (t === RegType.Binary) val = 'hex:' + hex(Array.isArray(v) ? v : [...Buffer.from(String(v).replace(/[\s,-]/g, ''), 'hex')]);
      else if (t === RegType.ExpandString) val = 'hex(2):' + hex([...Buffer.from(String(v) + '\0', 'utf16le')]);
      else if (t === RegType.MultiString) val = 'hex(7):' + hex([...Buffer.from(listOf(v).join('\0') + '\0\0', 'utf16le')]);
      else val = q(v);
      lines.push(`${e.name === '' || e.name === null ? '@' : q(e.name)}=${val}`);
    }
    lines.push('');
  }
  return lines.join('\r\n');
}

module.exports = { loadHandler, regFile, SaveType, Folder };
