/**
 * Where a booking came from: the player website (browser, Origin header) is 'web', the phone apps
 * are 'app'. The owner list can show either, or both as "online".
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
    name: `Spend ${role}`,
    phone,
    email: `ex${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}
const day = new Date(Date.now() + 6 * 3600_000 + 4 * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Source Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
  status: 'published',
};

d('booking source', () => {
  it('website bookings are web, phone app bookings are app', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const slots = (await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[];
    const book = async (slot: Json, headers: Record<string, string>) => {
      const p = await newUser('player');
      const hold = await call('POST', '/v1/holds', { slotIds: [slot.id] }, p.accessToken, { 'Idempotency-Key': randomUUID(), ...headers });
      expect(hold.status, JSON.stringify(hold.json)).toBe(200);
      const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, p.accessToken, { 'Idempotency-Key': randomUUID() });
      await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'action=pay',
      });
    };
    await book(slots[2]!, {});
    await book(slots[4]!, { Origin: 'https://turfsides.com' });

    const list = async (source: string) =>
      ((await call('GET', `/v1/owner/bookings?venueId=${v.id}&group=ticket&sort=day_asc&source=${source}`, undefined, o.accessToken)).json.items as Json[]).map(
        (b) => [b.start, b.source],
      );
    const app = [slots[2]!.start, 'app'];
    const web = [slots[4]!.start, 'web'];
    expect(await list('all')).toEqual([app, web]);
    expect(await list('app')).toEqual([app, web]); // every online booking, as older apps expect
    expect(await list('mobile')).toEqual([app]);
    expect(await list('web')).toEqual([web]);
    expect(await list('walkin')).toEqual([]);
  });
});
