import type { ReactNode } from 'react';
import { CheckCheck, ShieldCheck, Users, Zap } from 'lucide-react';
import { Logo } from '../ui/Logo';
import { APP_TAGLINE } from '../../lib/brand';

/** Two-column layout used by the sign-in / sign-up screens. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-hero" aria-hidden="true">
        <Logo size={40} />
        <div>
          <h2>{APP_TAGLINE}</h2>
          <p>Private one-to-one chats and lively groups — with messages that arrive the instant they're sent.</p>
          <div className="auth-bubbles">
            <div className="auth-bubble in">Are we still on for Saturday? 🌤️</div>
            <div className="auth-bubble out">Absolutely! I'll bring snacks 🍕</div>
            <div className="auth-bubble in">Perfect — adding Sam to the group</div>
            <div className="auth-bubble out">The more the merrier 🎉</div>
          </div>
        </div>
        <div className="auth-features">
          <span>
            <Zap size={16} /> Real-time
          </span>
          <span>
            <ShieldCheck size={16} /> Private by design
          </span>
          <span>
            <Users size={16} /> Group chats
          </span>
          <span>
            <CheckCheck size={16} /> Read receipts
          </span>
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <Logo size={40} />
          {children}
        </div>
      </main>
    </div>
  );
}
