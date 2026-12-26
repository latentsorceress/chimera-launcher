// Windows command-line splitting (CommandLineToArgvW rules), so a handler's
// Context.StartArguments string becomes the argv Wine re-joins identically.
'use strict';
function splitWinArgs(s) {
  const out = [];
  let i = 0;
  s = String(s || '');
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    let arg = '', inQ = false;
    while (i < s.length && (inQ || !/\s/.test(s[i]))) {
      if (s[i] === '\\') {
        let n = 0; while (s[i] === '\\') { n++; i++; }
        if (s[i] === '"') { arg += '\\'.repeat(n >> 1); if (n % 2) { arg += '"'; i++; } }
        else arg += '\\'.repeat(n);
      } else if (s[i] === '"') {
        if (inQ && s[i + 1] === '"') { arg += '"'; i += 2; } else { inQ = !inQ; i++; }
      } else arg += s[i++];
    }
    out.push(arg);
  }
  return out;
}
module.exports = { splitWinArgs };
