'use strict';
const hex = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

module.exports = {
  name: 'Halo: The Master Chief Collection',
  match: { steamId: [976730] },
  patches: [{
    name: 'network set to LAN',
    manual: 'choose LAN in Settings > Network in every window',
    // Halo never saves Settings > Network: the constructor of its session object always writes 0
    // (Xbox Live), and only the menu changes it. Start it at 1 (LAN); the menu still works.
    //   mov [rsi+0xe88], r12d (0)      ->  mov qword [rsi+0xe88], 1   (also clears 0xe8c)
    //   mov [rsi+0xe8c], r12b (0)          mov [rsi+0xe90], r12d
    //   mov [rsi+0xe90], r12d (0)          nop
    find: hex('4489a6880e0000 4488a68c0e0000 4489a6900e0000'),
    put: hex('48c786880e000001000000 4489a6900e0000 0f1f00'),
  }],
  accountId: /^253\d{13}$/,   // on the user's own account, save folders are named after the Xbox ID
};
