import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AtSign, CheckCheck, KeyRound, Lock, Mail, MailCheck, ShieldCheck, User, Users, Zap } from 'lucide-react';
import { Logo } from '../ui/Logo';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { Alert } from '../ui/Misc';
import { navigate } from '../../lib/router';
import { APP_TAGLINE } from '../../lib/brand';
import { friendlyError } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import {
  normalizeUsername,
  passwordStrength,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../../lib/validation';
import { sendPasswordReset, setNewPassword, signIn, signUp, useAuth } from '../../store/auth';
import { useDebounced } from '../../hooks';

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-hero" aria-hidden="true">
        <Logo size={40} />
        <div>
          <h2>{APP_TAGLINE}</h2>
          <p>Private one-to-one chats and lively groups — with messages that arrive the instant they're sent.</p>
          <div className="auth-bubbles">
            <div className="auth-bubble in">Are we still on for Saturday? 🌤️</div>
            <div className="auth-bubble out">Absolutely! I'll bring snacks 🍕</div>
            <div className="auth-bubble in">Perfect — adding Sam to the group</div>
            <div className="auth-bubble out">The more the merrier 🎉</div>
          </div>
        </div>
        <div className="auth-features">
          <span>
            <Zap size={16} /> Real-time
          </span>
          <span>
            <ShieldCheck size={16} /> Private by design
          </span>
          <span>
            <Users size={16} /> Group chats
          </span>
          <span>
            <CheckCheck size={16} /> Read receipts
          </span>
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <Logo size={40} />
          {children}
        </div>
      </main>
    </div>
  );
}

