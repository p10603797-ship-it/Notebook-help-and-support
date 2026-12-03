// Chat actions for the hosted build — same functions as src/services/chatActions.ts, backed by
// the artifact database and end-to-end encryption instead of Supabase.

import type { Conversation, Member, Message, MessageRow, Profile, SystemMeta } from '../lib/types';
import { isImageType } from '../lib/images';
import { validateGroupName } from '../lib/validation';
import { formatBytes } from '../lib/format';
import { toast, toastError } from '../store/ui';
import { patchMessages, setMessagesState, sortMessages, upsertMessage, useChat } from '../store/chat';
import { navigate } from './router';
import { db, withRetry, friendly, type Unsub } from './runtime';
import { newChatKey, sealJson, uuidFrom, wrapChatKey, type Wrapped } from './crypto';
import {
  S,
  blobPath,
  chatKey,
  chunkDocId,
  decodeItem,
  displayName,
  groupMeta,
  healKeys,
  membersOf,
  myKeyRef,
  nowIso,
  othersTotal,
  payloadOf,
  rememberLocalKey,
  salt,
  toConversation,
  toProfile,
  visibleSince,
  type Attachment,
  type ChunkDoc,
  type ConvDoc,
  type GroupMeta,
  type ItemDoc,
  type Payload,
  type PreviewPayload,
} from './data';
import { MAX_SEND_BYTES, blobToDataUrl, deleteBlob, primeAttachment, putBlob, randomId } from './storage';
import { makeAvatar } from '../lib/images';

/** Chunk documents shown live per chat, and fetched per "load older" step. */
const WINDOW = 8;
const CHUNK_MAX_ITEMS = 250;
const CHUNK_MAX_BYTES = 180_000;
const me = () => S.me;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const convRef = (id: string) => db().doc(`convs/${id}`);
const stateRef = () => db().doc(`data/users/${S.me}/state`);

// ---------------------------------------------------------------------------
//  Small helpers
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

/** Merge like the database's update(): nested objects merge, everything else replaces. */
function mergeDeep<T>(base: T, patch: Json): T {
  const out: Json = { ...(base as Json) };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)
        ? mergeDeep(cur, v as Json)
        : v;
  }
  return out as T;
}

/** Apply a change to my local copy of a chat right away (the database confirms it moments later). */
function applyLocal(convId: string, patch: Json) {
  const d = S.convs.get(convId);
  if (d) S.convs.set(convId, mergeDeep(d, patch));
  scheduleSync();
}

/** Run writes to one document one at a time, as the database asks. */
const queues = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  queues.set(key, next);
  void next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  }).catch(() => undefined);
  return next;
}

async function writeConv(convId: string, patch: Json) {
  applyLocal(convId, patch);
  try {
    await serial(`conv:${convId}`, () => withRetry(() => convRef(convId).update(patch)));
  } catch (e) {
    throw friendly(e);
  }
}

async function writeState(convId: string, patch: { hid?: string | null; clr?: string | null }) {
  S.state = mergeDeep(S.state, { convs: { [convId]: patch } });
  scheduleSync();
  await serial('state', async () => {
    try {
      await stateRef().update({ convs: { [convId]: patch } });
    } catch {
      await stateRef().set(S.state as Json);
    }
  });
}

// ---------------------------------------------------------------------------
//  Chat list (built from the live "convs" subscription in realtime.ts)
// ---------------------------------------------------------------------------

let syncGen = 0;
let syncTimer = 0;
const pendingIncoming = new Set<string>();
let incomingHandler: ((convIds: string[]) => void) | null = null;

export function setIncomingHandler(fn: ((convIds: string[]) => void) | null) {
  incomingHandler = fn;
}

/** Rebuild the chat list soon (several changes in a row become one rebuild). */
export function scheduleSync(incoming: string[] = []) {
  incoming.forEach((i) => pendingIncoming.add(i));
  if (syncTimer) return;
  syncTimer = window.setTimeout(() => {
    syncTimer = 0;
    void syncConversations();
  }, 16);
}

export async function syncConversations() {
  const gen = ++syncGen;
  const incoming = [...pendingIncoming];
  pendingIncoming.clear();
  const entries = [...S.convs].filter(([, d]) => d.members?.includes(S.me));
  const list = await Promise.all(entries.map(([id, d]) => toConversation(id, d)));
  if (gen !== syncGen) {
    incoming.forEach((i) => pendingIncoming.add(i));
    return;
  }
  const conversations: Record<string, Conversation> = {};
  const members: Record<string, Member[]> = {};
  const membersStatus: Record<string, 'ready'> = {};
  for (const c of list) {
    conversations[c.id] = c;
    members[c.id] = membersOf(S.convs.get(c.id)!);
    membersStatus[c.id] = 'ready';
  }
  useChat.setState({
    conversations,
    members,
    membersStatus,
    ...(S.convsLoaded ? { listStatus: 'ready' as const, listError: null } : {}),
  });
  if (incoming.length) incomingHandler?.(incoming);
  healKeys();
}

export async function loadConversations() {
  if (S.convsLoaded) await syncConversations();
}

export async function refreshConversation(id: string): Promise<Conversation | null> {
  let d = S.convs.get(id);
  if (!d) {
    const snap = await convRef(id).get();
    d = snap.exists ? (snap.data() as unknown as ConvDoc) : undefined;
    if (!d || !d.members?.includes(S.me)) return null;
    S.convs.set(id, d);
  }
  await syncConversations();
  return useChat.getState().conversations[id] ?? null;
}

