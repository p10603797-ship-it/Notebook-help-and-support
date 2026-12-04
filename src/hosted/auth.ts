// Accounts for the hosted build. People are already signed in to Claude, so there are no
// passwords: the first visit asks for a display name and username, creates an encryption key
// pair (the private half goes into the person's own private storage) and publishes a profile.

import { create } from 'zustand';
import type { Profile } from '../lib/types';
import { makeAvatar } from '../lib/images';
import { normalizeUsername, validateDisplayName, validateUsername } from '../lib/validation';
import { db, initRuntime, rt, withRetry, friendly, type DbError } from './runtime';
import { fingerprint, generateIdentity, importPrivate, publicPart, type Identity } from './crypto';
import { S, nowIso, resetSession, toProfile, type ProfileDoc } from './data';
import { blobToDataUrl } from './storage';

export type HostedPhase = 'loading' | 'no-claude' | 'no-identity' | 'read-only' | 'onboarding' | 'ready' | 'error';

interface AuthState {
  status: 'loading' | 'signed-out' | 'signed-in';
  session: null;
  userId: string | null;
  email: string | null;
  profile: Profile | null;
  profileError: string | null;
  setupProblem: boolean;
  recovery: boolean;
  /** Where the hosted app is in its start-up. */
  phase: HostedPhase;
  /** The viewer's name in Claude, offered as their display name on first visit. */
  suggestedName: string;
  isOwner: boolean;
}

export const useAuth = create<AuthState>(() => ({
  status: 'loading',
  session: null,
  userId: null,
  email: null,
  profile: null,
  profileError: null,
  setupProblem: false,
  recovery: false,
  phase: 'loading',
  suggestedName: '',
  isOwner: false,
}));

type Listener = (userId: string | null) => void;
const userListeners = new Set<Listener>();
export function onUserChange(fn: Listener) {
  userListeners.add(fn);
  return () => userListeners.delete(fn);
}

const keysRef = (uid: string) => db().doc(`data/users/${uid}/keys`);
const profileRef = (uid: string) => db().doc(`profiles/${uid}`);
const nameRef = (username: string) => db().doc(`names/${username}`);

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject({ code: 'unavailable', message: 'timeout' } satisfies DbError), ms);
    p.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(t);
        reject(e);
      },
    );
  });
}

let started = false;

export function initAuth() {
  if (started) return;
  started = true;
  void start();
}

/** Work out who is here and whether they already have a Parley profile. */
export async function start() {
  useAuth.setState({ phase: 'loading', profileError: null });
  await initRuntime();
  if (!rt.inClaude) {
    useAuth.setState({ phase: 'no-claude', status: 'signed-out' });
    return;
  }
  const uid = rt.user ? await rt.user.id() : null;
  if (!rt.db || !uid) {
    useAuth.setState({ phase: 'no-identity', status: 'signed-out' });
    return;
  }
  resetSession();
  S.me = uid;
  const [canWrite, isOwner] = await Promise.all([rt.user!.can('data.write'), rt.user!.isOwner()]);
  useAuth.setState({ userId: uid, isOwner });
  try {
    const [keysSnap, profSnap] = await timeout(Promise.all([keysRef(uid).get(), profileRef(uid).get()]), 15_000);
    const prof = profSnap.exists ? (profSnap.data() as unknown as ProfileDoc) : null;
    const keys = keysSnap.exists ? (keysSnap.data() as unknown as Identity) : null;
    if (!prof || !prof.username) {
      if (canWrite === false) {
        useAuth.setState({ phase: 'read-only', status: 'signed-out' });
        return;
      }
      // Parley doesn't ask Claude for people's real names (anyone with the link could look them up),
      // so everyone types the name they want to be shown.
      useAuth.setState({ phase: 'onboarding', status: 'signed-in', suggestedName: '' });
      return;
    }
    await loadIdentity(uid, keys, prof);
    setSignedIn(uid, prof);
  } catch (e) {
    useAuth.setState({ phase: 'error', status: 'signed-out', profileError: friendly(e, "Parley couldn't load your profile.").message });
  }
}

