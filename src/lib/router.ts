import { useSyncExternalStore } from 'react';

// A tiny router: the app only has a handful of screens, so we keep it simple.
//   /login  /signup  /forgot-password  /reset-password   → account screens
//   /                                                     → chat list
//   /chat/<conversation id>                               → an open conversation

const listeners = new Set<() => void>();
let depth = 0; // how many in-app navigations we've pushed (so "back" knows whether it can go back)

function emit() {
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    depth = Math.max(0, depth - 1);
    emit();
  });
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const current = window.location.pathname + window.location.search;
  if (to === current) return;
  if (opts.replace) {
    window.history.replaceState(null, '', to);
  } else {
    window.history.pushState(null, '', to);
    depth += 1;
  }
  emit();
}

/** Go back inside the app if possible, otherwise go to `fallback`. */
export function goBack(fallback = '/') {
  if (depth > 0) {
    window.history.back();
  } else {
    navigate(fallback, { replace: true });
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function usePathname() {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

export function chatIdFromPath(path: string): string | null {
  const m = /^\/chat\/([0-9a-f-]{36})\/?$/i.exec(path);
  return m ? m[1].toLowerCase() : null;
}
