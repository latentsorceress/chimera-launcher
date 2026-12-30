// Added to the Skyrim Together UI in each player's private copy (lib/game-setup.js). It joins the
// session's server as soon as a save or new game is loaded, and again after a lost connection, so
// nobody has to press Right Ctrl and type an address. window.NUCLEUS_JOIN = { host, port }.
(() => {
  const st = window.skyrimtogether, to = window.NUCLEUS_JOIN;
  if (!st || !to) return;
  const RETRY = 5000, FIRST = 3000;
  let inGame = false, connected = false, left = false, timer = null;
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(join, ms); };
  function join() {
    if (!inGame || connected || left) return;
    console.log(`nucleus-linux: joining ${to.host}:${to.port}`);
    connect(to.host, to.port, '');
    later(RETRY * 3);                       // in case the game never reports how it went
  }
  // Each event has a single listener, the UI's own, so it is wrapped instead of adding another.
  const on = st.on.bind(st), connect = st.connect.bind(st), disconnect = st.disconnect.bind(st);
  const hooks = {
    enterGame: () => { inGame = true; left = false; later(FIRST); },
    exitGame: () => { inGame = false; clearTimeout(timer); },
    connect: () => { connected = true; clearTimeout(timer); console.log('nucleus-linux: joined'); },
    disconnect: () => { connected = false; if (inGame && !left) later(RETRY); },
  };
  st.on = (name, ui) => on(name, (...args) => {
    // true means "lost": the UI would reconnect to the address typed in its own dialog, which is empty.
    if (name === 'disconnect') args[0] = false;
    try { return ui(...args); } finally { if (hooks[name]) hooks[name](); }
  });
  st.disconnect = () => { left = true; clearTimeout(timer); disconnect(); };   // chosen in the UI
})();
