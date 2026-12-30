// Goldberg Steam emulator setup for one instance, following Nucleus's
// SteamFunctions.UseGoldberg: every steam_api(64).dll under the instance folder is
// replaced by Goldberg, with a settings folder giving this player's name and SteamID.
'use strict';
const fs = require('fs');
const path = require('path');
const { materialize } = require('./instance');

function findSteamApis(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) { try { isDir = fs.statSync(p).isDirectory(); } catch { continue; } }
    if (isDir) findSteamApis(p, out);
    else if (/^steam_api(64)?\.dll$/i.test(e.name)) out.push(p);
  }
  return out;
}

function put(instRoot, file, content) {
  materialize(instRoot, file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (Buffer.isBuffer(content) || typeof content === 'string') fs.writeFileSync(file, content);
}
function copyIn(instRoot, src, dst) {
  materialize(instRoot, dst);
  try { fs.unlinkSync(dst); } catch { /* absent */ }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

// game: Game settings; inst: { root (instance folder), origRoot, exePath, player, envRoot (player's
// user profile dir in their prefix), isolated (on a private LAN without internet) }; gb: Goldberg
// utils dir. Returns changes for launch.
function setupGoldberg(game, inst, gb, log) {
  const lang = game.GoldbergLanguage || 'english';
  const nick = inst.player.Nickname;
  const sid = String(inst.player.SteamID);
  const globalSettings = path.join(inst.envRoot, 'AppData/Roaming/Goldberg SteamEmu Saves/settings');
  const result = {};

  if (game.GoldbergExperimentalSteamClient) {
    // ColdClientLoader: the loader starts the game with Goldberg's steamclient.
    const exeDir = path.dirname(inst.exePath);
    const sc = path.join(gb, 'experimental_steamclient');
    for (const f of ['steamclient.dll', 'steamclient64.dll', 'steamclient_loader.exe']) copyIn(inst.root, path.join(sc, f), path.join(exeDir, f));
    put(inst.root, path.join(exeDir, 'ColdClientLoader.ini'), [
      '#My own modified version of ColdClientLoader originally by Rat431', '[SteamClient]',
      `Exe=${game.ExecutableName}`, 'ExeRunDir=.', `ExeCommandLine=${inst.startArguments || ''}`,
      `AppId=${game.SteamID}`, '', 'SteamClientDll=steamclient.dll', 'SteamClient64Dll=steamclient64.dll',
    ].join('\r\n'));
    let settings = path.join(exeDir, 'settings');
    if (game.GoldbergNoLocalSave) settings = globalSettings;
    else put(inst.root, path.join(exeDir, 'local_save.txt'), '');
    put(inst.root, path.join(settings, 'user_steam_id.txt'), sid);
    put(inst.root, path.join(settings, 'account_name.txt'), nick);
    put(inst.root, path.join(settings, 'language.txt'), lang);
    result.exePath = path.join(exeDir, 'steamclient_loader.exe');
    result.clearArgs = true;
    return result;
  }

  const sub = game.GoldbergExperimental ? 'experimental' : '';
  const dlls = game.CustomSteamApiDllPath && game.CustomSteamApiDllPath.length
    ? game.CustomSteamApiDllPath.map((p) => path.join(inst.root, String(p).replace(/\\/g, '/')))
    // Nucleus searches the original install and writes into the same place in the instance
    // (the handler usually excludes steam_api*.dll from linking for exactly this).
    : findSteamApis(inst.origRoot).map((p) => path.join(inst.root, path.relative(inst.origRoot, p)));
  if (!dlls.length) { log('Goldberg: no steam_api(64).dll found in the game, not used'); return result; }
  const seen = new Set();
  for (const dll of dlls) {
    const dir = path.dirname(dll);
    const is64 = /64\.dll$/i.test(dll);
    const target = path.join(dir, is64 ? 'steam_api64.dll' : 'steam_api.dll');
    if (game.GoldbergExperimental && game.GoldbergExperimentalRename && fs.existsSync(target)) {
      copyIn(inst.root, fs.realpathSync(target), path.join(dir, is64 ? 'cracksteam_api64.dll' : 'cracksteam_api.dll'));
    }
    copyIn(inst.root, path.join(gb, sub, is64 ? 'steam_api64.dll' : 'steam_api.dll'), target);
    if (game.GoldbergExperimental) {
      copyIn(inst.root, path.join(gb, 'experimental/steamclient.dll'), path.join(dir, 'steamclient.dll'));
      copyIn(inst.root, path.join(gb, 'experimental/steamclient64.dll'), path.join(dir, 'steamclient64.dll'));
    }
    if (seen.has(dir)) continue;
    seen.add(dir);
    const settings = game.UseNucleusEnvironment && game.GoldbergNoLocalSave ? globalSettings : path.join(dir, 'settings');
    for (const [f, v] of [['account_name.txt', nick], ['user_steam_id.txt', sid], ['language.txt', lang]]) {
      // Side by side: in the player's own Windows folder, where Goldberg looks. Next to the program it could
      // be mixed up with the game's own Settings folder. What is there stays: saves can depend on the ID.
      if (!game.SoloPrefix) put(inst.root, path.join(settings, f), v);
      else {
        if (!fs.existsSync(path.join(globalSettings, f))) { fs.mkdirSync(globalSettings, { recursive: true }); fs.writeFileSync(path.join(globalSettings, f), v); }
        if (!fs.existsSync(path.join(inst.origRoot, path.relative(inst.root, settings)))) fs.rmSync(path.join(settings, f), { force: true });
      }
    }
    if (game.SoloPrefix) try { fs.rmdirSync(settings); } catch { /* not there, or the game's own */ }
    if (!game.GoldbergIgnoreSteamAppId) put(inst.root, path.join(dir, 'steam_appid.txt'), String(game.SteamID || ''));
    if (!game.GoldbergNoLocalSave) put(inst.root, path.join(dir, 'local_save.txt'), '');
    // Experimental Goldberg makes the game's connect() to any non-LAN address fail. WebRTC-based games
    // (Halo MCC) find their own LAN address with a UDP connect() to 8.8.8.8, which sends nothing; when
    // that fails they have no address to offer, so players see each other but cannot join. A private
    // LAN has no internet to block, so turn the check off there.
    if (game.GoldbergExperimental && inst.isolated) put(inst.root, path.join(dir, 'disable_lan_only.txt'), '');
    if (game.GoldbergNeedSteamInterface) {
      const orig = path.join(fs.realpathSync(path.dirname(game._origExePath)), 'steam_interfaces.txt');
      if (fs.existsSync(orig)) copyIn(inst.root, orig, path.join(dir, 'steam_interfaces.txt'));
      else log('Goldberg: steam_interfaces.txt requested but none found; continuing without it');
    }
  }
  log(`Goldberg: replaced ${dlls.length} steam_api dll(s) as ${nick} (${sid})`);
  return result;
}

// For a player on the real Steam client: the game's own steam_api(64).dll in their instance
// (handlers keep it out of the linked copy so that Goldberg's can go in).
function useRealSteam(game, inst, log) {
  const dlls = findSteamApis(inst.origRoot);
  for (const src of dlls) {
    const dst = path.join(inst.root, path.relative(inst.origRoot, src));
    copyIn(inst.root, fs.realpathSync(src), dst);
    // Started outside Steam, a game's SteamAPI_RestartAppIfNecessary() would quit and ask Steam to
    // relaunch it; steam_appid.txt next to the dll turns that check off.
    if (game.SteamID) put(inst.root, path.join(path.dirname(dst), 'steam_appid.txt'), String(game.SteamID));
  }
  log(`player ${inst.player.PlayerID + 1}: uses your Steam account (${inst.player.Nickname}); the game's own Steam files are kept`);
}

module.exports = { setupGoldberg, useRealSteam };
