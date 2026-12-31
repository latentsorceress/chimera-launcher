// A game's Fixes screen: scripts to run and saves to add by hand (lib/manual.js does the work). Loaded after settings.js.
'use strict';

async function openFixes(e) {
  const v = S.fixes = { key: e.key, name: e.name, data: null, focus: 0, busy: false };
  S.screen = 'fixes'; render();
  try { v.data = (await api('/api/fixes?key=' + encodeURIComponent(e.key))).fixes; }
  catch (err) { toast(err.message, 'error'); if (S.fixes === v && S.screen === 'fixes') S.screen = 'game'; }
  render();
}
async function fixesDo(what, body, done) {
  const v = S.fixes; if (v.busy) return;
  v.busy = true; render();
  try { const j = await api('/api/fixes/' + what, { key: v.key, ...body }); v.data = j.fixes; toast(typeof done === 'function' ? done(j.result) : done, 'good'); }
  finally { v.busy = false; render(); }
}
const failed = (p) => Promise.resolve(p).catch((e) => toast(e.message, 'error'));

const targetTitle = (t) => (t.to === 'own' ? `${t.label} (${t.sub})` : t.label);
function pickTarget(title, text, use) {
  const list = S.fixes.data.targets;
  if (!list.length) return toast('Neither your own copy nor a player is set up for this game yet', 'error');
  choose(title, text, list.map((t) => ({ label: targetTitle(t), sub: `${t.to === 'own' ? '' : t.sub + ' · '}${t.count ? plural(t.count, 'save') : 'No saves yet'}`, act: () => use(t) })));
}

// A game without a folder yet: its folder is named after the game and its year, so that is asked once.
function withYear(use) {
  if (!S.fixes.data.needsYear) return use();
  const guess = (/\b(19[89]\d|20\d\d)\b/.exec(S.fixes.name) || [''])[0];
  openKeyboard(`Which year did ${S.fixes.name} come out?`, guess, (t) => {
    if (!/^\s*(19[789]\d|20\d\d)\s*$/.test(t)) return toast('Type a year, for example 2016', 'error');
    use(Number(t));
  });
}

function scriptMenu(s) {
  choose(s.title, s.about, [{ label: 'Run', act: () => pickTarget(`Run “${s.title}” for…`, 'Only what you pick is given to the script.', (t) => runScript(s, t)) },
    ...(s.own ? [{ label: 'Remove', danger: true, act: () => sure(`Remove “${s.title}”?`, 'It is deleted from the fixes folder. What it changed stays.', 'Remove', () => fixesDo('remove', { kind: 'scripts', item: s.id }, 'Removed')) }] : [])]);
}
async function runScript(s, t) {
  await api('/api/fixes/run', { key: S.fixes.key, script: s.id, id: t.id, to: t.to });
  return showRun(`${s.title} · ${targetTitle(t)}`);
}
async function showRun(title) {
  const o = {
    r: { lines: [], done: false }, focus: 0,
    render: () => `<div class="dialog tall" style="width:min(56rem,94vw)"><h2>${esc(title)}</h2><pre class="output">${esc(o.r.lines.slice(-200).join('\n') || (o.r.done ? 'It said nothing.' : 'Running…'))}</pre>
      <div class="menu"><div class="row${o.r.done ? ' primary' : ' danger'}" data-f="0"><span class="name">${o.r.done ? (!o.r.code ? 'Done · close' : o.r.stopped ? 'Stopped · close' : 'It failed · close') : 'Stop it'}</span></div></div></div>`,
    focusKey: () => '0', setFocus() {},
    async onButton(pad, btn) {
      if (btn !== 'a' && btn !== 'b') return;
      if (o.r.done) closeOverlay(o); else if (btn === 'a') await api('/api/fixes/stop', {});
    },
  };
  pushOverlay(o);
  while (!o.r.done) {
    await new Promise((r) => setTimeout(r, 400));
    try { o.r = await api('/api/fixes/run'); } catch (e) { o.r = { lines: [...o.r.lines, e.message], done: true, code: 1 }; }
    render(); const p = $('.output'); if (p) p.scrollTop = p.scrollHeight;
  }
}

