const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const shortWeekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const fullDateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const shortDateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: '2-digit' });
const fullFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' });

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function daysAgo(d: Date, now = new Date()) {
  return Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
}

/** "14:05" */
export function formatTime(iso: string) {
  return timeFmt.format(new Date(iso));
}

/** Full date + time, used for tooltips. */
export function formatFull(iso: string) {
  return fullFmt.format(new Date(iso));
}

/** Chat list timestamps: time today, "Yesterday", weekday this week, otherwise a short date. */
export function formatListTime(iso: string) {
  const d = new Date(iso);
  const diff = daysAgo(d);
  if (diff <= 0) return timeFmt.format(d);
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return shortWeekdayFmt.format(d);
  return shortDateFmt.format(d);
}

/** Day separators inside a chat. */
export function formatDayLabel(iso: string) {
  const d = new Date(iso);
  const diff = daysAgo(d);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return weekdayFmt.format(d);
  if (d.getFullYear() === new Date().getFullYear()) return dateFmt.format(d);
  return fullDateFmt.format(d);
}

export function sameDay(a: string, b: string) {
  return startOfDay(new Date(a)) === startOfDay(new Date(b));
}

/** "last seen 5 minutes ago" style text. */
export function formatLastSeen(iso: string | null | undefined) {
  if (!iso) return 'offline';
  const d = new Date(iso);
  const secs = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (secs < 60) return 'last seen just now';
  if (secs < 3600) {
    const m = Math.floor(secs / 60);
    return `last seen ${m} minute${m === 1 ? '' : 's'} ago`;
  }
  const diff = daysAgo(d);
  if (diff === 0) return `last seen today at ${timeFmt.format(d)}`;
  if (diff === 1) return `last seen yesterday at ${timeFmt.format(d)}`;
  if (diff < 7) return `last seen ${weekdayFmt.format(d)} at ${timeFmt.format(d)}`;
  return `last seen ${dateFmt.format(d)}`;
}

export function formatBytes(bytes: number | null | undefined) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function initials(name: string | null | undefined) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = Array.from(parts[0])[0] ?? '';
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] ?? '' : '';
  return (first + last).toUpperCase();
}

export function pluralize(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}
