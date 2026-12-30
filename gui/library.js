// The main screen (all games, split screen, saves) and a game's own page. Loaded after app.js.
'use strict';

const entryOf = (key) => S.entries.find((e) => e.key === key) || null;
const infoOf = (id) => S.all.find((g) => g.id === id) || null;
const imageOf = (e) => e.poster || igdb(e.igdb);
const hiddenCount = () => (SAVES_ONLY ? S.all : S.entries).filter((e) => e.hidden).length;
const sourceName = (e) => (e.source === 'Folder' ? 'On this PC' : e.source || 'Not found on this PC');
function lastPlayed(t) {
  if (!t) return '';
  const day = (x) => Math.floor((x - new Date(x).getTimezoneOffset() * 60000) / 864e5), ago = day(Date.now()) - day(t);
  return ago <= 0 ? 'Played today' : ago === 1 ? 'Played yesterday' : ago < 7 ? `Played ${ago} days ago` : 'Played ' + when(t);
}

// ---------------------------------------------------------------- main screen
// Tabs: Games is everything, Split screen what Nucleus and solo split screen offer, Saves the save
// manager (gui/saves.js). LB and RB switch.
const TABS = [['games', 'Games'], ['split', 'Split screen'], ['saves', 'Saves']];
const savesTab = () => S.tab === 'saves';
function setTab(step) {
  if (SAVES_ONLY) return;
  const i = TABS.findIndex((t) => t[0] === S.tab), to = Math.max(0, Math.min(TABS.length - 1, i + step));
  if (to !== i) { S.tab = TABS[to][0]; S.lib = 0; }
}
const tabs = () => (SAVES_ONLY ? '' : `<nav class="tabs">${glyph('lb')}${TABS.map(([k, name]) => `<span class="tab${S.tab === k ? ' on' : ''}" data-tab="${k}">${name}</span>`).join('')}${glyph('rb')}</nav>`);

// [{ title, tiles: [{ e } a game | { g } a game's saves | { add } ] }]: what the current tab shows.
function sections() {
  if (savesTab()) return [{ title: '', tiles: S.games.map((g) => ({ g })) }];
  const wanted = S.filter.toLowerCase(), list = visible(S.entries).filter((e) => e.name.toLowerCase().includes(wanted));
  if (S.tab === 'split') {
    return [{ title: 'Ready to play', tiles: [...list.filter((e) => e.ids.length).map((e) => ({ e })), { add: true }] },
      { title: 'Nucleus has a script for these', tiles: list.filter((e) => !e.ids.length && e.handlers.length).map((e) => ({ e })) }];
  }
  if (wanted) return [{ title: `Games with “${S.filter}”`, tiles: list.map((e) => ({ e })) }];
  const recent = list.filter((e) => e.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 8);
  if (list.length <= recent.length + 2) return [{ title: '', tiles: list.map((e) => ({ e })) }];
  return [{ title: 'Recently played', tiles: recent.map((e) => ({ e })) }, { title: 'All games', tiles: list.map((e) => ({ e })) }];
}
const allTiles = () => sections().flatMap((s) => s.tiles);

function tile(t, i) {
  if (t.add) return `<div class="tile add" data-f="${i}"><div class="art"><span class="plus">+</span><span>Get scripts</span></div><div class="label">From the Nucleus hub</div></div>`;
  const name = t.g ? t.g.game : t.e.name, img = t.g ? (t.g.hasCover ? `/art/${t.g.id}` : '') : imageOf(t.e);
  const solo = t.g ? t.g.solo : t.e.ids.length > 0 && t.e.ids.every((id) => (infoOf(id) || {}).solo);
  const missing = t.e && t.e.ids.length && !t.e.playWith && t.e.ids.every((id) => !(infoOf(id) || {}).exe);
  const badge_ = (t.g || t.e).hidden ? 'Hidden' : missing ? 'Not found' : solo && S.tab !== 'games' ? 'Solo' : '';
  return `<div class="tile" data-f="${i}"><div class="art">${img ? `<img src="${img}" alt="" loading="lazy">` : ''}<span class="fallback">${img ? '' : esc(name)}</span>
    ${badge_ ? `<span class="badge${missing ? ' miss' : ''}">${badge_}</span>` : ''}</div><div class="label">${esc(name)}</div></div>`;
}

