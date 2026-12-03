import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  EllipsisVertical,
  Eraser,
  Info,
  LogOut,
  Search,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type { Conversation, MessageRow } from '../../lib/types';
import { formatLastSeen, formatListTime } from '../../lib/format';
import { highlightText } from '../../lib/richText';
import { goBack } from '../../lib/router';
import { friendlyError } from '../../lib/errors';
import { useDebounced, useTick } from '../../hooks';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { confirmDialog, toastError, useUI } from '../../store/ui';
import { clearChat, deleteChat, jumpToMessage, leaveGroup, searchMessages } from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { IconButton, Spinner } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { Skeleton } from '../ui/Misc';
import { AddMembersModal } from '../panels/InfoPanel';
import { conversationTitle } from '../sidebar/ConversationItem';
import { Composer } from './Composer';
import { MessageList } from './MessageList';

export function ChatView({ id }: { id: string }) {
  const conv = useChat((s) => s.conversations[id]);
  const searchOpen = useUI((s) => s.searchOpen);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  if (!conv) return <ChatLoading />;

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const canAttach = conv.is_group || !!conv.other_user;

  return (
    <>
      <ChatHeader conv={conv} />
      {searchOpen && <ChatSearch conv={conv} />}
      <div
        className="chat-main"
        onDragEnter={(e) => {
          if (!hasFiles(e) || !canAttach) return;
          e.preventDefault();
          dragDepth.current++;
          setDragging(true);
        }}
        onDragOver={(e) => {
          if (hasFiles(e) && canAttach) e.preventDefault();
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragging(false);
        }}
        onDrop={(e) => {
          if (!hasFiles(e) || !canAttach) return;
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) {
            if (f.size > 25 * 1024 * 1024) toastError(`“${f.name}” is too large. Files can be at most 25 MB.`);
            else setFile(f);
          }
        }}
      >
        <div className="chat-pattern" />
        <MessageList conv={conv} />
        {dragging && (
          <div className="drop-zone">
            <Upload size={34} style={{ justifySelf: 'center' }} />
            Drop to send
          </div>
        )}
      </div>
      <Composer conv={conv} file={file} setFile={setFile} />
    </>
  );
}

