// Live updates for the hosted build — same functions as src/services/realtime.ts.
// Profiles, my chats and my private settings are live database subscriptions; who is online and
// who is typing come from the room's presence (shared only with people who have Parley open).

import type { Profile } from '../lib/types';
import { previewText } from '../lib/messageText';
import { playChime } from '../lib/notify';
import { toast } from '../store/ui';
import { useChat } from '../store/chat';
import { navigate } from './router';
import { db, rt, friendly, type Unsub } from './runtime';
import { S, toProfile, type ConvDoc, type PrivateState, type ProfileDoc } from './data';
import { touchLastSeen, useAuth } from './auth';
import { markRead, refreshOpenChat, removeConversationLocal, scheduleSync, selfRemoved, setIncomingHandler } from './chatActions';

let unsubs: Unsub[] = [];
let gen = 0;
let typingSweep = 0;
let listTimer = 0;
let typingConvId: string | null = null;
let lastTypingSent = 0;

const me = () => S.me;

/** Is the user actually looking at this conversation right now? */
export function isViewing(convId: string) {
  return useChat.getState().activeId === convId && document.visibilityState === 'visible';
}

// ---------------------------------------------------------------------------
//  Incoming messages
// ---------------------------------------------------------------------------

function onIncoming(convIds: string[]) {
  for (const id of convIds) {
    if (isViewing(id)) {
      markRead(id);
      continue;
    }
    const conv = useChat.getState().conversations[id];
    const last = conv?.last_message;
    if (!conv || !last || last.kind !== 'text' || conv.hidden) continue;
    const sender = last.sender_id ? useChat.getState().profiles[last.sender_id] : undefined;
    const name = sender?.display_name ?? 'New message';
    const title = conv.is_group ? `${name} · ${conv.name ?? 'Group'}` : name;
    playChime();
    toast({
      kind: 'message',
      title,
      text: previewText(last, name, me()),
      avatar: { path: sender?.avatar_path ?? null, name, seed: last.sender_id ?? id },
      onClick: () => navigate(`/chat/${id}`),
      convId: id,
    });
  }
}

function onRemoved(id: string, d: ConvDoc) {
  const wasSelf = selfRemoved.delete(id);
  const name = useChat.getState().conversations[id]?.name;
  if (useChat.getState().activeId === id) navigate('/', { replace: true });
  removeConversationLocal(id);
  if (!wasSelf && d.kind === 'group') toast({ kind: 'info', text: `You're no longer a member of “${name ?? 'a group'}”.` });
}

// ---------------------------------------------------------------------------
//  Typing & presence
// ---------------------------------------------------------------------------

function sweepTyping() {
  const now = Date.now();
  let any = false;
  useChat.setState((s) => {
    const typing: typeof s.typing = {};
    let changed = false;
    for (const [conv, users] of Object.entries(s.typing)) {
      const keep: Record<string, number> = {};
      for (const [u, exp] of Object.entries(users)) {
        if (exp > now) {
          keep[u] = exp;
          any = true;
        } else changed = true;
      }
      typing[conv] = keep;
    }
    return changed ? { typing } : s;
  });
  if (!any) {
    window.clearInterval(typingSweep);
    typingSweep = 0;
  }
}

type PeerLike = { by: string | null; kind?: string; presence: Readonly<Record<string, unknown>> };

/** Who a peer is, as vouched for by Claude (never trust an id a page puts in its own presence). */
function peerUid(p: PeerLike) {
  return p.kind === 'agent' ? null : p.by;
}

function onPeers(change: { peers: readonly (PeerLike & { updatedAt: number })[]; left: readonly PeerLike[] }) {
  const online: Record<string, true> = {};
  const typing: Record<string, Record<string, number>> = {};
  const now = Date.now();
  for (const p of change.peers) {
    const uid = peerUid(p);
    if (!uid || p.presence.on === false) continue;
    online[uid] = true;
    const t = p.presence.typing;
    if (typeof t === 'string' && uid !== me() && now - p.updatedAt < 7000) {
      typing[t] = { ...(typing[t] ?? {}), [uid]: p.updatedAt + 7000 };
    }
  }
  const lastSeen: Record<string, string> = {};
  for (const p of change.left) {
    const uid = peerUid(p);
    if (uid && !online[uid]) lastSeen[uid] = new Date().toISOString();
  }
  useChat.setState((s) => ({ online, typing, lastSeen: { ...s.lastSeen, ...lastSeen } }));
  if (Object.keys(typing).length && !typingSweep) typingSweep = window.setInterval(sweepTyping, 1000);
}

function setPresence(patch: Record<string, unknown>) {
  void rt.room?.presence(patch).catch(() => undefined);
}

export function joinTypingChannel(convId: string | null) {
  if (typingConvId === convId) return;
  if (typingConvId && lastTypingSent) setPresence({ typing: null });
  lastTypingSent = 0;
  typingConvId = convId;
}

