import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { MessageRow, Profile } from '../lib/types';
import { navigate } from '../lib/router';
import { previewText, toPreview } from '../lib/messageText';
import { avatarUrl } from '../lib/storage';
import { playChime, showNotification } from '../lib/notify';
import { useAuth } from '../store/auth';
import { toast } from '../store/ui';
import { mergeProfiles, patchConversation, patchMessages, upsertMessage, useChat } from '../store/chat';
import {
  ensureProfiles,
  loadConversations,
  loadLatest,
  loadMembersSoon,
  markRead,
  refreshConversation,
  refreshConversationSoon,
  removeConversationLocal,
  selfRemoved,
} from './chatActions';

let userChannel: RealtimeChannel | null = null;
let presenceChannel: RealtimeChannel | null = null;
let typingChannel: RealtimeChannel | null = null;
let typingConvId: string | null = null;
let subscribedOnce = false;
let heartbeat = 0;
let typingSweep = 0;
let hiddenSince = 0;

const me = () => useAuth.getState().userId;

/** Is the user actually looking at this conversation right now? */
export function isViewing(convId: string) {
  return useChat.getState().activeId === convId && document.visibilityState === 'visible';
}

// ---------------------------------------------------------------------------
//  Event handlers
// ---------------------------------------------------------------------------

function onMessage(payload: { op: 'INSERT' | 'UPDATE'; message: MessageRow }) {
  const row = payload.message;
  const convId = row.conversation_id;
  const st = useChat.getState();
  const conv = st.conversations[convId];
  const mine = row.sender_id === me();

  if (!conv) {
    // A conversation we don't have yet (new chat, or one we had deleted): fetch it.
    if (payload.op === 'INSERT') {
      void refreshConversation(convId).then((c) => {
        if (c && !mine && row.kind === 'text') notifyIncoming(row, c.is_group ? c.name : null);
      });
    }
    return;
  }
  if (new Date(row.created_at) < new Date(conv.visible_since)) return;

  const ms = st.messages[convId];
  if (ms && ms.status === 'ready') {
    const exists = ms.items.some((m) => m.id === row.id);
    if (exists || (payload.op === 'INSERT' && !ms.hasNewer)) {
      patchMessages(convId, (s) => ({ ...s, items: upsertMessage(s.items, row) }));
    }
  }
  if (row.id in st.extraMessages) {
    useChat.setState((s) => ({ extraMessages: { ...s.extraMessages, [row.id]: row } }));
  }
  ensureProfiles([row.sender_id]);

  if (payload.op === 'INSERT') {
    const senderName = st.profiles[row.sender_id ?? '']?.display_name ?? null;
    const counts = !mine && row.kind === 'text';
    patchConversation(convId, (c) => ({
      last_message: toPreview(row, mine ? useAuth.getState().profile?.display_name ?? null : senderName),
      last_message_at: row.created_at,
      hidden: false,
      unread_count: counts ? c.unread_count + 1 : c.unread_count,
    }));
    if (row.sender_id) clearTyping(convId, row.sender_id);
    if (row.kind === 'system') {
      refreshConversationSoon(convId);
      if (st.members[convId]) loadMembersSoon(convId);
    }
    if (counts) {
      if (isViewing(convId)) markRead(convId);
      else notifyIncoming(row, conv.is_group ? conv.name : null);
    }
  } else {
    if (conv.last_message?.id === row.id) {
      patchConversation(convId, { last_message: toPreview(row, conv.last_message.sender_name) });
    }
    if (row.deleted_at && !mine && new Date(row.created_at) > new Date(conv.my_last_read_at)) {
      refreshConversationSoon(convId);
    }
  }
}

function notifyIncoming(row: MessageRow, groupName: string | null) {
  const st = useChat.getState();
  const sender = row.sender_id ? st.profiles[row.sender_id] : undefined;
  const name = sender?.display_name ?? 'New message';
  const text = previewText(row, name, me());
  const title = groupName ? `${name} · ${groupName}` : name;
  const open = () => navigate(`/chat/${row.conversation_id}`);

  playChime();
  if (document.visibilityState === 'visible' && document.hasFocus()) {
    toast({
      kind: 'message',
      title,
      text,
      avatar: { path: sender?.avatar_path ?? null, name, seed: row.sender_id ?? row.conversation_id },
      onClick: open,
      convId: row.conversation_id,
    });
  } else {
    showNotification({ title, body: text, tag: row.conversation_id, icon: avatarUrl(sender?.avatar_path), onClick: open });
  }
}

