import { useRef, useState } from 'react';
import {
  Camera,
  Crown,
  Eraser,
  EllipsisVertical,
  LogOut,
  MessageCircle,
  Pencil,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import type { Profile } from '../../lib/types';
import { friendlyError } from '../../lib/errors';
import { formatFull, formatLastSeen, pluralize } from '../../lib/format';
import { validateGroupName } from '../../lib/validation';
import { useTick } from '../../hooks';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { confirmDialog, toastError, toastSuccess, useUI } from '../../store/ui';
import {
  addGroupMembers,
  clearChat,
  deleteChat,
  leaveGroup,
  removeGroupMember,
  renameGroup,
  setGroupAvatar,
  setMemberRole,
  startDirectChat,
} from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { Button, IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { Modal } from '../ui/Modal';
import { Skeleton } from '../ui/Misc';
import { UserPicker } from './UserPicker';

export function InfoPanel({ id }: { id: string }) {
  const conv = useChat((s) => s.conversations[id]);
  const close = () => useUI.setState({ infoOpen: false });
  if (!conv) return null;
  return (
    <aside className="info-panel" aria-label={conv.is_group ? 'Group info' : 'Contact info'}>
      <div className="panel-header">
        <IconButton label="Close" onClick={close}>
          <X size={22} />
        </IconButton>
        <h2>{conv.is_group ? 'Group info' : 'Contact info'}</h2>
      </div>
      <div className="panel-body">{conv.is_group ? <GroupInfo id={id} /> : <DirectInfo id={id} />}</div>
    </aside>
  );
}

function openSearch() {
  useUI.setState({ searchOpen: true, infoOpen: !window.matchMedia('(max-width: 1279px)').matches && useUI.getState().infoOpen });
}

function DirectInfo({ id }: { id: string }) {
  useTick();
  const conv = useChat((s) => s.conversations[id])!;
  const otherId = conv.other_user?.id;
  const other = useChat((s) => (otherId ? s.profiles[otherId] : undefined)) ?? conv.other_user;
  const online = useChat((s) => (otherId ? !!s.online[otherId] : false));
  const lastSeen = useChat((s) => (otherId ? s.lastSeen[otherId] : undefined));

  const seen = [lastSeen, other?.last_seen_at].filter(Boolean).sort().pop();

  return (
    <>
      <div className="info-hero">
        <Avatar path={other?.avatar_path} name={other?.display_name ?? '?'} seed={otherId ?? id} size={128} online={online} />
        <div className="profile-name">{other?.display_name ?? 'Deleted account'}</div>
        {other && <div className="profile-handle">@{other.username}</div>}
        {other && <div className={`chat-status ${online ? 'online' : ''}`}>{online ? 'online' : formatLastSeen(seen)}</div>}
        <div className="info-actions-row">
          <button type="button" className="info-quick" onClick={openSearch}>
            <Search size={20} /> Search
          </button>
        </div>
      </div>
      {other?.about && (
        <div className="panel-section">
          <h3>About</h3>
          <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{other.about}</div>
        </div>
      )}
      <ChatDangerZone id={id} isGroup={false} />
    </>
  );
}

function GroupInfo({ id }: { id: string }) {
  const conv = useChat((s) => s.conversations[id])!;
  const members = useChat((s) => s.members[id]);
  const membersStatus = useChat((s) => s.membersStatus[id]);
  const profiles = useChat((s) => s.profiles);
  const online = useChat((s) => s.online);
  const myId = useAuth((s) => s.userId)!;
  const me = useAuth((s) => s.profile)!;
  const isAdmin = conv.my_role === 'admin';
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(conv.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const sorted = [...(members ?? [])].sort((a, b) => {
    if (a.user_id === myId) return -1;
    if (b.user_id === myId) return 1;
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
    return (profiles[a.user_id]?.display_name ?? '').localeCompare(profiles[b.user_id]?.display_name ?? '');
  });

  const saveName = async () => {
    const err = validateGroupName(name);
    if (err) {
      toastError(err);
      return;
    }
    setSavingName(true);
    try {
      await renameGroup(id, name);
      setEditingName(false);
    } catch (e) {
      toastError(friendlyError(e));
    } finally {
      setSavingName(false);
    }
  };

  const changePhoto = async (file: File | null) => {
    setPhotoBusy(true);
    try {
      await setGroupAvatar(id, file);
      toastSuccess(file ? 'Group picture updated' : 'Group picture removed');
    } catch (e) {
      toastError(friendlyError(e));
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <>
      <div className="info-hero">
        {isAdmin ? (
          <button
            type="button"
            className={`avatar-edit-btn ${photoBusy ? 'busy' : ''}`}
            onClick={() => fileRef.current?.click()}
            disabled={photoBusy}
            aria-label="Change group picture"
          >
            <Avatar path={conv.avatar_path} name={conv.name} seed={conv.id} size={128} group />
            <span className="overlay">{photoBusy ? <span className="spinner" /> : <Camera size={24} />}</span>
            <span className="avatar-edit-badge">
              <Camera size={16} />
            </span>
          </button>
        ) : (
          <Avatar path={conv.avatar_path} name={conv.name} seed={conv.id} size={128} group />
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void changePhoto(f);
            e.target.value = '';
          }}
        />
        {isAdmin && conv.avatar_path && (
          <button type="button" className="link-btn" style={{ fontSize: 13.5 }} onClick={() => void changePhoto(null)} disabled={photoBusy}>
            Remove picture
          </button>
        )}

        {editingName ? (
          <form
            className="name-edit"
            onSubmit={(e) => {
              e.preventDefault();
              void saveName();
            }}
          >
            <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Group name" />
            <Button type="submit" size="sm" loading={savingName} style={{ minHeight: 48 }}>
              Save
            </Button>
          </form>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <div className="profile-name">{conv.name}</div>
            {isAdmin && (
              <IconButton
                label="Rename group"
                size="sm"
                onClick={() => {
                  setName(conv.name ?? '');
                  setEditingName(true);
                }}
              >
                <Pencil size={16} />
              </IconButton>
            )}
          </div>
        )}
        <div className="profile-handle">Group · {pluralize(conv.member_count, 'member')}</div>
        <div className="chat-status" title={formatFull(conv.created_at)}>
          Created {new Date(conv.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
        </div>
        <div className="info-actions-row">
          <button type="button" className="info-quick" onClick={openSearch}>
            <Search size={20} /> Search
          </button>
          {isAdmin && (
            <button type="button" className="info-quick" onClick={() => setAdding(true)}>
              <UserPlus size={20} /> Add
            </button>
          )}
        </div>
      </div>

      <div className="panel-section" style={{ paddingLeft: 8, paddingRight: 8 }}>
        <h3 style={{ paddingLeft: 12 }}>{pluralize(conv.member_count, 'member')}</h3>
        {isAdmin && (
          <button type="button" className="person" onClick={() => setAdding(true)}>
            <span className="avatar" style={{ width: 44, height: 44, background: 'var(--primary-soft)', color: 'var(--primary-soft-text)' }}>
              <UserPlus size={20} />
            </span>
            <span className="person-body">
              <span className="person-name">Add members</span>
            </span>
          </button>
        )}
        {!members && membersStatus !== 'error'
          ? [0, 1, 2].map((i) => (
              <div className="conv-skeleton" key={i}>
                <Skeleton width={44} height={44} radius="50%" />
                <Skeleton width="50%" height={14} />
              </div>
            ))
          : sorted.map((m) => {
              const p: Profile | undefined = m.user_id === myId ? me : profiles[m.user_id];
              const isMe = m.user_id === myId;
              return (
                <div className="person member-row" key={m.user_id}>
                  <Avatar path={p?.avatar_path} name={p?.display_name ?? '?'} seed={m.user_id} size={44} online={!isMe && !!online[m.user_id]} />
                  <span className="person-body">
                    <span className="person-name">
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{isMe ? 'You' : p?.display_name ?? 'Unknown'}</span>
                      {m.role === 'admin' && (
                        <span className="role-tag">
                          <Crown size={11} style={{ verticalAlign: '-1px' }} /> Admin
                        </span>
                      )}
                    </span>
                    <span className="person-sub" style={{ display: 'block' }}>
                      @{p?.username ?? '…'}
                    </span>
                  </span>
                  {!isMe && (
                    <Menu
                      trigger={({ toggle, open }) => (
                        <IconButton label={`Options for ${p?.display_name ?? 'member'}`} size="sm" onClick={toggle} active={open}>
                          <EllipsisVertical size={18} />
                        </IconButton>
                      )}
                      items={[
                        {
                          label: `Message ${p?.display_name.split(' ')[0] ?? ''}`,
                          icon: <MessageCircle size={18} />,
                          onSelect: () => void startDirectChat(m.user_id).catch((e) => toastError(friendlyError(e))),
                        },
                        {
                          label: m.role === 'admin' ? 'Remove as admin' : 'Make admin',
                          icon: m.role === 'admin' ? <ShieldOff size={18} /> : <ShieldCheck size={18} />,
                          hidden: !isAdmin,
                          onSelect: () =>
                            void setMemberRole(id, m.user_id, m.role === 'admin' ? 'member' : 'admin').catch((e) => toastError(friendlyError(e))),
                        },
                        {
                          label: 'Remove from group',
                          icon: <UserMinus size={18} />,
                          danger: true,
                          hidden: !isAdmin,
                          separatorBefore: true,
                          onSelect: async () => {
                            const ok = await confirmDialog({
                              title: `Remove ${p?.display_name ?? 'this person'}?`,
                              message: `They won't be able to see new messages in “${conv.name}”.`,
                              confirmLabel: 'Remove',
                              danger: true,
                            });
                            if (ok) await removeGroupMember(id, m.user_id).catch((e) => toastError(friendlyError(e)));
                          },
                        },
                      ]}
                    />
                  )}
                </div>
              );
            })}
      </div>

      <ChatDangerZone id={id} isGroup />
      {adding && <AddMembersModal id={id} onClose={() => setAdding(false)} />}
    </>
  );
}

function ChatDangerZone({ id, isGroup }: { id: string; isGroup: boolean }) {
  const conv = useChat((s) => s.conversations[id])!;
  const title = isGroup ? conv.name : conv.other_user?.display_name ?? 'this chat';
  return (
    <div className="panel-section">
      <button
        type="button"
        className="setting-row"
        onClick={async () => {
          const ok = await confirmDialog({
            title: 'Clear this chat?',
            message: 'All messages will be removed from this chat for you only. Other people keep their copy.',
            confirmLabel: 'Clear chat',
            danger: true,
          });
          if (ok) await clearChat(id).catch((e) => toastError(friendlyError(e)));
        }}
      >
        <span className="icon-wrap">
          <Eraser size={18} />
        </span>
        <span className="text">
          <span className="title">Clear messages</span>
        </span>
      </button>
      {isGroup ? (
        <button
          type="button"
          className="setting-row danger"
          onClick={async () => {
            const ok = await confirmDialog({
              title: `Leave “${title}”?`,
              message:
                conv.member_count <= 1
                  ? "You're the last member, so the group will be deleted."
                  : "You'll stop receiving messages from this group. An admin can add you back later.",
              confirmLabel: 'Leave group',
              danger: true,
            });
            if (ok) await leaveGroup(id).catch((e) => toastError(friendlyError(e)));
          }}
        >
          <span className="icon-wrap">
            <LogOut size={18} />
          </span>
          <span className="text">
            <span className="title">Leave group</span>
          </span>
        </button>
      ) : (
        <button
          type="button"
          className="setting-row danger"
          onClick={async () => {
            const ok = await confirmDialog({
              title: `Delete chat with ${title}?`,
              message: "The chat and its messages will be removed from your list. If they message you again, it'll reappear.",
              confirmLabel: 'Delete chat',
              danger: true,
            });
            if (ok) await deleteChat(id).catch((e) => toastError(friendlyError(e)));
          }}
        >
          <span className="icon-wrap">
            <Trash2 size={18} />
          </span>
          <span className="text">
            <span className="title">Delete chat</span>
          </span>
        </button>
      )}
    </div>
  );
}

export function AddMembersModal({ id, onClose }: { id: string; onClose: () => void }) {
  const members = useChat((s) => s.members[id]);
  const myId = useAuth((s) => s.userId)!;
  const [selected, setSelected] = useState<Profile[]>([]);
  const [saving, setSaving] = useState(false);
  const exclude = new Set([myId, ...(members ?? []).map((m) => m.user_id)]);
  const [excludeSet] = useState(exclude);

  const submit = async () => {
    setSaving(true);
    try {
      const n = await addGroupMembers(
        id,
        selected.map((p) => p.id),
      );
      toastSuccess(n === 1 ? 'Added 1 person' : `Added ${n} people`);
      onClose();
    } catch (e) {
      toastError(friendlyError(e));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Add members"
      onClose={onClose}
      busy={saving}
      flush
      wide
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={selected.length === 0} loading={saving} icon={<UserPlus size={18} />}>
            Add{selected.length ? ` ${selected.length}` : ''}
          </Button>
        </>
      }
    >
      <div style={{ minHeight: 320, overflowY: 'auto' }}>
        <UserPicker
          selected={selected}
          exclude={excludeSet}
          autoFocus
          onToggle={(p) => setSelected((cur) => (cur.some((x) => x.id === p.id) ? cur.filter((x) => x.id !== p.id) : [...cur, p]))}
        />
      </div>
    </Modal>
  );
}
