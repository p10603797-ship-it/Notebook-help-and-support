import { create } from 'zustand';
import type { Conversation, Member, Message, MessageRow, MessagesState, Profile } from '../lib/types';

export interface ChatState {
  conversations: Record<string, Conversation>;
  listStatus: 'idle' | 'loading' | 'ready' | 'error';
  listError: string | null;
  messages: Record<string, MessagesState>;
  /** Messages fetched outside the loaded window (e.g. the target of a reply). null = not visible to me. */
  extraMessages: Record<string, Message | null>;
  profiles: Record<string, Profile>;
  members: Record<string, Member[]>;
  membersStatus: Record<string, 'loading' | 'ready' | 'error'>;
  /** user ids currently online */
  online: Record<string, true>;
  /** last-seen times we observed live (when someone went offline) */
  lastSeen: Record<string, string>;
  /** conversation id → user id → expiry timestamp */
  typing: Record<string, Record<string, number>>;
  activeId: string | null;
  replyTo: Record<string, Message | undefined>;
  editing: Record<string, Message | undefined>;
  drafts: Record<string, string>;
  highlight: { id: string; at: number } | null;
  connection: 'connecting' | 'online' | 'offline';
}

export const initialChatState: ChatState = {
  conversations: {},
  listStatus: 'idle',
  listError: null,
  messages: {},
  extraMessages: {},
  profiles: {},
  members: {},
  membersStatus: {},
  online: {},
  lastSeen: {},
  typing: {},
  activeId: null,
  replyTo: {},
  editing: {},
  drafts: {},
  highlight: null,
  connection: 'connecting',
};

export const useChat = create<ChatState>(() => ({ ...initialChatState }));

export function resetChat() {
  useChat.setState({ ...initialChatState }, true);
}

// ---------------------------------------------------------------------------
//  Small immutable helpers
// ---------------------------------------------------------------------------

const ts = (m: { created_at: string }) => new Date(m.created_at).getTime();

/** Keep messages sorted by time, with not-yet-confirmed ones at the end. */
export function sortMessages(items: Message[]) {
  return [...items].sort((a, b) => {
    const pa = a._status ? 1 : 0;
    const pb = b._status ? 1 : 0;
    if (pa !== pb) return pa - pb;
    return ts(a) - ts(b);
  });
}

export function upsertMessage(items: Message[], msg: Message | MessageRow): Message[] {
  const idx = items.findIndex((m) => m.id === msg.id);
  if (idx === -1) {
    const last = items[items.length - 1];
    if (!last || (!last._status && ts(last) <= ts(msg))) return [...items, msg];
    return sortMessages([...items, msg]);
  }
  const prev = items[idx];
  const merged: Message = { ...prev, ...msg, _status: (msg as Message)._status, _error: (msg as Message)._error };
  if (!(msg as Message)._localUrl && prev._localUrl) merged._localUrl = prev._localUrl;
  if (!(msg as Message)._status) delete merged._file;
  const next = [...items];
  next[idx] = merged;
  return prev.created_at !== merged.created_at || prev._status !== merged._status ? sortMessages(next) : next;
}

export function patchConversation(id: string, patch: Partial<Conversation> | ((c: Conversation) => Partial<Conversation>)) {
  useChat.setState((s) => {
    const cur = s.conversations[id];
    if (!cur) return s;
    const p = typeof patch === 'function' ? patch(cur) : patch;
    return { conversations: { ...s.conversations, [id]: { ...cur, ...p } } };
  });
}

export function patchMessages(id: string, fn: (s: MessagesState) => MessagesState) {
  useChat.setState((s) => {
    const cur = s.messages[id];
    if (!cur) return s;
    return { messages: { ...s.messages, [id]: fn(cur) } };
  });
}

export function setMessagesState(id: string, value: MessagesState | undefined) {
  useChat.setState((s) => {
    const next = { ...s.messages };
    if (value) next[id] = value;
    else delete next[id];
    return { messages: next };
  });
}

export function mergeProfiles(list: (Profile | null | undefined)[]) {
  const valid = list.filter((p): p is Profile => !!p && !!p.id);
  if (!valid.length) return;
  useChat.setState((s) => {
    const profiles = { ...s.profiles };
    for (const p of valid) profiles[p.id] = { ...profiles[p.id], ...p };
    return { profiles };
  });
}
