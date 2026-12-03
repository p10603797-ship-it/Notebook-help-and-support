import { supabase } from '../lib/supabase';
import type { Conversation, Member, Message, MessageRow, Profile } from '../lib/types';
import { friendlyError, unwrap } from '../lib/errors';
import { isImageType, makeAvatar, preparePhoto } from '../lib/images';
import { MAX_ATTACHMENT_BYTES, randomId, safeFileName } from '../lib/storage';
import { navigate } from '../lib/router';
import { toPreview } from '../lib/messageText';
import { useAuth } from '../store/auth';
import { toast, toastError } from '../store/ui';
import {
  mergeProfiles,
  patchConversation,
  patchMessages,
  setMessagesState,
  sortMessages,
  upsertMessage,
  useChat,
} from '../store/chat';

const PAGE = 40;
const AROUND = 20;
const me = () => useAuth.getState().userId;

// ---------------------------------------------------------------------------
//  Conversation list
// ---------------------------------------------------------------------------

export async function loadConversations() {
  const s = useChat.getState();
  if (s.listStatus !== 'ready') useChat.setState({ listStatus: 'loading', listError: null });
  try {
    const rows = unwrap(await supabase.rpc('get_my_conversations')) as Conversation[];
    const map: Record<string, Conversation> = {};
    for (const r of rows) map[r.id] = r;
    // Keep the open conversation even if it is hidden (e.g. a brand-new chat with no messages yet).
    const active = useChat.getState().activeId;
    const activeConv = active ? useChat.getState().conversations[active] : undefined;
    if (active && activeConv && !map[active]) map[active] = activeConv;
    mergeProfiles(rows.map((r) => r.other_user));
    useChat.setState({ conversations: map, listStatus: 'ready', listError: null });
  } catch (e) {
    useChat.setState({ listStatus: useChat.getState().listStatus === 'ready' ? 'ready' : 'error', listError: friendlyError(e) });
  }
}

/** Re-fetch one conversation row. Returns null if I'm no longer a member. */
export async function refreshConversation(id: string): Promise<Conversation | null> {
  const rows = unwrap(await supabase.rpc('get_my_conversations', { p_conversation_id: id })) as Conversation[];
  const row = rows[0] ?? null;
  if (!row) {
    removeConversationLocal(id);
    return null;
  }
  mergeProfiles([row.other_user]);
  useChat.setState((s) => ({ conversations: { ...s.conversations, [id]: row } }));
  return row;
}

const refreshTimers = new Map<string, number>();
/** Coalesce bursts of realtime events into one refresh. */
export function refreshConversationSoon(id: string, delay = 250) {
  window.clearTimeout(refreshTimers.get(id));
  refreshTimers.set(
    id,
    window.setTimeout(() => {
      refreshTimers.delete(id);
      refreshConversation(id).catch(() => undefined);
    }, delay),
  );
}