function onMember(p: { op: 'INSERT' | 'UPDATE' | 'DELETE'; conversation_id: string; user_id: string }) {
  const convId = p.conversation_id;
  const conv = useChat.getState().conversations[convId];
  if (p.user_id === me()) {
    if (p.op === 'DELETE') {
      const wasSelf = selfRemoved.delete(convId);
      if (useChat.getState().activeId === convId) navigate('/', { replace: true });
      removeConversationLocal(convId);
      if (!wasSelf && conv?.is_group) toast({ kind: 'info', text: `You're no longer a member of “${conv.name}”.` });
    } else {
      refreshConversationSoon(convId);
    }
    return;
  }
  if (conv) {
    refreshConversationSoon(convId);
    if (useChat.getState().members[convId]) loadMembersSoon(convId);
  }
}

function onRead(p: { conversation_id: string; user_id: string; last_read_at: string }) {
  const convId = p.conversation_id;
  const st = useChat.getState();
  const conv = st.conversations[convId];
  if (!conv) return;
  if (p.user_id === me()) {
    // Read on another device.
    if (new Date(p.last_read_at) >= new Date(conv.last_message_at)) {
      patchConversation(convId, { unread_count: 0, my_last_read_at: p.last_read_at });
    } else {
      refreshConversationSoon(convId);
    }
    return;
  }
  const members = st.members[convId];
  if (members) {
    useChat.setState((s) => ({
      members: {
        ...s.members,
        [convId]: (s.members[convId] ?? []).map((m) => (m.user_id === p.user_id ? { ...m, last_read_at: p.last_read_at } : m)),
      },
    }));
  }
  if (!conv.is_group) {
    patchConversation(convId, { others_read_at: p.last_read_at });
  } else if (members) {
    const others = useChat.getState().members[convId]!.filter((m) => m.user_id !== me());
    const min = others.reduce<string | null>((acc, m) => (!acc || m.last_read_at < acc ? m.last_read_at : acc), null);
    patchConversation(convId, { others_read_at: min });
  } else {
    refreshConversationSoon(convId);
  }
}

function onConversation(p: { id: string; name: string | null; avatar_path: string | null }) {
  patchConversation(p.id, { name: p.name, avatar_path: p.avatar_path });
}

function onProfile(p: Profile) {
  mergeProfiles([p]);
  const st = useChat.getState();
  for (const c of Object.values(st.conversations)) {
    if (c.other_user?.id === p.id) patchConversation(c.id, { other_user: { ...c.other_user, ...p } });
  }
  if (p.id === me()) {
    const cur = useAuth.getState().profile;
    if (cur) useAuth.setState({ profile: { ...cur, ...p } });
  }
}

function onMembership(p: { conversation_id: string; hidden: boolean; cleared_at: string | null }) {
  // Changed on another of my devices.
  if (p.hidden && useChat.getState().activeId !== p.conversation_id) {
    removeConversationLocal(p.conversation_id);
    return;
  }
  refreshConversationSoon(p.conversation_id);
  if (useChat.getState().activeId === p.conversation_id) void loadLatest(p.conversation_id);
}

// ---------------------------------------------------------------------------
//  Typing indicators
// ---------------------------------------------------------------------------

function setTyping(convId: string, userId: string, typing: boolean) {
  useChat.setState((s) => {
    const cur = { ...(s.typing[convId] ?? {}) };
    if (typing) cur[userId] = Date.now() + 6000;
    else delete cur[userId];
    return { typing: { ...s.typing, [convId]: cur } };
  });
  if (typing && !typingSweep) {
    typingSweep = window.setInterval(sweepTyping, 1000);
  }
}

function clearTyping(convId: string, userId: string) {
  if (useChat.getState().typing[convId]?.[userId]) setTyping(convId, userId, false);
}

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

let typingGen = 0;
export function joinTypingChannel(convId: string | null) {
  if (typingConvId === convId) return;
  const gen = ++typingGen;
  const old = typingChannel;
  typingChannel = null;
  typingConvId = convId;
  void (async () => {
    if (old) await dropChannel(old);
    if (gen !== typingGen || !convId || !me()) return;
    await waitForTopic(`typing:${convId}`);
    if (gen !== typingGen) return;
    typingChannel = supabase
      .channel(`typing:${convId}`, { config: { private: true, broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload?.user_id && payload.user_id !== me()) setTyping(convId, payload.user_id, !!payload.typing);
      })
      .subscribe();
  })();
}

let lastTypingSent = 0;
export function sendTyping(convId: string, typing: boolean) {
  if (!typingChannel || typingConvId !== convId || typingChannel.state !== 'joined') return;
  const now = Date.now();
  if (typing && now - lastTypingSent < 2500) return;
  lastTypingSent = typing ? now : 0;
  void typingChannel.send({ type: 'broadcast', event: 'typing', payload: { user_id: me(), typing } });
}

// ---------------------------------------------------------------------------
//  Presence (online / last seen)
// ---------------------------------------------------------------------------