const addText = (t) => (t.to === 'own' ? `It is added to your own ${t.sub} saves. None of those is changed or replaced.` : 'It is added to the saves that are there. They are also kept under Saves > Earlier copies.');
const ADDED = (r) => (r.added ? 'Added. Pick it under Load in the game' : 'It was there already');
const addSaved = (s) => pickTarget(s.linked ? 'Inject the save for…' : `Add “${s.title}” to…`, 'The saves that are there stay.', (t) => sure(s.linked ? `Inject it for ${t.to === 'own' ? 'your own game' : t.label}?` : `Add “${s.title}” to ${t.to === 'own' ? 'your own game' : t.label}?`, addText(t),
  'Add', () => fixesDo('inject', { save: s.id, id: t.id, to: t.to }, ADDED)));
function saveMenu(s) {
  choose(s.title, s.about, [{ label: 'Add to…', act: () => addSaved(s) },
    ...(s.own ? [{ label: 'Remove', danger: true, act: () => sure(`Remove “${s.title}”?`, 'It is deleted from the fixes folder. Players who got it keep it.', 'Remove', () => fixesDo('remove', { kind: 'saves', item: s.id }, 'Removed')) }] : [])]);
}
// The same for every game: any file or folder goes to the place where this game keeps its saves. Some games
// also have a save to download (fixes/<game>/saves).
function injectMenu() {
  const from = (path) => pickTarget('Inject the save for…', 'The saves that are there stay.', async (t) => {
    const { plan } = await api('/api/fixes/injectfrom', { key: S.fixes.key, id: t.id, to: t.to, path, dry: true });
    sure(`Inject it for ${t.to === 'own' ? 'your own game' : t.label}?`, `${plan.odd ? 'This does not look like the saves of this game that are there. Check that it is the right file.\n\n' : ''}${plan.files.join('\n')}${plan.count > plan.files.length ? `\nand ${plan.count - plan.files.length} more` : ''}\nin ${inGame(plan.folder)}\n\n${addText(t)}`,
      'Add', () => fixesDo('injectfrom', { id: t.id, to: t.to, path }, ADDED));
  });
  const download = (s) => choose('Inject Save Game', `${s.about}\n\nIt has to be downloaded once, from:\n${s.source}\n\nThen choose the file here, or put it in:\n${s.place}`, [
    { label: 'Choose the downloaded save…', sub: 'As it is, no need to unpack it', act: () => pickFolder({ title: 'Which file did you download?', start: S.fixes.data.downloads, files: [...new Set(['zip', '7z', 'rar', ...s.get])], use: (path) => fixesDo('download', { save: s.id, path }, 'The save is ready. Now inject it') }) },
    { label: 'Look again', sub: 'If you put it in the folder yourself', act: () => openFixes({ key: S.fixes.key, name: S.fixes.name }) }]);
  choose('Inject Save Game', 'Puts a save where this game keeps its saves.', [
    ...S.fixes.data.saves.filter((s) => s.linked).map((s) => (s.missing ? { label: 'Recommended save for this game…', sub: `${s.about} Not downloaded yet: select to see where to get it`, act: () => download(s) } : { label: 'Recommended save for this game…', sub: s.about, act: () => addSaved(s) })),
    { label: 'From a file…', sub: 'A save or a .zip, .7z or .rar', act: () => pickFolder({ title: 'Which save?', start: S.fixes.data.downloads, files: ['*'], use: async (path) => from(path) }) },
    { label: 'From a folder or USB stick…', act: () => pickFolder({ title: 'Which folder has the save?', start: S.fixes.data.downloads, use: async (path) => from(path) }) }]);
}
function newSave() {
  const named = (start, body) => withYear((year) => askName('Name for this save', start, (name) => fixesDo('save', { ...body, name, year }, `“${name}” is in the fixes folder now`)));
  const from = (t) => {
    if (!t.characters.length) return named('', { id: t.id, to: t.to });
    choose(`Which saves of ${targetTitle(t)}?`, '', t.characters.flatMap((c) => [{ label: `${c.name} · newest save`, sub: whenExact(c.newest), act: () => named(c.name, { id: t.id, to: t.to, character: c.id, newest: true }) },
      ...(c.count > 1 ? [{ label: `${c.name} · all ${plural(c.count, 'save')}`, act: () => named(c.name, { id: t.id, to: t.to, character: c.id }) }] : [])]));
  };
  choose('Keep which save here?', 'It is copied. Later you can add it to any player.', [
    ...S.fixes.data.targets.filter((t) => t.count).map((t) => ({ label: targetTitle(t), sub: plural(t.count, 'save'), act: () => from(t) })),
    { label: 'From a folder…', sub: 'A download or a USB stick', act: () => pickFolder({ title: 'Which folder has the save?', use: async (path) => named(path.split('/').pop(), { path }) }) }]);
}
const newScript = () => pickFolder({ title: 'Which script?', files: ['sh', 'py', 'js'], use: async (path) => sure('Add this script?', `${path}\nIt can do anything you can do on this PC, so only add scripts you trust.`, 'Add', () => withYear((year) => failed(fixesDo('script', { path, year }, (t) => `“${t}” is in the fixes folder now`)))) });

