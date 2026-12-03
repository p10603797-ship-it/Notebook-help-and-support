import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  AtSign,
  Bell,
  Camera,
  CornerDownLeft,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Sun,
  ShieldCheck,
  Trash2,
  User,
  Volume2,
} from 'lucide-react';
import { friendlyError } from '../../lib/errors';
import { getThemePref, prefs, setThemePref, type ThemePref } from '../../lib/prefs';
import { notificationPermission, requestNotificationPermission } from '../../lib/notify';
import { normalizeUsername, validateDisplayName, validatePassword, validateUsername } from '../../lib/validation';
import { HOSTED } from '../../lib/platform';
import { useDebounced } from '../../hooks';
import {
  changePassword,
  deleteMyAccount,
  isUsernameAvailable,
  removeMyAvatar,
  signOut,
  updateProfile,
  uploadMyAvatar,
  useAuth,
} from '../../store/auth';
import { confirmDialog, openSidePanel, toastError, toastSuccess } from '../../store/ui';
import { Avatar } from '../ui/Avatar';
import { Button, IconButton } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { Alert, Switch } from '../ui/Misc';
import { Modal } from '../ui/Modal';

export function SettingsPanel() {
  const profile = useAuth((s) => s.profile)!;
  const email = useAuth((s) => s.email);
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [username, setUsername] = useState(profile.username);
  const [about, setAbout] = useState(profile.about);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemePref>(getThemePref());
  const [notifOn, setNotifOn] = useState(prefs.notifications() && notificationPermission() === 'granted');
  const [soundOn, setSoundOn] = useState(prefs.sounds());
  const [enterSend, setEnterSend] = useState(prefs.enterToSend());
  const [showPassword, setShowPassword] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const uname = normalizeUsername(username);
  const debounced = useDebounced(uname, 350);
  const [taken, setTaken] = useState(false);
  useEffect(() => {
    if (debounced === profile.username || validateUsername(debounced)) {
      setTaken(false);
      return;
    }
    let cancelled = false;
    isUsernameAvailable(debounced).then(
      (free) => {
        if (!cancelled) setTaken(!free);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [debounced, profile.username]);

  const nameErr = validateDisplayName(displayName);
  const userErr = validateUsername(uname) ?? (taken && debounced === uname ? 'That username is already taken.' : null);
  const aboutErr = about.length > 160 ? 'At most 160 characters.' : null;
  const dirty = displayName.trim() !== profile.display_name || uname !== profile.username || about.trim() !== profile.about;

  const save = async () => {
    if (nameErr || userErr || aboutErr) return;
    setSaving(true);
    setError(null);
    try {
      await updateProfile({ display_name: displayName.trim(), username: uname, about: about.trim() });
      toastSuccess('Profile saved');
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setSaving(false);
    }
  };

  const pickAvatar = async (file: File) => {
    setAvatarBusy(true);
    try {
      await uploadMyAvatar(file);
      toastSuccess('Profile picture updated');
    } catch (e) {
      toastError(friendlyError(e));
    } finally {
      setAvatarBusy(false);
    }
  };

  const toggleNotifications = async (on: boolean) => {
    if (on) {
      const perm = await requestNotificationPermission();
      if (perm === 'unsupported') {
        toastError("This browser doesn't support notifications.");
        return;
      }
      if (perm !== 'granted') {
        toastError('Notifications are blocked. Allow them in your browser’s site settings, then try again.');
        return;
      }
    }
    prefs.setNotifications(on);
    setNotifOn(on);
  };

  return (
    <div className="side-panel" role="dialog" aria-label="Settings">
      <div className="panel-header">
        <IconButton label="Back" onClick={() => openSidePanel(null)}>
          <ArrowLeft size={22} />
        </IconButton>
        <h2>Profile & settings</h2>
      </div>
      <div className="panel-body">
        <div className="avatar-editor">
          <button
            type="button"
            className={`avatar-edit-btn ${avatarBusy ? 'busy' : ''}`}
            onClick={() => fileRef.current?.click()}
            disabled={avatarBusy}
            aria-label="Change profile picture"
          >
            <Avatar path={profile.avatar_path} name={profile.display_name} seed={profile.id} size={120} />
            <span className="overlay">{avatarBusy ? <span className="spinner" /> : <Camera size={24} />}</span>
            <span className="avatar-edit-badge">
              <Camera size={16} />
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void pickAvatar(f);
              e.target.value = '';
            }}
          />
          {profile.avatar_path && (
            <button
              type="button"
              className="link-btn"
              disabled={avatarBusy}
              onClick={async () => {
                setAvatarBusy(true);
                try {
                  await removeMyAvatar();
                } catch (e) {
                  toastError(friendlyError(e));
                } finally {
                  setAvatarBusy(false);
                }
              }}
            >
              Remove picture
            </button>
          )}
        </div>

        <div className="panel-section stack">
          <h3>Profile</h3>
          {error && <Alert>{error}</Alert>}
          <TextField
            label="Display name"
            prefix={<User size={18} />}
            value={displayName}
            maxLength={50}
            onChange={(e) => setDisplayName(e.target.value)}
            error={nameErr}
          />
          <TextField
            label="Username"
            prefix={<AtSign size={18} />}
            value={username}
            maxLength={25}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, '_'))}
            error={userErr}
            hint="Friends use this to find you."
          />
          <div className={`field ${aboutErr ? 'has-error' : ''}`}>
            <label className="field-label" htmlFor="about">
              About
            </label>
            <textarea
              id="about"
              className="textarea"
              rows={2}
              maxLength={160}
              placeholder="A few words about you"
              value={about}
              onChange={(e) => setAbout(e.target.value)}
            />
            <div className="field-hint">
              <span className="counter">{about.length}/160</span>
            </div>
          </div>
          <Button onClick={() => void save()} loading={saving} disabled={!dirty || !!nameErr || !!userErr || !!aboutErr}>
            Save changes
          </Button>
        </div>

        <div className="panel-section">
          <h3>Appearance</h3>
          <div className="segmented" role="group" aria-label="Theme">
            {(
              [
                ['light', 'Light', <Sun size={16} key="l" />],
                ['dark', 'Dark', <Moon size={16} key="d" />],
                ['system', 'Auto', <Monitor size={16} key="s" />],
              ] as const
            ).map(([value, label, icon]) => (
              <button
                key={value}
                type="button"
                aria-pressed={theme === value}
                onClick={() => {
                  setTheme(value);
                  setThemePref(value);
                }}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="panel-section">
          <h3>{HOSTED ? 'Chat' : 'Notifications & chat'}</h3>
          {!HOSTED && <div className="setting-row">
            <span className="icon-wrap">
              <Bell size={18} />
            </span>
            <span className="text">
              <span className="title" style={{ display: 'block' }}>
                Desktop notifications
              </span>
              <span className="sub">Alerts when a message arrives while the app is in the background</span>
            </span>
            <Switch checked={notifOn} onChange={(v) => void toggleNotifications(v)} label="Desktop notifications" />
          </div>}
          <div className="setting-row">
            <span className="icon-wrap">
              <Volume2 size={18} />
            </span>
            <span className="text">
              <span className="title" style={{ display: 'block' }}>
                Message sounds
              </span>
              <span className="sub">A soft chime for new messages</span>
            </span>
            <Switch
              checked={soundOn}
              onChange={(v) => {
                prefs.setSounds(v);
                setSoundOn(v);
              }}
              label="Message sounds"
            />
          </div>
          <div className="setting-row">
            <span className="icon-wrap">
              <CornerDownLeft size={18} />
            </span>
            <span className="text">
              <span className="title" style={{ display: 'block' }}>
                Enter to send
              </span>
              <span className="sub">Shift + Enter adds a new line</span>
            </span>
            <Switch
              checked={enterSend}
              onChange={(v) => {
                prefs.setEnterToSend(v);
                setEnterSend(v);
              }}
              label="Enter to send"
            />
          </div>
        </div>

        <div className="panel-section">
          <h3>Account</h3>
          {HOSTED ? (
            <div className="setting-row">
              <span className="icon-wrap">
                <ShieldCheck size={18} />
              </span>
              <span className="text">
                <span className="title" style={{ display: 'block' }}>
                  Signed in with your Claude account
                </span>
                <span className="sub">No password needed. Your messages are encrypted so only the people in each chat can read them.</span>
              </span>
            </div>
          ) : (<>
          <div className="setting-row">
            <span className="icon-wrap">
              <Mail size={18} />
            </span>
            <span className="text">
              <span className="title" style={{ display: 'block' }}>
                Email
              </span>
              <span className="sub">{email} · only visible to you</span>
            </span>
          </div>
          <button type="button" className="setting-row" onClick={() => setShowPassword(true)}>
            <span className="icon-wrap">
              <KeyRound size={18} />
            </span>
            <span className="text">
              <span className="title">Change password</span>
            </span>
          </button>
          <button
            type="button"
            className="setting-row"
            onClick={async () => {
              if (await confirmDialog({ title: 'Sign out?', message: 'You can sign back in at any time.', confirmLabel: 'Sign out' })) {
                await signOut();
              }
            }}
          >
            <span className="icon-wrap">
              <LogOut size={18} />
            </span>
            <span className="text">
              <span className="title">Sign out</span>
            </span>
          </button>
          </>)}
          <button type="button" className="setting-row danger" onClick={() => setShowDelete(true)}>
            <span className="icon-wrap">
              <Trash2 size={18} />
            </span>
            <span className="text">
              <span className="title">{HOSTED ? 'Delete my Parley profile' : 'Delete account'}</span>
            </span>
          </button>
        </div>
      </div>
      {showPassword && <PasswordModal onClose={() => setShowPassword(false)} />}
      {showDelete && <DeleteAccountModal onClose={() => setShowDelete(false)} />}
    </div>
  );
}

function PasswordModal({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nextErr = validatePassword(next);

  const submit = async () => {
    setTouched(true);
    if (!current || nextErr) return;
    setSaving(true);
    setError(null);
    try {
      await changePassword(current, next);
      toastSuccess('Password changed');
      onClose();
    } catch (e) {
      setError(friendlyError(e));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Change password"
      onClose={onClose}
      busy={saving}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={saving}>
            Update password
          </Button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && <Alert>{error}</Alert>}
        <TextField
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={touched && !current ? 'Enter your current password.' : null}
        />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={touched ? nextErr : null}
          hint="At least 8 characters with letters and numbers."
        />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function DeleteAccountModal({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title={HOSTED ? 'Delete your Parley profile?' : 'Delete your account?'}
      onClose={onClose}
      busy={busy}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={text !== 'DELETE'}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await deleteMyAccount();
              } catch (e) {
                setError(friendlyError(e));
                setBusy(false);
              }
            }}
          >
            Delete forever
          </Button>
        </>
      }
    >
      <div className="stack">
        {error && <Alert>{error}</Alert>}
        <p style={{ margin: 0 }}>
          This permanently deletes your {HOSTED ? 'Parley ' : ''}profile and removes you from every group. Messages you've already sent stay visible to the people you
          sent them to, marked as from a deleted account. This can't be undone.
        </p>
        <TextField label='Type "DELETE" to confirm' value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
      </div>
    </Modal>
  );
}
