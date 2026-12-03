import { create } from 'zustand';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Profile } from '../lib/types';
import { friendlyError, isSetupError, unwrap } from '../lib/errors';
import { makeAvatar } from '../lib/images';
import { randomId } from '../lib/storage';
import { navigate } from '../lib/router';

interface AuthState {
  status: 'loading' | 'signed-out' | 'signed-in';
  session: Session | null;
  userId: string | null;
  email: string | null;
  profile: Profile | null;
  /** Problem loading the profile (e.g. the database script hasn't been run). */
  profileError: string | null;
  setupProblem: boolean;
  /** True when the user arrived from a "reset password" email link. */
  recovery: boolean;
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
}));

type Listener = (userId: string | null) => void;
const userListeners = new Set<Listener>();

/** Run a callback whenever the signed-in user changes (sign in / sign out). */
export function onUserChange(fn: Listener) {
  userListeners.add(fn);
  return () => userListeners.delete(fn);
}

let started = false;

export function initAuth() {
  if (started) return;
  started = true;

  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase recommends not awaiting other Supabase calls inside this callback.
    setTimeout(() => handleSession(event, session), 0);
  });
}

function handleSession(event: string, session: Session | null) {
  const prev = useAuth.getState();
  if (event === 'PASSWORD_RECOVERY') {
    useAuth.setState({ recovery: true });
    navigate('/reset-password', { replace: true });
  }

  const newUserId = session?.user.id ?? null;
  useAuth.setState({
    session,
    userId: newUserId,
    email: session?.user.email ?? null,
    status: session ? 'signed-in' : 'signed-out',
  });

  if (newUserId !== prev.userId) {
    if (newUserId) {
      useAuth.setState({ profile: null, profileError: null, setupProblem: false });
      void loadMyProfile();
    } else {
      useAuth.setState({ profile: null, recovery: false });
    }
    userListeners.forEach((l) => l(newUserId));
  }
}

export async function loadMyProfile() {
  const id = useAuth.getState().userId;
  if (!id) return;
  try {
    const p = unwrap(await supabase.from('profiles').select('*').eq('id', id).maybeSingle()) as Profile | null;
    if (!p) {
      useAuth.setState({
        profileError: "Your profile couldn't be found. If you just set up the database, sign out and create a new account.",
      });
      return;
    }
    useAuth.setState({ profile: p, profileError: null, setupProblem: false });
  } catch (e) {
    useAuth.setState({ profileError: friendlyError(e), setupProblem: isSetupError(e) });
  }
}

export function setMyProfile(p: Partial<Profile>) {
  const cur = useAuth.getState().profile;
  if (cur) useAuth.setState({ profile: { ...cur, ...p } });
}

// ---------------------------------------------------------------------------
//  Account actions
// ---------------------------------------------------------------------------

export async function signIn(email: string, password: string) {
  const res = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (res.error) throw res.error;
}

export async function signUp(input: { email: string; password: string; username: string; displayName: string }) {
  const res = await supabase.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: {
      data: { username: input.username, display_name: input.displayName.trim() },
      emailRedirectTo: window.location.origin,
    },
  });
  if (res.error) throw res.error;
  // When "Confirm email" is on in Supabase, there is no session until the link is clicked.
  // Supabase also returns a user with no identities if the email is already registered.
  const identities = res.data.user?.identities;
  if (!res.data.session && identities && identities.length === 0) {
    throw new Error('An account with this email already exists. Try signing in instead.');
  }
  return { needsConfirmation: !res.data.session };
}

export async function sendPasswordReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (error) throw error;
}

export async function setNewPassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
  useAuth.setState({ recovery: false });
}

export async function changePassword(current: string, next: string) {
  const email = useAuth.getState().email;
  if (!email) throw new Error('Please sign in again.');
  const check = await supabase.auth.signInWithPassword({ email, password: current });
  if (check.error) throw new Error('Your current password is not correct.');
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) throw error;
}

export async function signOut() {
  try {
    await supabase.rpc('touch_last_seen');
  } catch {
    /* not important */
  }
  await supabase.auth.signOut();
  navigate('/login', { replace: true });
}

/** Is this username free (or already mine)? */
export async function isUsernameAvailable(username: string): Promise<boolean> {
  const { data } = await supabase.rpc('username_available', { p_username: username });
  return data !== false;
}

export async function updateProfile(fields: { display_name?: string; username?: string; about?: string }) {
  const id = useAuth.getState().userId;
  if (!id) throw new Error('Please sign in again.');
  const p = unwrap(await supabase.from('profiles').update(fields).eq('id', id).select().single()) as Profile;
  useAuth.setState({ profile: p });
  return p;
}

export async function uploadMyAvatar(file: File) {
  const id = useAuth.getState().userId;
  const old = useAuth.getState().profile?.avatar_path;
  if (!id) throw new Error('Please sign in again.');
  const blob = await makeAvatar(file);
  const path = `${id}/${randomId()}.jpg`;
  const up = await supabase.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (up.error) throw up.error;
  try {
    const p = unwrap(await supabase.from('profiles').update({ avatar_path: path }).eq('id', id).select().single()) as Profile;
    useAuth.setState({ profile: p });
  } catch (e) {
    await supabase.storage.from('avatars').remove([path]);
    throw e;
  }
  if (old) void supabase.storage.from('avatars').remove([old]);
}

export async function removeMyAvatar() {
  const id = useAuth.getState().userId;
  const old = useAuth.getState().profile?.avatar_path;
  if (!id || !old) return;
  const p = unwrap(await supabase.from('profiles').update({ avatar_path: null }).eq('id', id).select().single()) as Profile;
  useAuth.setState({ profile: p });
  void supabase.storage.from('avatars').remove([old]);
}

export async function deleteMyAccount() {
  const id = useAuth.getState().userId;
  if (!id) return;
  // Remove profile pictures first (the database can't delete storage files itself).
  const list = await supabase.storage.from('avatars').list(id, { limit: 100 });
  if (list.data?.length) {
    await supabase.storage.from('avatars').remove(list.data.map((f) => `${id}/${f.name}`));
  }
  unwrap(await supabase.rpc('delete_my_account'));
  await supabase.auth.signOut({ scope: 'local' });
  navigate('/signup', { replace: true });
}
