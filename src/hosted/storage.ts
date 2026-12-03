// Photos and files for the hosted build. They are encrypted with the chat key and stored in the
// app's own database, split into pieces small enough for one document each. Profile pictures are
// small JPEGs kept directly on the profile.

import { db, rt, withRetry, friendly } from './runtime';
import { chatKey } from './data';
import { open, seal, toB64, fromB64 } from './crypto';

/** Checked when a file is picked. Photos are shrunk before sending, so the real limit is applied later. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Largest file (after photos are shrunk) that can be sent. */
export const MAX_SEND_BYTES = 5 * 1024 * 1024;
const PIECE = 140_000;

export function avatarUrl(path: string | null | undefined) {
  if (!path) return null;
  return /^data:image\/(jpeg|png|webp);base64,/.test(path) ? path : null;
}

interface ParsedPath {
  convId: string;
  blobId: string;
  pieces: number;
  epoch: number;
  type: string;
}

function parse(path: string): ParsedPath {
  const [convId, blobId, n, e, type] = path.split('/');
  return { convId, blobId, pieces: Number(n), epoch: Number(e), type: decodeURIComponent(type ?? '') };
}

const urls = new Map<string, Promise<{ url: string; blob: Blob }>>();

async function fetchBlob(path: string): Promise<{ url: string; blob: Blob }> {
  const p = parse(path);
  const key = await chatKey(p.convId, p.epoch);
  if (!key) throw new Error("This file can't be unlocked on this account.");
  const parts = await Promise.all(
    Array.from({ length: p.pieces }, async (_, i) => {
      const snap = await db().doc(`chats/${p.convId}/b/${p.blobId}~${i}`).get();
      const d = snap.data() as { iv: string; ct: string } | undefined;
      if (!snap.exists || !d) throw new Error('This file is no longer available.');
      return open(key, d, `blob:${p.blobId}:${i}`);
    }),
  );
  const blob = new Blob(parts, { type: p.type || 'application/octet-stream' });
  return { url: URL.createObjectURL(blob), blob };
}

/** A local URL for an attachment (decrypted in the browser and cached for this visit). */
export async function attachmentUrl(path: string, _download?: string): Promise<string> {
  let p = urls.get(path);
  if (!p) {
    p = fetchBlob(path);
    urls.set(path, p);
    p.catch(() => urls.delete(path));
  }
  return (await p).url;
}

/** Save an attachment to the device, through Claude's own "save file" prompt. */
export async function downloadAttachment(path: string, name: string) {
  if (!rt.downloads) throw new Error("Saving files isn't available here. Open Parley in a browser to save it.");
  let p = urls.get(path);
  if (!p) {
    p = fetchBlob(path);
    urls.set(path, p);
  }
  const { blob } = await p;
  try {
    await rt.downloads.save({ filename: name, data: blob });
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === 'declined') return;
    if (code === 'rejected_extension' || code === 'extension_not_enabled') throw new Error("This kind of file can't be saved here.");
    throw new Error("Couldn't save the file. Please try again.");
  }
}

/** Remember the local copy of a file I just sent, so it shows instantly without downloading it back. */
export function primeAttachment(path: string, blob: Blob, url: string) {
  urls.set(path, Promise.resolve({ url, blob }));
}

/** Encrypt and store a file. Returns how many pieces it was split into. */
export async function putBlob(convId: string, epoch: number, blobId: string, data: Blob): Promise<number> {
  const key = await chatKey(convId, epoch);
  if (!key) throw new Error("You can't send files in this chat right now.");
  const bytes = new Uint8Array(await data.arrayBuffer());
  const pieces = Math.max(1, Math.ceil(bytes.length / PIECE));
  let next = 0;
  // Upload a few pieces at a time.
  const worker = async () => {
    while (next < pieces) {
      const i = next++;
      const part = bytes.slice(i * PIECE, (i + 1) * PIECE);
      const sealed = await seal(key, part, `blob:${blobId}:${i}`);
      try {
        await withRetry(() => db().doc(`chats/${convId}/b/${blobId}~${i}`).set({ i, n: pieces, ...sealed }));
      } catch (e) {
        throw friendly(e, "Couldn't upload the file. Please try again.");
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return pieces;
}

export async function deleteBlob(path: string) {
  const p = parse(path);
  await Promise.all(
    Array.from({ length: p.pieces }, (_, i) => db().doc(`chats/${p.convId}/b/${p.blobId}~${i}`).delete().catch(() => undefined)),
  );
  urls.delete(path);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((b) => `data:${blob.type || 'image/jpeg'};base64,${toB64(b)}`);
}

export function dataUrlToBlob(url: string): Blob {
  const [head, body] = url.split(',');
  const type = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
  return new Blob([fromB64(body)], { type });
}

/** Make a file name safe while keeping it readable. */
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
