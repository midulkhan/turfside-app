import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import * as api from './client';
import { refreshTokens } from './http';
import { clearCache } from './query-client';
import { tokens } from './tokens';
import { ApiError, type Session, type User } from './types';

type Ctx = {
  ready: boolean;
  user: User | null;
  /** Why the owner was signed out (shown on the sign-in screen). */
  notice: string | null;
  start: (s: Session) => Promise<void>;
  signOut: (notice?: string) => Promise<void>;
  setUser: (u: User) => void;
};
const SessionCtx = createContext<Ctx | null>(null);

const NOT_OWNER = 'This account isn’t a TurfSides Partner account. Sign in with the account you use for the Partner dashboard.';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const signOut = useCallback(async (why?: string) => {
    api.logout().catch(() => {});
    await tokens.clear();
    await clearCache();
    setUser(null);
    setNotice(why ?? null);
  }, []);

  const start = useCallback(
    async (s: Session) => {
      await clearCache(); // the next account never sees the last one's data
      await tokens.set(s.accessToken, s.refreshToken);
      if (!s.user.roles.includes('owner')) return signOut(NOT_OWNER);
      setNotice(null);
      setUser(s.user);
    },
    [signOut],
  );

  // Start-up: a stored refresh token → refresh, then load the account.
  useEffect(() => {
    let alive = true;
    (async () => {
      await tokens.load();
      if (!tokens.refresh) return;
      if (!(await refreshTokens()) && !tokens.refresh) return;
      try {
        const u = await api.me();
        if (!alive) return;
        if (!u.roles.includes('owner')) await signOut(NOT_OWNER);
        else setUser(u);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'unauthorized') await signOut('Your session ended. Please sign in again.');
      }
    })().finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [signOut]);

  useEffect(
    () =>
      tokens.onExpired(() => {
        void clearCache();
        setUser(null);
        setNotice('Your session ended. Please sign in again.');
      }),
    [],
  );

  const value = useMemo(() => ({ ready, user, notice, start, signOut, setUser }), [ready, user, notice, start, signOut]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('useSession outside SessionProvider');
  return c;
}
