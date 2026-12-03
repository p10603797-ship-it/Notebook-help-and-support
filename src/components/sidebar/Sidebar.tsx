import { useMemo, useState } from 'react';
import {
  EllipsisVertical,
  LogOut,
  MessageCircle,
  Moon,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth, signOut } from '../../store/auth';
import { HOSTED } from '../../lib/platform';
import { useChat } from '../../store/chat';
import { openSidePanel, useUI } from '../../store/ui';
import { getThemePref, setThemePref } from '../../lib/prefs';
import { loadConversations } from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { Button, IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { EmptyState, Skeleton } from '../ui/Misc';
import { ConversationItem } from './ConversationItem';
import { SearchResults } from './SearchResults';
import { SettingsPanel } from '../panels/SettingsPanel';
import { NewChatPanel } from '../panels/NewChatPanel';
import { NewGroupPanel } from '../panels/NewGroupPanel';

type Filter = 'all' | 'unread' | 'groups' | 'direct';

export function Sidebar({ activeId }: { activeId: string | null }) {
  const profile = useAuth((s) => s.profile)!;
  const sidePanel = useUI((s) => s.sidePanel);
  const connection = useChat((s) => s.connection);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');

  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setThemePref(getThemePref() === 'system' && (next === 'dark') === window.matchMedia('(prefers-color-scheme: dark)').matches ? 'system' : next);
    setDark(next === 'dark');
  };

  return (
    <aside className="sidebar" aria-label="Chats">
      <header className="sidebar-header">
        <button type="button" className="me-btn" onClick={() => openSidePanel('settings')} aria-label="Your profile and settings">
          <Avatar path={profile.avatar_path} name={profile.display_name} seed={profile.id} size={40} />
          <span className="me-btn-text">
            <span className="me-btn-name" style={{ display: 'block' }}>
              {profile.display_name}
            </span>
            <span className="me-btn-sub" style={{ display: 'block' }}>
              @{profile.username}
            </span>
          </span>
        </button>
        <IconButton label="New chat" onClick={() => openSidePanel('new-chat')}>
          <SquarePen size={20} />
        </IconButton>
        <Menu
          trigger={({ toggle, open }) => (
            <IconButton label="More options" onClick={toggle} active={open}>
              <EllipsisVertical size={20} />
            </IconButton>
          )}
          items={[
            { label: 'New group', icon: <Users size={18} />, onSelect: () => openSidePanel('new-group') },
            { label: 'Settings', icon: <Settings size={18} />, onSelect: () => openSidePanel('settings') },
            { label: dark ? 'Light mode' : 'Dark mode', icon: dark ? <Sun size={18} /> : <Moon size={18} />, onSelect: toggleTheme },
            ...(HOSTED
              ? []
              : [{ label: 'Sign out', icon: <LogOut size={18} />, onSelect: () => void signOut(), danger: true, separatorBefore: true }]),
          ]}
        />
      </header>

      <div className="sidebar-title">
        <h1>Chats</h1>
        {connection === 'offline' && (
          <span className="connection-pill" role="status">
            <WifiOff size={14} /> Reconnecting…
          </span>
        )}
      </div>

      <div className="search-box">
        <Search size={18} />
        <input
          className="input"
          type="search"
          placeholder="Search chats or find people"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search chats or find people by username"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        {query && (
          <IconButton label="Clear search" size="sm" className="clear" onClick={() => setQuery('')}>
            <X size={16} />
          </IconButton>
        )}
      </div>

      {!query && <FilterChips filter={filter} setFilter={setFilter} />}

      <div className="sidebar-scroll">
        {query.trim() ? <SearchResults query={query} activeId={activeId} onDone={() => setQuery('')} /> : <ConversationList filter={filter} activeId={activeId} />}
      </div>

      {sidePanel === 'settings' && <SettingsPanel />}
      {sidePanel === 'new-chat' && <NewChatPanel />}
      {sidePanel === 'new-group' && <NewGroupPanel />}
    </aside>
  );
}

function FilterChips({ filter, setFilter }: { filter: Filter; setFilter: (f: Filter) => void }) {
  const unreadChats = useChat((s) => Object.values(s.conversations).filter((c) => !c.hidden && c.unread_count > 0).length);
  const chips: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread' },
    { id: 'groups', label: 'Groups' },
    { id: 'direct', label: 'People' },
  ];
  return (
    <div className="filter-chips" role="toolbar" aria-label="Filter chats">
      {chips.map((c) => (
        <button key={c.id} type="button" className="chip" aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>
          {c.label}
          {c.id === 'unread' && unreadChats > 0 && <span className="count">{unreadChats}</span>}
        </button>
      ))}
    </div>
  );
}

function ConversationList({ filter, activeId }: { filter: Filter; activeId: string | null }) {
  const conversations = useChat((s) => s.conversations);
  const status = useChat((s) => s.listStatus);
  const error = useChat((s) => s.listError);

  const list = useMemo(
    () =>
      Object.values(conversations)
        .filter((c) => !c.hidden || c.id === activeId)
        .filter((c) => (c.hidden ? !!c.last_message : true))
        .filter((c) => {
          if (filter === 'unread') return c.unread_count > 0 || c.id === activeId;
          if (filter === 'groups') return c.is_group;
          if (filter === 'direct') return !c.is_group;
          return true;
        })
        .sort((a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime()),
    [conversations, filter, activeId],
  );

  if (status === 'loading' || status === 'idle') {
    return (
      <div aria-busy="true" aria-label="Loading chats">
        {Array.from({ length: 7 }).map((_, i) => (
          <div className="conv-skeleton" key={i}>
            <Skeleton width={52} height={52} radius="50%" />
            <div style={{ flex: 1, display: 'grid', gap: 8 }}>
              <Skeleton width={`${50 + ((i * 17) % 35)}%`} height={14} />
              <Skeleton width={`${60 + ((i * 23) % 30)}%`} height={12} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (status === 'error') {
    return (
      <EmptyState
        icon={<WifiOff size={36} />}
        title="Couldn't load your chats"
        text={error ?? 'Please check your connection.'}
        action={
          <Button variant="secondary" icon={<RefreshCw size={18} />} onClick={() => void loadConversations()}>
            Try again
          </Button>
        }
      />
    );
  }

  if (list.length === 0) {
    if (filter !== 'all') {
      return (
        <EmptyState
          icon={<MessageCircle size={36} />}
          title={filter === 'unread' ? "You're all caught up" : filter === 'groups' ? 'No groups yet' : 'No one-to-one chats yet'}
          text={filter === 'unread' ? 'New messages will show up here.' : undefined}
        />
      );
    }
    return (
      <EmptyState
        icon={<MessageCircle size={36} />}
        title="No conversations yet"
        text="Find friends by their username and say hello, or create a group to chat with several people at once."
        action={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
            <Button icon={<SquarePen size={18} />} onClick={() => openSidePanel('new-chat')}>
              Start a chat
            </Button>
            <Button variant="secondary" icon={<Users size={18} />} onClick={() => openSidePanel('new-group')}>
              New group
            </Button>
          </div>
        }
      />
    );
  }

  return (
    <nav aria-label="Conversations">
      {list.map((c) => (
        <ConversationItem key={c.id} conv={c} active={c.id === activeId} />
      ))}
    </nav>
  );
}
