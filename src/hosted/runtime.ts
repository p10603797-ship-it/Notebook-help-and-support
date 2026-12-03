// Connects to the Claude artifact runtime: a shared database (db), the signed-in viewer's
// identity (user), live presence (room) and file saving (downloads). Everything Parley stores
// lives in this artifact's own database; there is no other server.

export interface DbError {
  code: string;
  message: string;
}

export interface Snap<T = Record<string, unknown>> {
  id: string;
  exists: boolean;
  data(): T | undefined;
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

export interface QuerySnap<T = Record<string, unknown>> {
  docs: Snap<T>[];
  size: number;
  empty: boolean;
  docChanges(): { type: 'added' | 'modified' | 'removed'; doc: Snap<T> }[];
  metadata: { fromCache: boolean; hasPendingWrites: boolean };
}

export type Unsub = () => void;

export interface Query {
  where(field: string, op: string, value: unknown): Query;
  orderBy(field: string, dir?: 'asc' | 'desc'): Query;
  limit(n: number): Query;
  get(): Promise<QuerySnap>;
  onSnapshot(next: (s: QuerySnap) => void, error?: (e: DbError) => void): Unsub;
}

export interface DocRef {
  id: string;
  path: string;
  get(): Promise<Snap>;
  set(data: Record<string, unknown>): Promise<void>;
  update(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  acquire(o: { holder: string; ttlMs?: number }): Promise<{ acquired: boolean; expiresAt?: string }>;
  onSnapshot(next: (s: Snap) => void, error?: (e: DbError) => void): Unsub;
  collection(path: string): CollectionRef;
}

export interface CollectionRef extends Query {
  path: string;
  doc(id?: string): DocRef;
}

export interface DB {
  doc(path: string): DocRef;
  collection(path: string): CollectionRef;
}

export interface UserCap {
  id(): Promise<string | null>;
  name(): Promise<string>;
  can(capability: string): Promise<boolean | null>;
  isOwner(): Promise<boolean>;
}

export interface Peer {
  peer: string;
  by: string | null;
  isMe: boolean;
  sameTab: boolean;
  kind: string;
  presence: Readonly<Record<string, unknown>>;
  updatedAt: number;
}

export interface RoomCap {
  presence(patch: Record<string, unknown>): Promise<void>;
  peers(): readonly Peer[];
  onPeers(h: (c: { peers: readonly Peer[]; joined: readonly Peer[]; left: readonly Peer[] }) => void, e?: (err: DbError) => void): Unsub;
  connected(): boolean;
  onConnection(h: (connected: boolean) => void, e?: (err: DbError) => void): Unsub;
}

export interface DownloadsCap {
  save(r: { filename: string; data: Blob | string | ArrayBuffer }): Promise<{ status: string }>;
}

interface ClaudeGlobal {
  use(name: string): Promise<unknown>;
}

export const rt: {
  ready: boolean;
  /** false when the page isn't running inside Claude at all */
  inClaude: boolean;
  db: DB | null;
  user: UserCap | null;
  room: RoomCap | null;
  downloads: DownloadsCap | null;
} = { ready: false, inClaude: false, db: null, user: null, room: null, downloads: null };

let starting: Promise<typeof rt> | null = null;

/** Resolve every capability once. Missing ones come back as null — the app degrades around them. */
export function initRuntime() {
  starting ??= (async () => {
    const claude = (window as unknown as { claude?: ClaudeGlobal }).claude;
    if (!claude || typeof claude.use !== 'function') {
      rt.ready = true;
      return rt;
    }
    rt.inClaude = true;
    const use = (name: string) => claude.use(name).catch(() => null);
    const [db, user, room, downloads] = await Promise.all([use('db'), use('user'), use('room'), use('downloads')]);
    rt.db = db as DB | null;
    rt.user = user as UserCap | null;
    rt.room = room as RoomCap | null;
    rt.downloads = downloads as DownloadsCap | null;
    rt.ready = true;
    return rt;
  })();
  return starting;
}

export function db(): DB {
  if (!rt.db) throw new Error("Parley can't reach its database right now. Reload the page and try again.");
  return rt.db;
}

/** Turn database errors into sentences people can act on. */
export function dbErrorMessage(e: unknown): string | null {
  const code = (e as DbError | undefined)?.code;
  switch (code) {
    case 'quota_exceeded':
      return "Parley's storage is full. Delete some old photos or files, or ask the owner to clear old chats.";
    case 'resource_exhausted':
      return "You're doing that too quickly. Please wait a moment and try again.";
    case 'invalid_argument':
      return "You don't have permission to do that here. Ask the owner to invite you as an Editor.";
    case 'unavailable':
      return "Can't reach Parley right now. Check your internet connection and try again.";
    case 'revoked':
    case 'not_granted':
      return 'Your access to Parley has changed. Reload the page.';
    default:
      return null;
  }
}

/** Retry a write once on a transient error, as the platform recommends. */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if ((e as DbError)?.code !== 'unavailable') throw e;
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
    return fn();
  }
}

export class FriendlyError extends Error {}

/** Wrap a database rejection in an Error whose message is already friendly. */
export function friendly(e: unknown, fallback?: string): Error {
  if (e instanceof Error && !(e as unknown as DbError).code) return e;
  return new FriendlyError(dbErrorMessage(e) ?? fallback ?? (e as DbError)?.message ?? 'Something went wrong. Please try again.');
}