/** Load my private key, creating (and publishing) a new one if it's missing or doesn't match my profile. */
async function loadIdentity(uid: string, keys: Identity | null, prof: ProfileDoc | null) {
  let id = keys;
  if (!id?.priv || !id.pub) {
    id = await generateIdentity();
    await withRetry(() => keysRef(uid).set({ priv: id!.priv, pub: id!.pub, created: nowIso() } as unknown as Record<string, unknown>));
  }
  S.priv = await importPrivate(id.priv);
  S.pub = publicPart(id.pub);
  if (prof && fingerprint(prof.pub) !== fingerprint(S.pub)) {
    await withRetry(() => profileRef(uid).update({ pub: S.pub }));
    prof.pub = S.pub;
  }
}

function setSignedIn(uid: string, prof: ProfileDoc) {
  const profile = toProfile(uid, prof);
  S.profiles.set(uid, prof);
  useAuth.setState({ phase: 'ready', status: 'signed-in', profile, profileError: null });
  userListeners.forEach((l) => l(uid));
}

export async function loadMyProfile() {
  await start();
}

export function setMyProfile(p: Partial<Profile>) {
  const cur = useAuth.getState().profile;
  if (cur) useAuth.setState({ profile: { ...cur, ...p } });
}

// ---------------------------------------------------------------------------
//  Usernames
// ---------------------------------------------------------------------------

function takenByOther(username: string) {
  for (const [id, p] of S.profiles) if (id !== S.me && p.username === username) return true;
  return false;
}

export async function isUsernameAvailable(username: string): Promise<boolean> {
  const u = normalizeUsername(username);
  if (takenByOther(u)) return false;
  const snap = await nameRef(u).get();
  const holder = (snap.data() as { uid?: string } | undefined)?.uid;
  if (!snap.exists || !holder || holder === S.me) return true;
  // A claim whose owner no longer uses that name is free again.
  const other = await profileRef(holder).get();
  return !(other.exists && (other.data() as unknown as ProfileDoc).username === u);
}

const TAKEN = 'That username is already taken. Please choose another one.';

/** Claim a username so nobody else can take it at the same moment. */
async function claimUsername(username: string) {
  const ref = nameRef(username);
  const lease = await ref.acquire({ holder: S.me, ttlMs: 5000 });
  if (!lease.acquired) throw new Error(TAKEN);
  if (!(await isUsernameAvailable(username))) throw new Error(TAKEN);
  await withRetry(() => ref.set({ uid: S.me, at: nowIso() }));
}

async function releaseUsername(username: string) {
  try {
    const snap = await nameRef(username).get();
    if ((snap.data() as { uid?: string } | undefined)?.uid === S.me) await nameRef(username).delete();
  } catch {
    /* not important */
  }
}

// ---------------------------------------------------------------------------
//  Creating and editing my profile
// ---------------------------------------------------------------------------

export async function createProfile(input: { displayName: string; username: string; avatar: File | null }) {
  const uid = S.me;
  const username = normalizeUsername(input.username);
  const err = validateDisplayName(input.displayName) ?? validateUsername(username);
  if (err) throw new Error(err);
  try {
    // 1. My key pair (private part stays in my private storage).
    const keysSnap = await keysRef(uid).get();
    await loadIdentity(uid, keysSnap.exists ? (keysSnap.data() as unknown as Identity) : null, null);
  } catch (e) {
    if ((e as DbError)?.code === 'invalid_argument') {
      useAuth.setState({ phase: 'read-only', status: 'signed-out' });
      throw new Error("You can read but not write here. Ask the person who shared Parley to invite you as an Editor.");
    }
    throw friendly(e);
  }
  let avatar: string | null = null;
  if (input.avatar) {
    try {
      avatar = await smallAvatar(input.avatar);
    } catch {
      /* the picture is optional */
    }
  }
  try {
    await claimUsername(username);
    const doc: ProfileDoc = {
      username,
      name: input.displayName.trim(),
      about: '',
      avatar,
      pub: S.pub!,
      seen: nowIso(),
      created: nowIso(),
    };
    await withRetry(() => profileRef(uid).set(doc as unknown as Record<string, unknown>));
    const stateRef = db().doc(`data/users/${uid}/state`);
    if (!(await stateRef.get()).exists) await withRetry(() => stateRef.set({ convs: {} }));
    setSignedIn(uid, doc);
  } catch (e) {
    throw friendly(e);
  }
}

