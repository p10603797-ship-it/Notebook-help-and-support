import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Info, X } from 'lucide-react';
import { dismissToast, toastError, useUI } from '../../store/ui';
import { downloadAttachment } from '../../lib/storage';
import { friendlyError } from '../../lib/errors';
import { Avatar } from './Avatar';
import { Button, IconButton } from './Button';
import { Modal } from './Modal';

/** Toast notifications in the corner of the screen. */
export function Toasts() {
  const toasts = useUI((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => {
        const content = (
          <>
            {t.avatar ? (
              <Avatar path={t.avatar.path} name={t.avatar.name} seed={t.avatar.seed} size={36} />
            ) : (
              <span className={`toast-icon ${t.kind === 'error' ? 'error' : t.kind === 'success' ? 'success' : 'info'}`}>
                {t.kind === 'error' ? <AlertCircle size={18} /> : t.kind === 'success' ? <CheckCircle2 size={18} /> : <Info size={18} />}
              </span>
            )}
            <span className="toast-body">
              {t.title && <span className="toast-title">{t.title}</span>}
              <span className="toast-text">{t.text}</span>
            </span>
          </>
        );
        return t.onClick ? (
          <button
            key={t.id}
            type="button"
            className="toast"
            onClick={() => {
              dismissToast(t.id);
              t.onClick?.();
            }}
          >
            {content}
          </button>
        ) : (
          <div key={t.id} className="toast" role={t.kind === 'error' ? 'alert' : 'status'}>
            {content}
            <IconButton label="Dismiss" size="sm" onClick={() => dismissToast(t.id)}>
              <X size={16} />
            </IconButton>
          </div>
        );
      })}
    </div>
  );
}

/** "Are you sure?" dialog driven by confirmDialog(). */
export function ConfirmLayer() {
  const c = useUI((s) => s.confirm);
  if (!c) return null;
  return (
    <Modal
      title={c.title}
      onClose={() => c.resolve(false)}
      actions={
        <>
          <Button variant="secondary" onClick={() => c.resolve(false)}>
            Cancel
          </Button>
          <Button variant={c.danger ? 'danger' : 'primary'} onClick={() => c.resolve(true)}>
            {c.confirmLabel}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0 }}>{c.message}</p>
    </Modal>
  );
}

/** Full-screen photo viewer. */
export function LightboxLayer() {
  const lb = useUI((s) => s.lightbox);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!lb) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useUI.setState({ lightbox: null });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lb]);

  if (!lb) return null;
  const close = () => useUI.setState({ lightbox: null });

  const download = async () => {
    if (!lb.downloadPath) return;
    setDownloading(true);
    try {
      await downloadAttachment(lb.downloadPath, lb.name);
    } catch (err) {
      toastError(friendlyError(err, "Couldn't download the photo."));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={lb.name} onClick={close}>
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span className="name">{lb.name}</span>
        {lb.downloadPath && (
          <IconButton label="Download" onClick={download} disabled={downloading}>
            <Download size={20} />
          </IconButton>
        )}
        <IconButton label="Close" onClick={close}>
          <X size={22} />
        </IconButton>
      </div>
      <div className="lightbox-img">
        <img src={lb.src} alt={lb.name} onClick={(e) => e.stopPropagation()} />
      </div>
    </div>
  );
}
