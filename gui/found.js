// Games found on this PC, solo split screen and the Settings screen. Loaded after app.js and saves.js.
'use strict';

const foundList = () => (S.settings.found ? S.found : []);
function foundTiles() {
  if (!foundList().length) return '';
  const first = S.games.length + 1;
  return `<p class="section-title">Found on this PC</p><div class="grid">${S.found.map((g, i) => {
    const h = g.handlers.find((x) => x.cover);
    const img = g.poster ? `/poster/${g.appid}` : h ? igdb(h.cover) : '';
    return `<div class="tile" data-f="${first + i}"><div class="art">${img ? `<img src="${img}" alt="" loading="lazy">` : ''}<span class="fallback">${img ? '' : esc(g.name)}</span>
      ${g.handlers.length ? '<span class="badge ok">Script</span>' : ''}</div><div class="label">${esc(g.name)}</div></div>`;
  }).join('')}</div>`;
}

function openFound(g, pad) {
  const warn = g.antiCheat ? '\nIt has anti-cheat, which can stop it from starting this way.' : '';
  choose(g.name, `${g.source === 'Folder' ? 'Found' : `From ${g.source}`} in ${g.root}${warn}`, [
    ...g.handlers.slice(0, 4).map((h) => ({ label: `Play together: ${h.title}`, sub: `Nucleus script${h.verified ? ' · verified' : ''} · ${h.downloads.toLocaleString()} downloads · by ${h.author}`, act: () => openDetail(h, pad) })),
    ...(g.exe ? [{ label: 'Solo split screen', sub: 'Everyone plays their own game, with separate saves. No LAN play needed', act: () => makeSolo({ key: g.key }, pad) },
      { label: 'Solo split screen with another program…', sub: `Instead of ${g.exe.slice(g.root.length + 1)}`, act: () => pickProgram(`key=${g.key}`, (rel) => makeSolo({ key: g.key, rel }, pad)) }]
      : g.handlers.length ? [] : [{ label: 'Nothing to start', sub: 'No Windows program was found. Install the Windows version of the game (in Steam: force Proton) to play it here', act: () => {} }]),
  ]);
}
async function makeSolo(body, pad, joined) {
  const { game } = await api('/api/solo', body);
  S.setup = null; S.screen = 'library';
  await loadGames();
  S.lib = Math.max(0, S.games.findIndex((x) => x.id === game.id));
  openSetup(S.games.find((x) => x.id === game.id) || game, pad, joined);
  render();
}
async function pickProgram(query, use) {
  const { programs } = await api('/api/programs?' + query);
  if (!programs.length) return toast('No programs were found in the game folder', 'error');
  choose('Which program starts the game?', 'The most likely one comes first.', programs.map((p) => ({ label: p.rel.split('/').pop(), sub: `${p.rel}${p.likely ? '' : ' · probably not the game'}`, act: () => use(p.rel) })));
}

// ---------------------------------------------------------------- settings
function openSettings() { S.back = S.screen; S.screen = 'settings'; S.setFocus = 0; }
const onOff = (v) => (v ? 'On' : 'Off');
const rescan = () => { S.found = []; loadFound(); };
function settingsItems() {
  const s = S.settings, flip = (k, scan) => async () => { await saveSetting({ [k]: !s[k] }); if (scan) rescan(); };
  const items = [{ title: 'Looks', label: 'Poster size', value: (POSTERS.find((p) => p[0] === s.posters) || [])[1], sub: 'Also X on the main screen', act: () => nextPoster(), change: nextPoster }];
  if (SAVES_ONLY) return items;
  return [...items,
    { title: 'Finding games', label: 'Show games found on this PC', value: onOff(s.found), sub: 'Under your games on the main screen, with the Nucleus scripts there are for them', act: flip('found'), change: flip('found') },
    { label: 'Look in Steam', value: onOff(s.steam), sub: 'All Steam libraries', act: flip('steam', true), change: flip('steam', true) },
    { label: 'Look in Lutris', value: onOff(s.lutris), sub: 'Games added to Lutris', act: flip('lutris', true), change: flip('lutris', true) },
    ...s.folders.map((f, i) => ({ title: i ? '' : 'Game folders', label: f, sub: 'Looks at each game folder in here', act: () => confirmBox('Stop looking in this folder?', `${f}\nNothing in it is deleted.`, [
      { label: 'Stop looking here', act: async () => { await saveSetting({ folders: s.folders.filter((x) => x !== f) }); rescan(); } }, { label: 'Cancel', act: () => {} }]) })),
    { title: s.folders.length ? '' : 'Game folders', label: 'Add a folder…', sub: 'The folder that holds your games, or one game', act: () => pickFolder({ title: 'Where are your games?', use: async (p) => { await saveSetting({ folders: [...S.settings.folders, p] }); toast(`Added ${p}`, 'good'); rescan(); } }) },
    ...(s.defaults ? [] : [{ label: 'Back to the default folders', sub: 'A Games folder in your home folder and on each drive', act: async () => { await saveSetting({ folders: null }); rescan(); } }]),
    { label: 'Look again now', sub: 'After installing or moving a game', act: async () => { await loadGames(true); toast('Looking for games…'); } },
  ];
}
SCREENS.settings = {
  render: () => header('Settings') + `<main><div class="saves"><div class="menu">${settingsItems().map((it, i) => `${it.title ? `<p class="section-title">${esc(it.title)}</p>` : ''}<div class="row" data-f="${i}"><span class="name">${esc(it.label)}<small>${esc(it.sub)}</small></span>${it.value ? `<span class="value"><span class="arrow">◀</span>${esc(it.value)}<span class="arrow">▶</span></span>` : ''}</div>`).join('')}</div></div></main>`
    + footer(hint('a', 'Select'), hint('dpad', 'Change'), hint('b', 'Back')),
  focusKey: () => String(S.setFocus),
  setFocus(k) { S.setFocus = Number(k); },
  async onButton(pad, btn) {
    const items = settingsItems();
    S.setFocus = Math.min(S.setFocus, items.length - 1);
    const it = items[S.setFocus];
    if (btn === 'up' || btn === 'down') { S.setFocus = listMove(items.length, S.setFocus, btn); return; }
    if (btn === 'b') { S.screen = S.back === 'settings' ? 'library' : S.back; S.lib = Math.min(S.lib, S.games.length); return; }
    if (btn === 'a') await it.act();
    else if ((btn === 'left' || btn === 'right') && it.change) await it.change(btn === 'right' ? 1 : -1);
    render();
  },
};
