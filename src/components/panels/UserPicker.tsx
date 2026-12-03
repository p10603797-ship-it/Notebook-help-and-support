import { useMemo, useState } from 'react';
import { Check, Search, UserSearch, X } from 'lucide-react';
import type { Profile } from '../../lib/types';
import { useChat } from '../../store/chat';
import { Avatar } from '../ui/Avatar';
import { EmptyState, Skeleton } from '../ui/Misc';
import { PersonRow, useUserSearch } from '../sidebar/SearchResults';

/** People you already chat with one-to-one, most recent first. */
export function useContacts(exclude?: Set<string>) {
  const conversations = useChat((s) => s.conversations);
  const profiles = useChat((s) => s.profiles);
  return useMemo(
    () =>
      Object.values(conversations)
        .filter((c) => !c.is_group && c.other_user && !exclude?.has(c.other_user.id))
        .sort((a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime())
        .map((c) => profiles[c.other_user!.id] ?? c.other_user!),
    [conversations, profiles, exclude],
  );
}

interface Props {
  selected: Profile[];
  onToggle: (p: Profile) => void;
  exclude?: Set<string>;
  autoFocus?: boolean;
}

export function UserPicker({ selected, onToggle, exclude, autoFocus }: Props) {
  const [query, setQuery] = useState('');
  const { results, pending, error } = useUserSearch(query);
  const contacts = useContacts(exclude);
  const selectedIds = new Set(selected.map((p) => p.id));
  const list = query.trim() ? results.filter((p) => !exclude?.has(p.id)) : contacts;

  return (
    <>
      <div className="search-box" style={{ marginTop: 12 }}>
        <Search size={18} />
        <input
          className="input"
          type="search"
          placeholder="Search by username"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search people by username"
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      {selected.length > 0 && (
        <div className="selected-chips" aria-label="Selected people">
          {selected.map((p) => (
            <span className="selected-chip" key={p.id}>
              <Avatar path={p.avatar_path} name={p.display_name} seed={p.id} size={26} />
              {p.display_name.split(' ')[0]}
              <button type="button" aria-label={`Remove ${p.display_name}`} onClick={() => onToggle(p)}>
                <X size={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div style={{ padding: '0 8px' }}>
        {!query.trim() && <div className="section-label">{contacts.length ? 'Recent contacts' : ''}</div>}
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
            title={query.trim() ? 'No one found' : 'Find people'}
            text={query.trim() ? `Nobody matches “${query.trim()}”.` : 'Type a username to find people to add.'}
          />
        ) : (
          list.map((p) => (
            <PersonRow
              key={p.id}
              p={p}
              onClick={() => onToggle(p)}
              right={
                <span className={`check-circle ${selectedIds.has(p.id) ? 'on' : ''}`} aria-hidden="true">
                  <Check size={14} strokeWidth={3} />
                </span>
              }
            />
          ))
        )}
      </div>
    </>
  );
}
