import { supabase, supabaseUrl } from './supabase';

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** Public URL for a profile/group picture stored in the "avatars" bucket. */
export function avatarUrl(path: string | null | undefined) {
  if (!path) return null;
  return `${supabaseUrl}/storage/v1/object/public/avatars/${path.split('/').map(encodeURIComponent).join('/')}`;
}

// Attachments are private, so we ask Supabase for short-lived signed links and cache them.
const signed = new Map<string, { url: string; expires: number }>();
const pending = new Map<string, Promise<string>>();
const SIGN_SECONDS = 60 * 60;

export async function attachmentUrl(path: string, download?: string): Promise<string> {
  const cacheKey = download ? `${path}#dl` : path;
  const hit = signed.get(cacheKey);
  if (hit && hit.expires > Date.now() + 60_000) return hit.url;
  const inflight = pending.get(cacheKey);
  if (inflight) return inflight;
  const p = (async () => {
    const { data, error } = await supabase.storage
      .from('attachments')
      .createSignedUrl(path, SIGN_SECONDS, download ? { download } : undefined);
    if (error || !data) throw error ?? new Error('Could not load file');
    signed.set(cacheKey, { url: data.signedUrl, expires: Date.now() + SIGN_SECONDS * 1000 });
    return data.signedUrl;
  })();
  pending.set(cacheKey, p);
  try {
    return await p;
  } finally {
    pending.delete(cacheKey);
  }
}

/** Save an attachment to the device. */
export async function downloadAttachment(path: string, name: string) {
  const url = await attachmentUrl(path, name);
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Make a file name safe for storage paths while keeping it readable. */
export function safeFileName(name: string) {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFKD')
    .replace(/[^\w\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  const ext = dot > 0 ? name.slice(dot + 1).replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase() : '';
  return `${base || 'file'}${ext ? `.${ext}` : ''}`;
}

export function randomId() {
  return crypto.randomUUID();
}
