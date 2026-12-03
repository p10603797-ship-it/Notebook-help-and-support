import { memo, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Download,
  EllipsisVertical,
  FileText,
  ImageOff,
  Pencil,
  Reply,
  Trash2,
} from 'lucide-react';
import type { Message } from '../../lib/types';
import { formatBytes, formatFull, formatTime } from '../../lib/format';
import { nameColor } from '../../lib/colors';
import { isJumboEmoji } from '../../lib/emoji';
import { isAudioType, isImageType, isVideoType } from '../../lib/images';
import { attachmentLabel } from '../../lib/messageText';
import { renderRichText } from '../../lib/richText';
import { attachmentUrl } from '../../lib/storage';
import { friendlyError } from '../../lib/errors';
import { useCanHover } from '../../hooks';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { confirmDialog, toastError, toastSuccess, useUI } from '../../store/ui';
import { deleteMessage, discardFailedMessage, jumpToMessage, retryMessage } from '../../services/chatActions';
import { Avatar } from '../ui/Avatar';
import { IconButton, Spinner } from '../ui/Button';
import { Menu, type MenuItem } from '../ui/Menu';

interface Props {
  m: Message;
  mine: boolean;
  isGroup: boolean;
  first: boolean;
  last: boolean;
  read: boolean;
  highlighted: boolean;
  animate: boolean;
}

// ---------------------------------------------------------------------------
//  Actions shared by the hover menu (desktop) and the long-press sheet (touch)
// ---------------------------------------------------------------------------

function startReply(m: Message) {
  useChat.setState((s) => ({
    replyTo: { ...s.replyTo, [m.conversation_id]: m },
    editing: { ...s.editing, [m.conversation_id]: undefined },
  }));
  focusComposer();
}

function startEdit(m: Message) {
  useChat.setState((s) => ({
    editing: { ...s.editing, [m.conversation_id]: m },
    replyTo: { ...s.replyTo, [m.conversation_id]: undefined },
  }));
  focusComposer();
}

function focusComposer() {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus());
}

async function copyText(m: Message) {
  try {
    await navigator.clipboard.writeText(m.body);
    toastSuccess('Copied to clipboard');
  } catch {
    toastError("Couldn't copy. Select the text and copy it manually.");
  }
}

async function confirmDelete(m: Message) {
  const ok = await confirmDialog({
    title: 'Delete message?',
    message: 'This message will be deleted for everyone in the chat.',
    confirmLabel: 'Delete for everyone',
    danger: true,
  });
  if (ok) await deleteMessage(m);
}

function actionsFor(m: Message, mine: boolean): MenuItem[] {
  const canEdit = mine && !m._status && m.kind === 'text' && !m.deleted_at;
  return [
    { label: 'Reply', icon: <Reply size={18} />, onSelect: () => startReply(m) },
    { label: 'Copy text', icon: <Copy size={18} />, onSelect: () => void copyText(m), hidden: !m.body },
    { label: 'Edit', icon: <Pencil size={18} />, onSelect: () => startEdit(m), hidden: !canEdit },
    {
      label: 'Delete for everyone',
      icon: <Trash2 size={18} />,
      danger: true,
      separatorBefore: true,
      hidden: !mine,
      onSelect: () => void confirmDelete(m),
    },
  ];
}

// ---------------------------------------------------------------------------
//  The bubble
// ---------------------------------------------------------------------------

