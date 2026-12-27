import { createContext, useContext, useState, type ReactNode } from 'react';
import { authApi, profileApi } from '../services/api';
import type { Profile, User } from '../types';

interface AuthContextValue {
  token: string | null;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (input: Record<string, unknown>) => Promise<void>;
  logout: () => void;
  updateProfile: (input: Partial<Profile>) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);

  const login = async (email: string, password: string) => {
    const result = await authApi.login(email, password);
    setToken(result.token);
    setUser(result.user);
  };

  const signup = async (input: Record<string, unknown>) => {
    const result = await authApi.signup(input);
    setToken(result.token);
    setUser(result.user);
  };

  const logout = () => {
    setToken(null);
    setUser(null);
  };

  const updateProfile = async (input: Partial<Profile>) => {
    if (!token) throw new Error('Authentication required');
    const result = await profileApi.update(token, input);
    setUser((current) =>
      current ? { ...current, profile: result.profile } : current,
    );
  };

  const refreshUser = async () => {
    if (!token) return;
    const result = await authApi.me(token);
    setUser(result.user);
  };

  return (
    <AuthContext.Provider
      value={{ token, user, login, signup, logout, updateProfile, refreshUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
