import { secure } from '@/lib/storage';

import type { User } from './types';

/**
 * Owner auth tokens (separate keys from the player app's).
 *  - Access token (~15 min): memory, mirrored to SecureStore so a cold start can reuse it.
 *  - Refresh token (rotated on every use; reusing an old one ends every session): SecureStore only.
 *  - The signed-in account, so the app opens at once and checks with the server behind it. Removed with the tokens.
 */
const ACCESS = 'ts.owner.access';
const REFRESH = 'ts.owner.rt';
const USER = 'ts.owner.user';

let access: string | null = null;
let refresh: string | null = null;
let loaded: Promise<void> | null = null;
const expiredListeners = new Set<() => void>();

export const tokens = {
  load() {
    loaded ??= Promise.all([secure.get(ACCESS), secure.get(REFRESH)]).then(([a, r]) => {
      access = a;
      refresh = r;
    });
    return loaded;
  },
  get access() {
    return access;
  },
  get refresh() {
    return refresh;
  },
  async set(a: string, r: string) {
    access = a;
    refresh = r;
    loaded = Promise.resolve();
    await Promise.all([secure.set(ACCESS, a), secure.set(REFRESH, r)]);
  },
  /** The access token still has some life left (its own expiry; unreadable counts as no). */
  get fresh() {
    try {
      const body = access!.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
      const { exp } = JSON.parse(atob(body)) as { exp?: number };
      return typeof exp === 'number' && exp * 1000 > Date.now() + 30_000;
    } catch {
      return false;
    }
  },
  async savedUser(): Promise<User | null> {
    try {
      const u = JSON.parse((await secure.get(USER)) ?? 'null') as User | null;
      return u?.id && Array.isArray(u.roles) ? u : null;
    } catch {
      return null;
    }
  },
  saveUser: (u: User) => secure.set(USER, JSON.stringify(u)).catch(() => {}),
  async clear() {
    access = null;
    refresh = null;
    loaded = Promise.resolve();
    await Promise.all([secure.remove(ACCESS), secure.remove(REFRESH), secure.remove(USER)]);
  },
  onExpired(fn: () => void) {
    expiredListeners.add(fn);
    return () => {
      expiredListeners.delete(fn);
    };
  },
  emitExpired() {
    expiredListeners.forEach((fn) => fn());
  },
};