export function removeConversationLocal(id: string) {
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

// ---------------------------------------------------------------------------
//  Profiles
// ---------------------------------------------------------------------------

const wantedProfiles = new Set<string>();
let profileTimer = 0;

/** Make sure we know the names/pictures of these people (batched). */
export function ensureProfiles(ids: (string | null | undefined)[]) {
  const known = useChat.getState().profiles;
  for (const id of ids) if (id && !known[id]) wantedProfiles.add(id);
  if (!wantedProfiles.size || profileTimer) return;
  profileTimer = window.setTimeout(async () => {
    profileTimer = 0;
    const batch = [...wantedProfiles].slice(0, 100);
    batch.forEach((id) => wantedProfiles.delete(id));
    const { data } = await supabase.from('profiles').select('id, username, display_name, about, avatar_path, last_seen_at').in('id', batch);
    mergeProfiles((data ?? []) as Profile[]);
    if (wantedProfiles.size) ensureProfiles([]);
  }, 30);
}

// ---------------------------------------------------------------------------
//  Opening a conversation & loading messages
// ---------------------------------------------------------------------------

export async function openConversation(id: string) {
  useChat.setState({ activeId: id });
  let conv: Conversation | null | undefined = useChat.getState().conversations[id];
  if (!conv) {
    try {
      conv = await refreshConversation(id);
    } catch (e) {
      toastError(friendlyError(e));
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
  const ms = useChat.getState().messages[id];
  if (!ms || ms.status === 'error') void loadLatest(id);
  else if (ms.status === 'ready') void loadLatest(id, { merge: true });
  if (conv.is_group) void loadMembers(id);
}

export function closeConversation() {
  useChat.setState({ activeId: null });
}

async function fetchPage(convId: string, opts: { before?: string; after?: string; limit: number }) {
  let q = supabase.from('messages').select('*').eq('conversation_id', convId);
  if (opts.before) q = q.lt('created_at', opts.before);
  if (opts.after) q = q.gt('created_at', opts.after);
  q = q.order('created_at', { ascending: !!opts.after }).limit(opts.limit);
  const rows = unwrap(await q) as MessageRow[];
  return opts.after ? rows : rows.reverse();
}

function afterLoad(items: Message[]) {
  ensureProfiles(items.map((m) => m.sender_id));
  void ensureReplyTargets(items);
}

export async function loadLatest(convId: string, opts: { merge?: boolean } = {}) {
  const existing = useChat.getState().messages[convId];
  if (!opts.merge || !existing || existing.status !== 'ready') {
    setMessagesState(convId, {
      items: existing?.items.filter((m) => m._status) ?? [],
      hasOlder: false,
      hasNewer: false,
      status: 'loading',
      loadingOlder: false,
      loadingNewer: false,
    });
  }
  try {
    const rows = await fetchPage(convId, { limit: PAGE });
    const cur = useChat.getState().messages[convId];
    const pending = cur?.items.filter((m) => m._status) ?? [];
    let items: Message[];
    let hasOlder = rows.length === PAGE;
    if (opts.merge && cur && cur.status === 'ready' && !cur.hasNewer) {
      const confirmed = cur.items.filter((m) => !m._status);
      const lastKnown = confirmed[confirmed.length - 1];
      const overlaps = rows.length < PAGE || !lastKnown || (rows[0] && rows[0].created_at <= lastKnown.created_at);
      if (overlaps) {
        const byId = new Map<string, Message>(confirmed.map((m) => [m.id, m]));
        for (const r of rows) byId.set(r.id, { ...byId.get(r.id), ...r });
        items = sortMessages([...byId.values(), ...pending.filter((p) => !byId.has(p.id))]);
        hasOlder = cur.hasOlder || rows.length === PAGE;
      } else {
        items = [...rows, ...pending];
      }
    } else {
      items = [...rows, ...pending.filter((p) => !rows.some((r) => r.id === p.id))];
    }
    setMessagesState(convId, { items, hasOlder, hasNewer: false, status: 'ready', loadingOlder: false, loadingNewer: false });
    afterLoad(items);
  } catch (e) {
    patchMessages(convId, (s) => ({ ...s, status: s.status === 'ready' ? 'ready' : 'error', error: friendlyError(e) }));
  }
}

export async function loadOlder(convId: string) {
  const s = useChat.getState().messages[convId];
  if (!s || s.loadingOlder || !s.hasOlder || s.status !== 'ready') return;
  const oldest = s.items.find((m) => !m._status);
  if (!oldest) return;
  patchMessages(convId, (st) => ({ ...st, loadingOlder: true }));
  try {
    const rows = await fetchPage(convId, { before: oldest.created_at, limit: PAGE });
    patchMessages(convId, (st) => {
      const ids = new Set(st.items.map((m) => m.id));
      return { ...st, items: [...rows.filter((r) => !ids.has(r.id)), ...st.items], hasOlder: rows.length === PAGE, loadingOlder: false };
    });
    afterLoad(rows);
  } catch (e) {
    patchMessages(convId, (st) => ({ ...st, loadingOlder: false }));
    toastError(friendlyError(e));
  }
}

export async function loadNewer(convId: string) {
  const s = useChat.getState().messages[convId];
  if (!s || s.loadingNewer || !s.hasNewer || s.status !== 'ready') return;
  const confirmed = s.items.filter((m) => !m._status);
  const newest = confirmed[confirmed.length - 1];
  if (!newest) return;
  patchMessages(convId, (st) => ({ ...st, loadingNewer: true }));
  try {
    const rows = await fetchPage(convId, { after: newest.created_at, limit: PAGE });
    patchMessages(convId, (st) => {
      let items = st.items;
      for (const r of rows) items = upsertMessage(items, r);
      return { ...st, items, hasNewer: rows.length === PAGE, loadingNewer: false };
    });
    afterLoad(rows);
  } catch (e) {
    patchMessages(convId, (st) => ({ ...st, loadingNewer: false }));
    toastError(friendlyError(e));
  }
}

/** Load the messages around a search result and highlight it. */
export async function jumpToMessage(convId: string, messageId: string) {
  const s = useChat.getState().messages[convId];
  if (s?.items.some((m) => m.id === messageId)) {
    useChat.setState({ highlight: { id: messageId, at: Date.now() } });
    return;
  }
  try {
    const target = unwrap(await supabase.from('messages').select('*').eq('id', messageId).maybeSingle()) as MessageRow | null;
    if (!target) {
      toastError('That message is no longer available.');
      return;
    }
    const [before, after] = await Promise.all([
      fetchPage(convId, { before: target.created_at, limit: AROUND }),
      fetchPage(convId, { after: target.created_at, limit: AROUND }),
    ]);
    const items = [...before, target, ...after];
    setMessagesState(convId, {
      items,
      hasOlder: before.length === AROUND,
      hasNewer: after.length === AROUND,
      status: 'ready',
      loadingOlder: false,
      loadingNewer: false,
    });
    afterLoad(items);
    useChat.setState({ highlight: { id: messageId, at: Date.now() } });
  } catch (e) {
    toastError(friendlyError(e));
  }
}

async function ensureReplyTargets(items: Message[]) {
  const st = useChat.getState();
  const loaded = new Set<string>();
  for (const m of Object.values(st.messages)) for (const i of m.items) loaded.add(i.id);
  const missing = [
    ...new Set(items.map((m) => m.reply_to_id).filter((id): id is string => !!id && !loaded.has(id) && !(id in st.extraMessages))),
  ];
  if (!missing.length) return;
  const { data } = await supabase.from('messages').select('*').in('id', missing.slice(0, 100));
  const found = new Map(((data ?? []) as MessageRow[]).map((m) => [m.id, m]));
  useChat.setState((s) => {
    const extra = { ...s.extraMessages };
    for (const id of missing) extra[id] = found.get(id) ?? null;
    return { extraMessages: extra };
  });
  ensureProfiles([...found.values()].map((m) => m.sender_id));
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
  const q = query.trim();
  if (!q) return [];
  const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
  const rows = unwrap(
    await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', convId)
      .eq('kind', 'text')
      .is('deleted_at', null)
      .ilike('body', `%${escaped}%`)
      .order('created_at', { ascending: false })
      .limit(50),
  ) as MessageRow[];
  ensureProfiles(rows.map((r) => r.sender_id));
  return rows;
}

// ---------------------------------------------------------------------------
//  Sending, editing, deleting
// ---------------------------------------------------------------------------

const ALLOWED_UPLOAD_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif', 'image/bmp',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg',
  'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac', 'audio/x-m4a',
  'application/pdf', 'text/plain', 'text/csv', 'application/json', 'application/rtf',
  'application/zip', 'application/x-zip-compressed', 'application/x-7z-compressed', 'application/gzip',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
]);

/** Unknown or risky types (e.g. web pages) are stored as plain downloads. */
function uploadType(file: File) {
  return ALLOWED_UPLOAD_TYPES.has(file.type) ? file.type : 'application/octet-stream';
}

function senderNameOf(id: string | null) {
  if (!id) return null;
  if (id === me()) return useAuth.getState().profile?.display_name ?? null;
  return useChat.getState().profiles[id]?.display_name ?? null;
}

function bumpConversationWith(m: Message) {
  patchConversation(m.conversation_id, (c) =>
    new Date(m.created_at) >= new Date(c.last_message?.created_at ?? 0) || c.last_message?.id === m.id
      ? { last_message: toPreview(m, senderNameOf(m.sender_id)), last_message_at: m.created_at, hidden: false }
      : {},
  );
}

export async function sendMessage(convId: string, input: { body: string; file?: File | null }) {
  const myId = me();
  if (!myId) return;
  const body = input.body.trim();
  if (!body && !input.file) return;
  if (body.length > 4000) {
    toastError('Messages can be at most 4000 characters.');
    return;
  }

  let file = input.file ?? null;
  let width: number | null = null;
  let height: number | null = null;
  let localUrl: string | undefined;
  if (file) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      toastError('Files can be at most 25 MB.');
      return;
    }
    if (isImageType(file.type)) {
      try {
        const p = await preparePhoto(file);
        file = p.file;
        width = p.width;
        height = p.height;
      } catch {
        /* send the original file */
      }
      localUrl = URL.createObjectURL(file);
    }
  }

  const reply = useChat.getState().replyTo[convId];
  const temp: Message = {
    id: randomId(),
    conversation_id: convId,
    sender_id: myId,
    kind: 'text',
    body,
    meta: null,
    reply_to_id: reply?.id ?? null,
    attachment_path: null,
    attachment_name: file ? file.name.slice(0, 200) : null,
    attachment_type: file ? uploadType(file) : null,
    attachment_size: file ? file.size : null,
    attachment_width: width,
    attachment_height: height,
    created_at: new Date().toISOString(),
    edited_at: null,
    deleted_at: null,
    _status: 'sending',
    _localUrl: localUrl,
    _file: file ?? undefined,
  };

  useChat.setState((s) => ({ replyTo: { ...s.replyTo, [convId]: undefined } }));
  const ms = useChat.getState().messages[convId];
  if (ms?.hasNewer) await loadLatest(convId);
  patchMessages(convId, (s) => ({ ...s, items: upsertMessage(s.items, temp) }));
  bumpConversationWith(temp);
  await deliver(temp);
}

