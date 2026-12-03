// The hosted build's data model: what is stored in the artifact database, and how it becomes
// the Conversation / Message / Profile objects the UI already knows how to draw.
//
//   profiles/<uid>                  public profile: username, name, about, small photo, public key
//   names/<username>                who holds a username (keeps usernames unique)
//   convs/<chatId>                  a chat: members, admins, wrapped keys, encrypted name/photo,
//                                   encrypted last-message preview, per-member counters & read marks
//   chats/<chatId>/m/<uid>~<n>      one sender's messages in a chat, many per document (encrypted)
//   chats/<chatId>/b/<blobId>~<i>   encrypted pieces of a photo or file
//   data/users/<uid>/keys           my private key (private to me — nobody else can read it)
//   data/users/<uid>/state          my private settings: hidden and cleared chats

import type { Conversation, LastMessagePreview, Member, Message, Profile, SystemMeta } from '../lib/types';
import { useChat } from '../store/chat';
import { db, withRetry } from './runtime';
import {
  fingerprint,
  importChatKey,
  openJson,
  unwrapChatKey,
  unwrapChatKeyRaw,
  wrapChatKey,
  type Sealed,
  type Wrapped,
} from './crypto';

// ---------------------------------------------------------------------------
//  Stored shapes
// ---------------------------------------------------------------------------

export interface ProfileDoc {
  username: string;
  name: string;
  about?: string;
  avatar?: string | null;
  pub?: JsonWebKey;
  seen?: string;
  created?: string;
}

export interface LastDoc extends Sealed {
  at: string;
  by: string;
  id: string;
  e: number;
}

export interface ConvDoc {
  kind: 'dm' | 'group';
  members: string[];
  admins?: string[];
  joined?: Record<string, string>;
  by?: string;
  created: string;
  epoch: number;
  keys: Record<string, Record<string, Wrapped>>;
  meta?: (Sealed & { e: number }) | null;
  last?: LastDoc | null;
  cnt?: Record<string, number>;
  rd?: Record<string, { at: string; n: number }>;
}

export interface ItemDoc {
  t: string;
  e?: number;
  iv?: string | null;
  ct?: string | null;
  ed?: string | null;
  del?: string | null;
}

export interface ChunkDoc {
  c: string;
  u: string;
  n: number;
  t0: string;
  t1: string;
  items: Record<string, ItemDoc>;
}

export interface PrivateState {
  convs?: Record<string, { hid?: string | null; clr?: string | null }>;
}

/** What is inside an encrypted message. */
export interface Payload {
  k: 'text' | 'system';
  b: string;
  m?: SystemMeta | null;
  r?: string | null;
  /** a short copy of the message being replied to, so the quote shows even if it isn't loaded */
  rq?: { s: string | null; b: string; at?: string | null; an?: string | null; k?: 'text' | 'system'; t?: string } | null;
  a?: Attachment | null;
}

export interface Attachment {
  id: string;
  n: number;
  name: string;
  type: string;
  size: number;
  w?: number | null;
  h?: number | null;
}

/** What is inside an encrypted chat-list preview. */
export interface PreviewPayload {
  k: 'text' | 'system';
  b: string;
  m?: SystemMeta | null;
  at?: string | null;
  an?: string | null;
  del?: boolean;
}

export interface GroupMeta {
  name: string;
  avatar: string | null;
}

// ---------------------------------------------------------------------------
//  Session state (raw documents as last seen)
// ---------------------------------------------------------------------------

export const S = {
  me: '',
  priv: null as CryptoKey | null,
  pub: null as JsonWebKey | null,
  profiles: new Map<string, ProfileDoc>(),
  convs: new Map<string, ConvDoc>(),
  state: {} as PrivateState,
  profilesLoaded: false,
  convsLoaded: false,
};

export function resetSession() {
  S.me = '';
  S.priv = null;
  S.pub = null;
  S.profiles = new Map();
  S.convs = new Map();
  S.state = {};
  S.profilesLoaded = false;
  S.convsLoaded = false;
  keyCache.clear();
  rawKeyCache.clear();
  localKeys.clear();
  metaCache.clear();
  previewCache.clear();
  healed.clear();
}

