// Save manager screen (lib/saves.js does the work). Loaded after app.js, whose helpers it uses.
'use strict';

const when = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const whenExact = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function summary(p) {
  if (p.unset) return 'Not set up yet';
  if (!p.count) return 'No saves yet';
  const who = p.characters.map((c) => c.name).join(', ');
  return [who, plural(p.count, p.characters.length ? 'save' : 'file'), 'newest ' + when(p.newest)].filter(Boolean).join(' · ');
}
const nameOf = (p) => (p.person ? `${p.label} (${p.person})` : p.label);

async function openSaves(game) {
  S.saves = { game, data: null, focus: 0, back: S.screen, busy: false };
  S.screen = 'saves';
  const v = S.saves;
  render();
  try { v.data = (await api('/api/saves?id=' + game.id)).saves; }
  catch (e) { toast(e.message, 'error'); if (S.saves === v) closeSaves(); }
  render();
}
function closeSaves() { S.screen = S.saves.back; S.saves = null; }

// Make one change on the server and show the new state.
async function savesDo(what, body, done) {
  const v = S.saves;
  if (v.busy) return;
  v.busy = true; render();
  try {
    const j = await api('/api/saves/' + what, { id: v.game.id, ...body });
    v.data = j.saves;
    toast(typeof done === 'function' ? done(j.result) : done, 'good');
  } finally { v.busy = false; render(); }
}

// Players without a Wine prefix for this game yet. Like the others, but `unset`: set up when picked.
function unset() {
  const d = S.saves.data, upTo = Math.max(2, players().length + 1);
  return d.missing.filter((n) => n <= upTo).map((n) => ({ key: `p${n}`, n, label: `Player ${n}`, unset: true, count: 0, characters: [] }));
}
async function setUp(p) {
  const v = S.saves;
  if (v.busy) return;
  v.busy = true; v.setup = p; render();
  try {
    await api('/api/saves/setup', { id: v.game.id, n: p.n });
    for (;;) {
      await new Promise((r) => setTimeout(r, 700));
      const j = await api('/api/saves/setup');
      if (!j.done) continue;
      if (j.failed) throw new Error(j.failed);
      break;
    }
  } finally {
    v.busy = false; v.setup = null;
    v.data = (await api('/api/saves?id=' + v.game.id)).saves;
    render();
  }
}
const stopSetUp = () => confirmBox('Stop setting up?', 'You can set this player up again later.', [{ label: 'Keep going', act: () => {} }, { label: 'Stop', act: () => api('/api/saves/setup/stop', {}) }]);

// A dialog with a list to choose from. items: [{ label, sub, danger, act }]
function choose(title, text, items) {
  const o = {
    focus: 0,
    render: () => `<div class="dialog list" style="width:min(44rem,92vw)"><h2>${esc(title)}</h2>${text ? `<div class="body">${esc(text)}</div>` : ''}
      <div class="menu">${items.map((it, i) => `<div class="row${it.danger ? ' danger' : ''}" data-f="${i}"><span class="name">${esc(it.label)}${it.of ? badge(it.of) : ''}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span></div>`).join('')}</div>
      <div style="display:flex;gap:1.4rem;color:var(--dim);font-size:0.85rem">${hint('a', 'Select')}${hint('b', 'Back')}</div></div>`,
    focusKey: () => String(o.focus),
    setFocus(k) { o.focus = Number(k); },
    async onButton(pad, btn) {
      if (btn === 'up' || btn === 'down') o.focus = listMove(items.length, o.focus, btn);
      else if (btn === 'b') closeOverlay(o);
      else if (btn === 'a') { closeOverlay(o); try { await items[o.focus].act(); } catch (e) { toast(e.message, 'error'); } render(); }
    },
  };
  pushOverlay(o);
}
// Asks before saves are replaced. The safe answer has the focus.
const sure = (title, text, label, act) => confirmBox(title, text, [{ label, act }, { label: 'Cancel', act: () => {} }]);
const askName = (title, start, act) => openKeyboard(title, start, (t) => {
  const name = t.trim().replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase());   // the on-screen keyboard has no capitals
  if (!name) return toast('Type a name first', 'error');
  Promise.resolve(act(name)).catch((e) => toast(e.message, 'error'));
});

