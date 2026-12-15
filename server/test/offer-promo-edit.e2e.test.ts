/**
 * Editing offers and promo codes (PUT, the dashboard's Edit): every field can change, with the
 * same checks as creating; the price players see follows at once; another owner can't edit them.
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
  name: 'Edit Test Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200, specialDates: special },
});
const slotsOn = async (venueId: string, day: string) => (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];

d('edit offers and promo codes', () => {
  it('a promo code can be changed after it is made', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base(), o.accessToken)).json;
    const c = (await call('POST', '/v1/owner/promos', { code: 'EID10', kind: 'percent', value: 10, maxUses: 5 }, o.accessToken)).json;
    await call('POST', '/v1/owner/promos', { code: 'TAKEN', kind: 'percent', value: 5 }, o.accessToken);
    await call('PATCH', `/v1/owner/promos/${c.id}`, { active: false }, o.accessToken);

    const e = await call(
      'PUT',
      `/v1/owner/promos/${c.id}`,
      { code: 'eid200', kind: 'amount', value: 200, venueIds: [v.id], startsOn: dayIn(1), endsOn: dayIn(9), maxUses: 50, perPlayer: 2, minSpend: 1000 },
      o.accessToken,
    );
    expect(e.status, JSON.stringify(e.json)).toBe(200);
    expect(e.json).toMatchObject({ id: c.id, code: 'EID200', kind: 'amount', value: 200, venueIds: [v.id], startsOn: dayIn(1), endsOn: dayIn(9), maxUses: 50, perPlayer: 2, minSpend: 1000, active: false, state: 'off' });
    const list = (await call('GET', '/v1/owner/promos', undefined, o.accessToken)).json.items as Json[];
    expect(list.find((p) => p.id === c.id)).toMatchObject({ code: 'EID200', value: 200 });

    // Same checks as creating.
    expect((await call('PUT', `/v1/owner/promos/${c.id}`, { code: 'TAKEN', kind: 'percent', value: 10 }, o.accessToken)).status).toBe(409);
    expect((await call('PUT', `/v1/owner/promos/${c.id}`, { code: 'BIG', kind: 'percent', value: 95 }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', `/v1/owner/promos/${c.id}`, { code: 'BAD', kind: 'percent', value: 10, startsOn: dayIn(5), endsOn: dayIn(2) }, o.accessToken)).status).toBe(400);
    // Not theirs.
    const o2 = await newUser('owner');
    expect((await call('PUT', `/v1/owner/promos/${c.id}`, { code: 'MINE', kind: 'percent', value: 10 }, o2.accessToken)).status).toBe(404);
    expect((await call('PUT', `/v1/owner/promos/${c.id}`, { code: 'MINE', kind: 'percent', value: 10, venueIds: [v.id] }, o2.accessToken)).status).toBe(404);
  });

  it('an offer can be changed after it is made, and prices follow at once', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base(), o.accessToken)).json;
    const day = dayIn(3);
    const made = (await call('POST', '/v1/owner/offers', { name: 'Mornings', percent: 10, from: 420, to: 600 }, o.accessToken)).json;
    expect((await slotsOn(v.id, day)).find((s) => s.start === 420)).toMatchObject({ price: 108000 });

    const e = await call('PUT', `/v1/owner/offers/${made.id}`, { name: 'All day 25', percent: 25, venueIds: [v.id], endsOn: dayIn(20) }, o.accessToken);
    expect(e.status, JSON.stringify(e.json)).toBe(200);
    expect(e.json).toMatchObject({ id: made.id, name: 'All day 25', percent: 25, venueIds: [v.id], from: null, to: null, endsOn: dayIn(20), active: true, bookings: 0 });
    const slots = await slotsOn(v.id, day);
    expect(slots.find((s) => s.start === 420)).toMatchObject({ price: 90000, offer: { percent: 25 } });
    expect(slots.find((s) => s.start === 1260)).toMatchObject({ price: 90000 });

    expect((await call('PUT', `/v1/owner/offers/${made.id}`, { name: 'Big', percent: 95 }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', `/v1/owner/offers/${made.id}`, { name: 'Half', percent: 10, from: 420 }, o.accessToken)).status).toBe(400);
    const o2 = await newUser('owner');
    expect((await call('PUT', `/v1/owner/offers/${made.id}`, { name: 'Mine', percent: 10 }, o2.accessToken)).status).toBe(404);
  });
});