export function refreshConversationSoon(_id: string) {
  scheduleSync();
}

export function removeConversationLocal(id: string) {
  S.convs.delete(id);
  if (open?.convId === id) closeChunks();
  useChat.setState((s) => {
    const conversations = { ...s.conversations };
    delete conversations[id];
    const messages = { ...s.messages };
    delete messages[id];
    const members = { ...s.members };
    delete members[id];
    return { conversations, messages, members };
  });
}

/** Everyone's profile is already loaded live, so there's nothing to fetch. */
export function ensureProfiles(_ids: (string | null | undefined)[]) {}

export async function loadMembers(_convId: string) {
  scheduleSync();
}

export function loadMembersSoon(_convId: string) {
  scheduleSync();
}

// ---------------------------------------------------------------------------
//  The open chat: a live window of the newest message documents, plus older pages
// ---------------------------------------------------------------------------

interface OpenChat {
  convId: string;
  unsub: Unsub | null;
  /** every message document received so far, by document id */
  known: Map<string, ChunkDoc>;
  /** messages older than this may be missing (not loaded yet); null = everything is loaded */
  boundary: string | null | undefined;
  allLoaded: boolean;
  loadingOlder: boolean;
  gen: number;
  timer: number;
}

let open: OpenChat | null = null;
/** message id → where it is stored */
const locations = new Map<string, { docId: string; uid: string; e: number }>();
/** my messages still being sent, or that failed */
const pendingLocal = new Map<string, Message>();
const delivering = new Set<string>();
/** edits/deletes shown before the database confirms them */
const overrides = new Map<string, Message>();
const localUrls = new Map<string, string>();
const withUrl = new WeakMap<Message, Message>();

function closeChunks() {
  if (!open) return;
  open.unsub?.();
  window.clearTimeout(open.timer);
  open = null;
}

function subscribeChunks(convId: string) {
  if (open?.convId === convId && open.unsub) return;
  closeChunks();
  const oc: OpenChat = {
    convId,
    unsub: null,
    known: new Map(),
    boundary: undefined,
    allLoaded: false,
    loadingOlder: false,
    gen: 0,
    timer: 0,
  };
  open = oc;
  const existing = useChat.getState().messages[convId];
  if (!existing || existing.status !== 'ready') {
    setMessagesState(convId, {
      items: [...pendingLocal.values()].filter((m) => m.conversation_id === convId),
      hasOlder: false,
      hasNewer: false,
      status: 'loading',
      loadingOlder: false,
      loadingNewer: false,
    });
  }
  oc.timer = window.setTimeout(() => {
    if (open === oc && oc.boundary === undefined) {
      patchMessages(convId, (s) =>
        s.status === 'loading' ? { ...s, status: 'error', error: "Can't reach the messages right now. Check your connection." } : s,
      );
    }
  }, 10_000);
  oc.unsub = db()
    .collection(`chats/${convId}/m`)
    .orderBy('t1', 'desc')
    .limit(WINDOW)
    .onSnapshot(
      (snap) => {
        if (open !== oc) return;
        let min: string | null = null;
        for (const d of snap.docs) {
          const data = d.data() as unknown as ChunkDoc;
          oc.known.set(d.id, data);
          if (!min || data.t1 < min) min = data.t1;
        }
        const full = snap.size >= WINDOW;
        if (oc.boundary === undefined) oc.boundary = full ? min : null;
        else if (oc.boundary !== null) oc.boundary = full && min ? (min < oc.boundary ? min : oc.boundary) : null;
        if (!snap.metadata.fromCache) window.clearTimeout(oc.timer);
        void rebuild(oc);
      },
      (err) => {
        if (open !== oc) return;
        oc.unsub = null;
        window.clearTimeout(oc.timer);
        patchMessages(convId, (s) => ({ ...s, status: s.status === 'ready' ? 'ready' : 'error', error: friendly(err).message }));
      },
    );
}

/** Re-draw the open chat from what we have (e.g. after clearing it or a membership change). */
export function refreshOpenChat() {
  if (open) void rebuild(open);
}

async function rebuild(oc: OpenChat) {
  const gen = ++oc.gen;
  const d = S.convs.get(oc.convId);
  const since = d ? visibleSince(oc.convId, d) : '';
  const boundary = oc.allLoaded ? null : oc.boundary ?? null;
  const tasks: Promise<Message>[] = [];
  for (const [docId, ch] of oc.known) {
    for (const [mid, it] of Object.entries(ch.items ?? {})) {
      if (!it || it.t < since || (boundary && it.t < boundary)) continue;
      locations.set(mid, { docId, uid: ch.u, e: it.e ?? 0 });
      tasks.push(decodeItem(oc.convId, ch.u, mid, it));
    }
  }
  const decoded = await Promise.all(tasks);
  if (gen !== oc.gen || open !== oc) return;
  const byId = new Map<string, Message>();
  for (let m of decoded) {
    const o = overrides.get(m.id);
    if (o) {
      const caughtUp = (o.deleted_at && m.deleted_at) || (!o.deleted_at && o.edited_at && m.edited_at === o.edited_at);
      if (caughtUp) overrides.delete(m.id);
      else m = o;
    }
    const local = localUrls.get(m.id);
    if (local && !m._localUrl && !m.deleted_at) {
      let w = withUrl.get(m);
      if (!w) {
        w = { ...m, _localUrl: local };
        withUrl.set(m, w);
      }
      m = w;
    }
    byId.set(m.id, m);
  }
  for (const p of pendingLocal.values()) {
    if (p.conversation_id === oc.convId && (!byId.has(p.id) || delivering.has(p.id) || p._status === 'failed')) byId.set(p.id, p);
  }
  setMessagesState(oc.convId, {
    items: sortMessages([...byId.values()]),
    hasOlder: !!boundary,
    hasNewer: false,
    status: 'ready',
    loadingOlder: oc.loadingOlder,
    loadingNewer: false,
    error: undefined,
  });
}

