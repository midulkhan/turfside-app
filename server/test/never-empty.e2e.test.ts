/**
 * The home page is never empty: `suggest=true` adds the closest suitable turfs when an area, distance,
 * sport or search has few or no matches; `located=false` lists popular turfs when no location is set.
 * "Play there again": turfs the player has played at, with free times near their usual hour.
 *   API_URL=http://localhost:3901 npm test
 */
import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const rand = () => Math.random().toString(36).slice(2, 9);
const newPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function newUser(role: 'player' | 'owner') {
  const phone = newPhone();
  const email = `n${Date.now().toString(36)}${rand()}@test.turfsides.dev`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, { name: 'Never Empty', phone, email, password: 'owner pass 123' });
  const v = (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as { accessToken: string };
  return { ...v, phone, email };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

async function turf(o: { accessToken: string }, lat: number, lng: number, sports: string[]) {
  const v = await call(
    'POST',
    '/v1/owner/venues',
    {
      name: `Empty ${rand()}`, area: 'Sylhet', city: 'Sylhet', address: 'Zindabazar, Sylhet', lat, lng, sports,
      formats: ['5-a-side'],
      schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
      pricing: { hourly: 1500 },
    },
    o.accessToken,
  );
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return v.json as Json;
}
const SYLHET = 'lat=24.8949&lng=91.8687';
const explore = async (qs: string, token?: string) => (await call('GET', `/v1/venues/explore?${qs}&limit=10`, undefined, token)).json;
const all = (r: Json) => [...r.near, ...r.further] as Json[];

d('never an empty home page', () => {
  let near: Json, far: Json, owner: { accessToken: string };
  beforeAll(async () => {
    owner = await newUser('owner');
    near = await turf(owner, 24.8949, 91.8687, ['badminton']);
    far = await turf(owner, 24.9669, 91.8687, ['football']); // 8 km north
  });

  it('nothing in range: the nearest turfs that fit, closest first, and only when asked', async () => {
    const r = await explore(`${SYLHET}&radius=3&sport=football&suggest=true`);
    expect(all(r)).toEqual([]);
    const more = r.suggested.find((g: Json) => g.kind === 'more').items as Json[];
    expect(more[0]!.id).toBe(far.id);
    expect(more[0]!.distanceKm).toBeGreaterThan(3);
    expect(more.every((v) => v.sports.includes('football'))).toBe(true);
    const bands = more.map((v) => Math.floor(v.distanceKm / 5));
    expect(bands).toEqual([...bands].sort((a, b) => a - b));
    expect((await explore(`${SYLHET}&radius=3&sport=football`)).suggested).toBeUndefined();
  });

  it('a short list keeps its own results first and never repeats them', async () => {
    const r = await explore(`${SYLHET}&radius=3&suggest=true`);
    expect(all(r).map((v) => v.id)).toEqual([near.id]);
    const ids = r.suggested.flatMap((g: Json) => g.items.map((v: Json) => v.id));
    expect(ids).toContain(far.id);
    expect(ids).not.toContain(near.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('paused turfs are never suggested', async () => {
    const o = await newUser('owner');
    const p = await turf(o, 24.94, 91.8687, ['football']);
    const has = async () => ((await explore(`${SYLHET}&radius=3&sport=football&suggest=true`)).suggested as Json[]).some((g) => g.items.some((v: Json) => v.id === p.id));
    expect(await has()).toBe(true);
    const paused = await call('PUT', `/v1/owner/venues/${p.id}/booking-pause`, { paused: true }, o.accessToken);
    expect(paused.status, JSON.stringify(paused.json)).toBe(200);
    expect(await has()).toBe(false);
  });

  it('a search with no match still suggests turfs; one with a match does not', async () => {
    const none = await explore(`${SYLHET}&q=zzqqxx&suggest=true`);
    expect(all(none)).toEqual([]);
    expect(none.suggested[0].items[0].id).toBe(near.id);
    expect((await explore(`${SYLHET}&q=${encodeURIComponent(near.name)}&suggest=true`)).suggested).toBeUndefined();
  });

  it('no location set: popular turfs, without a distance', async () => {
    const r = await explore(`${SYLHET}&radius=1&located=false&suggest=true`);
    expect(all(r).length).toBeGreaterThan(1);
    expect(all(r).every((v) => v.distanceKm === null)).toBe(true);
  });

  it('play there again: past turfs only, with free times near the usual hour', async () => {
    const p = await newUser('player');
    expect((await call('GET', '/v1/me/play-again', undefined, p.accessToken)).json).toEqual({ items: [] });
    const once = (venueId: string, day: string, start: number) =>
      call('POST', '/v1/owner/bookings', { venueId, day, starts: [start], guestName: 'Karim', guestPhone: p.phone, guestEmail: p.email }, owner.accessToken, { 'Idempotency-Key': randomUUID() });
    // Walk-ins are limited per minute and the whole suite shares one address: wait and try again.
    const walkin = async (...a: Parameters<typeof once>) => {
      let res = await once(...a);
      for (let i = 0; res.status === 429 && i < 14; i++) {
        await new Promise((ok) => setTimeout(ok, 5000));
        res = await once(...a);
      }
      return res;
    };
    const past = await walkin(far.id, dayIn(-2), 20 * 60);
    expect(past.status, JSON.stringify(past.json)).toBe(200);
    await walkin(near.id, dayIn(2), 20 * 60); // still ahead: not "played" yet
    await walkin(far.id, dayIn(1), 20 * 60); // their usual time tomorrow is taken
    await call('GET', '/v1/me/bookings?limit=5', undefined, p.accessToken); // links walk-ins to the account
    const { items } = (await call('GET', '/v1/me/play-again', undefined, p.accessToken)).json;
    expect(items.map((x: Json) => x.venue.id)).toEqual([far.id]);
    expect(items[0].lastPlayed).toEqual({ day: dayIn(-2), start: 1200 });
    expect(items[0].times).toHaveLength(2);
    for (const t of items[0].times as Json[]) {
      expect(Math.abs(t.start - 1200)).toBeLessThanOrEqual(120);
      expect(t.id === `${far.id}:${dayIn(1)}:1200`).toBe(false);
      expect(t.price).toBeGreaterThan(0);
    }
    expect((await call('GET', '/v1/me/play-again')).status).toBe(401);
  }, 100_000);
});
