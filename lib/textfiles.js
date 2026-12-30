// File-editing primitives with the same behaviour as Nucleus's GenericContext (C#/.NET).
'use strict';
const fs = require('fs');

const CRLF = '\r\n';
const decoders = { 'utf-8': 'utf8', utf8: 'utf8', unicode: 'utf16le', 'utf-16': 'utf16le', ascii: 'latin1', 'iso-8859-1': 'latin1', 'windows-1252': 'latin1' };
const enc = (name) => decoders[String(name || 'utf-8').toLowerCase()] || 'utf8';

// .NET File.ReadAllLines: strips a BOM, splits on \r\n, \n or \r, no trailing empty line.
function readAllLines(p, encoding) {
  let s = fs.readFileSync(p, enc(encoding));
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const lines = s.split(/\r\n|\n|\r/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
// .NET File.WriteAllLines: every line terminated by CRLF.
function writeAllLines(p, lines, encoding) {
  fs.writeFileSync(p, lines.map((l) => l + CRLF).join(''), enc(encoding));
}

const SearchType = { Contains: 0, Full: 1, StartsWith: 2 };
function matches(line, value, type) {
  if (type === SearchType.Contains) return line.includes(value);
  if (type === SearchType.Full) return line === value;
  return line.startsWith(value);
}

// Win32 WritePrivateProfileString semantics: sections and keys matched case-insensitively,
// missing keys appended to their section, missing sections appended to the file.
function iniWriteValue(p, section, key, value) {
  let text = '';
  try { text = fs.readFileSync(p, 'utf8'); } catch { /* new file */ }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.length ? text.split(/\r\n|\n/) : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const secRe = /^\s*\[(.*)\]\s*$/;
  let start = -1, end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = secRe.exec(lines[i]);
    if (!m) continue;
    if (start >= 0) { end = i; break; }
    if (m[1].trim().toLowerCase() === String(section).toLowerCase()) start = i;
  }
  const entry = `${key}=${value}`;
  if (start < 0) {
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push(`[${section}]`, entry);
  } else {
    const lk = String(key).toLowerCase();
    let done = false, lastKey = start;
    for (let i = start + 1; i < end; i++) {
      const eq = lines[i].indexOf('=');
      if (lines[i].trim() && !lines[i].trim().startsWith(';')) lastKey = i;
      if (eq > 0 && lines[i].slice(0, eq).trim().toLowerCase() === lk) { lines[i] = entry; done = true; break; }
    }
    if (!done) lines.splice(lastKey + 1, 0, entry);
  }
  fs.writeFileSync(p, lines.map((l) => l + CRLF).join(''));
}

// Source-engine style cfg: `key "value"` per line.
function cfgSetProperty(src, dst, key, value) {
  let lines = [];
  try { lines = readAllLines(src); } catch { /* new */ }
  const re = new RegExp('^\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s', 'i');
  const entry = `${key} "${value}"`;
  const i = lines.findIndex((l) => re.test(l));
  if (i >= 0) lines[i] = entry; else lines.push(entry);
  writeAllLines(dst, lines);
}

const hexBytes = (s) => Buffer.from(String(s).replace(/\s+/g, ''), 'hex');

function findAll(buf, needle) {
  const out = [];
  if (!needle.length) return out;
  for (let p = buf.indexOf(needle); p !== -1; p = buf.indexOf(needle, p + 1)) out.push(p);
  return out;
}

// Context.PatchFile: replace the first occurrence only (Nucleus logs and skips the rest).
function patchFile(orig, patched, find, replace) {
  const buf = fs.readFileSync(orig);
  const f = typeof find === 'string' ? Buffer.from(find, 'latin1') : Buffer.from(find);
  const r = typeof replace === 'string' ? Buffer.from(replace, 'latin1') : Buffer.from(replace);
  const hits = findAll(buf, f);
  if (hits.length) r.copy(buf, hits[0]);
  fs.writeFileSync(patched, buf);
  return hits.length > 0;
}
function patchFileFindAll(orig, patched, find, replace) {
  const buf = fs.readFileSync(orig);
  const r = Buffer.from(replace);
  for (const p of findAll(buf, Buffer.from(find))) r.copy(buf, p);
  fs.writeFileSync(patched, buf);
  return true;
}
// Context.PatchFileFindPattern(orig, patched, origHex, patchHex | insert, [offset,] patchAll)
function patchFileFindPattern(orig, patched, origPattern, patch, a, b) {
  const find = hexBytes(origPattern);
  let repl, patchAll;
  if (typeof patch === 'number') {       // (origPattern, int insert, int offset, bool patchall)
    repl = Buffer.from(find);
    const ins = Buffer.alloc(4); ins.writeInt32LE(patch);
    repl[a - 1] = ins[0]; repl[a] = ins[1];
    patchAll = b;
  } else { repl = hexBytes(patch); patchAll = a; }
  const buf = fs.readFileSync(orig);
  const hits = findAll(buf, find);
  for (const p of patchAll ? hits : hits.slice(0, 1)) repl.copy(buf, p, 0, find.length);
  fs.writeFileSync(patched, buf);
  return true;
}
function hexEdit(file, address, bytes) {
  const fd = fs.openSync(file, 'r+');
  try { fs.writeSync(fd, Buffer.from(bytes), 0, bytes.length, parseInt(address, 16)); } finally { fs.closeSync(fd); }
  return true;
}

// Minimal XPath for ChangeXml*: absolute or //-relative paths of element names,
// optional [n] index and [@attr='v'] or [contains(@attr,'v')] filters, optional trailing /@attr.
function xmlEdit(file, xpath, mutate) {
  const src = fs.readFileSync(file, 'utf8');
  const steps = xpath.replace(/^\/\//, '').split('/').filter(Boolean);
  const anywhere = xpath.startsWith('//');
  // locate the element by walking start tags while tracking a name stack
  const tagRe = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
  const stack = [];
  let m;
  const want = steps.map((s) => {
    const part = /^([\w.:-]+|\*)\[contains\(\s*@([\w:-]+)\s*,\s*['"]([^'"]*)['"]\s*\)\](?:\[(\d+)\])?$/.exec(s);
    const mm = part || /^([\w.:-]+|\*)(?:\[@([\w:-]+)=['"]([^'"]*)['"]\])?(?:\[(\d+)\])?$/.exec(s);
    if (!mm) throw new Error('unsupported xpath step: ' + s);
    const val = mm[3] && mm[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { name: mm[1], attr: mm[2], val: part ? `[^"']*${val}[^"']*` : val, idx: mm[4] ? +mm[4] : 0, seen: 0 };
  });
  while ((m = tagRe.exec(src))) {
    if (m[1]) { stack.pop(); continue; }
    stack.push({ name: m[2], attrs: m[3], start: m.index, end: tagRe.lastIndex, selfClose: !!m[4] });
    const tail = stack.slice(-want.length);
    const okPos = anywhere ? tail.length === want.length : stack.length === want.length;
    const ok = okPos && want.every((w, k) => (w.name === '*' || w.name === tail[k].name) &&
      (!w.attr || new RegExp(`\\b${w.attr}\\s*=\\s*["']${w.val}["']`).test(tail[k].attrs)));
    if (ok) {
      const last = want[want.length - 1];
      last.seen++;
      if (!last.idx || last.seen === last.idx) {
        const el = stack[stack.length - 1];
        const out = mutate(src, el);
        fs.writeFileSync(file, out);
        return true;
      }
    }
    if (m[4]) stack.pop();
  }
  return false;
}
function setXmlText(file, xpath, text) {
  return xmlEdit(file, xpath, (src, el) => {
    if (el.selfClose) return src.slice(0, el.start) + src.slice(el.start, el.end).replace(/\s*\/>$/, '>') + text + `</${el.name}>` + src.slice(el.end);
    const close = src.indexOf(`</${el.name}`, el.end);
    return src.slice(0, el.end) + text + src.slice(close);
  });
}
function setXmlAttr(file, xpath, attr, value) {
  return xmlEdit(file, xpath, (src, el) => {
    let tag = src.slice(el.start, el.end);
    const re = new RegExp(`(\\s${attr}\\s*=\\s*)(["'])[^"']*\\2`);
    tag = re.test(tag) ? tag.replace(re, `$1"${value}"`) : tag.replace(/(\/?>)$/, ` ${attr}="${value}"$1`);
    return src.slice(0, el.start) + tag + src.slice(el.end);
  });
}

module.exports = {
  readAllLines, writeAllLines, SearchType, matches, iniWriteValue, cfgSetProperty,
  hexBytes, patchFile, patchFileFindAll, patchFileFindPattern, hexEdit, setXmlText, setXmlAttr, CRLF,
};