export async function openConversation(id: string) {
  useChat.setState({ activeId: id });
  let conv: Conversation | null | undefined = useChat.getState().conversations[id];
  if (!conv) {
    try {
      conv = await refreshConversation(id);
    } catch (e) {
      toastError(friendly(e).message);
      return;
    }
    if (!conv) {
      if (useChat.getState().activeId === id) {
        toastError("That conversation doesn't exist or you're no longer a member.");
        navigate('/', { replace: true });
      }
      return;
    }
  }
  if (useChat.getState().activeId === id) subscribeChunks(id);
}

export function closeConversation() {
  useChat.setState({ activeId: null });
  closeChunks();
}

export async function loadLatest(convId: string, opts: { merge?: boolean } = {}) {
  if (open?.convId === convId && open.unsub && opts.merge) return;
  if (open?.convId === convId) closeChunks();
  subscribeChunks(convId);
}

export async function loadOlder(convId: string) {
  const oc = open;
  if (!oc || oc.convId !== convId || oc.loadingOlder || !oc.boundary || oc.allLoaded) return;
  oc.loadingOlder = true;
  patchMessages(convId, (s) => ({ ...s, loadingOlder: true }));
  try {
    const snap = await db().collection(`chats/${convId}/m`).where('t1', '<', oc.boundary).orderBy('t1', 'desc').limit(WINDOW).get();
    let min: string | null = null;
    for (const d of snap.docs) {
      const data = d.data() as unknown as ChunkDoc;
      if (!oc.known.has(d.id)) oc.known.set(d.id, data);
      if (!min || data.t1 < min) min = data.t1;
    }
    oc.boundary = snap.size < WINDOW ? null : min;
  } catch (e) {
    toastError(friendly(e).message);
  }
  oc.loadingOlder = false;
  if (open === oc) await rebuild(oc);
}

export async function loadNewer(_convId: string) {
  /* the newest messages are always live */
}

/** Load every message in the open chat (for search, or jumping to an old message). */
async function loadAll(convId: string) {
  if (open?.convId !== convId) subscribeChunks(convId);
  const oc = open!;
  if (oc.allLoaded) return;
  const snap = await db().collection(`chats/${convId}/m`).get();
  for (const d of snap.docs) if (!oc.known.has(d.id)) oc.known.set(d.id, d.data() as unknown as ChunkDoc);
  oc.allLoaded = true;
  oc.boundary = null;
  await rebuild(oc);
}

export async function jumpToMessage(convId: string, messageId: string) {
  const has = () => useChat.getState().messages[convId]?.items.some((m) => m.id === messageId);
  if (!has()) {
    try {
      await loadAll(convId);
    } catch (e) {
      toastError(friendly(e).message);
      return;
    }
  }
  if (!has()) {
    toastError('That message is no longer available.');
    return;
  }
  useChat.setState({ highlight: { id: messageId, at: Date.now() } });
}

export function findMessage(id: string): Message | null | undefined {
  const st = useChat.getState();
  for (const m of Object.values(st.messages)) {
    const hit = m.items.find((i) => i.id === id);
    if (hit) return hit;
  }
  return st.extraMessages[id];
}

export async function searchMessages(convId: string, query: string): Promise<MessageRow[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  await loadAll(convId);
  const items = useChat.getState().messages[convId]?.items ?? [];
  return items
    .filter((m) => m.kind === 'text' && !m.deleted_at && !m._status && m.body.toLowerCase().includes(q))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 50);
}

// ---------------------------------------------------------------------------
//  Writing messages
// ---------------------------------------------------------------------------

interface MyChunk {
  n: number;
  count: number;
  bytes: number;
  exists: boolean;
}
const myChunks = new Map<string, MyChunk>();

async function myChunk(convId: string): Promise<MyChunk> {
  const cached = myChunks.get(convId);
  if (cached) return cached;
  const snap = await db().collection(`chats/${convId}/m`).where('u', '==', S.me).orderBy('n', 'desc').limit(1).get();
  const d = snap.docs[0]?.data() as unknown as ChunkDoc | undefined;
  const c: MyChunk = d
    ? { n: d.n, count: Object.keys(d.items ?? {}).length, bytes: JSON.stringify(d).length, exists: true }
    : { n: 0, count: 0, bytes: 0, exists: false };
  myChunks.set(convId, c);
  return c;
}