async function deliver(temp: Message) {
  const convId = temp.conversation_id;
  try {
    let path: string | null = null;
    if (temp._file) {
      path = `${convId}/${temp.id}/${safeFileName(temp._file.name)}`;
      const up = await supabase.storage
        .from('attachments')
        .upload(path, temp._file, { contentType: temp.attachment_type ?? 'application/octet-stream', upsert: false });
      if (up.error && !/exists|duplicate/i.test(up.error.message)) throw up.error;
    }
    const res = await supabase
      .from('messages')
      .insert({
        id: temp.id,
        conversation_id: convId,
        body: temp.body,
        reply_to_id: temp.reply_to_id,
        attachment_path: path,
        attachment_name: path ? temp.attachment_name : null,
        attachment_type: path ? temp.attachment_type : null,
        attachment_size: path ? temp.attachment_size : null,
        attachment_width: path ? temp.attachment_width : null,
        attachment_height: path ? temp.attachment_height : null,
      })
      .select()
      .single();
    let row = res.data as MessageRow | null;
    if (res.error) {
      // Already stored on a previous attempt (e.g. the connection dropped after sending).
      if (res.error.code === '23505') {
        row = unwrap(await supabase.from('messages').select('*').eq('id', temp.id).single()) as MessageRow;
      } else {
        throw res.error;
      }
    }
    const confirmed: Message = { ...row!, _localUrl: temp._localUrl };
    patchMessages(convId, (s) => ({ ...s, items: upsertMessage(s.items, confirmed) }));
    bumpConversationWith(confirmed);
  } catch (e) {
    patchMessages(convId, (s) => ({
      ...s,
      items: upsertMessage(s.items, { ...temp, _status: 'failed', _error: friendlyError(e, "Couldn't send. Tap to retry.") }),
    }));
  }
}