export function sendTyping(convId: string, typing: boolean) {
  if (typingConvId !== convId) return;
  const now = Date.now();
  if (typing && now - lastTypingSent < 2500) return;
  if (!typing && !lastTypingSent) return;
  lastTypingSent = typing ? now : 0;
  setPresence({ typing: typing ? convId : null, tt: typing ? now : null });
}

// ---------------------------------------------------------------------------
//  Page visibility & connection
// ---------------------------------------------------------------------------

function onVisibility() {
  if (document.visibilityState === 'visible') {
    setPresence({ on: true });
    touchLastSeen();
    const active = useChat.getState().activeId;
    if (active) markRead(active);
  } else {
    setPresence({ on: false, typing: null });
    lastTypingSent = 0;
    touchLastSeen();
  }
}

function onFocus() {
  const active = useChat.getState().activeId;
  if (active) markRead(active);
}

const onOnline = () => useChat.setState({ connection: 'online' });
const onOffline = () => useChat.setState({ connection: 'offline' });
const onPageHide = () => touchLastSeen();

// ---------------------------------------------------------------------------
//  Start / stop
// ---------------------------------------------------------------------------

export function resync() {
  scheduleSync();
}

export async function startRealtime(userId: string) {
  stopRealtime();
  const myGen = ++gen;
  const live = () => myGen === gen;
  useChat.setState({ connection: navigator.onLine === false ? 'offline' : 'connecting', listStatus: 'loading', listError: null });
  setIncomingHandler(onIncoming);

  listTimer = window.setTimeout(() => {
    if (live() && !S.convsLoaded) {
      useChat.setState({ listStatus: 'error', listError: "Can't reach Parley's database yet. It will keep trying — check your connection." });
    }
  }, 12_000);

  // Everyone's public profile (names, pictures, public keys). Parley is for a circle of friends,
  // so the whole directory is small.
  unsubs.push(
    db()
      .collection('profiles')
      .onSnapshot(
        (snap) => {
          if (!live()) return;
          const map = new Map<string, ProfileDoc>();
          for (const d of snap.docs) {
            const data = d.data() as unknown as ProfileDoc;
            if (data?.username) map.set(d.id, data);
          }
          const mine = S.profiles.get(S.me);
          if (!map.has(S.me) && mine) map.set(S.me, mine);
          S.profiles = map;
          S.profilesLoaded = true;
          const profiles: Record<string, Profile> = {};
          for (const [id, p] of map) profiles[id] = toProfile(id, p);
          useChat.setState({ profiles });
          const myDoc = map.get(S.me);
          if (myDoc) useAuth.setState({ profile: toProfile(S.me, myDoc) });
          scheduleSync();
        },
        () => undefined,
      ),
  );

  // The chats I'm a member of.
  let first = true;
  unsubs.push(
    db()
      .collection('convs')
      .where('members', 'array-contains', userId)
      .onSnapshot(
        (snap) => {
          if (!live()) return;
          window.clearTimeout(listTimer);
          const prev = S.convs;
          const next = new Map<string, ConvDoc>();
          for (const d of snap.docs) {
            const data = d.data() as unknown as ConvDoc;
            if (data?.members) next.set(d.id, data);
          }
          const incoming: string[] = [];
          if (!first) {
            for (const [id, d] of next) {
              const p = prev.get(id);
              if (d.last && d.last.by !== me() && d.last.id !== p?.last?.id && (!p?.last || d.last.at > p.last.at)) incoming.push(id);
            }
          }
          const removed = first ? [] : [...prev].filter(([id]) => !next.has(id));
          S.convs = next;
          S.convsLoaded = true;
          first = false;
          for (const [id, d] of removed) onRemoved(id, d);
          if (!snap.metadata.fromCache) useChat.setState({ connection: 'online' });
          scheduleSync(incoming);
          refreshOpenChat();
        },
        (err) => {
          if (!live()) return;
          useChat.setState({ listStatus: 'error', listError: friendly(err).message });
        },
      ),
  );

  // My private settings (hidden and cleared chats).
  unsubs.push(
    db()
      .doc(`data/users/${userId}/state`)
      .onSnapshot(
        (s) => {
          if (!live()) return;
          S.state = (s.data() as PrivateState | undefined) ?? {};
          scheduleSync();
          refreshOpenChat();
        },
        () => undefined,
      ),
  );

  // Online & typing.
  if (rt.room) {
    unsubs.push(rt.room.onPeers(onPeers, () => undefined));
    setPresence({ on: document.visibilityState === 'visible', typing: null });
  }

  touchLastSeen();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener('pagehide', onPageHide);
}

export function stopRealtime() {
  gen++;
  unsubs.forEach((u) => {
    try {
      u();
    } catch {
      /* ignore */
    }
  });
  unsubs = [];
  window.clearTimeout(listTimer);
  window.clearInterval(typingSweep);
  typingSweep = 0;
  setIncomingHandler(null);
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
  window.removeEventListener('pagehide', onPageHide);
}