export const salt = (convId: string, epoch: number) => `${convId}:${epoch}`;
export const nowIso = () => new Date().toISOString();
export const chunkDocId = (uid: string, n: number) => `${uid}~${String(n).padStart(4, '0')}`;
export const maxIso = (...xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().pop() ?? '';

export function myKeyRef() {
  return { uid: S.me, priv: S.priv!, pub: S.pub! };
}

// ---------------------------------------------------------------------------
//  Chat keys
// ---------------------------------------------------------------------------

/** Keys I made myself this session (usable before the database echoes them back). */
export const localKeys = new Map<string, { raw: Uint8Array<ArrayBuffer>; key: CryptoKey }>();
const keyCache = new Map<string, Promise<CryptoKey | null>>();
const rawKeyCache = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>();

export async function rememberLocalKey(convId: string, epoch: number, raw: Uint8Array<ArrayBuffer>) {
  localKeys.set(salt(convId, epoch), { raw, key: await importChatKey(raw) });
}

/** The chat key for one epoch of a chat, or null if I don't have it. */
export function chatKey(convId: string, epoch: number): Promise<CryptoKey | null> {
  const local = localKeys.get(salt(convId, epoch));
  if (local) return Promise.resolve(local.key);
  const w = S.convs.get(convId)?.keys?.[epoch]?.[S.me];
  if (!w || !S.priv) return Promise.resolve(null);
  const cacheKey = `${salt(convId, epoch)}:${w.ct}`;
  let p = keyCache.get(cacheKey);
  if (!p) {
    p = unwrapChatKey(w, S.priv, salt(convId, epoch)).catch(() => null);
    keyCache.set(cacheKey, p);
  }
  return p;
}

export function chatKeyRaw(convId: string, epoch: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const local = localKeys.get(salt(convId, epoch));
  if (local) return Promise.resolve(local.raw);
  const w = S.convs.get(convId)?.keys?.[epoch]?.[S.me];
  if (!w || !S.priv) return Promise.resolve(null);
  const cacheKey = `${salt(convId, epoch)}:${w.ct}`;
  let p = rawKeyCache.get(cacheKey);
  if (!p) {
    p = unwrapChatKeyRaw(w, S.priv, salt(convId, epoch)).catch(() => null);
    rawKeyCache.set(cacheKey, p);
  }
  return p;
}

// ---------------------------------------------------------------------------
//  Decryption helpers with caches (decrypting is cheap, but snapshots arrive often)
// ---------------------------------------------------------------------------

const metaCache = new Map<string, GroupMeta | null>();
const previewCache = new Map<string, PreviewPayload | null>();

export async function groupMeta(convId: string, d: ConvDoc): Promise<GroupMeta | null> {
  if (!d.meta) return null;
  const ck = `${convId}:${d.meta.ct}`;
  if (metaCache.has(ck)) return metaCache.get(ck)!;
  const key = await chatKey(convId, d.meta.e);
  if (!key) return null;
  try {
    const m = await openJson<GroupMeta>(key, d.meta, `meta:${convId}`);
    metaCache.set(ck, m);
    return m;
  } catch {
    return null;
  }
}

async function preview(convId: string, last: LastDoc): Promise<PreviewPayload | null> {
  const ck = `${convId}:${last.ct}`;
  if (previewCache.has(ck)) return previewCache.get(ck)!;
  const key = await chatKey(convId, last.e);
  if (!key) return null;
  try {
    const p = await openJson<PreviewPayload>(key, last, `last:${last.id}`);
    previewCache.set(ck, p);
    return p;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
//  Mapping to UI types
// ---------------------------------------------------------------------------

export function toProfile(id: string, p: ProfileDoc): Profile {
  return {
    id,
    username: p.username,
    display_name: p.name,
    about: p.about ?? '',
    avatar_path: p.avatar ?? null,
    last_seen_at: p.seen ?? p.created ?? nowIso(),
  };
}

export function displayName(uid: string | null | undefined) {
  if (!uid) return null;
  return S.profiles.get(uid)?.name ?? null;
}

export function othersTotal(d: ConvDoc, uid = S.me) {
  let n = 0;
  for (const [u, c] of Object.entries(d.cnt ?? {})) if (u !== uid) n += c;
  return n;
}

export function visibleSince(convId: string, d: ConvDoc) {
  const joined = d.joined?.[S.me] ?? d.created;
  return maxIso(joined, S.state.convs?.[convId]?.clr);
}

export function membersOf(d: ConvDoc): Member[] {
  const admins = new Set(d.admins ?? []);
  return d.members.map((u) => ({
    user_id: u,
    role: admins.has(u) ? 'admin' : 'member',
    joined_at: d.joined?.[u] ?? d.created,
    last_read_at: d.rd?.[u]?.at ?? d.joined?.[u] ?? d.created,
  }));
}

export async function toConversation(id: string, d: ConvDoc): Promise<Conversation> {
  const me = S.me;
  const isGroup = d.kind === 'group';
  const meta = isGroup ? await groupMeta(id, d) : null;
  const since = visibleSince(id, d);
  const priv = S.state.convs?.[id];
  const lastAt = d.last?.at ?? d.created;

  let last: LastMessagePreview | null = null;
  if (d.last && d.last.at >= since) {
    const p = await preview(id, d.last);
    last = {
      id: d.last.id,
      sender_id: d.last.by,
      sender_name: d.last.by === me ? 'You' : displayName(d.last.by),
      kind: p?.k ?? 'text',
      body: p ? p.b : '🔒 New message',
      meta: p?.m ?? null,
      created_at: d.last.at,
      deleted_at: p?.del ? d.last.at : null,
      attachment_type: p?.at ?? null,
      attachment_name: p?.an ?? null,
    };
  }

  const others = d.members.filter((u) => u !== me);
  const readOf = (u: string) => d.rd?.[u]?.at ?? d.joined?.[u] ?? d.created;
  let othersRead: string | null = null;
  if (!isGroup) othersRead = others[0] ? d.rd?.[others[0]]?.at ?? null : null;
  else if (others.length) othersRead = others.map(readOf).sort()[0];

  const myRead = d.rd?.[me];
  const otherId = !isGroup ? others[0] ?? d.members.find((u) => u !== me) : undefined;
  const otherDoc = otherId ? S.profiles.get(otherId) : undefined;

  return {
    id,
    is_group: isGroup,
    name: isGroup ? meta?.name ?? 'Group' : null,
    avatar_path: isGroup ? meta?.avatar ?? null : null,
    created_at: d.created,
    last_message_at: lastAt,
    my_role: (d.admins ?? []).includes(me) ? 'admin' : 'member',
    my_last_read_at: myRead?.at ?? d.joined?.[me] ?? d.created,
    my_cleared_at: priv?.clr ?? null,
    hidden: !!priv?.hid && priv.hid >= lastAt,
    visible_since: since,
    unread_count: Math.max(0, othersTotal(d) - (myRead?.n ?? 0)),
    member_count: d.members.length,
    others_read_at: othersRead,
    last_message: last,
    other_user: otherId && otherDoc ? toProfile(otherId, otherDoc) : null,
  };
}

// ---------------------------------------------------------------------------
//  Turning stored message items into Messages
// ---------------------------------------------------------------------------

const msgCache = new Map<string, Message>();
const payloads = new Map<string, Payload>();

/** The decrypted contents of a message (used when editing it). */
export function payloadOf(id: string) {
  return payloads.get(id);
}

export function blobPath(convId: string, a: Attachment, epoch: number) {
  return `${convId}/${a.id}/${a.n}/${epoch}/${encodeURIComponent(a.type)}`;
}

export async function decodeItem(convId: string, uid: string, id: string, it: ItemDoc): Promise<Message> {
  const ck = `${id}|${it.ct ?? ''}|${it.ed ?? ''}|${it.del ?? ''}`;
  const hit = msgCache.get(ck);
  if (hit) return hit;
  const base: Message = {
    id,
    conversation_id: convId,
    sender_id: uid,
    kind: 'text',
    body: '',
    meta: null,
    reply_to_id: null,
    attachment_path: null,
    attachment_name: null,
    attachment_type: null,
    attachment_size: null,
    attachment_width: null,
    attachment_height: null,
    created_at: it.t,
    edited_at: it.ed ?? null,
    deleted_at: it.del ?? null,
  };
  if (it.del) {
    msgCache.set(ck, base);
    return base;
  }
  const key = it.e == null || !it.ct ? null : await chatKey(convId, it.e);
  if (!key) return { ...base, body: "🔒 This message can't be unlocked on this account." };
  let p: Payload;
  try {
    p = await openJson<Payload>(key, { iv: it.iv!, ct: it.ct! }, `msg:${id}`);
  } catch {
    return { ...base, body: "🔒 This message couldn't be unlocked." };
  }
  payloads.set(id, p);
  const m: Message = {
    ...base,
    kind: p.k === 'system' ? 'system' : 'text',
    body: p.b ?? '',
    meta: p.m ?? null,
    reply_to_id: p.r ?? null,
    attachment_path: p.a ? blobPath(convId, p.a, it.e!) : null,
    attachment_name: p.a?.name ?? null,
    attachment_type: p.a?.type ?? null,
    attachment_size: p.a?.size ?? null,
    attachment_width: p.a?.w ?? null,
    attachment_height: p.a?.h ?? null,
  };
  msgCache.set(ck, m);
  if (p.r && p.rq) rememberQuote(convId, p.r, p.rq);
  return m;
}

/** Make sure a reply's quote can be drawn even when the original message isn't loaded. */
function rememberQuote(convId: string, id: string, q: NonNullable<Payload['rq']>) {
  const st = useChat.getState();
  if (id in st.extraMessages) return;
  const synthetic: Message = {
    id,
    conversation_id: convId,
    sender_id: q.s,
    kind: q.k ?? 'text',
    body: q.b,
    meta: null,
    reply_to_id: null,
    attachment_path: null,
    attachment_name: q.an ?? null,
    attachment_type: q.at ?? null,
    attachment_size: null,
    attachment_width: null,
    attachment_height: null,
    created_at: q.t ?? '',
    edited_at: null,
    deleted_at: null,
  };
  useChat.setState((s) => ({ extraMessages: { ...s.extraMessages, [id]: synthetic } }));
}

// ---------------------------------------------------------------------------
//  Self-healing: give chat keys to members who are missing them (or whose key changed)
// ---------------------------------------------------------------------------

const healed = new Set<string>();

/** For every chat I can read, re-wrap keys for members whose public key changed. Safe to call often. */
export function healKeys() {
  if (!S.priv || !S.pub) return;
  for (const [convId, d] of S.convs) {
    if (!d.members.includes(S.me)) continue;
    for (const u of d.members) {
      if (u === S.me) continue;
      const pub = S.profiles.get(u)?.pub;
      if (!pub) continue;
      const fp = fingerprint(pub);
      // Only re-wrap keys a member was already given, for their new public key. Never hand a key to
      // someone just because their id is in the member list: anyone who can write could add themselves.
      const epochs = Object.keys(d.keys ?? {})
        .map(Number)
        .filter((e) => {
          const w = d.keys[e]?.[u];
          return !!w && w.p !== fp;
        });
      for (const e of epochs) {
        const tag = `${convId}:${e}:${u}:${fp}`;
        if (healed.has(tag)) continue;
        healed.add(tag);
        // Wait a moment (randomly) so several members don't all do the same repair at once.
        window.setTimeout(() => void healOne(convId, e, u, fp), 1500 + Math.random() * 2500);
      }
    }
  }
}

async function healOne(convId: string, epoch: number, uid: string, fp: string) {
  const d = S.convs.get(convId);
  const pub = S.profiles.get(uid)?.pub;
  if (!d || !pub || !d.members.includes(uid) || !d.members.includes(S.me)) return;
  const w = d.keys?.[epoch]?.[uid];
  if (!w || w.p === fp) return;
  const raw = await chatKeyRaw(convId, epoch);
  if (!raw) return;
  try {
    const wrapped = await wrapChatKey(raw, myKeyRef(), pub, salt(convId, epoch));
    await withRetry(() => db().doc(`convs/${convId}`).update({ keys: { [epoch]: { [uid]: wrapped } } }));
  } catch {
    healed.delete(`${convId}:${epoch}:${uid}:${fp}`);
  }
}
