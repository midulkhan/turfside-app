import { LRUCache } from 'lru-cache';

import type { Realm } from './auth';
import { assertLiveSession } from './account';

/**
 * Access tokens last 15 minutes, so a signed-out phone still holds a valid one. Every change is
 * checked against the session itself; reads reuse an answer for up to a minute, which keeps
 * cached pages off the database.
 */
const seen = new LRUCache<string, true>({ max: 20_000, ttl: 60_000 });

export async function assertSignedIn(sessionId: string, realm: Realm, method: string) {
  const key = `${realm}:${sessionId}`;
  const read = method === 'GET' || method === 'HEAD';
  if (read && seen.has(key)) return;
  try {
    await assertLiveSession(sessionId, realm);
  } catch (e) {
    seen.delete(key);
    throw e;
  }
  seen.set(key, true);
}

/** Someone was signed out: this process asks the database again (others do within a minute). */
export const sessionsChanged = () => seen.clear();
