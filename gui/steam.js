// Steam accounts, above the games in the Saves tab: the accounts of split-screen players in games where everyone
// has their own Steam (lib/player-steam.js). They belong to people and work in every such game.
'use strict';

const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
async function loadSteam() {
  const before = steamTiles().length;
  try { S.accounts = (await api('/api/steam')).accounts; } catch (e) { S.accounts = S.accounts || []; toast(e.message, 'error'); }
  if (S.lib && S.screen === 'library' && savesTab()) S.lib = Math.max(0, S.lib + steamTiles().length - before);   // stay on the same game
  render();
}
async function steamDo(what, body, done) {
  S.accounts = (await api('/api/steam/' + what, body)).accounts;
  toast(done, 'good');
}
const CLOUD = 'What is in the Steam Cloud stays there. Progress that is only on this PC is lost, and this cannot be undone.';
function accountMenu(a) {
  const games = a.games.map((g) => ({ label: `Remove ${g.name} saves`, sub: 'And its settings, from this PC. The account stays signed in', danger: true,
    act: () => sure(`Remove ${a.name}'s ${g.name} saves from this PC?`, CLOUD, 'Remove', () => steamDo('saves/remove', { id: a.id, appid: g.appid }, `${a.name}'s ${g.name} saves were removed`)) }));
  choose(a.name, `${gb(a.size)} on this PC`, [...games, ...shaderItem(a),
    { label: 'Remove this account', sub: `Signs ${a.name} out and removes their Steam and all its saves from this PC`, danger: true,
      act: () => sure(`Remove ${a.name} from this PC?`, `They can sign in again later. Their Steam account itself is not changed. ${CLOUD}`, 'Remove', () => steamDo('remove', { id: a.id }, `${a.name} was removed`)) }]);
}
const AGAIN = () => (S.settings.shaders ? ' Steam downloads them again while shader downloads are on.' : '');
// a: one account, or null for all of them.
function shaderItem(a) {
  const size = a ? a.shaders : S.accounts.reduce((n, x) => n + x.shaders, 0);
  return size < 1e6 ? [] : [{ label: a ? 'Clear shaders' : "Clear everyone's shaders", sub: `Frees ${gb(size)}. Saves are not touched`,
    act: () => sure('Clear the shaders?', `This frees ${gb(size)}. Games can stutter at first, until they are made again.${AGAIN()}`, 'Clear', () => steamDo('shaders/clear', a ? { id: a.id } : {}, `${gb(size)} of shaders cleared`)) }];
}
function unusedMenu(a) {
  sure('Remove this unused Steam?', `Nobody has signed in to it. The next new person would use it and download less. This frees ${gb(a.size)}.`, 'Remove', () => steamDo('remove', { id: a.id }, 'The unused Steam was removed'));
}
// One entry above the games opens the list of accounts.
const steamTiles = () => ((S.accounts || []).length ? [{ steam: true }] : []);
const steamLine = () => ['Steam accounts', 'Remove accounts of split screen players or their saves, and shader downloads'];
async function steamMenu() {
  await loadSteam();
  const all = [...S.accounts].sort((a, b) => !a.name - !b.name);
  if (!all.length) return toast('Nobody has signed in on this PC');
  const on = S.settings.shaders;
  const shaders = [{ label: `Shader downloads: ${on ? 'On' : 'Off'}`, sub: on ? 'For all of these accounts. Turn off to save up to several GB per game and person' : 'Games start without them, and can stutter the first time something appears',
    act: async () => { await saveSetting({ shaders: !on }); toast(`Shader downloads are ${on ? 'off' : 'on'} from the next start`, 'good'); return steamMenu(); } }, ...shaderItem(null)];
  choose('Steam accounts', "Select one to remove it, its saves or its shaders. This PC's own Steam is not listed.", [...all.map((a) => (a.name
    ? { label: a.name, sub: `${a.games.length ? `Saves: ${a.games.map((g) => g.name).join(', ')}` : 'No saves yet'} · ${gb(a.size)}`, act: () => accountMenu(a) }
    : { label: 'Nobody signed in', sub: `Steam is downloaded for the next new person · ${gb(a.size)}`, act: () => unusedMenu(a) })), ...shaders]);
}
