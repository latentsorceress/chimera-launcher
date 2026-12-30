// The Settings screen. Loaded after app.js and library.js.
'use strict';

function openSettings() { S.back = S.screen; S.screen = 'settings'; S.setFocus = 0; }
const onOff = (v) => (v ? 'On' : 'Off');
const rescan = () => loadGames();
const THEMES = [['midnight', 'Midnight'], ['black', 'Black'], ['ember', 'Ember'], ['forest', 'Forest'], ['arcade', 'Arcade'], ['light', 'Light']];
const nextTheme = (d = 1) => saveSetting({ theme: THEMES[(THEMES.findIndex((t) => t[0] === S.settings.theme) + d + THEMES.length) % THEMES.length][0] });
function settingsItems() {
  const s = S.settings, flip = (k, scan) => async () => { await saveSetting({ [k]: !s[k] }); if (scan) rescan(); };
  const items = [{ title: 'Looks', label: 'Theme', value: (THEMES.find((t) => t[0] === s.theme) || [])[1], sub: 'Left and right show each one', act: () => nextTheme(), change: nextTheme },
    { label: 'Poster size', value: (POSTERS.find((p) => p[0] === s.posters) || [])[1], sub: 'Also X on the main screen', act: () => nextPoster(), change: nextPoster }];
  if (!SAVES_ONLY) items.push({ title: 'Games', label: 'Look in Steam', value: onOff(s.steam), sub: 'All Steam libraries', act: flip('steam', true), change: flip('steam', true) },
    { label: 'Look in Lutris', value: onOff(s.lutris), sub: 'Everything installed in Lutris', act: flip('lutris', true), change: flip('lutris', true) });
  items.push({ label: 'Hide games that are hidden in Steam or Lutris', value: onOff(s.followHidden), sub: 'You can also hide and show each game yourself', act: flip('followHidden', true), change: flip('followHidden', true) });
  if (SAVES_ONLY) return items;
  return [...items,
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
    if (btn === 'b') { S.screen = S.back === 'settings' ? 'library' : S.back; return; }
    if (btn === 'a') await it.act();
    else if ((btn === 'left' || btn === 'right') && it.change) await it.change(btn === 'right' ? 1 : -1);
    render();
  },
};
