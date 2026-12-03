import { useEffect } from 'react';
import { Lock, MessageCirclePlus, Users } from 'lucide-react';
import { chatIdFromPath, usePathname } from '../lib/router';
import { APP_NAME } from '../lib/brand';
import { closeConversation, openConversation } from '../services/chatActions';
import { joinTypingChannel } from '../services/realtime';
import { openSidePanel, useUI } from '../store/ui';
import { Sidebar } from './sidebar/Sidebar';
import { ChatView } from './chat/ChatView';
import { InfoPanel } from './panels/InfoPanel';
import { LogoMark } from './ui/Logo';
import { Button } from './ui/Button';

export function AppShell() {
  const path = usePathname();
  const chatId = chatIdFromPath(path);
  const infoOpen = useUI((s) => s.infoOpen);

  useEffect(() => {
    if (chatId) void openConversation(chatId);
    else closeConversation();
    joinTypingChannel(chatId);
    useUI.setState((s) => ({ searchOpen: false, toasts: chatId ? s.toasts.filter((t) => t.convId !== chatId) : s.toasts }));
  }, [chatId]);

  useEffect(() => {
    if (!chatId) useUI.setState({ infoOpen: false });
  }, [chatId]);

  return (
    <div className={`shell ${chatId ? 'chat-open' : ''}`}>
      <Sidebar activeId={chatId} />
      <section className="chat" aria-label="Conversation">
        {chatId ? <ChatView key={chatId} id={chatId} /> : <Welcome />}
      </section>
      {chatId && infoOpen && <InfoPanel key={chatId} id={chatId} />}
    </div>
  );
}

function Welcome() {
  return (
    <div className="welcome">
      <div className="chat-pattern" />
      <div className="welcome-card">
        <LogoMark size={88} />
        <h2>Welcome to {APP_NAME}</h2>
        <p>Pick a conversation on the left, or start something new. Messages arrive instantly on every device you're signed in on.</p>
        <div className="welcome-actions">
          <Button icon={<MessageCirclePlus size={18} />} onClick={() => openSidePanel('new-chat')}>
            New chat
          </Button>
          <Button variant="secondary" icon={<Users size={18} />} onClick={() => openSidePanel('new-group')}>
            New group
          </Button>
        </div>
        <div className="welcome-foot">
          <Lock size={14} /> Conversations are only visible to their members.
        </div>
      </div>
    </div>
  );
}
