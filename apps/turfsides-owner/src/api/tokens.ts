import { secure } from '@/lib/storage';

/**
 * Owner auth tokens (separate keys from the player app's).
 *  - Access token (~15 min): memory, mirrored to SecureStore so a cold start can reuse it.
 *  - Refresh token (rotated on every use; reusing an old one ends every session): SecureStore only.
 */
const ACCESS = 'ts.owner.access';
const REFRESH = 'ts.owner.rt';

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
  async clear() {
    access = null;
    refresh = null;
    loaded = Promise.resolve();
    await Promise.all([secure.remove(ACCESS), secure.remove(REFRESH)]);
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