export async function retryMessage(m: Message) {
  const sending: Message = { ...m, _status: 'sending', _error: undefined, created_at: new Date().toISOString() };
  patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, sending) }));
  await deliver(sending);
}

export function discardFailedMessage(m: Message) {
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
  const before = m;
  patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, { ...m, body: next, edited_at: new Date().toISOString() }) }));
  try {
    const row = unwrap(await supabase.rpc('edit_message', { p_message_id: m.id, p_body: next })) as MessageRow;
    patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, row) }));
    bumpConversationWith(row);
  } catch (e) {
    patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, before) }));
    toastError(friendlyError(e));
  }
}

export async function deleteMessage(m: Message) {
  if (m._status) {
    discardFailedMessage(m);
    return;
  }
  const before = m;
  const deleted: Message = {
    ...m,
    body: '',
    deleted_at: new Date().toISOString(),
    attachment_path: null,
    attachment_name: null,
    attachment_type: null,
    attachment_size: null,
    reply_to_id: null,
  };
  patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, deleted) }));
  bumpConversationWith(deleted);
  try {
    const path = unwrap(await supabase.rpc('delete_message', { p_message_id: m.id })) as string | null;
    if (path) void supabase.storage.from('attachments').remove([path]);
  } catch (e) {
    patchMessages(m.conversation_id, (s) => ({ ...s, items: upsertMessage(s.items, before) }));
    bumpConversationWith(before);
    toastError(friendlyError(e));
  }
}

