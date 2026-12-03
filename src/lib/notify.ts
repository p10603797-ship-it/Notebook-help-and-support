import { prefs } from './prefs';

export function notificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

export async function requestNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported' as const;
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

interface NotifyOptions {
  title: string;
  body: string;
  tag: string;
  icon?: string | null;
  onClick?: () => void;
}

/** Show a system notification (only when allowed and the user hasn't turned them off). */
export function showNotification({ title, body, tag, icon, onClick }: NotifyOptions) {
  if (!prefs.notifications() || !notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag, icon: icon ?? '/icon-192.png', badge: '/icon-192.png' });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
    setTimeout(() => n.close(), 8000);
  } catch {
    /* some mobile browsers only allow notifications from a service worker */
  }
}

let audioCtx: AudioContext | null = null;
let lastPlayed = 0;

/** A short, soft two-note chime generated in the browser (no audio files needed). */
export function playChime() {
  if (!prefs.sounds()) return;
  const now = Date.now();
  if (now - lastPlayed < 900) return;
  lastPlayed = now;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    const ctx = audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;
    [660, 990].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t + i * 0.09;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  } catch {
    /* audio not available */
  }
}
