'use strict';
const fs = require('fs');
const path = require('path');

// ThirteenAG's widescreen fix (GPL 3.0), as in github.com/ErjonKurti/NFS-MW-Widescreen. The handler has one
// from 2018, which cuts the menus off in a narrow part of the screen; this one makes them fit. The newest one
// does not take a size, and starts at 200x320 in a narrow part.
const FIX = 'NFSMostWanted.WidescreenFix';
const URL = `https://raw.githubusercontent.com/ErjonKurti/NFS-MW-Widescreen/9747482378e771eac7483f5c0a245497181c4050/scripts/${FIX}`;
const FILES = {
  [`${FIX}.asi`]: [`${URL}.asi`, '16623de8f6b05a7114ce8c2bf694ab0dfa6c9bbff482916216173bf5d25a1205'],
  [`${FIX}.ini`]: [`${URL}.ini`, '87d636d1afaee0ff2425b21ef671651b3432232cb1ba458521b20aed73537948'],
};

module.exports = {
  // The handler's winmm.dll loads its mods. Without them the game stays 4:3, does not know the controller's
  // buttons, and closes in a narrow part of the screen.
  dlls: ['winmm'],
  options: [{ key: 'ChimeraUnlockAll', name: 'Unlock everything', desc: 'All cars, parts and tracks, for everyone. Progress saved with it on can keep them.', value: false }],
  prepare({ instRoot, userDir, options, log, resolveCI, download, setIni }) {
    const scripts = resolveCI(path.join(instRoot, 'scripts')), at = (f) => resolveCI(path.join(scripts, f));
    // A widescreen fix in the game itself would be loaded as well. Only the link in the player's copy goes.
    for (const f of ['NFSMW2005_widescreen_fix.asi', 'nfsmw_res.ini']) try { if (fs.lstatSync(at(f)).isSymbolicLink()) fs.unlinkSync(at(f)); } catch { /* not there */ }
    const extra = at('NFSMWExtraOptionsSettings.ini');
    // The same name is also a hotkey, above it in [Hotkeys].
    const own = fs.readFileSync(extra, 'latin1'), cut = own.indexOf('[Gameplay]');
    let text = own.slice(0, cut) + setIni(own.slice(cut), { UnlockAllThings: options.ChimeraUnlockAll ? 1 : 0 });
    const dir = download(FIX, FILES, log);
    if (dir) {
      const old = fs.readFileSync(at(`${FIX}.ini`), 'latin1'), size = (k) => (new RegExp(`^${k}\\s*=\\s*(\\d+)`, 'm').exec(old) || [0, 0])[1];   // from the handler
      fs.copyFileSync(path.join(dir, `${FIX}.asi`), at(`${FIX}.asi`));
      fs.writeFileSync(at(`${FIX}.ini`), setIni(fs.readFileSync(path.join(dir, `${FIX}.ini`), 'latin1'),
        { ResX: size('ResX'), ResY: size('ResY'), HUDWidescreenMode: size('ResX') / size('ResY') < 1.3 ? 0 : 1,   // in a narrow part, 1 puts the dials over the car
          WriteSettingsToFile: 1, ImproveGamepadSupport: 1, SkipIntro: options.Intro === 'No' ? 0 : 1 }), 'latin1');
    } else fs.writeFileSync(at(`${FIX}.ini`), setIni(fs.readFileSync(at(`${FIX}.ini`), 'latin1'), { CustomUserFilesDirectoryInGameDir: 0 }), 'latin1');
    // The handler's profile (NUCLEUS: all cars, controller buttons set) goes where the player's saves are.
    const from = resolveCI(path.join(instRoot, '1/NFS Most Wanted')), to = resolveCI(path.join(userDir, 'Documents/NFS Most Wanted'));
    for (const f of ['NUCLEUS', 'Settings.ini']) if (fs.existsSync(path.join(from, f)) && !fs.existsSync(resolveCI(path.join(to, f)))) fs.cpSync(path.join(from, f), path.join(to, f), { recursive: true });
    fs.writeFileSync(extra, text, 'latin1');
  },
  // A profile is a file in a folder of the same name. In a download it can be anywhere, or without its folder.
  saveName(rel) {
    const [name, dir] = rel.split('/').reverse();
    if (dir && dir.toLowerCase() === name.toLowerCase()) return `${dir}/${name}`;
    return name.includes('.') ? null : `${name}/${name}`;
  },
  saves: 'Documents/NFS Most Wanted',   // its handler names no save folder
};
