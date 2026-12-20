import { LRUCache } from 'lru-cache';

/**
 * Requests per address per minute, over all routes. Separate from the per-route limits, whose key
 * (token or install id) the caller picks. Generous: many phones share one carrier address.
 */
export function ipCeiling(max: number, windowMs = 60_000) {
  const counts = new LRUCache<string, { n: number }>({ max: 50_000, ttl: windowMs });
  return (ip: string) => {
    const c = counts.get(ip);
    if (!c) {
      counts.set(ip, { n: 1 });
      return true;
    }
    return ++c.n <= max;
  };
}
