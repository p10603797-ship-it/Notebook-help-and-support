import { useEffect } from 'react';
import { AlertTriangle, Database, LogOut, RefreshCw, Settings2 } from 'lucide-react';
import { isConfigured } from './lib/supabase';
import { navigate, usePathname } from './lib/router';
import { APP_NAME } from './lib/brand';
import { initAuth, loadMyProfile, signOut, useAuth } from './store/auth';
import { resetChat, useChat } from './store/chat';
import { loadConversations } from './services/chatActions';
import { startRealtime, stopRealtime } from './services/realtime';
import { ForgotPasswordPage, LoginPage, ResetPasswordPage, SignupPage } from './components/auth/AuthPages';
import { AppShell } from './components/AppShell';
import { LogoMark } from './components/ui/Logo';
import { Button } from './components/ui/Button';
import { ConfirmLayer, LightboxLayer, Toasts } from './components/ui/GlobalLayers';

const AUTH_ROUTES = ['/login', '/signup', '/forgot-password', '/reset-password'];

export function App() {
  if (!isConfigured) return <SetupRequired />;
  return (
    <>
      <Router />
      <Toasts />
      <ConfirmLayer />
      <LightboxLayer />
    </>
  );
}

function Router() {
  const status = useAuth((s) => s.status);
  const path = usePathname();

  useEffect(() => {
    initAuth();
  }, []);

  useEffect(() => {
    if (status === 'signed-out' && !AUTH_ROUTES.includes(path)) navigate('/login', { replace: true });
    if (status === 'signed-in' && AUTH_ROUTES.includes(path) && path !== '/reset-password') navigate('/', { replace: true });
  }, [status, path]);

  if (status === 'loading') return <Splash />;
  if (path === '/reset-password') return <ResetPasswordPage />;
  if (status === 'signed-out') {
    if (path === '/signup') return <SignupPage />;
    if (path === '/forgot-password') return <ForgotPasswordPage />;
    return <LoginPage />;
  }
  return <Messenger />;
}

function Messenger() {
  const userId = useAuth((s) => s.userId)!;
  const profile = useAuth((s) => s.profile);
  const profileError = useAuth((s) => s.profileError);
  const setupProblem = useAuth((s) => s.setupProblem);
  const unread = useChat((s) => Object.values(s.conversations).reduce((n, c) => n + (c.hidden ? 0 : c.unread_count), 0));

  useEffect(() => {
    resetChat();
    void startRealtime(userId);
    void loadConversations();
    return () => stopRealtime();
  }, [userId]);

  useEffect(() => {
    document.title = unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${APP_NAME}` : APP_NAME;
  }, [unread]);

  if (setupProblem) return <SetupRequired database />;
  if (!profile && profileError) {
    return (
      <div className="center-page">
        <div className="center-card">
          <LogoMark size={52} />
          <h1>We couldn't load your account</h1>
          <p>{profileError}</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Button icon={<RefreshCw size={18} />} onClick={() => void loadMyProfile()}>
              Try again
            </Button>
            <Button variant="secondary" icon={<LogOut size={18} />} onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }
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

/** Shown when the app hasn't been connected to Supabase yet (or the SQL hasn't been run). */
function SetupRequired({ database }: { database?: boolean }) {
  return (
    <div className="center-page">
      <div className="center-card">
        <LogoMark size={52} />
        {database ? (
          <>
            <h1>
              <Database size={22} style={{ verticalAlign: '-3px', marginRight: 8 }} />
              Finish setting up the database
            </h1>
            <p>{APP_NAME} is connected to Supabase, but the database tables haven't been created yet.</p>
            <ol>
              <li>
                Open your project at <code>supabase.com/dashboard</code> and go to <strong>SQL Editor</strong>.
              </li>
              <li>
                Paste the whole file <code>supabase/migrations/20261203120000_parley_schema.sql</code> and press <strong>Run</strong>.
              </li>
              <li>Come back here and refresh the page.</li>
            </ol>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Button icon={<RefreshCw size={18} />} onClick={() => window.location.reload()}>
                Refresh
              </Button>
              <Button variant="secondary" icon={<LogOut size={18} />} onClick={() => void signOut()}>
                Sign out
              </Button>
            </div>
          </>
        ) : (
          <>
            <h1>
              <Settings2 size={22} style={{ verticalAlign: '-3px', marginRight: 8 }} />
              Connect {APP_NAME} to Supabase
            </h1>
            <p>
              <AlertTriangle size={16} style={{ verticalAlign: '-3px', marginRight: 6, color: 'var(--warning)' }} />
              The app can't find its Supabase settings.
            </p>
            <ol>
              <li>
                Copy <code>.env.example</code> to a new file called <code>.env.local</code>.
              </li>
              <li>
                Fill in <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> from your Supabase project (Project
                Settings → API Keys).
              </li>
              <li>
                Restart the dev server (<code>npm run dev</code>). On Vercel/Netlify, add the same two variables in the site settings and
                redeploy.
              </li>
            </ol>
            <p>The README has step-by-step instructions showing where to find each value.</p>
          </>
        )}
      </div>
    </div>
  );
}
