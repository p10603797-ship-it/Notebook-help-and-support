export const USERNAME_RE = /^[a-z0-9_]{3,24}$/;

export function normalizeUsername(v: string) {
  return v.trim().replace(/^@/, '').toLowerCase();
}

export function validateUsername(v: string): string | null {
  const u = normalizeUsername(v);
  if (u.length < 3) return 'Usernames need at least 3 characters.';
  if (u.length > 24) return 'Usernames can be at most 24 characters.';
  if (!USERNAME_RE.test(u)) return 'Use only lowercase letters, numbers and underscores.';
  return null;
}

export function validateDisplayName(v: string): string | null {
  const t = v.trim();
  if (!t) return 'Please enter your name.';
  if (t.length > 50) return 'Names can be at most 50 characters.';
  return null;
}

export function validateEmail(v: string): string | null {
  const t = v.trim();
  if (!t) return 'Please enter your email address.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) return "That email address doesn't look right.";
  return null;
}

export function validatePassword(v: string): string | null {
  if (v.length < 8) return 'Use at least 8 characters.';
  if (v.length > 72) return 'Passwords can be at most 72 characters.';
  if (!/[a-zA-Z]/.test(v) || !/[0-9]/.test(v)) return 'Use a mix of letters and numbers.';
  return null;
}

/** 0–4 password strength score for the meter on the sign-up form. */
export function passwordStrength(v: string) {
  let score = 0;
  if (v.length >= 8) score++;
  if (v.length >= 12) score++;
  if (/[a-z]/.test(v) && /[A-Z]/.test(v)) score++;
  if (/[0-9]/.test(v) && /[^a-zA-Z0-9]/.test(v)) score++;
  if (v.length < 8) score = Math.min(score, 1);
  const labels = ['Too short', 'Weak', 'Okay', 'Strong', 'Very strong'];
  return { score, label: labels[score] };
}

export function validateGroupName(v: string): string | null {
  const t = v.trim();
  if (!t) return 'Give your group a name.';
  if (t.length > 60) return 'Group names can be at most 60 characters.';
  return null;
}
