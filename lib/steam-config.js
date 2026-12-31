// Sets or removes the Proton a game uses in Steam's config.vdf. Only while that Steam is closed: it writes the
// file again when it ends. runtime/player-steam.sh runs this in a player's sandbox:
//   node steam-config.js CONFIG.VDF APPID MARK [TOOL]
// No TOOL: takes back what was set here before (MARK remembers it), but not what the player chose in Steam itself.
'use strict';
const fs = require('fs');

// A list of [name, text or list]; texts stay exactly as they are in the file.
function parse(text) {
  const words = text.match(/"(?:[^"\\]|\\.)*"|[{}]/gs) || []; let i = 0;
  const block = (top) => {
    const out = [];
    while (i < words.length) {
      const w = words[i++];
      if (w === '}') { if (top) throw new Error('not a Steam config'); return out; }
      if (w === '{' || i >= words.length) throw new Error('not a Steam config');
      out.push([w.slice(1, -1), words[i] === '{' ? (i++, block(false)) : words[i++].slice(1, -1)]);
    }
    if (!top) throw new Error('not a Steam config');
    return out;
  };
  return block(true);
}
const write = (list, tab = '') => list.map(([k, v]) => (Array.isArray(v) ? `${tab}"${k}"\n${tab}{\n${write(v, tab + '\t')}${tab}}\n` : `${tab}"${k}"\t\t"${v}"\n`)).join('');

function setTool(file, appid, tool) {
  const top = parse(fs.readFileSync(file, 'utf8'));
  const into = (list, name) => {
    let e = list.find((x) => x[0].toLowerCase() === name.toLowerCase() && Array.isArray(x[1]));
    if (!e) { e = [name, []]; list.push(e); }
    return e[1];
  };
  const map = ['InstallConfigStore', 'Software', 'Valve', 'Steam', 'CompatToolMapping'].reduce(into, top);
  const at = map.findIndex((x) => x[0] === String(appid));
  if (at >= 0) map.splice(at, 1);
  if (tool) map.push([String(appid), [['name', tool], ['config', ''], ['priority', '250']]]);
  fs.writeFileSync(file + '.new', write(top), { mode: 0o600 }); fs.renameSync(file + '.new', file);
}
function getTool(file, appid) {
  let list = parse(fs.readFileSync(file, 'utf8'));
  for (const k of ['InstallConfigStore', 'Software', 'Valve', 'Steam', 'CompatToolMapping', String(appid), 'name']) list = ((Array.isArray(list) && list.find((x) => x[0].toLowerCase() === k.toLowerCase())) || [])[1];
  return typeof list === 'string' ? list : '';
}
function choose(file, appid, mark, tool) {
  let ours = ''; try { ours = fs.readFileSync(mark, 'utf8'); } catch { /* never set here */ }
  const now = getTool(file, appid);
  if (tool ? now !== tool : ours && now === ours) setTool(file, appid, tool);
  if (tool) fs.writeFileSync(mark, tool); else fs.rmSync(mark, { force: true });
}
module.exports = { parse, write, setTool, getTool, choose };
if (require.main === module) choose(...process.argv.slice(2));