const EMPTY = { games: 'No games were found. Add the folder your games are in under Menu > Settings.', split: '', saves: 'Nothing here yet. Games show up once they are set up for split screen.' };
SCREENS.library = {
  render() {
    let i = 0;
    const body = sections().filter((s) => s.tiles.length).map((s) => `${s.title ? `<p class="section-title">${esc(s.title)}</p>` : ''}<div class="grid">${s.tiles.map((t) => tile(t, i++)).join('')}</div>`).join('');
    const none = !S.gamesLoaded ? '<div class="spinner"></div>' : i ? '' : `<p class="empty">${S.filter && !savesTab() ? `No game has “${esc(S.filter)}” in its name.` : EMPTY[S.tab]}</p>`;
    return header() + tabs() + `<div class="focus-info" id="finfo"></div><main><div class="scroll">${body}${none}</div></main>` +
      footer(hint('a', savesTab() ? 'Manage saves' : 'Open'), savesTab() ? '' : hint('y', S.filter ? 'Clear search' : 'Search'), hint('x', 'Poster size'), SAVES_ONLY ? '' : hint(['lb', 'rb'], 'Tabs'), hint('start', 'Menu'));
  },
  focusKey: () => String(S.lib),
  setFocus(k) { S.lib = Number(k); },
  after() {
    const t = allTiles()[S.lib];
    const line = !t ? ['', ''] : t.add ? ['Get scripts', 'Browse the game scripts on hub.splitscreen.me and download one']
      : t.g ? [t.g.game, 'Open it to move, swap or keep its saves']
        : [t.e.name, [sourceName(t.e), lastPlayed(t.e.lastPlayed), t.e.ids.length ? 'Split screen is set up' : t.e.handlers.length ? 'Split screen available' : ''].filter(Boolean).join(' · ')];
    $('#finfo').innerHTML = `<h2>${esc(line[0])}</h2><p>${esc(line[1])}</p>`;
  },
  onButton(pad, btn) {
    if (btn === 'lb') return setTab(-1);
    if (btn === 'rb') return setTab(1);
    if (btn === 'x') return nextPoster();
    if (btn === 'start') return openMenu();
    if (btn === 'y' && !savesTab()) {
      if (S.filter) { S.filter = ''; S.lib = 0; return; }
      return openKeyboard('Search your games', '', (t) => { S.filter = t.trim(); S.lib = 0; });
    }
    if (btn === 'b') { if (S.filter) S.filter = ''; else if (S.tab !== 'games' && !SAVES_ONLY) S.tab = 'games'; else return; S.lib = 0; return; }
    const list = allTiles();
    S.lib = Math.max(0, Math.min(S.lib, list.length - 1));
    if (!list.length) return;
    if (['up', 'down', 'left', 'right'].includes(btn)) S.lib = gridMove(list.length, S.lib, btn);
    else if (btn === 'a') { const t = list[S.lib]; if (t.add) openHub(); else if (t.g) openSaves(t.g); else openGame(t.e.key); }
  },
};

