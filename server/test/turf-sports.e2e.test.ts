/**
 * What a turf can be booked for (football, cricket, badminton; one or more): saved by the owner,
 * shown to players, and a filter in explore. Pitch sizes stay required whatever the sports.
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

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
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, {
    name: `Promo ${role}`,
    phone,
    email: `pr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = (special: Record<string, number> = {}) => ({
  name: 'Sports Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200, specialDates: special },
});
d('turf sports', () => {
  it('owners pick one or more sports, and players see and filter by them', async () => {
    const o = await newUser('owner');
    // Older clients send no sports: football.
    const old = (await call('POST', '/v1/owner/venues', base(), o.accessToken)).json;
    expect(old.sports).toEqual(['football']);

    const multi = await call('POST', '/v1/owner/venues', { ...base(), sports: ['cricket', 'badminton'] }, o.accessToken);
    expect(multi.status, JSON.stringify(multi.json)).toBe(200);
    expect(multi.json).toMatchObject({ sports: ['cricket', 'badminton'], formats: ['5-a-side'] });

    // A pitch size is needed whatever the sports; unknown sports and none at all are refused.
    const noSize = await call('POST', '/v1/owner/venues', { ...base(), sports: ['cricket'], formats: [] }, o.accessToken);
    expect(noSize.status).toBe(400);
    expect(noSize.json.error.field).toBe('formats');
    expect((await call('POST', '/v1/owner/venues', { ...base(), sports: ['tennis'] }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/venues', { ...base(), sports: [] }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/venues', { ...base(), formats: [] }, o.accessToken)).status).toBe(400);

    // Saving without sports keeps them; with sports changes them.
    const kept = await call('PUT', `/v1/owner/venues/${multi.json.id}`, base(), o.accessToken);
    expect(kept.status, JSON.stringify(kept.json)).toBe(200);
    expect(kept.json.sports).toEqual(['cricket', 'badminton']);
    const changed = await call('PUT', `/v1/owner/venues/${old.id}`, { ...base(), sports: ['football', 'badminton'] }, o.accessToken);
    expect(changed.json.sports).toEqual(['football', 'badminton']);

    // Players: on the turf, in explore, and the sport filter.
    expect((await call('GET', `/v1/venues/${multi.json.id}`)).json.sports).toEqual(['cricket', 'badminton']);
    const ex = async (sport: string) => {
      const r = (await call('GET', `/v1/venues/explore?lat=23.75&lng=90.39&q=Sports%20Arena&sport=${sport}`)).json;
      return [...r.near, ...r.further].map((x: Json) => x.id as string);
    };
    expect(await ex('badminton')).toEqual(expect.arrayContaining([multi.json.id, old.id]));
    expect(await ex('cricket')).toContain(multi.json.id);
    expect(await ex('cricket')).not.toContain(old.id);
    expect(await ex('football')).toContain(old.id);
    expect(await ex('football')).not.toContain(multi.json.id);

    // Checkout says what the turf is booked for too (the app shows "Cricket", not a football pitch size).
    const p = await newUser('player');
    const hold = await call('POST', '/v1/holds', { slotId: `${multi.json.id}:${dayIn(1)}:600` }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(hold.status, JSON.stringify(hold.json)).toBe(200);
    expect(hold.json.venue.sports).toEqual(['cricket', 'badminton']);
  });
});