const players = () => S.saves.data.places.filter((p) => p.key !== 'own');
const UNDO = 'The current saves are kept under Earlier copies, so this can be undone.';

// Steam or not is said for every set of saves. Only the user's own can be Steam's.
const isSteam = (p) => p.key === 'own' && p.label === 'Steam';
const badge = (p) => `<span class="tag ${isSteam(p) ? 'steam' : 'nosteam'}">${isSteam(p) ? 'Steam' : 'Not Steam'}</span>`;
const titleOf = (p) => (p.key === 'own' ? `${p.label} saves` : nameOf(p));

// Copy saves to a player: whose, then (Skyrim) which character.
function giveMenu(from) {
  const targets = [...players(), ...unset()].filter((t) => t.key !== from.key);
  choose(from.key === 'own' ? `Copy ${from.label} saves to…` : `Copy ${from.label}'s saves to…`, from.key === 'own' ? `The ${from.label} saves themselves are not changed.` : '', targets.map((t) => ({ label: nameOf(t), of: t, sub: summary(t), act: () => pickCharacter(from, t) })));
}
function pickCharacter(from, to) {
  if (from.characters.length < 2) return confirmGive(from, to);
  choose('Which character?', `“Continue” loads the newest save, so pick one character if ${to.label} should play as them.`, [
    ...from.characters.map((c) => ({ label: c.name, sub: `${plural(c.count, 'save')} · newest ${when(c.newest)}`, act: () => confirmGive(from, to, c) })),
    { label: 'All of them', sub: plural(from.count, 'save'), act: () => confirmGive(from, to) }]);
}
function confirmGive(from, to, c) {
  const what = c ? `${c.name}'s saves` : 'the saves';
  const act = async () => {
    if (to.unset) await setUp(to);
    await savesDo('give', { from: from.key, to: to.key, character: c && c.id }, `${to.label} now has ${what} from ${from.label}`);
  };
  if (!to.count) return act();
  sure(`Replace ${nameOf(to)}'s saves?`, `${to.label} has: ${summary(to)}.\n${to.person ? `${to.person}'s latest progress is saved to their own set first. ` : ''}${UNDO}`, 'Replace them', act);
}
function swapMenu(p) {
  const others = players().filter((x) => x.key !== p.key);
  const go = (o) => sure(`Swap ${p.label} and ${o.label}?`, `${nameOf(p)}: ${summary(p)}\n${nameOf(o)}: ${summary(o)}\n\nEach gets the other's saves. Do this when people change places.`, 'Swap', () => savesDo('swap', { a: p.key, b: o.key }, `${p.label} and ${o.label} have swapped saves`));
  if (others.length === 1) return go(others[0]);
  choose(`Swap ${p.label} with…`, '', others.map((o) => ({ label: nameOf(o), sub: summary(o), act: () => go(o) })));
}
function keepAs(p) {
  const known = S.saves.data.people;
  const add = () => askName('Whose saves are these?', '', (name) => {
    const old = known.find((k) => k.label.toLowerCase() === name.toLowerCase());
    return old ? update(old) : savesDo('keep', { key: p.key, name }, (n) => `Kept as ${n}'s saves`);
  });
  const update = (k) => sure(`Update ${k.label}'s saves?`, `${k.label} has: ${summary(k)}.\nThey are replaced by ${p.label}'s: ${summary(p)}.\n${UNDO}`, 'Update them', () => savesDo('keep', { key: p.key, name: k.label }, (n) => `Kept as ${n}'s saves`));
  if (!known.length) return add();
  choose('Whose saves are these?', '', [...known.map((k) => ({ label: k.label, sub: summary(k), act: () => update(k) })), { label: 'Someone new…', act: add }]);
}
// Exports go to one folder for all games (Settings), or to a folder picked now.
const exportItems = (p) => [
  { label: 'Export', sub: `To ${S.settings.exports}`, act: () => {
    const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    askName('Name for this export', `${p.label}${p.person && p.person !== p.label ? ` (${p.person})` : ''} ${day}`, (name) => savesDo('export', { key: p.key, name }, (out) => `Exported to ${out}`));
  } },
  { label: 'Export to another folder or USB stick…', act: () => pickFolder({ title: 'Export to which folder?', use: (path) => savesDo('export', { key: p.key, path }, (out) => `Exported to ${out}`) }) }];
const nameImport = (path) => askName('Whose saves are these?', '', (name) => savesDo('import', { path, name }, (n) => `Added ${n}'s saves for ${S.saves.game.game}. Pick ${n} to give them to a player.`));
function addPerson() {
  const pick = () => pickFolder({ title: 'Find the folder with their saves', use: async (path) => nameImport(path) });
  const { exported } = S.saves.data;
  if (!exported.length) return pick();
  choose('Which saves?', `Exported to ${S.settings.exports}`, [...exported.map((e) => ({ label: e.label, sub: summary(e), act: () => nameImport(e.path) })),
    { label: 'Another folder or USB stick…', act: pick }]);
}

// This game's sets in the folder for exports: rename, delete, or give one to someone.
function exportsMenu() {
  const { exported } = S.saves.data;
  const del = (es, what) => sure(`Delete ${what}?`, `${es.slice(0, 6).map((e) => `${e.label}: ${summary(e)}`).join('\n')}${es.length > 6 ? `\nand ${es.length - 6} more` : ''}\n\nThis cannot be undone. The saves players use now are not touched.`,
    'Delete', () => savesDo('export/delete', { labels: es.map((e) => e.label) }, (n) => (n === 1 ? 'The export was deleted' : `${n} exports were deleted`)));
  choose('Exported saves', `In ${S.settings.exports}`, [
    ...exported.map((e) => ({ label: e.label, sub: summary(e), act: () => choose(e.label, summary(e), [
      { label: "Add as someone's saves…", sub: 'Then any player can play with them', act: () => nameImport(e.path) },
      { label: 'Rename…', act: () => askName('New name for this export', e.label, (name) => savesDo('export/rename', { label: e.label, name }, (n) => `It is called ${n} now`)) },
      { label: 'Delete', danger: true, act: () => del([e], `“${e.label}”`) }]) })),
    ...(exported.length > 1 ? [{ label: 'Delete all of them', sub: `The ${exported.length} exports of this game`, danger: true, act: () => del(exported, `all ${exported.length} exports of ${S.saves.game.game}`) }] : [])]);
}

function placeMenu(p) {
  const n = players().length, items = [];
  if (p.count && [...players(), ...unset()].some((x) => x.key !== p.key)) items.push({ label: p.key === 'own' ? 'Copy to a player…' : 'Copy to another player…', sub: p.key === 'own' ? `Continue your ${p.label} save as one of the players` : '', act: () => giveMenu(p) });
  if (p.unset) items.push({ label: 'Set up without saves', sub: 'This player begins a new game', act: async () => { await setUp(p); toast(`${p.label} is ready`, 'good'); } });
  if (p.key !== 'own') {
    const sources = [...S.saves.data.people, ...S.saves.data.places.filter((x) => x.key !== p.key)].filter((x) => x.count);
    if (sources.length) items.unshift({ label: 'Play with other saves…', sub: `${S.saves.data.own === 'Steam' ? 'Your Steam saves' : 'Your own saves'}, someone's kept saves or another player's`, act: () => choose(`Which saves should ${p.label} use?`, '', sources.map((x) => ({ label: titleOf(x), of: x, sub: summary(x), act: () => pickCharacter(x, p) }))) });
    if (n > 1 && !p.unset) items.push({ label: 'Swap with another player', sub: 'When people change places', act: () => swapMenu(p) });
    if (p.count) items.push({ label: 'Delete all saves', sub: 'This player then begins a new game', danger: true, act: () => sure(`Delete all of ${nameOf(p)}'s saves?`, `${p.label} has: ${summary(p)}.\nTheir game settings stay. ${p.person ? `${p.person}'s own set under People stays too. ` : ''}${UNDO} Delete that copy there too to remove them for good.`, 'Delete all saves', () => savesDo('fresh', { key: p.key }, `${p.label} has no saves now`)) });
  }
  if (p.count) items.push({ label: "Keep as someone's saves…", sub: 'Under their name, to use at any player later', act: () => keepAs(p) },
    ...exportItems(p));
  if (!items.length) return toast('There are no saves here yet');
  choose(`${titleOf(p)}${isSteam(p) ? '' : ' · Not Steam'}`, summary(p), items);
}
function personMenu(p) {
  choose(p.label, `${summary(p)}${p.seat ? `\nNow at Player ${p.seat.slice(1)}. Newer progress there is saved here when someone else takes that place.` : ''}`, [
    ...[...players(), ...unset()].map((t) => ({ label: `Play as ${t.label}`, sub: `${t.label} now has: ${t.person ? t.person + ' · ' : ''}${summary(t)}`, act: () => pickCharacter(p, t) })),
    ...exportItems(p),
    { label: `Remove ${p.label}`, danger: true, act: () => sure(`Remove ${p.label}'s saves?`, `The saves a player is using now are not touched. ${p.label}'s set is moved to Earlier copies.`, 'Remove', () => savesDo('forget', { key: p.key }, `${p.label} was removed`)) }]);
}
function backupsMenu() {
  choose('Earlier copies', 'Made automatically before anything is replaced.', S.saves.data.backups.map((b) => ({
    label: `${b.of}${b.person && b.person !== b.of ? ` (${b.person})` : ''} · ${whenExact(b.at)}`, of: b, sub: `${b.why[0].toUpperCase()}${b.why.slice(1)} · ${summary(b)}`,
    act: () => choose(`${b.of}, ${whenExact(b.at)}`, summary(b), [
      { label: `Put back to ${b.of}`, act: () => sure('Put this copy back?', `It replaces the saves there now. ${UNDO}`, 'Put it back', () => savesDo('restore', { key: b.key }, 'The earlier copy is back')) },
      { label: 'Delete this copy', danger: true, act: () => sure('Delete this copy?', 'This cannot be undone.', 'Delete', () => savesDo('forget', { key: b.key }, 'The copy was deleted')) }]),
  })));
}

const inGame = (rel) => rel.replace(/^<game>\//, "In the game's folder: ").replace(/^\.\.\/\.\.\//, 'C: drive: ');
const pickLocation = () => pickFolder({ title: 'Where are your saves of this game?', use: (path) => savesDo('location', { path }, 'Save folder set') });
function folderMenu() {
  const d = S.saves.data;
  choose('Where does this game keep its saves?', d.set ? `Set by you: ${d.ownDir}` : '', [...d.folders.map((rel) => ({ label: rel.split('/').pop(), sub: inGame(rel), act: () => savesDo('folder', { rel }, 'Save folder changed') })),
    ...(d.canSet ? [{ label: 'Choose the folder myself…', sub: 'Point to the folder with your saves of this game', act: pickLocation }] : []),
    ...(d.set ? [{ label: 'Find it automatically again', act: () => savesDo('location', {}, 'Save folder is found automatically') }] : [])]);
}

function savesItems() {
  const d = S.saves.data;
  if (!d) return [];
  if (!d.supported) return d.canSet ? [{ title: 'Save folder', label: 'Choose the save folder…', sub: 'Point to the folder with your saves of this game', act: pickLocation }] : [];
  const own = d.places.find((p) => p.key === 'own'), ps = [...players(), ...unset()].sort((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1)));
  return [
    ...ps.map((p, i) => ({ title: i ? '' : 'Players in split screen', label: p.label, of: p.unset ? null : p, tag: p.person, sub: p.unset ? 'Not set up yet · select to set up, with or without saves' : summary(p), act: () => placeMenu(p) })),
    own ? { title: 'Your own game', label: titleOf(own), of: own, sub: own.count ? `${summary(own)} · never changed from here` : 'None found for this game', act: () => placeMenu(own) }
      : { title: 'Your own game', label: `${d.own} saves`, of: { key: 'own', label: d.own }, sub: 'None found for this game', act: () => toast(`No ${d.own === 'Steam' ? 'Steam saves' : 'saves of your own'} were found for this game`) },
    ...d.people.map((p, i) => ({ title: i ? '' : 'People', label: p.label, of: p, tag: p.seat && `Player ${p.seat.slice(1)}`, sub: summary(p), act: () => personMenu(p) })),
    { title: d.people.length ? '' : 'People', label: "Add someone's saves…", sub: 'From exported saves, a folder or a USB stick', act: addPerson },
    ...(d.exported.length ? [{ title: 'Exports', label: 'Exported saves', sub: `${plural(d.exported.length, 'set')} · rename, delete or use again`, act: exportsMenu }] : []),
    ...(d.folders.length > 1 || d.canSet ? [{ title: 'Save folder', label: d.folder.split('/').pop(), tag: d.set && 'Set by you', sub: `${inGame(d.folder)} · change it if these are not the saves`, act: folderMenu }] : []),
    ...(d.backups.length ? [{ title: 'Undo', label: 'Earlier copies', sub: plural(d.backups.length, 'copy').replace('copys', 'copies'), act: backupsMenu }] : []),
  ];
}
SCREENS.saves = {
  render() {
    const v = S.saves, items = savesItems();
    const rows = items.map((it, i) => `${it.title ? `<p class="section-title">${esc(it.title)}</p>` : ''}<div class="row${v.busy ? ' disabled' : ''}" data-f="${i}"><span class="name">${esc(it.label)}${it.tag ? `<span class="tag">${esc(it.tag)}</span>` : ''}${it.of ? badge(it.of) : ''}<small>${esc(it.sub)}</small></span></div>`).join('');
    const none = v.setup ? `<div class="setting-up"><div class="spinner"></div><p>Setting up ${esc(v.setup.label)} for ${esc(v.game.game)}. This is only needed once, and can take a few minutes.</p></div>` : '';
    const body = !v.data ? '<div class="spinner"></div>' : !v.data.supported ? `<p class="empty">${v.data.solo ? 'No saves found yet. Play and save once, then they show up here.' : "This game's script does not say where its saves are, so they can't be managed here."}</p><div class="menu">${rows}</div>` : `${none}<div class="menu">${rows}</div>`;
    return header(`${v.game.game} · Saves`) + `<main><div class="saves">${body}</div></main>` + footer(...(v.setup ? [hint('b', 'Stop')] : [hint('a', 'Select'), hint('dpad', 'Move'), hint('b', 'Back')]));
  },
  focusKey: () => String(S.saves.focus),
  setFocus(k) { S.saves.focus = Number(k); },
  onButton(pad, btn) {
    const v = S.saves, items = savesItems();
    if (v.setup && btn === 'b') return stopSetUp();
    if (v.busy) return;
    v.focus = Math.max(0, Math.min(v.focus, items.length - 1));
    if (btn === 'up' || btn === 'down') v.focus = Math.max(0, listMove(items.length, v.focus, btn));
    else if (btn === 'b') closeSaves();
    else if (btn === 'a' && items[v.focus]) items[v.focus].act();
  },
};
