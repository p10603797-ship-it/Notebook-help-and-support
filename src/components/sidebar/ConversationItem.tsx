import { memo, type ReactNode } from 'react';
import { Check, CheckCheck } from 'lucide-react';
import type { Conversation } from '../../lib/types';
import { navigate } from '../../lib/router';
import { formatListTime } from '../../lib/format';
import { previewText } from '../../lib/messageText';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { Avatar } from '../ui/Avatar';

export function conversationTitle(c: Conversation) {
  return c.is_group ? c.name ?? 'Group' : c.other_user?.display_name ?? 'Deleted account';
}

export const ConversationItem = memo(function ConversationItem({ conv, active }: { conv: Conversation; active: boolean }) {
  const myId = useAuth((s) => s.userId);
  const otherId = conv.other_user?.id;
  const online = useChat((s) => (otherId ? !!s.online[otherId] : false));
  const other = useChat((s) => (otherId ? s.profiles[otherId] : undefined)) ?? conv.other_user;
  const typingNames = useChat((s) => {
    const t = s.typing[conv.id];
    if (!t) return '';
    return Object.keys(t)
      .filter((id) => id !== myId)
      .map((id) => s.profiles[id]?.display_name?.split(' ')[0] ?? 'Someone')
      .join(', ');
  });

  const title = conv.is_group ? conv.name ?? 'Group' : other?.display_name ?? 'Deleted account';
  const lm = conv.last_message;
  const mine = lm?.sender_id === myId;
  const unread = conv.unread_count;

  let preview: ReactNode;
  if (typingNames) {
    preview = <span>{conv.is_group ? `${typingNames} typing…` : 'typing…'}</span>;
  } else if (!lm) {
    preview = <span className="muted">{conv.is_group ? 'Group created' : 'Say hello 👋'}</span>;
  } else {
    const senderName = mine ? 'You' : lm.sender_name ?? 'Someone';
    const text = previewText(lm, lm.sender_name ?? 'Someone', myId);
    const read = mine && conv.others_read_at && new Date(conv.others_read_at) >= new Date(lm.created_at);
    preview = (
      <>
        {mine && lm.kind === 'text' && !lm.deleted_at && (read ? <CheckCheck size={16} className="tick-read" color="var(--primary)" /> : <Check size={16} />)}
        {lm.kind === 'text' && conv.is_group && !lm.deleted_at && <span className="sender">{mine ? 'You' : senderName.split(' ')[0]}:</span>}
        <span className={lm.deleted_at || lm.kind === 'system' ? 'muted' : ''}>{text}</span>
      </>
    );
  }

  return (
    <button
      type="button"
      className={`conv ${active ? 'is-active' : ''} ${unread > 0 ? 'has-unread' : ''}`}
      onClick={() => navigate(`/chat/${conv.id}`)}
      aria-current={active ? 'page' : undefined}
      aria-label={`${title}${unread ? `, ${unread} unread` : ''}`}
    >
      <Avatar
        path={conv.is_group ? conv.avatar_path : other?.avatar_path}
        name={title}
        seed={conv.is_group ? conv.id : otherId ?? conv.id}
        size={52}
        online={!conv.is_group && online}
        group={conv.is_group}
      />
      <span className="conv-body">
        <span className="conv-top">
          <span className="conv-name">{title}</span>
          {lm && <span className="conv-time">{formatListTime(lm.created_at)}</span>}
        </span>
        <span className="conv-bottom">
          <span className={`conv-preview ${typingNames ? 'is-typing' : ''}`}>{preview}</span>
          {unread > 0 && <span className="unread-badge">{unread > 99 ? '99+' : unread}</span>}
        </span>
      </span>
    </button>
  );
});