/** Add one message to my newest message document in a chat (starting a new document when it's full). */
function appendItem(convId: string, id: string, item: ItemDoc) {
  return serial(`chunk:${convId}`, async () => {
    let c = await myChunk(convId);
    const size = JSON.stringify(item).length + id.length + 8;
    if (c.exists && (c.count >= CHUNK_MAX_ITEMS || c.bytes + size > CHUNK_MAX_BYTES)) c = { n: c.n + 1, count: 0, bytes: 0, exists: false };
    const ref = db().doc(`chats/${convId}/m/${chunkDocId(S.me, c.n)}`);
    if (!c.exists) {
      const doc: ChunkDoc = { c: convId, u: S.me, n: c.n, t0: item.t, t1: item.t, items: { [id]: item } };
      await withRetry(() => ref.set(doc as unknown as Json));
      c = { n: c.n, count: 1, bytes: JSON.stringify(doc).length, exists: true };
    } else {
      await withRetry(() => ref.update({ t1: item.t, items: { [id]: item } }));
      c = { ...c, count: c.count + 1, bytes: c.bytes + size };
    }
    myChunks.set(convId, c);
  });
}

function updateItem(convId: string, id: string, patch: Partial<ItemDoc>) {
  const loc = locations.get(id);
  if (!loc) throw new Error('That message is no longer available.');
  return serial(`chunk:${convId}`, () => withRetry(() => db().doc(`chats/${convId}/m/${loc.docId}`).update({ items: { [id]: patch } })));
}

function previewOf(p: Payload): PreviewPayload {
  return { k: p.k, b: (p.b ?? '').slice(0, 200), m: p.m ?? null, at: p.a?.type ?? null, an: p.a?.name ?? null };
}

const localCount = new Map<string, number>();

/** After sending: update the chat's preview, my message counter and my read mark. */
async function bumpConv(convId: string, msgId: string, at: string, epoch: number, prev: PreviewPayload, counts: boolean) {
  const key = await chatKey(convId, epoch);
  const d = S.convs.get(convId);
  if (!key || !d) return;
  const sealed = await sealJson(key, prev, `last:${msgId}`);
  const patch: Json = { rd: { [S.me]: { at, n: othersTotal(d) } } };
  if (!d.last || d.last.at <= at) patch.last = { at, by: S.me, id: msgId, e: epoch, ...sealed };
  if (counts) {
    const n = Math.max(localCount.get(convId) ?? 0, d.cnt?.[S.me] ?? 0) + 1;
    localCount.set(convId, n);
    patch.cnt = { [S.me]: n };
  }
  await writeConv(convId, patch);
}

/** Re-seal the chat-list preview when the newest message is edited or deleted. */
async function refreshPreview(convId: string, msgId: string, prev: PreviewPayload) {
  const d = S.convs.get(convId);
  if (!d?.last || d.last.id !== msgId) return;
  const key = await chatKey(convId, d.last.e);
  if (!key) return;
  const sealed = await sealJson(key, prev, `last:${msgId}`);
  await writeConv(convId, { last: { ...d.last, ...sealed } });
}

/** Post a "Sam added Alex"-style line into a group. */
async function postSystem(convId: string, meta: SystemMeta) {
  const d = S.convs.get(convId);
  if (!d) return;
  const key = await chatKey(convId, d.epoch);
  if (!key) return;
  const id = randomId();
  const at = nowIso();
  const payload: Payload = { k: 'system', b: '', m: meta };
  const sealed = await sealJson(key, payload, `msg:${id}`);
  await appendItem(convId, id, { t: at, e: d.epoch, ...sealed });
  await bumpConv(convId, id, at, d.epoch, previewOf(payload), false);
}

/** File types Claude can save back to a device, plus audio (which plays in the chat). */
const SENDABLE_EXT = /\.(pdf|txt|md|csv|json|docx|pptx|xlsx|zip|epub|mp4|webm|mov|gif|png|jpe?g|webp|mp3|m4a|aac|wav|ogg)$/i;

