import { useState } from 'react';
import { ArrowLeft, Search, UserSearch, Users } from 'lucide-react';
import type { Profile } from '../../lib/types';
import { friendlyError } from '../../lib/errors';
import { openSidePanel, toastError } from '../../store/ui';
import { startDirectChat } from '../../services/chatActions';
import { IconButton, Spinner } from '../ui/Button';
import { EmptyState, Skeleton } from '../ui/Misc';
import { PersonRow, useUserSearch } from '../sidebar/SearchResults';
import { useContacts } from './UserPicker';

export function NewChatPanel() {
  const [query, setQuery] = useState('');
  const { results, pending, error } = useUserSearch(query);
  const contacts = useContacts();
  const [opening, setOpening] = useState<string | null>(null);
  const close = () => openSidePanel(null);

  const open = async (p: Profile) => {
    setOpening(p.id);
    try {
      await startDirectChat(p.id);
      close();
    } catch (e) {
      toastError(friendlyError(e));
      setOpening(null);
    }
  };

  const list = query.trim() ? results : contacts;

  return (
    <div className="side-panel" role="dialog" aria-label="New chat">
      <div className="panel-header">
        <IconButton label="Back" onClick={close}>
          <ArrowLeft size={22} />
        </IconButton>
        <h2>New chat</h2>
      </div>
      <div className="panel-body">
        <div className="search-box" style={{ marginTop: 12 }}>
          <Search size={18} />
          <input
            className="input"
            type="search"
            placeholder="Search by username"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search people by username"
            autoFocus
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div style={{ padding: '0 8px' }}>
          <button type="button" className="person" onClick={() => openSidePanel('new-group')}>
            <span className="avatar" style={{ width: 46, height: 46, background: 'var(--brand-gradient)' }}>
              <Users size={22} />
            </span>
            <span className="person-body">
              <span className="person-name">New group</span>
              <span className="person-sub" style={{ display: 'block' }}>
                Chat with several people at once
              </span>
            </span>
          </button>

          <div className="section-label">{query.trim() ? 'People' : contacts.length ? 'Recent contacts' : ''}</div>

          {query.trim() && pending && results.length === 0 ? (
            [0, 1, 2].map((i) => (
              <div className="conv-skeleton" key={i}>
                <Skeleton width={46} height={46} radius="50%" />
                <div style={{ flex: 1, display: 'grid', gap: 8 }}>
                  <Skeleton width="45%" height={14} />
                  <Skeleton width="30%" height={12} />
                </div>
              </div>
            ))
          ) : error ? (
            <EmptyState icon={<UserSearch size={34} />} title="Search failed" text={error} />
          ) : list.length === 0 ? (
            <EmptyState
              icon={<UserSearch size={34} />}
              title={query.trim() ? 'No one found' : 'Find someone to talk to'}
              text={
                query.trim()
                  ? `Nobody matches “${query.trim()}”. Usernames are lowercase, like @alex_morgan.`
                  : 'Search for a friend by their username to start a private conversation.'
              }
            />
          ) : (
            list.map((p) => <PersonRow key={p.id} p={p} onClick={() => void open(p)} right={opening === p.id ? <Spinner /> : null} />)
          )}
        </div>
      </div>
    </div>
  );
}
