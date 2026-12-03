import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check } from 'lucide-react';
import type { Profile } from '../../lib/types';
import { friendlyError } from '../../lib/errors';
import { validateGroupName } from '../../lib/validation';
import { useObjectUrl } from '../../hooks';
import { openSidePanel } from '../../store/ui';
import { createGroup } from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { Button, IconButton } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { Alert } from '../ui/Misc';
import { UserPicker } from './UserPicker';

export function NewGroupPanel() {
  const [step, setStep] = useState<'members' | 'details'>('members');
  const [selected, setSelected] = useState<Profile[]>([]);
  const [name, setName] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = useObjectUrl(photo);

  const toggle = (p: Profile) =>
    setSelected((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : [...cur, p]));

  const nameErr = validateGroupName(name);

  const create = async () => {
    setTouched(true);
    if (nameErr) return;
    setSaving(true);
    setError(null);
    try {
      await createGroup(name.trim(), selected.map((p) => p.id), photo);
      openSidePanel(null);
    } catch (e) {
      setError(friendlyError(e));
      setSaving(false);
    }
  };

  return (
    <div className="side-panel" role="dialog" aria-label="New group">
      <div className="panel-header">
        <IconButton label="Back" onClick={() => (step === 'details' ? setStep('members') : openSidePanel(null))}>
          <ArrowLeft size={22} />
        </IconButton>
        <h2>{step === 'members' ? 'Add group members' : 'New group'}</h2>
      </div>

      {step === 'members' ? (
        <>
          <div className="panel-body">
            <UserPicker selected={selected} onToggle={toggle} autoFocus />
          </div>
          <div className="panel-footer">
            <Button block disabled={selected.length === 0} onClick={() => setStep('details')} icon={<ArrowRight size={18} />}>
              {selected.length === 0 ? 'Select at least one person' : `Next · ${selected.length} selected`}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="panel-body">
            <div className="avatar-editor">
              <button
                type="button"
                className="avatar-edit-btn"
                onClick={() => fileRef.current?.click()}
                aria-label={photo ? 'Change group picture' : 'Add group picture'}
              >
                <Avatar src={preview} name={name || null} seed={name || 'new-group'} size={112} group />
                <span className="overlay">
                  <Camera size={22} />
                  {photo ? 'Change' : 'Add photo'}
                </span>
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
                  if (f) setPhoto(f);
                  e.target.value = '';
                }}
              />
              {photo && (
                <button type="button" className="link-btn" onClick={() => setPhoto(null)}>
                  Remove photo
                </button>
              )}
            </div>
            <div className="panel-section stack">
              {error && <Alert>{error}</Alert>}
              <TextField
                label="Group name"
                placeholder="e.g. Weekend plans"
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                error={touched ? nameErr : null}
                counter={{ value: name.trim().length, max: 60 }}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void create();
                }}
              />
              <div>
                <div className="field-label" style={{ marginBottom: 8 }}>
                  Members · {selected.length + 1}
                </div>
                <div className="selected-chips" style={{ padding: 0 }}>
                  <span className="selected-chip" style={{ paddingRight: 12 }}>
                    You (admin)
                  </span>
                  {selected.map((p) => (
                    <span className="selected-chip" key={p.id} style={{ paddingRight: 12 }}>
                      <Avatar path={p.avatar_path} name={p.display_name} seed={p.id} size={26} />
                      {p.display_name.split(' ')[0]}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="panel-footer">
            <Button block loading={saving} onClick={() => void create()} icon={<Check size={18} />}>
              Create group
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
