// End-to-end encryption for the hosted build, using the browser's built-in Web Crypto.
//
// Everyone who opens this app shares one database, and its access rules can't say "only the
// members of this chat". So messages are encrypted in the browser before they are saved:
//  • each person has an ECDH P-256 key pair; the private half is kept in their own private
//    storage (which nobody else on the app can read, not even its owner), the public half on
//    their profile;
//  • each chat has a random AES-256 key, "wrapped" (encrypted) separately for every member
//    with a key derived from ECDH + HKDF;
//  • message text, attachments, group names/pictures and chat-list previews are sealed with
//    AES-GCM under the chat key. When members change, the chat gets a new key ("epoch"), so
//    people who left can't read what comes after, and new members can't read what came before.

const subtle = () => crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export interface Sealed {
  iv: string;
  ct: string;
}

/** A chat key wrapped for one member. `f` = who wrapped it, `wp` = their public key, `p` = the recipient key it was made for. */
export interface Wrapped extends Sealed {
  f: string;
  wp: { x: string; y: string };
  p: string;
}

export interface Identity {
  priv: JsonWebKey;
  pub: JsonWebKey;
}

// ---------------------------------------------------------------------------
//  base64
// ---------------------------------------------------------------------------

export function toB64(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const bytes = (s: string) => enc.encode(s);

// ---------------------------------------------------------------------------
//  Identity keys
// ---------------------------------------------------------------------------

export async function generateIdentity(): Promise<Identity> {
  const pair = (await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const [priv, pub] = await Promise.all([subtle().exportKey('jwk', pair.privateKey), subtle().exportKey('jwk', pair.publicKey)]);
  return { priv, pub: publicPart(pub) };
}

/** Only the fields a public key needs (keeps profile documents small and clean). */
export function publicPart(jwk: JsonWebKey): JsonWebKey {
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

export function fingerprint(jwk: { x?: string; y?: string } | null | undefined) {
  return jwk?.x ? `${jwk.x.slice(0, 22)}${(jwk.y ?? '').slice(0, 6)}` : '';
}

export function importPrivate(jwk: JsonWebKey) {
  return subtle().importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

const pubCache = new Map<string, Promise<CryptoKey>>();
export function importPublic(jwk: { x?: string; y?: string }) {
  const k = `${jwk.x}.${jwk.y}`;
  let p = pubCache.get(k);
  if (!p) {
    p = subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    pubCache.set(k, p);
    p.catch(() => pubCache.delete(k));
  }
  return p;
}

async function wrappingKey(myPriv: CryptoKey, theirPub: CryptoKey, salt: string) {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: theirPub }, myPriv, 256);
  const hk = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: bytes(salt), info: bytes('parley-chat-key-v1') },
    hk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// ---------------------------------------------------------------------------
//  Chat keys
// ---------------------------------------------------------------------------

export function newChatKey(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(32));
}

export function importChatKey(raw: Uint8Array<ArrayBuffer>) {
  return subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Encrypt a chat key for one recipient. */
export async function wrapChatKey(
  raw: Uint8Array<ArrayBuffer>,
  me: { uid: string; priv: CryptoKey; pub: JsonWebKey },
  recipientPub: JsonWebKey,
  salt: string,
): Promise<Wrapped> {
  const wk = await wrappingKey(me.priv, await importPublic(recipientPub), salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, wk, raw);
  return { f: me.uid, wp: { x: me.pub.x!, y: me.pub.y! }, p: fingerprint(recipientPub), iv: toB64(iv), ct: toB64(ct) };
}

export async function unwrapChatKey(w: Wrapped, myPriv: CryptoKey, salt: string): Promise<CryptoKey> {
  const wk = await wrappingKey(myPriv, await importPublic(w.wp), salt);
  const raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(w.iv) }, wk, fromB64(w.ct)));
  return importChatKey(raw);
}

/** Same as unwrapChatKey but returns the raw bytes (needed to re-wrap for someone else). */
export async function unwrapChatKeyRaw(w: Wrapped, myPriv: CryptoKey, salt: string): Promise<Uint8Array<ArrayBuffer>> {
  const wk = await wrappingKey(myPriv, await importPublic(w.wp), salt);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(w.iv) }, wk, fromB64(w.ct)));
}

// ---------------------------------------------------------------------------
//  Sealing data
// ---------------------------------------------------------------------------

export async function seal(key: CryptoKey, data: Uint8Array<ArrayBuffer> | string, aad: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = typeof data === 'string' ? bytes(data) : data;
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: bytes(aad) }, key, plain);
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function open(key: CryptoKey, s: Sealed, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: bytes(aad) }, key, fromB64(s.ct)));
}

export const sealJson = (key: CryptoKey, value: unknown, aad: string) => seal(key, JSON.stringify(value), aad);

export async function openJson<T>(key: CryptoKey, s: Sealed, aad: string): Promise<T> {
  return JSON.parse(dec.decode(await open(key, s, aad))) as T;
}

/** A UUID derived from text — used so two people starting a chat with each other land on the same one. */
export async function uuidFrom(text: string) {
  const h = new Uint8Array(await subtle().digest('SHA-256', bytes(text))).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
