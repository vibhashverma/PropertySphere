'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, session, type SessionUser } from './api';

interface Ctx {
  user: SessionUser | null;
  ready: boolean;
  login(email: string, password: string): Promise<SessionUser>;
  register(b: { email: string; password: string; fullName: string; role: string }): Promise<SessionUser>;
  logout(): Promise<void>;
}
const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const sync = () => setUser(session.get()?.user ?? null);
    // Hydrate from localStorage after mount (SSR renders logged-out); this one-time sync is intentional.
    /* eslint-disable react-hooks/set-state-in-effect */
    sync();
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    window.addEventListener('ps-session', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('ps-session', sync); window.removeEventListener('storage', sync); };
  }, []);
  const login = useCallback(async (email: string, password: string) => {
    const s = await api('/auth/login', { body: { email, password } });
    session.set(s);
    return s.user as SessionUser;
  }, []);
  const register = useCallback(async (b: { email: string; password: string; fullName: string; role: string }) => {
    const s = await api('/auth/register', { body: b });
    session.set(s);
    return s.user as SessionUser;
  }, []);
  const logout = useCallback(async () => {
    const s = session.get();
    if (s) await api('/auth/logout', { body: { refreshToken: s.refreshToken } }).catch(() => {});
    session.set(null);
  }, []);
  return <AuthCtx.Provider value={{ user, ready, login, register, logout }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => {
  const c = useContext(AuthCtx);
  if (!c) throw new Error('AuthProvider missing');
  return c;
};
