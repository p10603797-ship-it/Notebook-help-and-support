import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AtSign, Camera, Eye, LogIn, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { APP_NAME } from '../lib/brand';
import { friendlyError } from '../lib/errors';
import { normalizeUsername, validateDisplayName, validateUsername } from '../lib/validation';
import { useDebounced } from '../hooks';
import { resetChat, useChat } from '../store/chat';
import { AppShell } from '../components/AppShell';
import { AuthLayout } from '../components/auth/AuthLayout';
import { LogoMark } from '../components/ui/Logo';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/TextField';
import { Alert } from '../components/ui/Misc';
import { ConfirmLayer, LightboxLayer, Toasts } from '../components/ui/GlobalLayers';
import { createProfile, initAuth, isUsernameAvailable, start, useAuth } from './auth';
import { startRealtime, stopRealtime } from './realtime';

export function HostedApp() {
  const phase = useAuth((s) => s.phase);
  useEffect(() => {
    initAuth();
  }, []);

  let screen;
  switch (phase) {
    case 'loading':
      screen = <Splash />;
      break;
    case 'no-claude':
      screen = (
        <Notice title={`Open ${APP_NAME} inside Claude`} icon={<LogIn size={22} />}>
          <p>
            This copy of {APP_NAME} runs inside Claude, which provides its sign-in and its database. Open the link you were given
            (it starts with <code>claude.ai</code>) while signed in to Claude.
          </p>
        </Notice>
      );
      break;
    case 'no-identity':
      screen = (
        <Notice title="Sign in to Claude to chat" icon={<LogIn size={22} />}>
          <p>{APP_NAME} uses your Claude account instead of a separate password. Sign in to Claude, then open this page again.</p>
          <Button icon={<RefreshCw size={18} />} onClick={() => void start()}>
            Try again
          </Button>
        </Notice>
      );
      break;
    case 'read-only':
      screen = (
        <Notice title="You can't send messages yet" icon={<Eye size={22} />}>
          <p>
            You've opened {APP_NAME} with view-only access. Ask the person who shared it with you to invite you as an <strong>Editor</strong>{' '}
            (using your email address in Claude's Share menu). Then reload this page.
          </p>
          <Button icon={<RefreshCw size={18} />} onClick={() => void start()}>
            Check again
          </Button>
        </Notice>
      );
      break;
    case 'error':
      screen = <LoadError />;
      break;
    case 'onboarding':
      screen = <Onboarding />;
      break;
    default:
      screen = <Messenger />;
  }

  return (
    <>
      {screen}
      <Toasts />
      <ConfirmLayer />
      <LightboxLayer />
    </>
  );
}

function Messenger() {
  const userId = useAuth((s) => s.userId)!;
  const profile = useAuth((s) => s.profile);
  const unread = useChat((s) => Object.values(s.conversations).reduce((n, c) => n + (c.hidden ? 0 : c.unread_count), 0));

  useEffect(() => {
    resetChat();
    void startRealtime(userId);
    return () => stopRealtime();
  }, [userId]);

  useEffect(() => {
    document.title = unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${APP_NAME}` : APP_NAME;
  }, [unread]);

  if (!profile) return <Splash />;
  return <AppShell />;
}

function Splash() {
  return (
    <div className="splash" aria-busy="true">
      <div className="splash-inner">
        <span className="splash-logo">
          <LogoMark size={72} />
        </span>
        <span className="spinner" role="status" aria-label="Loading" />
      </div>
    </div>
  );
}

function Notice({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="center-page">
      <div className="center-card">
        <LogoMark size={52} />
        <h1>
          <span style={{ verticalAlign: '-3px', marginRight: 8, display: 'inline-flex' }}>{icon}</span>
          {title}
        </h1>
        {children}
      </div>
    </div>
  );
}

function LoadError() {
  const error = useAuth((s) => s.profileError);
  return (
    <Notice title="Parley couldn't start" icon={<RefreshCw size={22} />}>
      <p>{error ?? 'Something went wrong while loading.'}</p>
      <Button icon={<RefreshCw size={18} />} onClick={() => void start()}>
        Try again
      </Button>
    </Notice>
  );
}

type Availability = 'idle' | 'checking' | 'available' | 'taken' | 'error';

function suggestUsername(name: string) {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9 _]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 24);
}

/** First visit: pick how you appear to others. */
function Onboarding() {
  const suggested = useAuth((s) => s.suggestedName);
  const [displayName, setDisplayName] = useState(suggested);
  const [username, setUsername] = useState(() => suggestUsername(suggested));
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [availability, setAvailability] = useState<Availability>('idle');
  const usernameEdited = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!usernameEdited.current) setUsername(suggestUsername(displayName));
  }, [displayName]);

  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);

  const uname = normalizeUsername(username);
  const debounced = useDebounced(uname, 350);
  useEffect(() => {
    if (validateUsername(debounced)) {
      setAvailability('idle');
      return;
    }
    let cancelled = false;
    setAvailability('checking');
    isUsernameAvailable(debounced).then(
      (ok) => !cancelled && setAvailability(ok ? 'available' : 'taken'),
      () => !cancelled && setAvailability('error'),
    );
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const errs = {
    displayName: validateDisplayName(displayName),
    username: validateUsername(uname) ?? (availability === 'taken' && debounced === uname ? 'That username is already taken.' : null),
  };
  const show = (k: keyof typeof errs) => (touched[k] ? errs[k] : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ displayName: true, username: true });
    if (Object.values(errs).some(Boolean)) return;
    setError(null);
    setLoading(true);
    try {
      await createProfile({ displayName, username: uname, avatar: photo });
    } catch (err) {
      setError(friendlyError(err));
      setLoading(false);
    }
  };

  return (
    <AuthLayout>
      <h1>Welcome to {APP_NAME}</h1>
      <p className="auth-sub">You're signed in with Claude, so there's no password to make. Choose how friends will see you.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <button
            type="button"
            className="avatar-edit-btn"
            style={{ width: 72, height: 72, flex: 'none' }}
            onClick={() => fileRef.current?.click()}
            aria-label={photo ? 'Change profile picture' : 'Add a profile picture'}
          >
            {photoUrl ? (
              <img src={photoUrl} alt="" style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover' }} />
            ) : (
              <span
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--surface-2)',
                  color: 'var(--text-2)',
                }}
              >
                <Camera size={26} />
              </span>
            )}
          </button>
          <span style={{ color: 'var(--text-2)', fontSize: 14 }}>Profile picture (optional)</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setPhoto(f);
                setPhotoUrl(URL.createObjectURL(f));
              }
              e.target.value = '';
            }}
          />
        </div>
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
        />
        <TextField
          label="Username"
          name="username"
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
          hint={
            availability === 'available' && debounced === uname
              ? '✓ Available — friends use this to find you.'
              : availability === 'checking'
                ? 'Checking…'
                : 'Lowercase letters, numbers and underscores. Friends use this to find you.'
          }
        />
        <Button type="submit" block loading={loading}>
          Start chatting
        </Button>
        <p style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: 0, fontSize: 13, color: 'var(--text-2)' }}>
          <ShieldCheck size={16} style={{ flex: 'none', marginTop: 2 }} />
          <span>Your messages are encrypted on your device, so only the people in each chat can read them.</span>
        </p>
      </form>
    </AuthLayout>
  );
}