// ---------------------------------------------------------------- a game
function openGame(key) { S.game = { key, focus: 0 }; S.screen = 'game'; }
function gameItems() {
  const e = entryOf(S.game.key); if (!e) return [];
  const infos = e.ids.map(infoOf).filter(Boolean), items = [];
  const solo = infos.find((g) => g.solo);
  if (e.playWith) items.push({ label: 'Play', primary: true, act: () => runGame(e) });
  else if (solo) items.push({ label: 'Play', primary: true, act: (pad) => openSetup(solo, pad) });
  else if (e.exe) items.push({ label: 'Play', primary: true, act: (pad) => makeSolo({ key: e.key }, pad) });
  let first = true;
  const title = () => { const t = first ? 'Split screen' : ''; first = false; return t; };
  for (const g of infos.filter((x) => !x.solo)) items.push({ title: title(), label: 'Play together', value: g.title, sub: g.exe ? `With Nucleus, up to ${g.maxPlayers} players` : 'The game was not found. Open to point to its folder', act: (pad) => openSetup(g, pad) });
  if (solo && e.playWith) items.push({ title: title(), label: 'Side by side', sub: 'Everyone plays their own game, with their own saves', act: (pad) => openSetup(solo, pad) });
  for (const h of e.handlers.slice(0, 4)) items.push({ title: title(), label: 'Get a Nucleus script', value: h.title, sub: `To play together · ${h.verified ? 'verified · ' : ''}${h.downloads.toLocaleString()} downloads · by ${h.author}`, act: (pad) => openDetail(h, pad) });
  if (e.exe && !solo && e.playWith) items.push({ title: title(), label: 'Set up side by side', sub: `Everyone plays their own game, with their own saves${e.antiCheat ? '. This game has anti-cheat, which can stop it from starting this way' : ''}`, act: (pad) => makeSolo({ key: e.key }, pad) });
  if (infos.length) items.push({ title: 'More', label: 'Saves', sub: 'Move, swap or keep the saves of split screen players', act: () => (infos.length === 1 ? openSaves(infos[0]) : choose('Which saves?', '', infos.map((g) => ({ label: g.solo ? 'Side by side' : g.title, sub: g.solo ? 'Everyone in their own game' : 'Playing together', act: () => openSaves(g) })))) });
  items.push({ title: infos.length ? '' : 'More', label: e.hidden ? 'Show in the library again' : 'Hide from the library', sub: e.hidden ? (e.hiddenBy ? `It is hidden in ${e.hiddenBy}` : 'You hid it') : 'Menu > Show hidden games brings it back', act: () => hideGame(e) });
  return items;
}
SCREENS.game = {
  render() {
    const e = entryOf(S.game.key);
    if (!e) return header() + '<main><p class="empty">This game is no longer there.</p></main>' + footer(hint('b', 'Back'));
    const img = imageOf(e);
    const rows = gameItems().map((it, i) => `${it.title ? `<p class="section-title">${esc(it.title)}</p>` : ''}<div class="row${it.primary ? ' primary' : ''}" data-f="${i}"><span class="name">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${it.value ? `<span class="value">${esc(it.value)}</span>` : ''}</div>`).join('');
    return `<div class="hero${e.hero ? '' : ' soft'}"${e.hero || img ? ` style="background-image:url('${e.hero ? `/hero/${e.key}` : img}')"` : ''}></div>` + header() + `<main><div class="gamepage">
      <div class="cover">${img ? `<img src="${img}" alt="">` : `<span>${esc(e.name)}</span>`}</div>
      <div class="info"><h2>${esc(e.name)}</h2><p class="meta">${esc([e.playWith ? `Plays with ${e.playWith}` : sourceName(e), lastPlayed(e.lastPlayed)].filter(Boolean).join(' · '))}</p><div class="menu">${rows}</div></div></div></main>` +
      footer(hint('a', 'Select'), hint('dpad', 'Move'), hint('b', 'Back'));
  },
  focusKey: () => String(S.game.focus),
  setFocus(k) { S.game.focus = Number(k); },
  async onButton(pad, btn) {
    const items = gameItems();
    S.game.focus = Math.max(0, Math.min(S.game.focus, items.length - 1));
    if (btn === 'b') { S.screen = 'library'; return; }
    if (btn === 'start') return openMenu();
    if (btn === 'up' || btn === 'down') S.game.focus = listMove(items.length, S.game.focus, btn);
    else if (btn === 'a' && items[S.game.focus]) { await items[S.game.focus].act(pad); render(); }
  },
};
async function runGame(e) { await api('/api/run', { key: e.key }); }

async function hideGame(e) {
  await api('/api/hide', { key: e.key, hidden: !e.hidden });
  toast(e.hidden ? `${e.name} is in the library again` : `${e.name} is hidden. Menu > Show hidden games brings it back`, 'good');
  S.screen = 'library'; S.lib = 0;
  await loadGames();
}

// ---------------------------------------------------------------- side by side (solo split screen)
async function makeSolo(body, pad, joined) {
  const { game } = await api('/api/solo', body);
  await loadGames();
  openSetup(infoOf(game.id) || game, pad, joined);
  render();
}
async function pickProgram(query, use) {
  const { programs } = await api('/api/programs?' + query);
  if (!programs.length) return toast('No programs were found in the game folder', 'error');
  choose('Which program starts the game?', 'The most likely one comes first.', programs.map((p) => ({ label: p.rel.split('/').pop(), sub: `${p.rel}${p.likely ? '' : ' · probably not the game'}`, act: () => use(p.rel) })));
}
