import type { LastMessagePreview, Message, SystemMeta } from './types';
import { isAudioType, isImageType, isVideoType } from './images';

/** Human-readable text for system messages like "Sam added Alex". */
export function systemText(meta: SystemMeta | null, actorName: string, myId: string | null, actorId: string | null) {
  const actor = actorId && actorId === myId ? 'You' : actorName || 'Someone';
  const targets = (meta?.targets ?? []).map((t) => (t.id === myId ? 'you' : t.name || 'someone'));
  const list = joinNames(targets);
  switch (meta?.action) {
    case 'created':
      return `${actor} created the group “${meta.name ?? ''}”`;
    case 'added':
      return `${actor} added ${list}`;
    case 'removed':
      return `${actor} removed ${list}`;
    case 'left':
      return `${actor} left the group`;
    case 'renamed':
      return `${actor} renamed the group to “${meta.name ?? ''}”`;
    case 'photo_changed':
      return `${actor} changed the group picture`;
    case 'photo_removed':
      return `${actor} removed the group picture`;
    case 'promoted':
      return `${actor} made ${list} an admin`;
    default:
      return 'Group updated';
  }
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? 'someone';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function attachmentLabel(type: string | null, name: string | null) {
  if (isImageType(type)) return '📷 Photo';
  if (isVideoType(type)) return '🎬 Video';
  if (isAudioType(type)) return '🎵 Audio';
  return `📄 ${name || 'File'}`;
}

/** One-line preview for the chat list and notifications. */
export function previewText(
  m: Pick<LastMessagePreview, 'kind' | 'body' | 'meta' | 'deleted_at' | 'attachment_type' | 'attachment_name' | 'sender_id'>,
  senderName: string,
  myId: string | null,
) {
  if (m.kind === 'system') return systemText(m.meta, senderName, myId, m.sender_id);
  if (m.deleted_at) return 'This message was deleted';
  const body = m.body.replace(/\s+/g, ' ').trim();
  if (m.attachment_type) {
    const label = attachmentLabel(m.attachment_type, m.attachment_name);
    return body ? `${label.split(' ')[0]} ${body}` : label;
  }
  return body;
}

export function toPreview(m: Message, senderName: string | null): LastMessagePreview {
  return {
    id: m.id,
    sender_id: m.sender_id,
    sender_name: senderName,
    kind: m.kind,
    body: m.body.slice(0, 200),
    meta: m.meta,
    created_at: m.created_at,
    deleted_at: m.deleted_at,
    attachment_type: m.attachment_type,
    attachment_name: m.attachment_name,
  };
}
