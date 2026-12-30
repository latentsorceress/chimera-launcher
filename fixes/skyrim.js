'use strict';
// Save1_<character id>_1_<name in hex>_<place>_<played>_<date>_...
const FILE = /_([0-9A-F]{8})_\d_((?:[0-9A-F]{2})+)_.*?_(\d{14})_/i;

module.exports = {
  name: 'Skyrim Special Edition',
  match: { exe: ['skyrimse.exe', 'skyrimselauncher.exe', 'skse64_loader.exe', 'skyrimtogether.exe'], steamId: [489830] },
  character(file) {
    const m = FILE.exec(file); if (!m) return null;
    const at = m[3].match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/);
    return { id: m[1].toUpperCase(), name: Buffer.from(m[2], 'hex').toString('utf8'), at: Date.UTC(at[1], at[2] - 1, at[3], at[4], at[5], at[6]) };
  },
  companion: /\.skse$/i,   // belongs to the .ess of the same name
};
