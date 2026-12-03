import { useSyncExternalStore } from 'react';

// Inside Claude the page can't change its own address, so the hosted build keeps its
// "current screen" in memory. Same API as src/lib/router.ts.
//   /                          → chat list
//   /chat/<conversation id>    → an open conversation

const listeners = new Set<() => void>();
const stack: string[] = ['/'];

function emit() {
  listeners.forEach((l) => l());
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const current = stack[stack.length - 1];
  if (to === current) return;
  if (opts.replace) stack[stack.length - 1] = to;
  else stack.push(to);
  if (stack.length > 50) stack.splice(1, stack.length - 50);
  emit();
}

/** Go back inside the app if possible, otherwise go to `fallback`. */
export function goBack(fallback = '/') {
  if (stack.length > 1) {
    stack.pop();
    emit();
  } else {
    navigate(fallback, { replace: true });
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function currentPath() {
  return stack[stack.length - 1];
}

export function usePathname() {
  return useSyncExternalStore(subscribe, currentPath);
}

export function chatIdFromPath(path: string): string | null {
  const m = /^\/chat\/([0-9a-f-]{36})\/?$/i.exec(path);
  return m ? m[1].toLowerCase() : null;
}