async function shrinkPhoto(file: File): Promise<{ file: File; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That image couldn't be opened. Try a JPG or PNG file."));
      i.src = url;
    });
    const { naturalWidth: w0, naturalHeight: h0 } = img;
    if (file.type === 'image/gif' || (file.size < 350_000 && Math.max(w0, h0) <= 1600)) return { file, width: w0, height: h0 };
    let max = 1600;
    for (;;) {
      const scale = Math.min(1, max / Math.max(w0, h0));
      const width = Math.round(w0 * scale);
      const height = Math.round(h0 * scale);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not process the image.'))), 'image/jpeg', 0.82));
      if (blob.size <= 900_000 || max <= 800) {
        return { file: new File([blob], file.name.replace(/\.(png|webp|jpeg|heic|heif)$/i, '.jpg'), { type: 'image/jpeg' }), width, height };
      }
      max = Math.round(max * 0.75);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

function senderNameOf(id: string | null) {
  return id === S.me ? 'You' : displayName(id);
}

export async function sendMessage(convId: string, input: { body: string; file?: File | null }) {
  if (!me()) return;
  const body = input.body.trim();
  if (!body && !input.file) return;
  if (body.length > 4000) {
    toastError('Messages can be at most 4000 characters.');
    return;
  }
  const d = S.convs.get(convId);
  if (!d || !d.members.includes(S.me)) {
    toastError("You can't send messages in this chat.");
    return;
  }

  let file = input.file ?? null;
  let width: number | null = null;
  let height: number | null = null;
  let localUrl: string | undefined;
  if (file) {
    if (isImageType(file.type)) {
      try {
        const p = await shrinkPhoto(file);
        file = p.file;
        width = p.width;
        height = p.height;
      } catch (e) {
        toastError(friendly(e).message);
        return;
      }
      localUrl = URL.createObjectURL(file);
    } else if (!SENDABLE_EXT.test(file.name)) {
      toastError("That type of file can't be sent here. Photos, videos, PDFs, documents, spreadsheets, text and zip files work.");
      return;
    }
    if (file.size > MAX_SEND_BYTES) {
      toastError(`“${file.name}” is too large. Files can be at most ${formatBytes(MAX_SEND_BYTES)}.`);
      return;
    }
  }

  const reply = useChat.getState().replyTo[convId];
  const temp: Message = {
    id: randomId(),
    conversation_id: convId,
    sender_id: S.me,
    kind: 'text',
    body,
    meta: null,
    reply_to_id: reply?.id ?? null,
    attachment_path: null,
    attachment_name: file ? file.name.slice(0, 200) : null,
    attachment_type: file ? file.type || 'application/octet-stream' : null,
    attachment_size: file ? file.size : null,
    attachment_width: width,
    attachment_height: height,
    created_at: nowIso(),
    edited_at: null,
    deleted_at: null,
    _status: 'sending',
    _localUrl: localUrl,
    _file: file ?? undefined,
  };
  if (reply) replyQuotes.set(temp.id, quoteOf(reply));
  if (localUrl) localUrls.set(temp.id, localUrl);
  useChat.setState((s) => ({ replyTo: { ...s.replyTo, [convId]: undefined } }));
  pendingLocal.set(temp.id, temp);
  patchMessages(convId, (s) => ({ ...s, items: upsertMessage(s.items, temp) }));
  await deliver(temp);
}

const replyQuotes = new Map<string, NonNullable<Payload['rq']>>();
const uploaded = new Map<string, { a: Attachment; e: number }>();

function quoteOf(m: Message): NonNullable<Payload['rq']> {
  return { s: m.sender_id, b: m.deleted_at ? '' : m.body.slice(0, 160), at: m.attachment_type, an: m.attachment_name, k: m.kind, t: m.created_at };
}

async function deliver(temp: Message) {
  const convId = temp.conversation_id;
  delivering.add(temp.id);
  try {
    const d = S.convs.get(convId);
    if (!d || !d.members.includes(S.me)) throw new Error("You're no longer a member of this chat.");
    let epoch = d.epoch;
    const key = await chatKey(convId, epoch);
    if (!key) throw new Error("This chat's key isn't available to you. Ask a member to add you again.");

    let a: Attachment | null = null;
    if (temp._file) {
      const done = uploaded.get(temp.id);
      if (done && done.e === epoch) {
        a = done.a;
      } else {
        const blobId = randomId();
        const n = await putBlob(convId, epoch, blobId, temp._file);
        a = {
          id: blobId,
          n,
          name: temp.attachment_name ?? 'File',
          type: temp.attachment_type ?? 'application/octet-stream',
          size: temp.attachment_size ?? temp._file.size,
          w: temp.attachment_width,
          h: temp.attachment_height,
        };
        uploaded.set(temp.id, { a, e: epoch });
      }
      if (temp._localUrl) primeAttachment(blobPath(convId, a, epoch), temp._file, temp._localUrl);
      epoch = uploaded.get(temp.id)!.e;
    }

    const payload: Payload = { k: 'text', b: temp.body, r: temp.reply_to_id, rq: replyQuotes.get(temp.id) ?? null, a };
    const sealed = await sealJson(key, payload, `msg:${temp.id}`);
    await appendItem(convId, temp.id, { t: temp.created_at, e: epoch, ...sealed });
    delivering.delete(temp.id);
    pendingLocal.delete(temp.id);
    uploaded.delete(temp.id);
    const confirmed: Message = {
      ...temp,
      attachment_path: a ? blobPath(convId, a, epoch) : null,
      _status: undefined,
      _error: undefined,
      _file: undefined,
    };
    patchMessages(convId, (s) => ({ ...s, items: upsertMessage(s.items, confirmed) }));
    if (open?.convId === convId) void rebuild(open);
    await bumpConv(convId, temp.id, temp.created_at, epoch, previewOf(payload), true).catch(() => undefined);
  } catch (e) {
    delivering.delete(temp.id);
    const failed: Message = { ...temp, _status: 'failed', _error: friendly(e, "Couldn't send. Tap to retry.").message };
    pendingLocal.set(temp.id, failed);
    patchMessages(convId, (s) => ({ ...s, items: upsertMessage(s.items, failed) }));
  }
}

export async function retryMessage(m: Message) {
  const sending: Message = { ...m, _status: 'sending', _error: undefined, created_at: nowIso() };
  pendingLocal.set(m.id, sending);
  patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, sending) }));
  await deliver(sending);
}

export function discardFailedMessage(m: Message) {
  pendingLocal.delete(m.id);
  uploaded.delete(m.id);
  patchMessages(m.conversation_id, (s) => ({ ...s, items: s.items.filter((i) => i.id !== m.id) }));
  if (m._localUrl) URL.revokeObjectURL(m._localUrl);
}

