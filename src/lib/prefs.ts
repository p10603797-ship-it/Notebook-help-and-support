// Per-device preferences kept in localStorage.

export type ThemePref = 'light' | 'dark' | 'system';

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable (private mode) — preferences just won't persist */
  }
}

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem('parley:theme');
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function setThemePref(t: ThemePref) {
  try {
    localStorage.setItem('parley:theme', t);
  } catch {
    /* ignore */
  }
  applyTheme(t);
}

let hostTheme: 'light' | 'dark' | null = null;
let applied: 'light' | 'dark' | null = null;

/** The theme this app last put on <html> (to tell it apart from one set by the host). */
export function appliedTheme() {
  return applied;
}

/** The theme the surrounding app (Claude) asked for, used when the preference is "system". */
export function setHostTheme(t: 'light' | 'dark' | null) {
  hostTheme = t;
}

export function applyTheme(t: ThemePref = getThemePref()) {
  const system = hostTheme ? hostTheme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = t === 'dark' || (t === 'system' && system);
  applied = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = applied;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#14131f' : '#ffffff'));
}

export const prefs = {
  notifications: () => read('parley:notifications', true),
  setNotifications: (v: boolean) => write('parley:notifications', v),
  sounds: () => read('parley:sounds', true),
  setSounds: (v: boolean) => write('parley:sounds', v),
  enterToSend: () => read('parley:enter-to-send', true),
  setEnterToSend: (v: boolean) => write('parley:enter-to-send', v),
};
