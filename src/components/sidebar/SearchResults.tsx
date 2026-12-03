import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { SearchX, UserSearch } from 'lucide-react';
import type { Profile } from '../../lib/types';
import { friendlyError } from '../../lib/errors';
import { useDebounced } from '../../hooks';
import { useChat } from '../../store/chat';
import { toastError } from '../../store/ui';
import { searchUsers, startDirectChat } from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { EmptyState, Skeleton } from '../ui/Misc';
import { Spinner } from '../ui/Button';
import { ConversationItem, conversationTitle } from './ConversationItem';

/** Debounced username search shared by the sidebar, "New chat" and group pickers. */
export function useUserSearch(query: string) {
  const q = query.trim().replace(/^@/, '');
  const debounced = useDebounced(q, 250);
  const [state, setState] = useState<{ q: string; results: Profile[]; loading: boolean; error: string | null }>({
    q: '',
    results: [],
    loading: false,
    error: null,
  });

  useEffect(() => {
    if (!debounced) {
      setState({ q: '', results: [], loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    searchUsers(debounced)
      .then((results) => !cancelled && setState({ q: debounced, results, loading: false, error: null }))
      .catch((e) => !cancelled && setState({ q: debounced, results: [], loading: false, error: friendlyError(e) }));
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  return { ...state, pending: q !== state.q || state.loading };
}

export function PersonRow({ p, onClick, right, sub }: { p: Profile; onClick?: () => void; right?: ReactNode; sub?: ReactNode }) {
  const online = useChat((s) => !!s.online[p.id]);
  const body = (
    <>
      <Avatar path={p.avatar_path} name={p.display_name} seed={p.id} size={46} online={online} />
      <span className="person-body">
        <span className="person-name">{p.display_name}</span>
        <span className="person-sub" style={{ display: 'block' }}>
          {sub ?? `@${p.username}${p.about ? ` · ${p.about}` : ''}`}
        </span>
      </span>
      {right}
    </>
  );
  return onClick ? (
    <button type="button" className="person" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="person">{body}</div>
  );
}

export function SearchResults({ query, activeId, onDone }: { query: string; activeId: string | null; onDone: () => void }) {
  const conversations = useChat((s) => s.conversations);
  const { results, pending, error } = useUserSearch(query);
  const [opening, setOpening] = useState<string | null>(null);

  const q = query.trim().toLowerCase().replace(/^@/, '');
  const chatMatches = useMemo(
    () =>
      Object.values(conversations)
        .filter((c) => !c.hidden && (conversationTitle(c).toLowerCase().includes(q) || c.other_user?.username.includes(q)))
        .sort((a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime())
        .slice(0, 8),
    [conversations, q],
  );

  const open = async (p: Profile) => {
    setOpening(p.id);
    try {
      await startDirectChat(p.id);
      onDone();
    } catch (e) {
      toastError(friendlyError(e));
    } finally {
      setOpening(null);
    }
  };

  return (
    <div>
      {chatMatches.length > 0 && (
        <>
          <div className="section-label">Chats</div>
          {chatMatches.map((c) => (
            <ConversationItem key={c.id} conv={c} active={c.id === activeId} />
          ))}
        </>
      )}
      <div className="section-label">People</div>
      {pending && results.length === 0 ? (
        <div aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div className="conv-skeleton" key={i}>
              <Skeleton width={46} height={46} radius="50%" />
              <div style={{ flex: 1, display: 'grid', gap: 8 }}>
                <Skeleton width="45%" height={14} />
                <Skeleton width="30%" height={12} />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <EmptyState icon={<SearchX size={34} />} title="Search failed" text={error} />
      ) : results.length === 0 ? (
        <EmptyState
          icon={<UserSearch size={34} />}
          title="No one found"
          text={
            <>
              Nobody matches “{query.trim()}”. Check the spelling — usernames look like <b>@alex_morgan</b>.
            </>
          }
        />
      ) : (
        results.map((p) => (
          <PersonRow key={p.id} p={p} onClick={() => void open(p)} right={opening === p.id ? <Spinner /> : null} />
        ))
      )}
    </div>
  );
}