// An emulator's own fixes (fixes/emu/<name>), from the page of any game that uses it.
async function openEmulator(e) {
  const d = (await api('/api/emulator?key=' + encodeURIComponent(e.key))).emulator;
  const start = (s) => async () => { await api('/api/emulator/run', { key: e.key, script: s.id }); return showRun(s.title); };
  const again = (what, body, done) => async () => { await api('/api/emulator/' + what, { key: e.key, ...body }); toast(done, 'good'); return openEmulator(e); };
  choose(d.name, `These change ${d.name} itself, so they count for every game that uses it.`, [
    ...d.scripts.map((s) => ({ label: s.title, sub: s.about, act: s.own ? () => choose(s.title, s.about, [{ label: 'Run', act: start(s) },
      { label: 'Remove', danger: true, act: () => sure(`Remove “${s.title}”?`, 'It is deleted from the fixes folder. What it changed stays.', 'Remove', again('remove', { script: s.id }, 'Removed')) }]) : start(s) })),
    { label: 'Add a script…', sub: `A .sh, .py or .js file. It is copied to ${d.dir}`, act: () => pickFolder({ title: 'Which script?', files: ['sh', 'py', 'js'],
      use: async (path) => sure('Add this script?', `${path}\nIt can do anything you can do on this PC, so only add scripts you trust.`, 'Add', again('script', { path }, 'Added'))}) }]);
}

function fixesItems() {
  const d = S.fixes.data; if (!d) return [];
  return [
    { title: 'Saves', label: 'Inject Save Game', sub: d.saves.some((x) => x.linked && !x.missing) ? 'Recommended save for this game, a file or a folder' : 'From a download, a file or a folder', act: injectMenu },
    ...d.saves.filter((x) => !x.linked).map((x) => ({ label: x.title, sub: x.about, act: () => saveMenu(x) })),
    { label: 'Keep a save here…', sub: 'From a player, your own game or a folder', act: newSave },
    ...d.scripts.map((s, i) => ({ title: i ? '' : 'Scripts', label: s.title, sub: s.about, act: () => scriptMenu(s) })),
    { title: d.scripts.length ? '' : 'Scripts', label: 'Add a script…', sub: `A .sh, .py or .js file. It is copied to ${d.dir}/${d.folders[0] || 'the game’s name and year'}`, act: newScript },
    ...(d.auto.length ? [{ title: 'By itself', label: d.auto.join(', '), sub: 'Used every time you play together', act: () => toast('Nothing to do here: it is used by itself') }] : []),
  ];
}
const fixesRows = rowScreen('', fixesItems, (n) => (n === undefined ? S.fixes.focus : (S.fixes.focus = Math.max(0, n))), () => 'game');
SCREENS.fixes = {
  ...fixesRows,
  render: () => (S.fixes.data ? fixesRows.render().replace(header(''), () => header(`${S.fixes.name} · Fixes`)) : header(`${S.fixes.name} · Fixes`) + '<main><div class="spinner"></div></main>' + footer(hint('b', 'Back'))),
  async onButton(pad, btn) {
    if (S.fixes.busy) return;
    if (!S.fixes.data) { if (btn === 'b') S.screen = 'game'; return; }
    return fixesRows.onButton(pad, btn);
  },
};
