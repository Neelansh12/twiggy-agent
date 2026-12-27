import { MessageSquarePlus, Settings, LogOut, ChefHat } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';

export function Sidebar({ onProfile }: { onProfile: () => void }) {
  const { conversations, activeConversationId, startNewConversation, selectConversation } = useApp();
  const { user, logout } = useAuth();

  return (
    <aside className="sidebar">
      <div className="brand-row"><div className="brand-mark small"><ChefHat size={18} /></div><span>Twiggy</span></div>
      <button className="new-chat" type="button" onClick={startNewConversation}><MessageSquarePlus size={18} /> New conversation</button>
      <nav className="conversation-list" aria-label="Previous conversations">
        <p className="sidebar-label">Conversations</p>
        {conversations.length === 0 ? (
          <div className="sidebar-empty">No previous conversations</div>
        ) : conversations.map((conversation) => (
          <button
            type="button"
            key={conversation.id}
            className={activeConversationId === conversation.id ? 'conversation active' : 'conversation'}
            onClick={() => void selectConversation(conversation.id)}
          >
            {conversation.title}
          </button>
        ))}
      </nav>
      <div className="sidebar-footer">
        <button type="button" onClick={onProfile}><Settings size={18} /><span>Profile</span></button>
        <div className="account-row">
          <div className="avatar">{user?.email.slice(0, 1).toUpperCase()}</div>
          <div><strong>{user?.profile?.city ?? 'Genie user'}</strong><span>{user?.email}</span></div>
          <button type="button" aria-label="Log out" onClick={logout}><LogOut size={17} /></button>
        </div>
      </div>
    </aside>
  );
}
