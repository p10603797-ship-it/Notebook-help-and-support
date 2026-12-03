import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Lock, MessageSquareDashed, RefreshCw } from 'lucide-react';
import type { Conversation, Message } from '../../lib/types';
import { formatDayLabel, sameDay } from '../../lib/format';
import { systemText } from '../../lib/messageText';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { loadLatest, loadNewer, loadOlder, markRead } from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { Button, Spinner } from '../ui/Button';
import { EmptyState } from '../ui/Misc';
import { MessageBubble } from './MessageBubble';

const GROUP_GAP_MS = 5 * 60 * 1000;

function groupedWith(a: Message | undefined, b: Message | undefined) {
  if (!a || !b) return false;
  if (a.kind === 'system' || b.kind === 'system') return false;
  if (a.sender_id !== b.sender_id) return false;
  if (!sameDay(a.created_at, b.created_at)) return false;
  return Math.abs(new Date(b.created_at).getTime() - new Date(a.created_at).getTime()) < GROUP_GAP_MS;
}

export function MessageList({ conv }: { conv: Conversation }) {
  const id = conv.id;
  const ms = useChat((s) => s.messages[id]);
  const myId = useAuth((s) => s.userId);
  const profiles = useChat((s) => s.profiles);
  const highlight = useChat((s) => s.highlight);
  const typingIds = useChat((s) => s.typing[id]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [flashId, setFlashId] = useState<string | null>(null);

  // Things remembered between renders to keep the scroll position stable.
  const layout = useRef({ firstId: '', lastId: '', scrollHeight: 0, scrollTop: 0, initialised: false });
  const stick = useRef(true);
  // Messages that were already on screen when the chat opened don't animate in.
  const seen = useRef<Set<string> | null>(null);

  // Where the "unread messages" divider goes is decided once, when the chat opens.
  const [unreadSince] = useState(() => (conv.unread_count > 0 ? conv.my_last_read_at : null));

  const items = useMemo(() => ms?.items ?? [], [ms?.items]);
  const ready = ms?.status === 'ready';

  if (ready && !seen.current) seen.current = new Set(items.map((m) => m.id));

  const firstUnreadId = useMemo(() => {
    if (!unreadSince) return null;
    const since = new Date(unreadSince).getTime();
    return items.find((m) => m.kind === 'text' && m.sender_id !== myId && !m._status && new Date(m.created_at).getTime() > since)?.id ?? null;
  }, [items, unreadSince, myId]);

  const typingUsers = useMemo(
    () => Object.keys(typingIds ?? {}).filter((u) => u !== myId),
    [typingIds, myId],
  );

  // ---- scrolling -----------------------------------------------------------

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !ms) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const bottom = fromBottom < 80;
    stick.current = bottom && !ms.hasNewer;
    layout.current.scrollTop = el.scrollTop;
    if (bottom !== atBottom) setAtBottom(bottom);
    if (el.scrollTop < 300 && ms.hasOlder && !ms.loadingOlder) void loadOlder(id);
    if (fromBottom < 300 && ms.hasNewer && !ms.loadingNewer) void loadNewer(id);
    if (bottom && !ms.hasNewer) markRead(id);
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !ready) return;
    const L = layout.current;
    const first = items[0]?.id ?? '';
    const last = items[items.length - 1];

    if (!L.initialised) {
      // First paint: jump to the unread divider if there is one, otherwise to the newest message.
      L.initialised = true;
      const divider = el.querySelector<HTMLElement>('.unread-sep');
      if (divider) {
        el.scrollTop = Math.max(0, divider.offsetTop - el.clientHeight * 0.3);
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      } else if (!highlight) {
        el.scrollTop = el.scrollHeight;
      }
    } else if (first && first !== L.firstId && L.firstId && items.some((m) => m.id === L.firstId)) {
      // Older messages were added above: keep what the user was looking at in place.
      el.scrollTop = L.scrollTop + (el.scrollHeight - L.scrollHeight);
    } else if (last && last.id !== L.lastId) {
      const mineNew = last.sender_id === myId && last._status === 'sending';
      if (mineNew || stick.current) scrollToBottom(!mineNew);
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }

    L.firstId = first;
    L.lastId = last?.id ?? '';
    L.scrollHeight = el.scrollHeight;
    L.scrollTop = el.scrollTop;
  });

  // Keep pinned to the bottom when images finish loading or the typing bubble appears.
  useEffect(() => {
    const el = scrollRef.current;
    const inner = el?.firstElementChild;
    if (!el || !inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
      layout.current.scrollHeight = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [ready]);

  // Scroll to and flash a message (from search results or tapping a quote).
  useEffect(() => {
    if (!highlight || !ready) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-mid="${highlight.id}"]`);
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: 'center', behavior: Date.now() - highlight.at < 1000 ? 'smooth' : 'auto' });
    setFlashId(highlight.id);
    const t = window.setTimeout(() => {
      setFlashId(null);
      useChat.setState((s) => (s.highlight?.id === highlight.id ? { highlight: null } : s));
    }, 3400);
    return () => window.clearTimeout(t);
  }, [highlight, ready, items]);

  // Opening a chat (or receiving a message while it's open) marks it as read.
  useEffect(() => {
    if (ready && document.visibilityState === 'visible' && !ms?.hasNewer) markRead(id);
  }, [ready, id, conv.last_message_at, conv.unread_count, ms?.hasNewer]);

  const jumpToLatest = async () => {
    stick.current = true;
    if (ms?.hasNewer) await loadLatest(id);
    requestAnimationFrame(() => scrollToBottom(true));
    markRead(id);
  };

  // ---- rendering -----------------------------------------------------------

  if (!ms || ms.status === 'loading') {
    return (
      <div className="messages" ref={scrollRef}>
        <div className="chat-empty">
          <Spinner large label="Loading messages" />
        </div>
      </div>
    );
  }

  if (ms.status === 'error') {
    return (
      <div className="messages" ref={scrollRef}>
        <div className="chat-empty">
          <EmptyState
            icon={<RefreshCw size={30} />}
            title="Couldn't load messages"
            text={ms.error}
            action={
              <Button icon={<RefreshCw size={16} />} onClick={() => void loadLatest(id)}>
                Try again
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const isGroup = conv.is_group;
  const othersReadAt = conv.others_read_at ? new Date(conv.others_read_at).getTime() : 0;
  const animateNew = seen.current;

  return (
    <>
      <div className="messages" ref={scrollRef} onScroll={onScroll} role="log" aria-live="polite" aria-label="Messages">
        <div className="messages-inner">
          {ms.hasOlder && <div className="load-more">{ms.loadingOlder && <Spinner label="Loading older messages" />}</div>}
          {!ms.hasOlder && items.length > 0 && (
            <div className="system-msg" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={13} /> Only people in this chat can read these messages
            </div>
          )}
          {items.length === 0 && <EmptyChat conv={conv} />}

          {items.map((m, i) => {
            const prev = items[i - 1];
            const next = items[i + 1];
            const newDay = !prev || !sameDay(prev.created_at, m.created_at);
            const mine = m.sender_id === myId;
            return (
              <Fragment key={m.id}>
                {newDay && <div className="day-sep">{formatDayLabel(m.created_at)}</div>}
                {m.id === firstUnreadId && <div className="unread-sep">Unread messages</div>}
                {m.kind === 'system' ? (
                  <div className="system-msg" data-mid={m.id}>
                    {systemText(m.meta, profiles[m.sender_id ?? '']?.display_name ?? 'Someone', myId, m.sender_id)}
                  </div>
                ) : (
                  <MessageBubble
                    m={m}
                    mine={mine}
                    isGroup={isGroup}
                    first={!groupedWith(prev, m) || newDay || m.id === firstUnreadId}
                    last={!groupedWith(m, next) || next?.id === firstUnreadId}
                    read={mine && !m._status && othersReadAt >= new Date(m.created_at).getTime()}
                    highlighted={flashId === m.id}
                    animate={!!animateNew && !animateNew.has(m.id)}
                  />
                )}
              </Fragment>
            );
          })}

          {ms.hasNewer && <div className="load-more">{ms.loadingNewer && <Spinner label="Loading newer messages" />}</div>}
          {typingUsers.length > 0 && !ms.hasNewer && <TypingRow userIds={typingUsers} isGroup={isGroup} />}
        </div>
      </div>
      {(!atBottom || ms.hasNewer) && items.length > 0 && (
        <button type="button" className="jump-btn" onClick={() => void jumpToLatest()} aria-label="Jump to latest messages">
          <ChevronDown size={22} />
          {conv.unread_count > 0 && <span className="unread-badge">{conv.unread_count > 99 ? '99+' : conv.unread_count}</span>}
        </button>
      )}
    </>
  );
}

function TypingRow({ userIds, isGroup }: { userIds: string[]; isGroup: boolean }) {
  const profiles = useChat((s) => s.profiles);
  const first = profiles[userIds[0]];
  const names = userIds.map((u) => profiles[u]?.display_name?.split(' ')[0] ?? 'Someone');
  const label = names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : `${names.length} people are typing`;
  return (
    <div className="typing-row" aria-label={label}>
      {isGroup && (
        <div className="msg-avatar-slot">
          <Avatar path={first?.avatar_path} name={first?.display_name ?? '?'} seed={userIds[0]} size={32} />
        </div>
      )}
      <div>
        {isGroup && <div className="typing-label">{label}…</div>}
        <div className="typing-bubble" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  );
}

function EmptyChat({ conv }: { conv: Conversation }) {
  const name = conv.is_group ? conv.name : conv.other_user?.display_name;
  return (
    <div className="chat-empty" style={{ padding: '40px 0' }}>
      <EmptyState
        icon={<MessageSquareDashed size={32} />}
        title={conv.is_group ? 'No messages yet' : `Say hello to ${name?.split(' ')[0] ?? 'them'} 👋`}
        text={
          conv.is_group
            ? `Be the first to say something in “${name}”.`
            : 'Messages here are private between the two of you.'
        }
      />
    </div>
  );
}
