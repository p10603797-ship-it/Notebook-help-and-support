import { useMemo, useRef, useState } from 'react';
import { ALL_EMOJI, EMOJI_CATEGORIES, getRecentEmoji, pushRecentEmoji } from '../../lib/emoji';

interface Props {
  onPick: (emoji: string) => void;
}

/** A lightweight emoji picker with search, recents and category tabs. */
export function EmojiPicker({ onPick }: Props) {
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState(getRecentEmoji);
  const [activeCat, setActiveCat] = useState(recent.length ? 'recent' : EMOJI_CATEGORIES[0].id);
  const gridRef = useRef<HTMLDivElement>(null);

  const sections = useMemo(() => {
    const list = EMOJI_CATEGORIES.map((c) => ({ id: c.id, label: c.label, icon: c.icon, items: c.items.map((i) => i.e) }));
    if (recent.length) list.unshift({ id: 'recent', label: 'Recently used', icon: '🕘', items: recent });
    return list;
  }, [recent]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const words = q.split(/\s+/);
    return ALL_EMOJI.filter((i) => words.every((w) => i.n.includes(w))).map((i) => i.e);
  }, [query]);

  const pick = (e: string) => {
    pushRecentEmoji(e);
    onPick(e);
    setRecent(getRecentEmoji());
  };

  const jumpTo = (id: string) => {
    setQuery('');
    setActiveCat(id);
    requestAnimationFrame(() => {
      const el = gridRef.current?.querySelector<HTMLElement>(`[data-cat="${id}"]`);
      if (el && gridRef.current) gridRef.current.scrollTop = el.offsetTop - 4;
    });
  };

  const onScroll = () => {
    const wrap = gridRef.current;
    if (!wrap || results) return;
    let current = sections[0]?.id;
    for (const el of wrap.querySelectorAll<HTMLElement>('[data-cat]')) {
      if (el.offsetTop - wrap.scrollTop <= 24) current = el.dataset.cat!;
    }
    if (current && current !== activeCat) setActiveCat(current);
  };

  const renderGrid = (items: string[]) => (
    <div className="emoji-grid">
      {items.map((e, i) => (
        <button key={`${e}-${i}`} type="button" onClick={() => pick(e)} aria-label={e} title={e}>
          {e}
        </button>
      ))}
    </div>
  );

  return (
    <div className="emoji-picker" role="dialog" aria-label="Emoji picker">
      <div className="emoji-search">
        <input
          className="input"
          type="search"
          placeholder="Search emoji"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search emoji"
        />
      </div>
      <div className="emoji-tabs" role="tablist">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={!results && activeCat === s.id}
            aria-label={s.label}
            title={s.label}
            onClick={() => jumpTo(s.id)}
          >
            {s.icon}
          </button>
        ))}
      </div>
      <div className="emoji-grid-wrap" ref={gridRef} onScroll={onScroll}>
        {results ? (
          results.length ? (
            renderGrid(results)
          ) : (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-3)', fontSize: 14 }}>No emoji found</div>
          )
        ) : (
          sections.map((s) => (
            <section key={s.id} data-cat={s.id}>
              <div className="emoji-cat-label">{s.label}</div>
              {renderGrid(s.items)}
            </section>
          ))
        )}
      </div>
    </div>
  );
}
