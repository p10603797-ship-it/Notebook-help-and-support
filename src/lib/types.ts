export interface Profile {
  id: string;
  username: string;
  display_name: string;
  about: string;
  avatar_path: string | null;
  last_seen_at: string;
}

export type SystemAction =
  | 'created'
  | 'added'
  | 'removed'
  | 'left'
  | 'renamed'
  | 'photo_changed'
  | 'photo_removed'
  | 'promoted';

export interface SystemMeta {
  action: SystemAction;
  name?: string;
  targets?: { id: string; name: string | null }[];
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  kind: 'text' | 'system';
  body: string;
  meta: SystemMeta | null;
  reply_to_id: string | null;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  attachment_width: number | null;
  attachment_height: number | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

/** A message as kept in the app, with a few client-only fields for optimistic sending. */
export interface Message extends MessageRow {
  _status?: 'sending' | 'failed';
  _error?: string;
  _localUrl?: string;
  _file?: File;
}

export interface LastMessagePreview {
  id: string;
  sender_id: string | null;
  sender_name: string | null;
  kind: 'text' | 'system';
  body: string;
  meta: SystemMeta | null;
  created_at: string;
  deleted_at: string | null;
  attachment_type: string | null;
  attachment_name: string | null;
}

export interface Conversation {
  id: string;
  is_group: boolean;
  name: string | null;
  avatar_path: string | null;
  created_at: string;
  last_message_at: string;
  my_role: 'admin' | 'member';
  my_last_read_at: string;
  my_cleared_at: string | null;
  hidden: boolean;
  visible_since: string;
  unread_count: number;
  member_count: number;
  others_read_at: string | null;
  last_message: LastMessagePreview | null;
  other_user: Profile | null;
}

export interface Member {
  user_id: string;
  role: 'admin' | 'member';
  joined_at: string;
  last_read_at: string;
}

export interface MessagesState {
  items: Message[];
  hasOlder: boolean;
  hasNewer: boolean;
  status: 'loading' | 'ready' | 'error';
  loadingOlder: boolean;
  loadingNewer: boolean;
  error?: string;
}
