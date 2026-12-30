'use strict';
const path = require('path');
const os = require('os');

const DATA = process.env.CHIMERA_DATA || path.join(os.homedir(), '.local/share/chimera-launcher');
const CONFIG = process.env.CHIMERA_CONFIG || path.join(os.homedir(), '.config/chimera-launcher');

module.exports = {
  DATA,
  CONFIG,
  handlers: path.join(DATA, 'handlers'),        // <handlerId>/handler.js + package assets
  content: path.join(DATA, 'content'),          // <GUID>/Instance<N>: instanced game folders
  prefixes: path.join(DATA, 'prefixes'),        // p<N>: one Wine prefix per player, shared by most games (lib/fixes.js)
  utils: path.join(DATA, 'utils'),              // Goldberg etc. from the Nucleus repo
  backups: path.join(DATA, 'backups'),          // originals of any file a handler edits outside its instance
  saves: path.join(DATA, 'saves'),              // <GUID>/: people's saves and earlier copies (lib/saves.js)
  steamRoot: process.env.STEAM_ROOT || path.join(os.homedir(), '.local/share/Steam'),
  protonPath: process.env.PROTONPATH || path.join(os.homedir(), '.local/share/Steam/compatibilitytools.d/GE-Proton11-5-x86_64'),
  umuRun: process.env.UMU_RUN || 'umu-run',
};