export async function editMessage(m: Message, body: string) {
  const next = body.trim();
  if (next === m.body.trim()) return;
  if (!next && !m.attachment_path) {
    toastError("A message can't be empty. Delete it instead.");
    return;
  }
  const p = payloadOf(m.id);
  const loc = locations.get(m.id);
  const key = loc ? await chatKey(m.conversation_id, loc.e) : null;
  if (!p || !loc || !key || m.sender_id !== S.me) {
    toastError("This message can't be edited.");
    return;
  }
  const edited: Message = { ...m, body: next, edited_at: nowIso() };
  overrides.set(m.id, edited);
  patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, edited) }));
  try {
    const np: Payload = { ...p, b: next };
    const sealed = await sealJson(key, np, `msg:${m.id}`);
    await updateItem(m.conversation_id, m.id, { ...sealed, ed: edited.edited_at });
    await refreshPreview(m.conversation_id, m.id, previewOf(np)).catch(() => undefined);
  } catch (e) {
    overrides.delete(m.id);
    patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, m) }));
    toastError(friendly(e).message);
  }
}

export async function deleteMessage(m: Message) {
  if (m._status) {
    discardFailedMessage(m);
    return;
  }
  const deleted: Message = {
    ...m,
    body: '',
    deleted_at: nowIso(),
    attachment_path: null,
    attachment_name: null,
    attachment_type: null,
    attachment_size: null,
    reply_to_id: null,
  };
  overrides.set(m.id, deleted);
  patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, deleted) }));
  try {
    await updateItem(m.conversation_id, m.id, { del: deleted.deleted_at, iv: null, ct: null });
    if (m.attachment_path) void deleteBlob(m.attachment_path);
    await refreshPreview(m.conversation_id, m.id, { k: 'text', b: '', del: true }).catch(() => undefined);
  } catch (e) {
    overrides.delete(m.id);
    patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, m) }));
    toastError(friendly(e).message);
  }
}

// ---------------------------------------------------------------------------
//  Read receipts
// ---------------------------------------------------------------------------

const readDirty = new Set<string>();

