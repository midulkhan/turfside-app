import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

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

const NOT_OWNER = 'This account isn’t a TurfSides Partner account. Sign in with your TurfSides Partner email.';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUserState] = useState<User | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** Counts sign-ins and sign-outs, so a slow start-up check never touches a later session. */
  const changes = useRef(0);

  const setUser = useCallback((u: User) => {
    setUserState(u);
    void tokens.saveUser(u);
  }, []);

  const signOut = useCallback(async (why?: string) => {
    changes.current += 1;
    // Before the tokens go: the server ends this session and stops its notifications only for a request
    // that carries the token. A slow or missing connection never holds up signing out.
    await Promise.race([api.logout().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    await tokens.clear();
    await clearCache();
    setUserState(null);
    setNotice(why ?? null);
  }, []);

  const start = useCallback(
    async (s: Session) => {
      changes.current += 1;
      await clearCache(); // the next account never sees the last one's data
      await tokens.set(s.accessToken, s.refreshToken);
      if (!s.user.roles.includes('owner')) return signOut(NOT_OWNER);
      setNotice(null);
      setUser(s.user);
    },
    [setUser, signOut],
  );

  // Start-up: a saved account opens the app at once, and the server is asked behind it (signed out if it says
  // so). Without one: refresh, then load the account.
  useEffect(() => {
    let alive = true;
    (async () => {
      await tokens.load();
      if (!tokens.refresh) return;
      const saved = await tokens.savedUser();
      if (!alive) return;
      // Started before the first screen mounts, so its requests wait for the new token.
      const refreshed = tokens.fresh ? Promise.resolve(true) : refreshTokens();
      if (saved?.roles.includes('owner')) {
        setUserState(saved);
        setReady(true);
      }
      if (!(await refreshed) && !tokens.refresh) return;
      try {
        const u = await api.me();
        if (!alive || changes.current) return;
        if (!u.roles.includes('owner')) await signOut(NOT_OWNER);
        else setUser(u);
      } catch (e) {
        if (!changes.current && e instanceof ApiError && e.code === 'unauthorized') await signOut('Your session ended. Please sign in again.');
      }
    })().finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [setUser, signOut]);

  useEffect(
    () =>
      tokens.onExpired(() => {
        void clearCache();
        setUserState(null);
        setNotice('Your session ended. Please sign in again.');
      }),
    [],
  );

  const value = useMemo(() => ({ ready, user, notice, start, signOut, setUser }), [ready, user, notice, start, signOut, setUser]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('useSession outside SessionProvider');
  return c;
}
