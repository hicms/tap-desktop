import {createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {api, getToken, onUnauthorized, setToken} from './api';
import type {User} from './types';
import {LoginDialog} from './components/LoginDialog';

interface AuthState {
  user: User | null;
  ready: boolean;
  /** Returns true when logged in; otherwise opens the login dialog and returns false. */
  requireLogin: () => boolean;
  openLogin: () => void;
  /** Called by the login dialog after success. */
  completeLogin: (token: string, user: User) => void;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (u: User) => void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      return;
    }
    try {
      const r = await api.me();
      setUser(r.user);
    } catch {
      setToken(null);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    refresh().finally(() => setReady(true));
  }, [refresh]);

  useEffect(
    () =>
      onUnauthorized(() => {
        if (getToken()) {
          setToken(null);
          setUser(null);
          setLoginOpen(true);
        }
      }),
    [],
  );

  const value = useMemo<AuthState>(
    () => ({
      user,
      ready,
      requireLogin: () => {
        if (user) return true;
        setLoginOpen(true);
        return false;
      },
      openLogin: () => setLoginOpen(true),
      completeLogin: (token, u) => {
        setToken(token);
        setUser(u);
        setLoginOpen(false);
      },
      logout: async () => {
        try {
          await api.logout();
        } catch {}
        setToken(null);
        setUser(null);
      },
      refresh,
      setUser,
    }),
    [user, ready, refresh],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <LoginDialog isOpen={loginOpen} onClose={() => setLoginOpen(false)} />
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside provider');
  return c;
}
