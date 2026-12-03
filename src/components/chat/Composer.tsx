import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Check, FileText, Paperclip, Pencil, Reply, SendHorizontal, Smile, X } from 'lucide-react';
import type { Conversation } from '../../lib/types';
import { formatBytes } from '../../lib/format';
import { isImageType } from '../../lib/images';
import { attachmentLabel } from '../../lib/messageText';
import { MAX_ATTACHMENT_BYTES } from '../../lib/storage';
import { prefs } from '../../lib/prefs';
import { useCanHover, useDismiss, useIsMobile, useObjectUrl } from '../../hooks';
import { useAuth } from '../../store/auth';
import { useChat } from '../../store/chat';
import { toastError } from '../../store/ui';
import { editMessage, sendMessage } from '../../services/chatActions';
import { sendTyping } from '../../services/realtime';
import { IconButton } from '../ui/Button';
import { EmojiPicker } from './EmojiPicker';

const MAX_LEN = 4000;

interface Props {
  conv: Conversation;
  file: File | null;
  setFile: (f: File | null) => void;
}

export function Composer({ conv, file, setFile }: Props) {
  const id = conv.id;
  const myId = useAuth((s) => s.userId);
  const replyTo = useChat((s) => s.replyTo[id]);
  const editing = useChat((s) => s.editing[id]);
  const replyName = useChat((s) =>
    replyTo ? (replyTo.sender_id === myId ? 'yourself' : s.profiles[replyTo.sender_id ?? '']?.display_name ?? 'someone') : '',
  );
  const [text, setText] = useState(() => useChat.getState().drafts[id] ?? '');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const draftBeforeEdit = useRef<string | null>(null);
  const canHover = useCanHover();
  const isMobile = useIsMobile();
  const preview = useObjectUrl(file && isImageType(file.type) ? file : null);
  useDismiss(emojiRef, emojiOpen, () => setEmojiOpen(false));

  const blocked = !conv.is_group && !conv.other_user;

  // Save the draft when leaving the chat.
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(
    () => () => {
      const value = draftBeforeEdit.current ?? textRef.current;
      useChat.setState((s) => ({ drafts: { ...s.drafts, [id]: value } }));
      sendTyping(id, false);
    },
    [id],
  );

  // Start editing: load the message text into the box.
  useEffect(() => {
    if (editing) {
      if (draftBeforeEdit.current === null) draftBeforeEdit.current = textRef.current;
      setText(editing.body);
      requestAnimationFrame(() => {
        const ta = taRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      });
    } else if (draftBeforeEdit.current !== null) {
      setText(draftBeforeEdit.current);
      draftBeforeEdit.current = null;
    }
  }, [editing]);

  // Grow the text box with its content.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
  }, [text]);

  // Focus the box when opening a chat on a computer (not on phones, where it would pop up the keyboard).
  useEffect(() => {
    if (canHover && !isMobile) taRef.current?.focus();
  }, [canHover, isMobile]);

  const cancelContext = () =>
    useChat.setState((s) => ({ replyTo: { ...s.replyTo, [id]: undefined }, editing: { ...s.editing, [id]: undefined } }));

  const pickFile = (f: File | undefined | null) => {
    if (!f) return;
    if (f.size > MAX_ATTACHMENT_BYTES) {
      toastError(`“${f.name}” is too large. Files can be at most ${formatBytes(MAX_ATTACHMENT_BYTES)}.`);
      return;
    }
    if (editing) cancelContext();
    setFile(f);
    taRef.current?.focus();
  };

  const submit = () => {
    const body = text.trim();
    if (body.length > MAX_LEN) {
      toastError(`Messages can be at most ${MAX_LEN} characters.`);
      return;
    }
    if (editing) {
      void editMessage(editing, body);
      cancelContext();
      return;
    }
    if (!body && !file) return;
    void sendMessage(id, { body, file });
    setText('');
    setFile(null);
    setEmojiOpen(false);
    sendTyping(id, false);
    useChat.setState((s) => ({ drafts: { ...s.drafts, [id]: '' } }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && (editing || replyTo)) {
      e.preventDefault();
      cancelContext();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && canHover && prefs.enterToSend()) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const f = e.clipboardData.files?.[0];
    if (f) {
      e.preventDefault();
      pickFile(f);
    }
  };

  const insertEmoji = (emoji: string) => {
    const ta = taRef.current;
    if (!ta) {
      setText((t) => t + emoji);
      return;
    }
    const start = ta.selectionStart ?? text.length;
    const end = ta.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      if (!isMobile) ta.focus();
      const pos = start + emoji.length;
      ta.setSelectionRange(pos, pos);
    });
  };

  if (blocked) {
    return (
      <div className="composer">
        <div className="composer-blocked">This account was deleted, so you can't reply to this chat.</div>
      </div>
    );
  }

  const canSend = editing ? text.trim().length > 0 || !!editing.attachment_path : text.trim().length > 0 || !!file;

  return (
    <div className="composer">
      <div className="composer-inner">
        {editing ? (
          <div className="composer-context">
            <Pencil size={18} className="ctx-icon" />
            <div className="ctx-body">
              <div className="ctx-title">Editing message</div>
              <div className="ctx-text">{editing.body || attachmentLabel(editing.attachment_type, editing.attachment_name)}</div>
            </div>
            <IconButton label="Cancel editing" size="sm" onClick={cancelContext}>
              <X size={18} />
            </IconButton>
          </div>
        ) : replyTo ? (
          <div className="composer-context">
            <Reply size={18} className="ctx-icon" />
            <div className="ctx-body">
              <div className="ctx-title">Replying to {replyName}</div>
              <div className="ctx-text">{replyTo.body.trim() || attachmentLabel(replyTo.attachment_type, replyTo.attachment_name)}</div>
            </div>
            <IconButton label="Cancel reply" size="sm" onClick={cancelContext}>
              <X size={18} />
            </IconButton>
          </div>
        ) : null}

        {file && !editing && (
          <div className="composer-file">
            {preview ? (
              <img className="thumb" src={preview} alt="" />
            ) : (
              <span className="thumb">
                <FileText size={24} />
              </span>
            )}
            <div className="meta">
              <div className="name">{file.name}</div>
              <div className="size">
                {formatBytes(file.size)} · {preview ? 'Photo' : 'File'} — add a caption below (optional)
              </div>
            </div>
            <IconButton label="Remove attachment" size="sm" onClick={() => setFile(null)}>
              <X size={18} />
            </IconButton>
          </div>
        )}

        <form
          className="composer-row"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="composer-field">
            <div ref={emojiRef} style={{ position: 'relative', alignSelf: 'flex-end' }}>
              <IconButton label="Emoji" active={emojiOpen} onClick={() => setEmojiOpen((v) => !v)}>
                <Smile size={22} />
              </IconButton>
              {emojiOpen && <EmojiPicker onPick={insertEmoji} />}
            </div>
            <textarea
              ref={taRef}
              rows={1}
              value={text}
              placeholder={editing ? 'Edit your message' : file ? 'Add a caption' : 'Write a message'}
              aria-label="Message"
              maxLength={MAX_LEN + 500}
              onChange={(e) => {
                setText(e.target.value);
                if (!editing) sendTyping(id, e.target.value.trim().length > 0);
              }}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onBlur={() => sendTyping(id, false)}
              enterKeyHint={canHover && prefs.enterToSend() ? 'send' : 'enter'}
            />
            {!editing && (
              <IconButton label="Attach a file" onClick={() => fileRef.current?.click()}>
                <Paperclip size={21} />
              </IconButton>
            )}
            <input
              ref={fileRef}
              type="file"
              hidden
              onChange={(e) => {
                pickFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
          <button
            type="submit"
            className="send-btn"
            disabled={!canSend}
            aria-label={editing ? 'Save changes' : 'Send message'}
            title={editing ? 'Save changes' : 'Send'}
            onMouseDown={(e) => e.preventDefault() /* keep the keyboard open on phones */}
          >
            {editing ? <Check size={22} /> : <SendHorizontal size={21} />}
          </button>
        </form>
        {text.length > MAX_LEN - 200 && (
          <div style={{ textAlign: 'right', fontSize: 12, marginTop: 4, color: text.length > MAX_LEN ? 'var(--danger)' : 'var(--text-3)' }}>
            {text.length} / {MAX_LEN}
          </div>
        )}
      </div>
    </div>
  );
}