function Link({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a
      href={to}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

// ---------------------------------------------------------------------------

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState(false);

  const emailErr = touched ? validateEmail(email) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (validateEmail(email) || !password) {
      setError(!password && !validateEmail(email) ? 'Please enter your password.' : null);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await signIn(email, password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(friendlyError(err));
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h1>Welcome back</h1>
      <p className="auth-sub">Sign in to pick up your conversations where you left off.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          prefix={<Mail size={18} />}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailErr}
          autoFocus
        />
        <TextField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Your password"
          prefix={<Lock size={18} />}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className="row-between">
          <span />
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
        <Button type="submit" block loading={loading}>
          Sign in
        </Button>
      </form>
      <p className="auth-alt">
        New here? <Link to="/signup">Create an account</Link>
      </p>
    </AuthLayout>
  );
}

// ---------------------------------------------------------------------------

type Availability = 'idle' | 'checking' | 'available' | 'taken' | 'error';

export function SignupPage() {
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [availability, setAvailability] = useState<Availability>('idle');
  const usernameEdited = useRef(false);

  // Suggest a username from the display name until the user types their own.
  useEffect(() => {
    if (usernameEdited.current) return;
    const suggestion = displayName
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9 _]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 24);
    setUsername(suggestion);
  }, [displayName]);

  const uname = normalizeUsername(username);
  const debounced = useDebounced(uname, 350);
  useEffect(() => {
    if (validateUsername(debounced)) {
      setAvailability('idle');
      return;
    }
    let cancelled = false;
    setAvailability('checking');
    supabase.rpc('username_available', { p_username: debounced }).then(({ data, error: err }) => {
      if (cancelled) return;
      setAvailability(err ? 'error' : data ? 'available' : 'taken');
    });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const errs = {
    displayName: validateDisplayName(displayName),
    username: validateUsername(uname) ?? (availability === 'taken' && debounced === uname ? 'That username is already taken.' : null),
    email: validateEmail(email),
    password: validatePassword(password),
  };
  const show = (k: keyof typeof errs) => (touched[k] ? errs[k] : null);
  const strength = passwordStrength(password);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ displayName: true, username: true, email: true, password: true });
    if (Object.values(errs).some(Boolean)) return;
    setError(null);
    setLoading(true);
    try {
      const res = await signUp({ email, password, username: uname, displayName });
      if (res.needsConfirmation) {
        setDone(email.trim());
        setLoading(false);
      } else {
        navigate('/', { replace: true });
      }
    } catch (err) {
      setError(friendlyError(err));
      setLoading(false);
    }
  };

  if (done) {
    return (
      <AuthLayout>
        <div className="check-email">
          <div className="empty-art">
            <MailCheck size={40} />
          </div>
          <h1>Check your inbox</h1>
          <p className="auth-sub">
            We sent a confirmation link to <strong>{done}</strong>. Open it to activate your account, then sign in.
          </p>
          <Button block variant="secondary" onClick={() => navigate('/login')}>
            Go to sign in
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1>Create your account</h1>
      <p className="auth-sub">It takes less than a minute. Your username is how friends find you.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <TextField
          label="Display name"
          name="name"
          autoComplete="name"
          placeholder="e.g. Alex Morgan"
          prefix={<User size={18} />}
          value={displayName}
          maxLength={50}
          onChange={(e) => setDisplayName(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, displayName: true }))}
          error={show('displayName')}
          autoFocus
        />
        <TextField
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="alex_morgan"
          prefix={<AtSign size={18} />}
          value={username}
          maxLength={25}
          onChange={(e) => {
            usernameEdited.current = true;
            setUsername(e.target.value.toLowerCase().replace(/\s/g, '_'));
          }}
          onBlur={() => setTouched((t) => ({ ...t, username: true }))}
          error={show('username') ?? (availability === 'taken' && debounced === uname ? 'That username is already taken.' : null)}
          success={!errs.username && availability === 'available' && debounced === uname ? 'Username available' : null}
          hint={availability === 'checking' ? 'Checking availability…' : 'Lowercase letters, numbers and underscores.'}
        />
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          prefix={<Mail size={18} />}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
          error={show('email')}
        />
        <div className="field">
          <TextField
            label="Password"
            type="password"
            name="new-password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            prefix={<Lock size={18} />}
            value={password}
            maxLength={72}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            error={show('password')}
            hint={password ? `Strength: ${strength.label}` : 'Use 8+ characters with letters and numbers.'}
          />
          {password && (
            <div className="strength" data-score={strength.score} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
        </div>
        <Button type="submit" block loading={loading}>
          Create account
        </Button>
      </form>
      <p className="auth-alt">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}

// ---------------------------------------------------------------------------

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (validateEmail(email)) return;
    setLoading(true);
    setError(null);
    try {
      await sendPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h1>Reset your password</h1>
      <p className="auth-sub">Enter the email you signed up with and we'll send you a link to choose a new password.</p>
      {sent ? (
        <div className="auth-form">
          <Alert kind="success">
            If an account exists for <strong>{email.trim()}</strong>, a reset link is on its way. It can take a minute to arrive — check
            your spam folder too.
          </Alert>
          <Button variant="secondary" block onClick={() => navigate('/login')}>
            Back to sign in
          </Button>
        </div>
      ) : (
        <form className="auth-form" onSubmit={submit} noValidate>
          {error && <Alert>{error}</Alert>}
          <TextField
            label="Email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            prefix={<Mail size={18} />}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={touched ? validateEmail(email) : null}
            autoFocus
          />
          <Button type="submit" block loading={loading}>
            Send reset link
          </Button>
        </form>
      )}
      <p className="auth-alt">
        Remembered it? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}

// ---------------------------------------------------------------------------

export function ResetPasswordPage() {
  const status = useAuth((s) => s.status);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const pwErr = validatePassword(password);
  const matchErr = confirm && confirm !== password ? "The passwords don't match." : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (pwErr || matchErr || !confirm) return;
    setLoading(true);
    setError(null);
    try {
      await setNewPassword(password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(friendlyError(err));
      setLoading(false);
    }
  };

  if (status !== 'signed-in') {
    return (
      <AuthLayout>
        <h1>Link expired</h1>
        <p className="auth-sub">This password reset link is invalid or has expired. Please request a new one.</p>
        <Button block onClick={() => navigate('/forgot-password')}>
          Request a new link
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1>Choose a new password</h1>
      <p className="auth-sub">Pick something strong that you don't use anywhere else.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          prefix={<KeyRound size={18} />}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={touched ? pwErr : null}
          autoFocus
        />
        <TextField
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          prefix={<KeyRound size={18} />}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={touched ? matchErr ?? (!confirm ? 'Please type the password again.' : null) : null}
        />
        <Button type="submit" block loading={loading}>
          Save new password
        </Button>
      </form>
    </AuthLayout>
  );
}