function syncPresence() {
  if (!presenceChannel) return;
  const state = presenceChannel.presenceState();
  const online: Record<string, true> = {};
  for (const key of Object.keys(state)) online[key] = true;
  useChat.setState({ online });
}

async function trackPresence() {
  if (presenceChannel?.state === 'joined' && document.visibilityState === 'visible') {
    await presenceChannel.track({ at: new Date().toISOString() });
  }
}

function touchLastSeen() {
  if (me()) void supabase.rpc('touch_last_seen');
}

function onVisibility() {
  if (document.visibilityState === 'visible') {
    void trackPresence();
    touchLastSeen();
    // Catch up if we were away for a while (the browser may have paused the connection).
    if (hiddenSince && Date.now() - hiddenSince > 30_000) resync();
    hiddenSince = 0;
    const active = useChat.getState().activeId;
    if (active) markRead(active);
  } else {
    hiddenSince = Date.now();
    void presenceChannel?.untrack();
    touchLastSeen();
  }
}

function onFocus() {
  const active = useChat.getState().activeId;
  if (active) markRead(active);
}

function onOnline() {
  resync();
}

function onOffline() {
  useChat.setState({ connection: 'offline' });
}

// ---------------------------------------------------------------------------
//  Start / stop
// ---------------------------------------------------------------------------

/** Re-fetch everything that might have changed while we were disconnected. */
export function resync() {
  void loadConversations();
  const active = useChat.getState().activeId;
  if (active) {
    void loadLatest(active, { merge: true });
    if (useChat.getState().members[active]) loadMembersSoon(active);
  }
}

// ---------------------------------------------------------------------------
//  Channel bookkeeping
// ---------------------------------------------------------------------------

const removing = new Map<string, Promise<void>>();

/** Unsubscribe and forget a channel. The client reuses channels by topic, so this must finish
 *  before a channel with the same topic is created again. */
function dropChannel(ch: RealtimeChannel): Promise<void> {
  const topic = ch.topic;
  const p = (async () => {
    try {
      await supabase.removeChannel(ch);
    } catch {
      /* ignore */
    }
    if (supabase.getChannels().includes(ch)) {
      ch.teardown();
      (supabase.realtime as unknown as { _remove?: (c: RealtimeChannel) => void })._remove?.(ch);
    }
  })();
  removing.set(topic, p);
  void p.finally(() => {
    if (removing.get(topic) === p) removing.delete(topic);
  });
  return p;
}

async function waitForTopic(topic: string) {
  await removing.get(`realtime:${topic}`);
}

function detachListeners() {
  window.clearInterval(heartbeat);
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('offline', onOffline);
}

function releaseChannels() {
  const list = [userChannel, presenceChannel, typingChannel].filter((c): c is RealtimeChannel => !!c);
  userChannel = presenceChannel = typingChannel = null;
  typingConvId = null;
  typingGen++;
  return Promise.all(list.map(dropChannel));
}

let realtimeGen = 0;

export async function startRealtime(userId: string) {
  const gen = ++realtimeGen;
  detachListeners();
  await releaseChannels();
  await Promise.all([waitForTopic(`user:${userId}`), waitForTopic('presence:online')]);
  if (gen !== realtimeGen) return;
  await supabase.realtime.setAuth();
  if (gen !== realtimeGen) return;
  subscribedOnce = false;
  useChat.setState({ connection: 'connecting' });

  userChannel = supabase
    .channel(`user:${userId}`, { config: { private: true } })
    .on('broadcast', { event: 'message' }, ({ payload }) => onMessage(payload))
    .on('broadcast', { event: 'member' }, ({ payload }) => onMember(payload))
    .on('broadcast', { event: 'read' }, ({ payload }) => onRead(payload))
    .on('broadcast', { event: 'conversation' }, ({ payload }) => onConversation(payload))
    .on('broadcast', { event: 'profile' }, ({ payload }) => onProfile(payload))
    .on('broadcast', { event: 'membership' }, ({ payload }) => onMembership(payload))
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        useChat.setState({ connection: 'online' });
        if (subscribedOnce) resync();
        subscribedOnce = true;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        useChat.setState({ connection: 'offline' });
      }
    });

  presenceChannel = supabase
    .channel('presence:online', { config: { private: true, presence: { key: userId } } })
    .on('presence', { event: 'sync' }, syncPresence)
    .on('presence', { event: 'leave' }, ({ key }) => {
      useChat.setState((s) => ({ lastSeen: { ...s.lastSeen, [key]: new Date().toISOString() } }));
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') void trackPresence();
    });

  touchLastSeen();
  heartbeat = window.setInterval(() => {
    if (document.visibilityState === 'visible') touchLastSeen();
  }, 60_000);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onFocus);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
}

export function stopRealtime() {
  realtimeGen++;
  detachListeners();
  void releaseChannels();
}
