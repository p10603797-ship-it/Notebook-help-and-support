import type { ReactNode } from 'react';

const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]}])/gi;

function highlight(text: string, query: string | undefined, keyBase: string): ReactNode[] {
  if (!query) return [text];
  const q = query.toLowerCase();
  const out: ReactNode[] = [];
  let i = 0;
  const lower = text.toLowerCase();
  let idx = lower.indexOf(q);
  let n = 0;
  while (idx !== -1 && q) {
    if (idx > i) out.push(text.slice(i, idx));
    out.push(
      <mark key={`${keyBase}-m${n++}`} className="search-hit">
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    i = idx + q.length;
    idx = lower.indexOf(q, i);
  }
  if (i < text.length) out.push(text.slice(i));
  return out;
}

/** Plain text with search matches wrapped in <mark> (no links). */
export function highlightText(text: string, query?: string): ReactNode[] {
  return highlight(text, query?.trim(), 'h');
}

/** Render message text safely: plain text with clickable links and optional search highlights. */
export function renderRichText(text: string, query?: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    if (start > last) out.push(...highlight(text.slice(last, start), query, `t${n}`));
    const raw = match[0];
    const href = raw.startsWith('http') ? raw : `https://${raw}`;
    out.push(
      <a key={`l${n}`} href={href} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>
        {highlight(raw, query, `l${n}`)}
      </a>,
    );
    last = start + raw.length;
    n++;
  }
  if (last < text.length) out.push(...highlight(text.slice(last), query, 'end'));
  return out;
}
