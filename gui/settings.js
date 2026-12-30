// The Settings screen. Loaded after app.js and library.js.
'use strict';

function openSettings() { S.back = S.screen; S.screen = 'settings'; S.setFocus = 0; }
const onOff = (v) => (v ? 'On' : 'Off');
const rescan = () => loadGames();
const THEMES = [['midnight', 'Midnight'], ['black', 'Black'], ['ember', 'Ember'], ['forest', 'Forest'], ['arcade', 'Arcade'], ['light', 'Light']];
const nextTheme = (d = 1) => saveSetting({ theme: THEMES[(THEMES.findIndex((t) => t[0] === S.settings.theme) + d + THEMES.length) % THEMES.length][0] });
const BROWSERS = { auto: 'Automatic', chromium: 'Chromium', firefox: 'Firefox' };
const nextBrowser = (d = 1) => { const k = Object.keys(BROWSERS); return saveSetting({ browser: k[(k.indexOf(S.settings.browser) + d + k.length) % k.length] }); };
function settingsItems() {
  const s = S.settings, flip = (k, scan) => async () => { await saveSetting({ [k]: !s[k] }); if (scan) rescan(); };
  const items = [{ title: 'Looks', label: 'Theme', value: (THEMES.find((t) => t[0] === s.theme) || [])[1], sub: 'Left and right show each one', act: () => nextTheme(), change: nextTheme },
    { label: 'Poster size', value: (POSTERS.find((p) => p[0] === s.posters) || [])[1], sub: 'Also X on the main screen', act: () => nextPoster(), change: nextPoster },
    { label: 'Browser', value: BROWSERS[s.browser], sub: 'What shows Chimera. Used from the next start', act: () => nextBrowser(), change: nextBrowser }];
  const n = everyGame().filter((g) => g.hidden).length;
  if (!SAVES_ONLY) items.push({ title: 'Screens', label: 'Which screens to play on', open: true, value: 'Change…', sub: 'For playing alone, and for each player in split screen', act: () => openScreens() });
  items.push({ title: 'Games', label: 'What to show', open: true, value: n ? `${n} hidden` : 'Everything', sub: 'Choose which games are in the library', act: openShown });
  items.push({ title: 'Saves', label: 'Folder for exported saves', open: true, value: 'Change…', sub: s.exports, act: () => pickFolder({ title: 'Where should exported saves go?', use: async (p) => { await saveSetting({ exports: p }); toast('New exports go there. Earlier ones stay where they are.', 'good'); } }) });
  if (!s.exportsDefault) items.push({ label: 'Back to the default folder for exports', sub: 'Game Saves in your home folder', act: () => saveSetting({ exports: null }) });
  if (SAVES_ONLY) return items;
  return [...items,
    ...s.folders.map((f, i) => ({ title: i ? '' : 'Game folders', label: f, sub: 'Looks at each game folder in here', act: () => confirmBox('Stop looking in this folder?', `${f}\nNothing in it is deleted.`, [
      { label: 'Stop looking here', act: async () => { await saveSetting({ folders: s.folders.filter((x) => x !== f) }); rescan(); } }, { label: 'Cancel', act: () => {} }]) })),
    { title: s.folders.length ? '' : 'Game folders', label: 'Add a folder…', sub: 'The folder that holds your games, or one game', act: () => pickFolder({ title: 'Where are your games?', use: async (p) => { await saveSetting({ folders: [...S.settings.folders, p] }); toast(`Added ${p}`, 'good'); rescan(); } }) },
    ...(s.defaults ? [] : [{ label: 'Back to the default folders', sub: 'A Games folder in your home folder and on each drive', act: async () => { await saveSetting({ folders: null }); rescan(); } }]),
    { title: 'Split screen', label: 'Get scripts…', sub: 'Every Nucleus script on hub.splitscreen.me. A game you have also offers its own on its page', act: () => openHub() },
    { title: 'Library', label: 'Look again now', sub: 'After installing or moving a game', act: async () => { await loadGames(true); toast('Looking for games…'); } },
  ];
}

// Settings > What to show. The games that are hidden when it opens come first, and nothing moves while it is open.
const everyGame = () => [...new Map((SAVES_ONLY ? S.all : S.entries).map((g) => [g.key, g])).values()];
function openShown() {
  S.shown = { focus: 0, order: everyGame().sort((a, b) => Number(b.hidden) - Number(a.hidden)).map((g) => g.key) };
  S.screen = 'shown';
}
function shownItems() {
  const s = S.settings, flip = (k) => async () => { await saveSetting({ [k]: !s[k] }); await loadGames(); };
  const all = everyGame(), order = S.shown.order;
  const games = [...order.map((k) => all.find((g) => g.key === k)).filter(Boolean), ...all.filter((g) => !order.includes(g.key))];
  const row = (label, k, sub, title) => ({ title, label, value: onOff(s[k]), sub, act: flip(k), change: flip(k) });
  return [...(SAVES_ONLY ? [] : [row('Games from Steam', 'steam', 'Everything installed in Steam', 'Where from'), row('Games from Lutris', 'lutris', 'Everything installed in Lutris')]),
    row('Hide what is hidden in Steam or Lutris', 'followHidden', 'A choice you make below comes first', SAVES_ONLY ? 'Where from' : ''),
    ...games.map((g, i) => {
      const act = async () => { await api('/api/hide', { key: g.key, hidden: !g.hidden }); await loadGames(); };
      return { title: i ? '' : 'Games', label: g.name || g.game, value: g.hidden ? 'Hidden' : 'Shown', off: g.hidden, sub: g.hidden && g.hiddenBy ? `Hidden in ${g.hiddenBy}` : g.source === 'Folder' ? 'On this PC' : g.source || '', act, change: act };
    })];
}

// A screen of rows: items() gives them, at is where the focus is kept, back leaves the screen.
const rowScreen = (title, items, at, back) => ({
  render: () => header(title) + `<main><div class="saves"><div class="menu">${items().map((it, i) => `${it.title ? `<p class="section-title">${esc(it.title)}</p>` : ''}<div class="row${it.off ? ' off' : ''}" data-f="${i}"><span class="name">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${it.value ? `<span class="value">${it.open ? '' : '<span class="arrow">◀</span>'}${esc(it.value)}${it.open ? '' : '<span class="arrow">▶</span>'}</span>` : ''}</div>`).join('')}</div></div></main>`
    + footer(hint('a', 'Select'), hint('dpad', 'Change'), hint('b', 'Back')),
  focusKey: () => String(at()),
  setFocus(k) { at(Number(k)); },
  async onButton(pad, btn) {
    const list = items();
    if (at() >= list.length) at(list.length - 1);
    const it = list[at()];
    if (btn === 'up' || btn === 'down') { at(listMove(list.length, at(), btn)); return; }
    if (btn === 'b') { S.screen = back(); return; }
    if (btn === 'a') await it.act();
    else if ((btn === 'left' || btn === 'right') && it.change) await it.change(btn === 'right' ? 1 : -1);
    render();
  },
});
SCREENS.settings = rowScreen('Settings', settingsItems, (n) => (n === undefined ? S.setFocus : (S.setFocus = n)), () => (['settings', 'shown', 'screens'].includes(S.back) ? 'library' : S.back));
SCREENS.shown = rowScreen('What to show', shownItems, (n) => (n === undefined ? S.shown.focus : (S.shown.focus = n)), () => 'settings');