/** Profile pictures are stored right on the profile, so they're kept small. */
async function smallAvatar(file: File) {
  let url = await blobToDataUrl(await makeAvatar(file, 256));
  if (url.length > 90_000) url = await blobToDataUrl(await makeAvatar(file, 160));
  return url;
}

export async function updateProfile(fields: { display_name?: string; username?: string; about?: string }) {
  const cur = useAuth.getState().profile;
  if (!cur) throw new Error('Please reload the page.');
  const patch: Partial<ProfileDoc> = {};
  if (fields.display_name !== undefined) {
    const e = validateDisplayName(fields.display_name);
    if (e) throw new Error(e);
    patch.name = fields.display_name.trim();
  }
  if (fields.about !== undefined) patch.about = fields.about.trim().slice(0, 160);
  const newName = fields.username !== undefined ? normalizeUsername(fields.username) : cur.username;
  if (newName !== cur.username) {
    const e = validateUsername(newName);
    if (e) throw new Error(e);
    await claimUsername(newName);
    patch.username = newName;
  }
  try {
    await withRetry(() => profileRef(S.me).update(patch));
  } catch (e) {
    throw friendly(e);
  }
  if (patch.username) void releaseUsername(cur.username);
  const next = { ...S.profiles.get(S.me)!, ...patch };
  S.profiles.set(S.me, next);
  useAuth.setState({ profile: toProfile(S.me, next) });
  return useAuth.getState().profile!;
}

export async function uploadMyAvatar(file: File) {
  const avatar = await smallAvatar(file);
  try {
    await withRetry(() => profileRef(S.me).update({ avatar }));
  } catch (e) {
    throw friendly(e);
  }
  setMyProfile({ avatar_path: avatar });
}

export async function removeMyAvatar() {
  try {
    await withRetry(() => profileRef(S.me).update({ avatar: null }));
  } catch (e) {
    throw friendly(e);
  }
  setMyProfile({ avatar_path: null });
}

/** Update "last seen" (on real activity only: opening, leaving or hiding the app). */
export function touchLastSeen() {
  if (!S.me || useAuth.getState().phase !== 'ready') return;
  void profileRef(S.me)
    .update({ seen: nowIso() })
    .catch(() => undefined);
}

export async function deleteMyAccount() {
  const { leaveAllChats } = await import('./chatActions');
  const cur = useAuth.getState().profile;
  await leaveAllChats();
  try {
    if (cur) await releaseUsername(cur.username);
    await profileRef(S.me).delete();
    await db().doc(`data/users/${S.me}/state`).delete();
    await keysRef(S.me).delete();
  } catch (e) {
    throw friendly(e);
  }
  const { stopRealtime } = await import('./realtime');
  stopRealtime();
  started = false;
  useAuth.setState({ profile: null });
  await start();
}

// ---------------------------------------------------------------------------
//  Password-based actions don't exist here (Claude handles signing in).
// ---------------------------------------------------------------------------

const notHere = () => Promise.reject(new Error('Parley uses your Claude sign-in, so there is no separate password.'));
export const signIn = (_email: string, _password: string) => notHere();
export const signUp = (_input: { email: string; password: string; username: string; displayName: string }) =>
  notHere() as Promise<{ needsConfirmation: boolean }>;
export const sendPasswordReset = (_email: string) => notHere();
export const setNewPassword = (_password: string) => notHere();
export const changePassword = (_current: string, _next: string) => notHere();
export async function signOut() {
  touchLastSeen();
}
