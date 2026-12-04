// A stand-in for Claude's artifact runtime, for testing the hosted build locally.
// It serves hosted-dist/ and implements the parts of the `db` and `room` capabilities Parley
// uses, including the access rules Parley declares (private data/users/<id>, profiles/{self}).
//
//   node tests/hosted/mock-server.mjs [port]
//
// Browser side: tests/hosted/mock-claude.js (injected by the Playwright tests).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4300);
const ROOT = fileURLToPath(new URL('../../hosted-dist/', import.meta.url));
const MOCK_JS = fileURLToPath(new URL('./mock-claude.js', import.meta.url));
const MAX_DOC = 256 * 1024;

/** path → { data, lease? } */
const docs = new Map();
const clients = new Set(); // { res, uid, peer }
const presence = new Map(); // peer → { by, presence }
const readOnly = new Set(); // uids that hold the `view` level
const OWNER = 'u_owner';
let writes = 0;

const SEG = /^[A-Za-z0-9_\-.~:@+]+$/;
function checkPath(p, wantDoc) {
  const segs = p.split('/');
  if (segs.some((s) => !SEG.test(s) || s === '.' || s === '..')) throw err('invalid_argument', `bad path ${p}`);
  if (wantDoc !== undefined && (segs.length % 2 === 0) !== wantDoc) throw err('invalid_argument', `parity ${p}`);
  return segs;
}

function err(code, message) {
  return { code, message };
}

/**
 * Parley's declared rules: nothing is readable below the `interact` level (so someone who opens a
 * public link sees nothing), profiles/{self} is each person's to write, data/users/{self} is private.
 */
function canRead(uid, p) {
  const s = p.split('/');
  if (s[0] === 'data' && s[1] === 'users') return s[2] === uid;
  return !readOnly.has(uid);
}
function canWrite(uid, p) {
  if (readOnly.has(uid)) return false;
  const s = p.split('/');
  if (s[0] === 'data' && s[1] === 'users') return s[2] === uid;
  if (s[0] === 'profiles') return s[1] === uid || uid === OWNER;
  return true;
}

function mergeDeep(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur) ? mergeDeep(cur, v) : v;
  }
  return out;
}

function broadcast(p) {
  const d = docs.get(p);
  const payload = JSON.stringify({ type: 'doc', path: p, exists: !!d, data: d ? d.data : null });
  for (const c of clients) if (canRead(c.uid, p)) c.res.write(`data: ${payload}\n\n`);
}

function peersList() {
  return [...presence.entries()].map(([peer, v]) => ({ peer, by: v.by, presence: v.presence }));
}
function broadcastPeers() {
  const payload = JSON.stringify({ type: 'peers', peers: peersList() });
  for (const c of clients) c.res.write(`data: ${payload}\n\n`);
}

function compare(a, b) {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return a < b ? -1 : 1;
}

function matches(data, [field, op, value]) {
  const v = data?.[field];
  switch (op) {
    case '==': return v === value;
    case '!=': return v !== value;
    case '<': return v !== undefined && v < value;
    case '<=': return v !== undefined && v <= value;
    case '>': return v !== undefined && v > value;
    case '>=': return v !== undefined && v >= value;
    case 'in': return value.includes(v);
    case 'not-in': return !value.includes(v);
    case 'array-contains': return Array.isArray(v) && v.includes(value);
    default: throw err('invalid_argument', `op ${op}`);
  }
}

function runQuery(uid, q) {
  const segs = checkPath(q.collection, false);
  const out = [];
  for (const [p, d] of docs) {
    const s = p.split('/');
    if (s.length !== segs.length + 1 || s.slice(0, -1).join('/') !== q.collection) continue;
    if (!canRead(uid, p)) continue;
    if ((q.where ?? []).every((w) => matches(d.data, w))) out.push({ id: s[s.length - 1], path: p, data: d.data });
  }
  if (q.orderBy) {
    const [f, dir] = q.orderBy;
    out.sort((a, b) => compare(a.data[f], b.data[f]) * (dir === 'desc' ? -1 : 1));
  } else out.sort((a, b) => (a.id < b.id ? -1 : 1));
  return q.limit ? out.slice(0, q.limit) : out;
}

function handle(uid, body) {
  const { op } = body;
  if (op === 'get') {
    checkPath(body.path, true);
    const d = canRead(uid, body.path) ? docs.get(body.path) : undefined;
    return { exists: !!d, data: d ? d.data : null };
  }
  if (op === 'query') return { docs: runQuery(uid, body) };
  if (['set', 'update', 'delete', 'acquire'].includes(op)) {
    checkPath(body.path, true);
    if (!canWrite(uid, body.path)) throw err('invalid_argument', 'write not permitted');
    const cur = docs.get(body.path);
    if (op === 'acquire') {
      const now = Date.now();
      if (cur?.lease && cur.lease.expires > now && cur.lease.holder !== body.holder) return { acquired: false, expiresAt: new Date(cur.lease.expires).toISOString() };
      const ttl = Math.min(600000, Math.max(1000, body.ttlMs || 30000));
      const next = cur ?? { data: {} };
      next.lease = { holder: body.holder, expires: now + ttl };
      docs.set(body.path, next);
      if (!cur) broadcast(body.path);
      return { acquired: true, holder: body.holder };
    }
    if (op === 'delete') {
      docs.delete(body.path);
      broadcast(body.path);
      return {};
    }
    if (op === 'update' && !cur) throw err('invalid_argument', 'update of a missing document');
    const data = op === 'set' ? body.data : mergeDeep(cur.data, body.data);
    if (JSON.stringify(data).length > MAX_DOC) throw err('invalid_argument', 'document over 256 KiB');
    if (!cur && docs.size >= 25000) throw err('quota_exceeded', 'too many documents');
    docs.set(body.path, { data, lease: cur?.lease });
    writes++;
    broadcast(body.path);
    return {};
  }
  if (op === 'presence') {
    const cur = presence.get(body.peer) ?? { by: uid, presence: {} };
    const next = { ...cur.presence };
    for (const [k, v] of Object.entries(body.patch)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    presence.set(body.peer, { by: uid, presence: next });
    broadcastPeers();
    return {};
  }
  throw err('invalid_argument', `unknown op ${op}`);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (req.method === 'POST' && url.pathname === '/api') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      try {
        const out = handle(body.as, body);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...out }));
      } catch (e) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.code ? e : { code: 'unavailable', message: String(e) } }));
      }
    });
    return;
  }
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(': hi\n\n');
    const c = { res, uid: url.searchParams.get('as'), peer: url.searchParams.get('peer') };
    clients.add(c);
    res.write(`data: ${JSON.stringify({ type: 'peers', peers: peersList() })}\n\n`);
    req.on('close', () => {
      clients.delete(c);
      if (presence.delete(c.peer)) broadcastPeers();
    });
    return;
  }
  // Test helpers
  if (url.pathname === '/__dump') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ writes, docs: Object.fromEntries([...docs].map(([p, d]) => [p, d.data])) }));
    return;
  }
  if (url.pathname === '/__reset') {
    docs.clear();
    readOnly.clear();
    writes = 0;
    res.end('ok');
    return;
  }
  if (url.pathname === '/__readonly') {
    readOnly.add(url.searchParams.get('uid'));
    res.end('ok');
    return;
  }
  if (url.pathname === '/mock-claude.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end(fs.readFileSync(MOCK_JS));
    return;
  }
  const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});

server.listen(PORT, () => console.log(`mock Claude runtime on http://localhost:${PORT}`));