function ChatLoading() {
  return (
    <>
      <div className="chat-header">
        <IconButton label="Back" className="back" onClick={() => goBack('/')}>
          <ArrowLeft size={22} />
        </IconButton>
        <div className="chat-who" style={{ pointerEvents: 'none' }}>
          <Skeleton width={42} height={42} radius="50%" />
          <div style={{ display: 'grid', gap: 6, flex: 1 }}>
            <Skeleton width="40%" height={14} />
            <Skeleton width="25%" height={11} />
          </div>
        </div>
      </div>
      <div className="chat-main">
        <div className="chat-pattern" />
        <div className="messages">
          <div className="chat-empty">
            <Spinner large label="Loading conversation" />
          </div>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
//  Header
// ---------------------------------------------------------------------------

function useStatusLine(conv: Conversation): { text: string; kind: '' | 'online' | 'typing' } {
  useTick();
  const myId = useAuth((s) => s.userId);
  const otherId = conv.other_user?.id;
  const online = useChat((s) => (otherId ? !!s.online[otherId] : false));
  const liveSeen = useChat((s) => (otherId ? s.lastSeen[otherId] : undefined));
  const profileSeen = useChat((s) => (otherId ? s.profiles[otherId]?.last_seen_at : undefined)) ?? conv.other_user?.last_seen_at;
  const typing = useChat((s) => s.typing[conv.id]);
  const members = useChat((s) => s.members[conv.id]);
  const profiles = useChat((s) => s.profiles);

  const typers = Object.keys(typing ?? {}).filter((u) => u !== myId);
  if (typers.length) {
    if (!conv.is_group) return { text: 'typing…', kind: 'typing' };
    const names = typers.map((u) => profiles[u]?.display_name?.split(' ')[0] ?? 'Someone');
    return { text: names.length === 1 ? `${names[0]} is typing…` : `${names.length} people are typing…`, kind: 'typing' };
  }
  if (!conv.is_group) {
    if (!conv.other_user) return { text: 'Account deleted', kind: '' };
    if (online) return { text: 'online', kind: 'online' };
    const seen = [liveSeen, profileSeen].filter((v): v is string => !!v).sort().pop();
    return { text: formatLastSeen(seen), kind: '' };
  }
  if (members?.length) {
    const others = members.filter((m) => m.user_id !== myId).map((m) => profiles[m.user_id]?.display_name?.split(' ')[0]);
    if (others.every(Boolean)) {
      const list = ['You', ...others].join(', ');
      return { text: list, kind: '' };
    }
  }
  return { text: `${conv.member_count} member${conv.member_count === 1 ? '' : 's'}`, kind: '' };
}

function ChatHeader({ conv }: { conv: Conversation }) {
  const infoOpen = useUI((s) => s.infoOpen);
  const searchOpen = useUI((s) => s.searchOpen);
  const otherId = conv.other_user?.id;
  const other = useChat((s) => (otherId ? s.profiles[otherId] : undefined)) ?? conv.other_user;
  const online = useChat((s) => (otherId ? !!s.online[otherId] : false));
  const status = useStatusLine(conv);
  const [adding, setAdding] = useState(false);
  const title = conv.is_group ? conversationTitle(conv) : other?.display_name ?? 'Deleted account';

  const toggleInfo = () => useUI.setState({ infoOpen: !infoOpen });
  const toggleSearch = () => useUI.setState({ searchOpen: !searchOpen, searchQuery: '' });

  const confirmClear = async () => {
    const ok = await confirmDialog({
      title: 'Clear this chat?',
      message: 'All messages will be removed from this chat for you only. Other people keep their copy.',
      confirmLabel: 'Clear chat',
      danger: true,
    });
    if (ok) await clearChat(conv.id).catch((e) => toastError(friendlyError(e)));
  };

  const confirmDelete = async () => {
    const ok = await confirmDialog({
      title: `Delete chat with ${title}?`,
      message: "The chat and its messages will be removed from your list. If they message you again, it'll reappear.",
      confirmLabel: 'Delete chat',
      danger: true,
    });
    if (ok) await deleteChat(conv.id).catch((e) => toastError(friendlyError(e)));
  };

  const confirmLeave = async () => {
    const ok = await confirmDialog({
      title: `Leave “${title}”?`,
      message:
        conv.member_count <= 1
          ? "You're the last member, so the group will be deleted."
          : "You'll stop receiving messages from this group. An admin can add you back later.",
      confirmLabel: 'Leave group',
      danger: true,
    });
    if (ok) await leaveGroup(conv.id).catch((e) => toastError(friendlyError(e)));
  };

  return (
    <header className="chat-header">
      <IconButton label="Back to chats" className="back" onClick={() => goBack('/')}>
        <ArrowLeft size={22} />
      </IconButton>
      <button type="button" className="chat-who" onClick={toggleInfo} aria-label={`${title}. Show ${conv.is_group ? 'group' : 'contact'} info`}>
        <Avatar
          path={conv.is_group ? conv.avatar_path : other?.avatar_path}
          name={title}
          seed={conv.is_group ? conv.id : otherId ?? conv.id}
          size={42}
          group={conv.is_group}
          online={!conv.is_group && online}
        />
        <span className="chat-who-text">
          <span className="chat-title" style={{ display: 'block' }}>
            {title}
          </span>
          <span className={`chat-status ${status.kind}`} style={{ display: 'block' }}>
            {status.text}
          </span>
        </span>
      </button>
      <div className="chat-actions">
        <IconButton label="Search in conversation" onClick={toggleSearch} active={searchOpen}>
          <Search size={20} />
        </IconButton>
        <Menu
          trigger={({ toggle, open }) => (
            <IconButton label="More options" onClick={toggle} active={open}>
              <EllipsisVertical size={20} />
            </IconButton>
          )}
          items={[
            { label: conv.is_group ? 'Group info' : 'Contact info', icon: <Info size={18} />, onSelect: toggleInfo },
            {
              label: 'Add members',
              icon: <UserPlus size={18} />,
              hidden: !conv.is_group || conv.my_role !== 'admin',
              onSelect: () => setAdding(true),
            },
            { label: 'Clear messages', icon: <Eraser size={18} />, onSelect: () => void confirmClear(), separatorBefore: true },
            { label: 'Delete chat', icon: <Trash2 size={18} />, danger: true, hidden: conv.is_group, onSelect: () => void confirmDelete() },
            { label: 'Leave group', icon: <LogOut size={18} />, danger: true, hidden: !conv.is_group, onSelect: () => void confirmLeave() },
          ]}
        />
      </div>
      {adding && <AddMembersModal id={conv.id} onClose={() => setAdding(false)} />}
    </header>
  );
}

// ---------------------------------------------------------------------------
//  Search within the conversation
// ---------------------------------------------------------------------------

function ChatSearch({ conv }: { conv: Conversation }) {
  const query = useUI((s) => s.searchQuery);
  const myId = useAuth((s) => s.userId);
  const profiles = useChat((s) => s.profiles);
  const debounced = useDebounced(query.trim(), 300);
  const [results, setResults] = useState<MessageRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showResults, setShowResults] = useState(true);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!debounced) {
      setResults(null);
      setError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    searchMessages(conv.id, debounced)
      .then((r) => alive && setResults(r))
      .catch((e) => alive && setError(friendlyError(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [debounced, conv.id]);

  const close = () => useUI.setState({ searchOpen: false, searchQuery: '' });
  const open = (r: MessageRow) => {
    setShowResults(false);
    void jumpToMessage(conv.id, r.id);
  };

  return (
    <div className="chat-search" ref={wrapRef}>
      <div className="field-control" style={{ flex: 1 }}>
        <Search size={18} />
        <input
          className="input"
          type="search"
          placeholder={`Search messages in ${conv.is_group ? 'this group' : 'this chat'}`}
          aria-label="Search messages"
          value={query}
          autoFocus
          onChange={(e) => {
            useUI.setState({ searchQuery: e.target.value });
            setShowResults(true);
          }}
          onFocus={() => setShowResults(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            if (e.key === 'Enter' && results?.[0]) open(results[0]);
          }}
        />
      </div>
      {loading && <Spinner label="Searching" />}
      <IconButton label="Close search" onClick={close}>
        <X size={20} />
      </IconButton>

      {showResults && debounced && (results || error) && (
        <div className="chat-search-results" role="listbox" aria-label="Search results">
          {error ? (
            <div style={{ padding: 16, color: 'var(--danger)', fontSize: 14 }}>{error}</div>
          ) : results && results.length === 0 ? (
            <div style={{ padding: 16, color: 'var(--text-3)', fontSize: 14, textAlign: 'center' }}>No messages match “{debounced}”</div>
          ) : (
            <>
              <div style={{ padding: '6px 12px', fontSize: 12.5, color: 'var(--text-3)', fontWeight: 650 }}>
                {results!.length === 50 ? '50+ results' : `${results!.length} result${results!.length === 1 ? '' : 's'}`}
              </div>
              {results!.map((r) => (
                <button type="button" key={r.id} className="search-result" onClick={() => open(r)} role="option" aria-selected={false}>
                  <div className="search-result-top">
                    <b>{r.sender_id === myId ? 'You' : profiles[r.sender_id ?? '']?.display_name ?? 'Someone'}</b>
                    <span>{formatListTime(r.created_at)}</span>
                  </div>
                  <div className="search-result-body">{highlightText(r.body, debounced)}</div>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
