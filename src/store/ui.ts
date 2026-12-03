import { create } from 'zustand';

export type SidePanel = null | 'settings' | 'new-chat' | 'new-group';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'message';
  title?: string;
  text: string;
  avatar?: { path: string | null; name: string; seed: string };
  /** For new-message toasts: hidden once that conversation is opened. */
  convId?: string;
  onClick?: () => void;
}

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export interface LightboxImage {
  src: string;
  name: string;
  downloadPath?: string;
}

interface UIState {
  sidePanel: SidePanel;
  infoOpen: boolean;
  searchOpen: boolean;
  /** Text typed into the in-chat search box (used to highlight matches). */
  searchQuery: string;
  toasts: Toast[];
  confirm: ConfirmRequest | null;
  lightbox: LightboxImage | null;
}

export const useUI = create<UIState>(() => ({
  sidePanel: null,
  infoOpen: false,
  searchOpen: false,
  searchQuery: '',
  toasts: [],
  confirm: null,
  lightbox: null,
}));

let toastId = 0;

export function toast(t: Omit<Toast, 'id'>, ms = t.kind === 'error' ? 6000 : 4000) {
  const id = ++toastId;
  useUI.setState((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
  window.setTimeout(() => dismissToast(id), ms);
  return id;
}

export function dismissToast(id: number) {
  useUI.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

export const toastError = (text: string) => toast({ kind: 'error', text });
export const toastSuccess = (text: string) => toast({ kind: 'success', text });

/** Promise-based confirmation dialog. */
export function confirmDialog(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    useUI.setState({
      confirm: {
        ...opts,
        resolve: (ok) => {
          useUI.setState({ confirm: null });
          resolve(ok);
        },
      },
    });
  });
}

export function openSidePanel(p: SidePanel) {
  useUI.setState({ sidePanel: p });
}
