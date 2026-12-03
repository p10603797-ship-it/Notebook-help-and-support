// Browser half of the local Claude-runtime stand-in (see mock-server.mjs).
// Set window.__MOCK__ = { uid, name, canWrite, isOwner } before this runs.
(function () {
  const cfg = window.__MOCK__ || {};
  const uid = cfg.uid || null;
  const base = location.origin;
  const peer = Math.random().toString(36).slice(2, 12);

  async function call(body) {
    const res = await fetch(`${base}/api`, { method: 'POST', body: JSON.stringify({ as: uid, peer, ...body }) });
    const out = await res.json();
    if (!out.ok) throw out.error;
    return out;
  }

  function freeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) {
      Object.freeze(o);
      for (const v of Object.values(o)) freeze(v);
    }
    return o;
  }

  const meta = { fromCache: false, hasPendingWrites: false };
  const snap = (id, exists, data) => ({ id, exists, data: () => (exists ? data : undefined), metadata: meta });

  const SEG = /^[A-Za-z0-9_\-.~:@+]+$/;
  function check(p, wantDoc) {
    if (typeof p !== 'string' || !p) throw new TypeError(`bad path ${p}`);
    const segs = p.split('/');
    if (segs.some((s) => !SEG.test(s))) throw new TypeError(`bad segment in ${p}`);
    if ((segs.length % 2 === 0) !== wantDoc) throw new TypeError(`wrong parity (${segs.length} segments): ${p}`);
  }

  // ---- live subscriptions ------------------------------------------------
  const subs = new Set();
  const events = uid ? new EventSource(`${base}/events?as=${encodeURIComponent(uid)}&peer=${peer}`) : null;
  let peerState = [];
  const peerHandlers = new Set();

  events?.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'doc') {
      for (const s of subs) {
        if (s.kind === 'doc' && s.path === msg.path) s.cb(snap(s.path.split('/').pop(), msg.exists, freeze(msg.data)));
        if (s.kind === 'query' && msg.path.split('/').slice(0, -1).join('/') === s.q.collection) s.schedule();
      }
    } else if (msg.type === 'peers') {
      const now = Date.now();
      const prev = new Map(peerState.map((p) => [p.peer, p]));
      const next = msg.peers.map((p) => {
        const old = prev.get(p.peer);
        const same = old && JSON.stringify(old.presence) === JSON.stringify(p.presence);
        return same
          ? old
          : freeze({ peer: p.peer, by: p.by, isMe: p.by === uid, sameTab: p.peer === peer, kind: 'viewer', guest: false, presence: p.presence, updatedAt: now });
      });
      const ids = new Set(next.map((p) => p.peer));
      const change = {
        peers: freeze(next),
        joined: next.filter((p) => !prev.has(p.peer)),
        left: peerState.filter((p) => !ids.has(p.peer)),
        updated: next.filter((p) => prev.has(p.peer) && prev.get(p.peer) !== p),
      };
      peerState = next;
      peerHandlers.forEach((h) => h(change));
    }
  });

  function query(q) {
    return {
      where: (f, op, v) => query({ ...q, where: [...(q.where || []), [f, op, v]] }),
      orderBy: (f, dir = 'asc') => query({ ...q, orderBy: [f, dir] }),
      limit: (n) => query({ ...q, limit: n }),
      async get() {
        const out = await call({ op: 'query', ...q });
        const docs = out.docs.map((d) => snap(d.id, true, freeze(d.data)));
        return { docs, size: docs.length, empty: !docs.length, docChanges: () => docs.map((doc, i) => ({ type: 'added', doc, oldIndex: -1, newIndex: i })), metadata: meta };
      },
      onSnapshot(next, error) {
        let last = null;
        let timer = 0;
        let alive = true;
        const run = async () => {
          try {
            const out = await call({ op: 'query', ...q });
            if (!alive) return;
            const cur = new Map(out.docs.map((d) => [d.id, JSON.stringify(d.data)]));
            if (last && cur.size === last.size && [...cur].every(([k, v]) => last.get(k) === v)) return;
            const docs = out.docs.map((d) => snap(d.id, true, freeze(d.data)));
            const changes = [];
            docs.forEach((doc, i) => {
              if (!last || !last.has(doc.id)) changes.push({ type: 'added', doc, oldIndex: -1, newIndex: i });
              else if (last.get(doc.id) !== cur.get(doc.id)) changes.push({ type: 'modified', doc, oldIndex: i, newIndex: i });
            });
            if (last) for (const [id, v] of last) if (!cur.has(id)) changes.push({ type: 'removed', doc: snap(id, true, freeze(JSON.parse(v))), oldIndex: 0, newIndex: -1 });
            last = cur;
            next({ docs, size: docs.length, empty: !docs.length, docChanges: () => changes, metadata: meta });
          } catch (e) {
            alive = false;
            subs.delete(sub);
            error?.(e);
          }
        };
        const sub = { kind: 'query', q, schedule: () => { clearTimeout(timer); timer = setTimeout(run, 10); } };
        subs.add(sub);
        void run();
        return () => {
          alive = false;
          subs.delete(sub);
        };
      },
    };
  }

  function docRef(p) {
    check(p, true);
    return {
      id: p.split('/').pop(),
      path: p,
      async get() {
        const out = await call({ op: 'get', path: p });
        return snap(p.split('/').pop(), out.exists, freeze(out.data));
      },
      set: (data) => call({ op: 'set', path: p, data }).then(() => undefined),
      update: (data) => call({ op: 'update', path: p, data }).then(() => undefined),
      delete: () => call({ op: 'delete', path: p }).then(() => undefined),
      acquire: (o) => call({ op: 'acquire', path: p, holder: o.holder, ttlMs: o.ttlMs }),
      onSnapshot(next) {
        const sub = { kind: 'doc', path: p, cb: next };
        subs.add(sub);
        this.get().then((s) => subs.has(sub) && next(s));
        return () => subs.delete(sub);
      },
      collection: (c) => collectionRef(`${p}/${c}`),
    };
  }

  function collectionRef(p) {
    check(p, false);
    return {
      ...query({ collection: p }),
      path: p,
      doc: (id) => docRef(`${p}/${id || crypto.randomUUID()}`),
    };
  }

  const db = { doc: docRef, collection: collectionRef };

  const user = {
    id: async () => uid,
    name: async () => cfg.name || '',
    can: async (c) => (c === 'data.write' ? (cfg.canWrite ?? true) : null),
    isOwner: async () => !!cfg.isOwner,
    canEdit: async () => !!cfg.isOwner,
  };

  const room = {
    presence: (patch) => call({ op: 'presence', patch }).then(() => undefined),
    peers: () => peerState,
    onPeers(h) {
      peerHandlers.add(h);
      queueMicrotask(() => h({ peers: peerState, joined: peerState, left: [], updated: [] }));
      return () => peerHandlers.delete(h);
    },
    connected: () => true,
    onConnection(h) {
      queueMicrotask(() => h(true));
      return () => undefined;
    },
  };

  window.__saved = [];
  const downloads = {
    async save({ filename, data }) {
      const size = data instanceof Blob ? data.size : data.length;
      window.__saved.push({ filename, size });
      return { status: 'saved' };
    },
  };

  const caps = { db: uid ? db : null, user, room: uid ? room : null, downloads };
  window.claude = { use: (name) => new Promise((r) => setTimeout(() => r(caps[name] ?? null), 30)) };
})();