// ---------------------------------------------------------------------------
//  Read receipts
// ---------------------------------------------------------------------------

const readTimers = new Map<string, number>();

/** Mark a conversation as read (throttled). */
export function markRead(convId: string) {
  const conv = useChat.getState().conversations[convId];
  if (!conv) return;
  const upTo = conv.last_message?.created_at ?? conv.last_message_at;
  if (conv.unread_count === 0 && new Date(conv.my_last_read_at) >= new Date(upTo)) return;
  patchConversation(convId, { unread_count: 0, my_last_read_at: upTo });
  if (readTimers.has(convId)) return;
  readTimers.set(
    convId,
    window.setTimeout(async () => {
      readTimers.delete(convId);
      const latest = useChat.getState().conversations[convId];
      const at = latest?.last_message?.created_at ?? upTo;
      await supabase.rpc('mark_conversation_read', { p_conversation_id: convId, p_up_to: at });
    }, 400),
  );
}

// ---------------------------------------------------------------------------
//  Starting chats & managing groups
// ---------------------------------------------------------------------------

export async function startDirectChat(userId: string) {
  const id = unwrap(await supabase.rpc('get_or_create_direct_conversation', { p_other_user_id: userId })) as string;
  await refreshConversation(id);
  navigate(`/chat/${id}`);
  return id;
}

export async function loadMembers(convId: string) {
  useChat.setState((s) => ({ membersStatus: { ...s.membersStatus, [convId]: s.members[convId] ? 'ready' : 'loading' } }));
  try {
    const rows = unwrap(
      await supabase
        .from('conversation_members')
        .select('user_id, role, joined_at, last_read_at, profile:profiles(id, username, display_name, about, avatar_path, last_seen_at)')
        .eq('conversation_id', convId),
    ) as unknown as (Member & { profile: Profile | null })[];
    mergeProfiles(rows.map((r) => r.profile));
    const members: Member[] = rows.map(({ user_id, role, joined_at, last_read_at }) => ({ user_id, role, joined_at, last_read_at }));
    useChat.setState((s) => ({
      members: { ...s.members, [convId]: members },
      membersStatus: { ...s.membersStatus, [convId]: 'ready' },
    }));
  } catch {
    useChat.setState((s) => ({ membersStatus: { ...s.membersStatus, [convId]: 'error' } }));
  }
}