export const MessageBubble = memo(function MessageBubble({ m, mine, isGroup, first, last, read, highlighted, animate }: Props) {
  const sender = useChat((s) => (m.sender_id ? s.profiles[m.sender_id] : undefined));
  const query = useUI((s) => (s.searchOpen ? s.searchQuery.trim() : ''));
  const canHover = useCanHover();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [menuDir, setMenuDir] = useState<'up' | 'down'>('down');
  const [menuOpen, setMenuOpen] = useState(false);
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);

  const deleted = !!m.deleted_at;
  const showName = isGroup && !mine && first && !deleted;
  const hasImage = !!m.attachment_type && isImageType(m.attachment_type) && (!!m.attachment_path || !!m._localUrl);
  const mediaOnly = hasImage && !m.body && !m.reply_to_id && !showName;
  const jumbo = !deleted && !m.attachment_type && !m.reply_to_id && isJumboEmoji(m.body);
  const interactive = !deleted && !m._status;

  // Long-press on touch screens opens the action sheet.
  const onPointerDown = (e: ReactPointerEvent) => {
    if (!interactive || e.pointerType === 'mouse') return;
    const x = e.clientX;
    const y = e.clientY;
    press.current = {
      x,
      y,
      timer: window.setTimeout(() => {
        press.current = null;
        navigator.vibrate?.(12);
        setSheetOpen(true);
      }, 450),
    };
  };
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancelPress();
  };

  const meta = (
    <span className={`msg-meta ${mediaOnly ? 'overlay' : ''}`} title={formatFull(m.created_at)}>
      {m.edited_at && !deleted && <span>edited</span>}
      <span>{formatTime(m.created_at)}</span>
      {mine && !deleted && <Ticks status={m._status} read={read} />}
    </span>
  );

  let content: ReactNode;
  if (deleted) {
    content = (
      <>
        <span className="msg-text">
          <Ban size={14} /> {mine ? 'You deleted this message' : 'This message was deleted'}
        </span>
        {meta}
        <div className="msg-clear" />
      </>
    );
  } else {
    content = (
      <>
        {showName && (
          <div className="msg-sender" style={{ color: nameColor(m.sender_id ?? m.id) }}>
            {sender?.display_name ?? 'Deleted account'}
          </div>
        )}
        {m.reply_to_id && <Quote id={m.reply_to_id} convId={m.conversation_id} />}
        {m.attachment_type && <Attachment m={m} />}
        {m.body && <span className="msg-text">{renderRichText(m.body, query || undefined)}</span>}
        {meta}
        <div className="msg-clear" />
      </>
    );
  }

  const classes = ['bubble'];
  if (deleted) classes.push('deleted');
  if (jumbo) classes.push('jumbo');
  if (mediaOnly) classes.push('media-only');
  if (m._status === 'failed') classes.push('failed');
  if (highlighted) classes.push('highlight');

  return (
    <div
      className={`msg-row ${mine ? 'out' : 'in'} ${first ? 'first' : ''} ${last ? 'last' : ''} ${animate ? 'enter' : ''}`}
      data-mid={m.id}
    >
      {isGroup && !mine && (
        <div className="msg-avatar-slot">
          {last && <Avatar path={sender?.avatar_path} name={sender?.display_name ?? '?'} seed={m.sender_id ?? m.id} size={32} />}
        </div>
      )}
      <div className="bubble-wrap">
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start' }}>
          <div
            className={classes.join(' ')}
            onPointerDown={onPointerDown}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onPointerLeave={cancelPress}
            onPointerMove={onPointerMove}
            onContextMenu={(e) => {
              if (!interactive || window.getSelection()?.toString()) return;
              e.preventDefault();
              cancelPress();
              setSheetOpen(true);
            }}
          >
            {content}
          </div>
          {m._status === 'failed' && (
            <div className="msg-failed-bar" role="alert">
              <AlertCircle size={14} /> {m._error ?? 'Not sent'}
              <button type="button" onClick={() => void retryMessage(m)}>
                Retry
              </button>
              <button type="button" onClick={() => discardFailedMessage(m)}>
                Delete
              </button>
            </div>
          )}
        </div>
        {canHover && interactive && (
          <div className={`msg-tools ${menuOpen ? 'open' : ''}`}>
            <IconButton label="Reply" size="sm" onClick={() => startReply(m)}>
              <Reply size={16} />
            </IconButton>
            <Menu
              align={mine ? 'right' : 'left'}
              direction={menuDir}
              onOpenChange={setMenuOpen}
              trigger={({ toggle, open }) => (
                <IconButton
                  label="Message options"
                  size="sm"
                  active={open}
                  onClick={(e) => {
                    setMenuDir(e.currentTarget.getBoundingClientRect().top > window.innerHeight * 0.55 ? 'up' : 'down');
                    toggle();
                  }}
                >
                  <EllipsisVertical size={16} />
                </IconButton>
              )}
              items={actionsFor(m, mine)}
            />
          </div>
        )}
      </div>
      {sheetOpen && <ActionSheet m={m} mine={mine} onClose={() => setSheetOpen(false)} />}
    </div>
  );
});

function Ticks({ status, read }: { status?: Message['_status']; read: boolean }) {
  if (status === 'sending') return <Clock size={13} aria-label="Sending" />;
  if (status === 'failed') return <AlertCircle size={14} className="failed-icon" aria-label="Not sent" />;
  if (read) return <CheckCheck size={16} className="tick-read" aria-label="Read" />;
  return <Check size={15} aria-label="Sent" />;
}

// ---------------------------------------------------------------------------
//  Reply quote
// ---------------------------------------------------------------------------

