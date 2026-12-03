// Turn technical errors from Supabase / the browser into friendly sentences.

interface MaybeError {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
  details?: string;
  hint?: string;
}

const RULES: [RegExp, string][] = [
  [/invalid login credentials/i, "That email and password don't match. Please try again."],
  [/email not confirmed/i, 'Please confirm your email address first — check your inbox for the link we sent.'],
  [/user already registered|already been registered/i, 'An account with this email already exists. Try signing in instead.'],
  [/database error saving new user/i, 'That username was just taken by someone else. Please choose another one.'],
  [/profiles_username_key|duplicate key.*username/i, 'That username is already taken. Please choose another one.'],
  [/profiles_username_format/i, 'Usernames can only use lowercase letters, numbers and underscores (3–24 characters).'],
  [/profiles_display_name_length/i, 'Your display name must be between 1 and 50 characters.'],
  [/profiles_about_length/i, 'Your about text can be at most 160 characters.'],
  [/password should be at least (\d+)/i, 'Your password must be at least 8 characters long.'],
  [/weak password|password is known to be weak|pwned/i, 'That password is too easy to guess. Please choose a stronger one.'],
  [/new password should be different/i, 'Your new password must be different from your current one.'],
  [/email rate limit|over_email_send_rate_limit/i, 'Too many emails have been sent. Please wait a few minutes and try again.'],
  [/rate limit|too many requests/i, "You're doing that too quickly. Please wait a moment and try again."],
  [/unable to validate email|invalid email|email address .* is invalid/i, "That email address doesn't look right."],
  [/signups not allowed|signup is disabled/i, 'New sign-ups are currently turned off for this app.'],
  [/jwt expired|invalid jwt|refresh token/i, 'Your session expired. Please sign in again.'],
  [/failed to fetch|networkerror|network request failed|load failed|fetch failed/i, "Can't reach the server. Check your internet connection and try again."],
  [/payload too large|exceeded the maximum allowed size|maximum allowed size/i, 'That file is too large.'],
  [/mime type .* is not supported|invalid mime/i, "That type of file can't be sent."],
  [/could not find the function|schema cache/i, 'The database is not set up yet. Run the setup SQL file in Supabase (see README).'],
  [/row-level security|violates row-level|permission denied|42501/i, "You don't have permission to do that."],
];

export function friendlyError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return matchRules(err) ?? err;
  const e = err as MaybeError;
  const text = [e.message, e.details, e.hint, e.code].filter(Boolean).join(' ');
  const matched = matchRules(text);
  if (matched) return matched;
  // Messages raised by our own database functions are already written for people.
  if (e.message && (e.code === '22023' || e.code === 'P0002' || e.code === 'P0001')) return e.message;
  if (e.message && e.message.length < 140 && !/[{}_]|sql|postgres|constraint/i.test(e.message)) return e.message;
  return fallback;
}

function matchRules(text: string) {
  for (const [re, msg] of RULES) if (re.test(text)) return msg;
  return null;
}

/** Throw if a Supabase response has an error; otherwise return its data. */
export function unwrap<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data;
}

export function isSetupError(err: unknown) {
  const e = err as MaybeError;
  return /could not find the function|schema cache|relation .* does not exist/i.test(`${e?.message ?? ''} ${e?.details ?? ''}`);
}
