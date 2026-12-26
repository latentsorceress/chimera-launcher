// Client for hub.splitscreen.me, the Nucleus Co-op handler hub.
// The hub is a Meteor app: data is only available over DDP (a JSON protocol on a websocket).
'use strict';

const HUB = 'hub.splitscreen.me';

class DDP {
  constructor() { this.subs = new Map(); this.docs = new Map(); this.n = 0; }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`wss://${HUB}/websocket`);
      this.ws.onerror = (e) => reject(new Error('hub connection failed: ' + (e.message || e.type)));
      this.ws.onopen = () => this.send({ msg: 'connect', version: '1', support: ['1'] });
      this.ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.msg === 'connected') resolve();
        else if (m.msg === 'ping') this.send({ msg: 'pong' });
        else if (m.msg === 'added' || m.msg === 'changed') {
          const key = m.collection + ':' + m.id;
          this.docs.set(key, Object.assign(this.docs.get(key) || { _id: m.id, _collection: m.collection }, m.fields));
        } else if (m.msg === 'ready') for (const id of m.subs) this.subs.get(id)?.resolve();
        else if (m.msg === 'nosub') this.subs.get(m.id)?.reject(new Error('subscription refused: ' + JSON.stringify(m.error)));
      };
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  subscribe(name, params) {
    const id = 's' + (++this.n);
    return new Promise((resolve, reject) => {
      this.subs.set(id, { resolve, reject });
      this.send({ msg: 'sub', id, name, params });
    });
  }
  collection(name) { return [...this.docs.values()].filter((d) => d._collection === name); }
  close() { this.ws?.close(); }
}

async function withHub(fn) {
  const ddp = new DDP();
  await ddp.connect();
  try { return await fn(ddp); } finally { ddp.close(); }
}

// Handlers matching a search string, most downloaded first.
async function search(text = '', limit = 50) {
  return withHub(async (ddp) => {
    await ddp.subscribe('handlers', [text, 'downloadCount', 'down', limit, [], []]);
    return ddp.collection('Handlers').sort((a, b) => b.downloadCount - a.downloadCount);
  });
}

// Handler metadata plus the current package (its .js source and the zip URL).
async function fetchHandler(handlerId) {
  return withHub(async (ddp) => {
    await ddp.subscribe('handlers.view', [handlerId]);
    const h = ddp.collection('Handlers')[0];
    if (!h) throw new Error('no such handler: ' + handlerId);
    await ddp.subscribe('packages.view', [h.currentPackage]);
    const pkg = ddp.collection('packages').find((p) => p._id === h.currentPackage);
    return {
      handler: h,
      js: pkg?.meta?.jsContent,
      zipUrl: `https://${HUB}/cdn/storage/packages/${h.currentPackage}/original/handler.zip`,
    };
  });
}

// Current .js of many handlers over one connection (used for API-coverage analysis).
async function fetchManyScripts(handlers, onScript) {
  return withHub(async (ddp) => {
    for (const h of handlers) {
      await ddp.subscribe('packages.view', [h.currentPackage]);
      const pkg = ddp.collection('packages').find((p) => p._id === h.currentPackage);
      if (pkg?.meta?.jsContent) onScript(h, pkg.meta.jsContent);
    }
  });
}

module.exports = { search, fetchHandler, fetchManyScripts };
