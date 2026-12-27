import { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppProvider } from './context/AppContext';
import { AuthPage } from './components/auth/AuthPage';
import { Sidebar } from './components/layout/Sidebar';
import { ChatInterface } from './components/chat/ChatInterface';
import { CartPanel } from './components/cart/CartPanel';
import { ProfileModal } from './components/profile/ProfileModal';
import './styles.css';

function TwiggyApp() {
  const { token } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);

  if (!token) return <AuthPage />;

  return (
    <AppProvider>
      <div className="app-shell">
        <Sidebar onProfile={() => setProfileOpen(true)} />
        <ChatInterface />
        <CartPanel />
      </div>
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </AppProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <TwiggyApp />
    </AuthProvider>
  );
}