const memberTimers = new Map<string, number>();
export function loadMembersSoon(convId: string) {
  window.clearTimeout(memberTimers.get(convId));
  memberTimers.set(convId, window.setTimeout(() => void loadMembers(convId), 300));
}

async function uploadGroupAvatar(convId: string, file: File) {
  const blob = await makeAvatar(file);
  const path = `groups/${convId}/${randomId()}.jpg`;
  const up = await supabase.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (up.error) throw up.error;
  return path;
}

export async function createGroup(name: string, memberIds: string[], avatar: File | null) {
  const id = unwrap(await supabase.rpc('create_group', { p_name: name, p_member_ids: memberIds })) as string;
  if (avatar) {
    try {
      const path = await uploadGroupAvatar(id, avatar);
      unwrap(await supabase.rpc('set_group_avatar', { p_conversation_id: id, p_avatar_path: path }));
    } catch (e) {
      toastError(`Group created, but the picture couldn't be uploaded: ${friendlyError(e)}`);
    }
  }
  await refreshConversation(id);
  navigate(`/chat/${id}`);
  return id;
}

export async function setGroupAvatar(convId: string, file: File | null) {
  const old = useChat.getState().conversations[convId]?.avatar_path;
  const path = file ? await uploadGroupAvatar(convId, file) : null;
  try {
    unwrap(await supabase.rpc('set_group_avatar', { p_conversation_id: convId, p_avatar_path: path }));
  } catch (e) {
    if (path) void supabase.storage.from('avatars').remove([path]);
    throw e;
  }
  patchConversation(convId, { avatar_path: path });
  if (old) void supabase.storage.from('avatars').remove([old]);
}

export async function renameGroup(convId: string, name: string) {
  unwrap(await supabase.rpc('rename_group', { p_conversation_id: convId, p_name: name }));
  patchConversation(convId, { name: name.trim().replace(/\s+/g, ' ') });
}

export async function addGroupMembers(convId: string, ids: string[]) {
  const n = unwrap(await supabase.rpc('add_group_members', { p_conversation_id: convId, p_user_ids: ids })) as number;
  await Promise.all([loadMembers(convId), refreshConversation(convId)]);
  return n;
}

export async function removeGroupMember(convId: string, userId: string) {
  unwrap(await supabase.rpc('remove_group_member', { p_conversation_id: convId, p_user_id: userId }));
  await Promise.all([loadMembers(convId), refreshConversation(convId)]);
}

export async function setMemberRole(convId: string, userId: string, role: 'admin' | 'member') {
  unwrap(await supabase.rpc('set_member_role', { p_conversation_id: convId, p_user_id: userId, p_role: role }));
  await loadMembers(convId);
}

/** Conversations I removed myself from — so we don't show a "you were removed" notice. */
export const selfRemoved = new Set<string>();

export async function leaveGroup(convId: string) {
  selfRemoved.add(convId);
  unwrap(await supabase.rpc('leave_group', { p_conversation_id: convId }));
  leaveLocally(convId);
}

export async function deleteChat(convId: string) {
  selfRemoved.add(convId);
  unwrap(await supabase.rpc('hide_conversation', { p_conversation_id: convId }));
  leaveLocally(convId);
}

function leaveLocally(convId: string) {
  if (useChat.getState().activeId === convId) navigate('/', { replace: true });
  removeConversationLocal(convId);
}

export async function clearChat(convId: string) {
  unwrap(await supabase.rpc('clear_conversation', { p_conversation_id: convId }));
  setMessagesState(convId, { items: [], hasOlder: false, hasNewer: false, status: 'ready', loadingOlder: false, loadingNewer: false });
  await refreshConversation(convId);
  toast({ kind: 'success', text: 'Chat cleared' });
}

export async function searchUsers(query: string): Promise<Profile[]> {
  const rows = unwrap(await supabase.rpc('search_users', { p_query: query })) as Profile[];
  mergeProfiles(rows);
  return rows;
}