function Quote({ id, convId }: { id: string; convId: string }) {
  const myId = useAuth((s) => s.userId);
  const target = useChat((s) => s.messages[convId]?.items.find((i) => i.id === id) ?? s.extraMessages[id]);
  const senderId = target?.sender_id;
  const sender = useChat((s) => (senderId ? s.profiles[senderId] : undefined));

  let name = '';
  let text: string;
  if (target === undefined) text = 'Loading…';
  else if (target === null) text = 'Original message is unavailable';
  else {
    name = senderId === myId ? 'You' : sender?.display_name ?? 'Deleted account';
    text = target.deleted_at
      ? 'This message was deleted'
      : target.body.replace(/\s+/g, ' ').trim() || attachmentLabel(target.attachment_type, target.attachment_name);
  }

  return (
    <button
      type="button"
      className="quote"
      onClick={(e) => {
        e.stopPropagation();
        if (target) void jumpToMessage(convId, id);
      }}
      disabled={!target}
    >
      {name && (
        <div className="quote-name" style={{ color: senderId === myId ? undefined : nameColor(senderId ?? id) }}>
          {name}
        </div>
      )}
      <div className="quote-text">{text}</div>
    </button>
  );
}

// ---------------------------------------------------------------------------
//  Attachments
// ---------------------------------------------------------------------------

function useSignedUrl(path: string | null, local?: string) {
  const [url, setUrl] = useState<string | null>(local ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (local || !path) return;
    let alive = true;
    attachmentUrl(path)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [path, local]);
  return { url: local ?? url, failed };
}

function Attachment({ m }: { m: Message }) {
  const type = m.attachment_type;
  const sending = !!m._status && !m.attachment_path;
  const { url, failed } = useSignedUrl(m.attachment_path, m._localUrl);
  const name = m.attachment_name ?? 'File';

  if (isImageType(type) && (url || m.attachment_path)) {
    const w = m.attachment_width;
    const h = m.attachment_height;
    const ratio = w && h ? Math.min(Math.max(w / h, 0.5), 2.2) : 4 / 3;
    return (
      <button
        type="button"
        className="att-image"
        style={{ aspectRatio: String(ratio), width: w ? Math.min(360, w) : 280 }}
        onClick={(e) => {
          e.stopPropagation();
          if (url) useUI.setState({ lightbox: { src: url, name, downloadPath: m.attachment_path ?? undefined } });
        }}
        aria-label={`Open photo ${name}`}
      >
        {url && <img src={url} alt={name} loading="lazy" draggable={false} />}
        {(!url || sending) && (
          <span className="att-loading">{failed ? <ImageOff size={28} /> : <Spinner label={sending ? 'Uploading' : 'Loading photo'} />}</span>
        )}
      </button>
    );
  }

  if (isVideoType(type) && url && !sending) {
    return <video className="att-video" src={url} controls preload="metadata" onClick={(e) => e.stopPropagation()} />;
  }

  if (isAudioType(type) && url && !sending) {
    return <audio className="att-audio" src={url} controls preload="metadata" />;
  }

  return <FileCard m={m} sending={sending} />;
}

function FileCard({ m, sending }: { m: Message; sending: boolean }) {
  const [busy, setBusy] = useState(false);
  const name = m.attachment_name ?? 'File';
  const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase().slice(0, 5) : '';

  const download = async (e: ReactMouseEvent) => {
    e.stopPropagation();
    if (!m.attachment_path || busy) return;
    setBusy(true);
    try {
      const url = await attachmentUrl(m.attachment_path, name);
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      toastError(friendlyError(err, "Couldn't download the file."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className="att-file" onClick={download} disabled={sending} aria-label={`Download ${name}`}>
      <span className="att-file-icon">{sending || busy ? <span className="spinner" /> : <FileText size={20} />}</span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span className="att-file-name" style={{ display: 'block' }}>
          {name}
        </span>
        <span className="att-file-size">
          {[ext, formatBytes(m.attachment_size)].filter(Boolean).join(' · ')}
          {sending ? ' · Uploading…' : ''}
        </span>
      </span>
      {!sending && <Download size={18} style={{ opacity: 0.7, flex: 'none' }} />}
    </button>
  );
}

// ---------------------------------------------------------------------------
//  Long-press / right-click action sheet
// ---------------------------------------------------------------------------

function ActionSheet({ m, mine, onClose }: { m: Message; mine: boolean; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const preview = m.body.trim() || attachmentLabel(m.attachment_type, m.attachment_name);
  return createPortal(
    <div className="sheet-overlay" onClick={onClose} role="presentation">
      <div className="sheet" role="menu" aria-label="Message actions" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />
        <div className="sheet-preview">{preview}</div>
        {actionsFor(m, mine)
          .filter((i) => !i.hidden)
          .map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`menu-item ${item.danger ? 'danger' : ''}`}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
      </div>
    </div>,
    document.body,
  );
}