export function markRead(convId: string) {
  const d = S.convs.get(convId);
  if (!d || !d.members.includes(S.me)) return;
  const upTo = d.last?.at ?? d.created;
  const n = othersTotal(d);
  const cur = d.rd?.[S.me];
  if (cur && cur.at >= upTo && cur.n >= n) return;
  const mark = { at: cur && cur.at > upTo ? cur.at : upTo, n: Math.max(n, cur?.n ?? 0) };
  applyLocal(convId, { rd: { [S.me]: mark } });
  if (readDirty.has(convId)) return;
  readDirty.add(convId);
  void serial(`conv:${convId}`, async () => {
    readDirty.delete(convId);
    const latest = S.convs.get(convId)?.rd?.[S.me] ?? mark;
    await withRetry(() => convRef(convId).update({ rd: { [S.me]: latest } }));
  }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
//  Starting chats & managing groups
// ---------------------------------------------------------------------------

async function unhide(convId: string) {
  if (S.state.convs?.[convId]?.hid) await writeState(convId, { hid: null }).catch(() => undefined);
}

export async function startDirectChat(userId: string) {
  if (userId === S.me) throw new Error("You can't start a chat with yourself.");
  const id = await uuidFrom(['parley-dm', ...[S.me, userId].sort()].join('|'));
  if (!S.convs.has(id)) {
    const ref = convRef(id);
    for (let attempt = 0; ; attempt++) {
      const lease = await ref.acquire({ holder: S.me, ttlMs: 8000 }).catch(() => ({ acquired: false }));
      const snap = await ref.get();
      const existing = snap.exists ? (snap.data() as unknown as ConvDoc) : null;
      if (existing?.members?.length) {
        S.convs.set(id, existing);
        break;
      }
      if (!lease.acquired) {
        if (attempt >= 5) throw new Error('Could not start the chat. Please try again.');
        await sleep(700);
        continue;
      }
      const otherPub = S.profiles.get(userId)?.pub;
      if (!otherPub || !S.pub) throw new Error("This person hasn't finished setting up Parley yet.");
      const raw = newChatKey();
      await rememberLocalKey(id, 0, raw);
      const [mine, theirs] = await Promise.all([
        wrapChatKey(raw, myKeyRef(), S.pub, salt(id, 0)),
        wrapChatKey(raw, myKeyRef(), otherPub, salt(id, 0)),
      ]);
      const now = nowIso();
      const doc: ConvDoc = {
        kind: 'dm',
        members: [S.me, userId],
        admins: [],
        joined: { [S.me]: now, [userId]: now },
        by: S.me,
        created: now,
        epoch: 0,
        keys: { 0: { [S.me]: mine, [userId]: theirs } },
        cnt: {},
        rd: {},
      };
      try {
        await withRetry(() => ref.set(doc as unknown as Json));
      } catch (e) {
        throw friendly(e);
      }
      S.convs.set(id, doc);
      break;
    }
  }
  await unhide(id);
  await syncConversations();
  navigate(`/chat/${id}`);
  return id;
}

async function groupPicture(file: File) {
  let url = await blobToDataUrl(await makeAvatar(file, 256));
  if (url.length > 90_000) url = await blobToDataUrl(await makeAvatar(file, 160));
  return url;
}

async function wrapFor(raw: Uint8Array<ArrayBuffer>, convId: string, epoch: number, uids: string[]) {
  const out: Record<string, Wrapped> = {};
  await Promise.all(
    uids.map(async (u) => {
      const pub = u === S.me ? S.pub : S.profiles.get(u)?.pub;
      if (pub) out[u] = await wrapChatKey(raw, myKeyRef(), pub, salt(convId, epoch));
    }),
  );
  return out;
}

export async function createGroup(name: string, memberIds: string[], avatar: File | null) {
  const err = validateGroupName(name);
  if (err) throw new Error(err);
  const id = randomId();
  const members = [S.me, ...new Set(memberIds.filter((u) => u !== S.me && S.profiles.get(u)?.pub))];
  const raw = newChatKey();
  await rememberLocalKey(id, 0, raw);
  const key = (await chatKey(id, 0))!;
  let picture: string | null = null;
  if (avatar) {
    try {
      picture = await groupPicture(avatar);
    } catch (e) {
      toastError(`Group created, but the picture couldn't be used: ${friendly(e).message}`);
    }
  }
  const meta: GroupMeta = { name: name.trim().replace(/\s+/g, ' '), avatar: picture };
  const now = nowIso();
  const doc: ConvDoc = {
    kind: 'group',
    members,
    admins: [S.me],
    joined: Object.fromEntries(members.map((u) => [u, now])),
    by: S.me,
    created: now,
    epoch: 0,
    keys: { 0: await wrapFor(raw, id, 0, members) },
    meta: { e: 0, ...(await sealJson(key, meta, `meta:${id}`)) },
    cnt: {},
    rd: Object.fromEntries(members.map((u) => [u, { at: now, n: 0 }])),
  };
  try {
    await withRetry(() => convRef(id).set(doc as unknown as Json));
  } catch (e) {
    throw friendly(e);
  }
  S.convs.set(id, doc);
  await postSystem(id, { action: 'created', name: meta.name }).catch(() => undefined);
  await syncConversations();
  navigate(`/chat/${id}`);
  return id;
}

/** Changing members of a group: take a short lock so two admins don't overwrite each other. */
/** Identifies this tab when taking a lease, so two tabs of the same person don't share one. */
const TAB = Math.random().toString(36).slice(2, 10);

/**
 * Run `fn` while holding the group's lease, so two people changing the members or keys of the
 * same group at once can't overwrite each other. Leases can't be released early, only expire,
 * so the lease is kept short, renewed while working, and cut to 1 second when done.
 */
async function withGroupLock<T>(convId: string, fn: (d: ConvDoc, lock: { deleted: boolean }) => Promise<T>): Promise<T> {
  const ref = convRef(convId);
  const holder = `${S.me}:${TAB}`;
  const giveUp = Date.now() + 20_000;
  for (;;) {
    const lease: { acquired: boolean; expiresAt?: string } = await ref
      .acquire({ holder, ttlMs: 8000 })
      .catch(() => ({ acquired: false }));
    if (lease.acquired) break;
    if (Date.now() > giveUp) throw new Error('Someone else is changing this group right now. Try again in a moment.');
    const until = lease.expiresAt ? Date.parse(lease.expiresAt) - Date.now() : 700;
    await sleep(Math.min(2000, Math.max(200, until)) + Math.random() * 200);
  }
  const lock = { deleted: false };
  const renew = window.setInterval(() => void ref.acquire({ holder, ttlMs: 8000 }).catch(() => undefined), 5000);
  try {
    const snap = await ref.get();
    const d = snap.exists ? (snap.data() as unknown as ConvDoc) : null;
    if (!d?.members) throw new Error('This group no longer exists.');
    S.convs.set(convId, d);
    return await fn(d, lock);
  } catch (e) {
    throw friendly(e);
  } finally {
    window.clearInterval(renew);
    // (Taking a lease on a deleted document would bring back an empty one.)
    if (!lock.deleted) void ref.acquire({ holder, ttlMs: 1000 }).catch(() => undefined);
  }
}

function requireAdmin(d: ConvDoc) {
  if (!(d.admins ?? []).includes(S.me)) throw new Error('Only group admins can do that.');
}

/** Give the group a new key that only `members` receive (used whenever membership changes). */
async function rotate(convId: string, d: ConvDoc, members: string[]) {
  const epoch = d.epoch + 1;
  const raw = newChatKey();
  await rememberLocalKey(convId, epoch, raw);
  const key = (await chatKey(convId, epoch))!;
  const meta = (await groupMeta(convId, d)) ?? { name: 'Group', avatar: null };
  return {
    epoch,
    keys: { [epoch]: await wrapFor(raw, convId, epoch, members) },
    meta: { e: epoch, ...(await sealJson(key, meta, `meta:${convId}`)) },
  };
}

export async function addGroupMembers(convId: string, ids: string[]) {
  return withGroupLock(convId, async (d) => {
    requireAdmin(d);
    const add = [...new Set(ids)].filter((u) => !d.members.includes(u) && S.profiles.get(u)?.pub);
    if (!add.length) return 0;
    const members = [...d.members, ...add];
    const rot = await rotate(convId, d, members);
    const now = nowIso();
    const all = Object.values(d.cnt ?? {}).reduce((a, b) => a + b, 0);
    await writeConv(convId, {
      members,
      joined: Object.fromEntries(add.map((u) => [u, now])),
      rd: Object.fromEntries(add.map((u) => [u, { at: now, n: all }])),
      epoch: rot.epoch,
      keys: rot.keys,
      meta: rot.meta,
    });
    await postSystem(convId, { action: 'added', targets: add.map((u) => ({ id: u, name: displayName(u) })) });
    return add.length;
  });
}

export async function removeGroupMember(convId: string, userId: string) {
  await withGroupLock(convId, async (d) => {
    requireAdmin(d);
    if (!d.members.includes(userId)) return;
    const members = d.members.filter((u) => u !== userId);
    const rot = await rotate(convId, d, members);
    await writeConv(convId, { members, admins: (d.admins ?? []).filter((u) => u !== userId), epoch: rot.epoch, keys: rot.keys, meta: rot.meta });
    await postSystem(convId, { action: 'removed', targets: [{ id: userId, name: displayName(userId) }] });
  });
}

export async function setMemberRole(convId: string, userId: string, role: 'admin' | 'member') {
  await withGroupLock(convId, async (d) => {
    requireAdmin(d);
    const admins = new Set(d.admins ?? []);
    if (role === 'admin') admins.add(userId);
    else admins.delete(userId);
    if (!admins.size) throw new Error('A group needs at least one admin.');
    await writeConv(convId, { admins: [...admins] });
    if (role === 'admin') await postSystem(convId, { action: 'promoted', targets: [{ id: userId, name: displayName(userId) }] });
  });
}

/** Conversations I removed myself from — so we don't show a "you were removed" notice. */
export const selfRemoved = new Set<string>();

export async function leaveGroup(convId: string) {
  selfRemoved.add(convId);
  try {
    await withGroupLock(convId, async (d, lock) => {
      await postSystem(convId, { action: 'left' }).catch(() => undefined);
      const members = d.members.filter((u) => u !== S.me);
      if (!members.length) {
        lock.deleted = true;
        await convRef(convId).delete();
        return;
      }
      let admins = (d.admins ?? []).filter((u) => u !== S.me);
      if (!admins.length) {
        // Hand the group to whoever has been in it longest.
        const next = [...members].sort((a, b) => ((d.joined?.[a] ?? '') < (d.joined?.[b] ?? '') ? -1 : 1))[0];
        admins = [next];
      }
      const rot = await rotate(convId, d, members);
      await serial(`conv:${convId}`, () =>
        withRetry(() => convRef(convId).update({ members, admins, epoch: rot.epoch, keys: rot.keys, meta: rot.meta })),
      );
    });
  } catch (e) {
    selfRemoved.delete(convId);
    throw e;
  }
  leaveLocally(convId);
}

export async function deleteChat(convId: string) {
  selfRemoved.add(convId);
  await writeState(convId, { hid: nowIso() });
  leaveLocally(convId);
}

function leaveLocally(convId: string) {
  if (useChat.getState().activeId === convId) navigate('/', { replace: true });
  const d = S.convs.get(convId);
  if (d?.kind === 'group') removeConversationLocal(convId);
  else {
    if (open?.convId === convId) closeChunks();
    scheduleSync();
  }
}

export async function clearChat(convId: string) {
  await writeState(convId, { clr: nowIso() });
  setMessagesState(convId, { items: [], hasOlder: false, hasNewer: false, status: 'ready', loadingOlder: false, loadingNewer: false });
  refreshOpenChat();
  toast({ kind: 'success', text: 'Chat cleared' });
}

export async function renameGroup(convId: string, name: string) {
  const err = validateGroupName(name);
  if (err) throw new Error(err);
  const clean = name.trim().replace(/\s+/g, ' ');
  await setMeta(convId, (m) => ({ ...m, name: clean }));
  await postSystem(convId, { action: 'renamed', name: clean });
}

export async function setGroupAvatar(convId: string, file: File | null) {
  const avatar = file ? await groupPicture(file) : null;
  await setMeta(convId, (m) => ({ ...m, avatar }));
  await postSystem(convId, { action: file ? 'photo_changed' : 'photo_removed' });
}

async function setMeta(convId: string, change: (m: GroupMeta) => GroupMeta) {
  const d = S.convs.get(convId);
  if (!d) throw new Error('This group no longer exists.');
  requireAdmin(d);
  const key = await chatKey(convId, d.epoch);
  if (!key) throw new Error("This group's key isn't available to you.");
  const cur = (await groupMeta(convId, d)) ?? { name: 'Group', avatar: null };
  const sealed = await sealJson(key, change(cur), `meta:${convId}`);
  await writeConv(convId, { meta: { e: d.epoch, ...sealed } });
}

/** Used when deleting a profile: leave every group. */
export async function leaveAllChats() {
  for (const [id, d] of [...S.convs]) {
    if (d.kind === 'group' && d.members.includes(S.me)) await leaveGroup(id).catch(() => undefined);
  }
}

export async function searchUsers(query: string): Promise<Profile[]> {
  const q = query.trim().replace(/^@/, '').toLowerCase();
  if (!q) return [];
  const hits: { p: Profile; score: number }[] = [];
  for (const [id, doc] of S.profiles) {
    if (id === S.me || !doc.username || !doc.pub) continue;
    const u = doc.username.toLowerCase();
    const n = (doc.name ?? '').toLowerCase();
    const score = u === q ? 0 : u.startsWith(q) ? 1 : n.startsWith(q) ? 2 : u.includes(q) || n.includes(q) ? 3 : -1;
    if (score >= 0) hits.push({ p: toProfile(id, doc), score });
  }
  return hits
    .sort((a, b) => a.score - b.score || a.p.display_name.localeCompare(b.p.display_name))
    .slice(0, 20)
    .map((h) => h.p);
}

export { senderNameOf };
