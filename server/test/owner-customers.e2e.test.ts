/**
 * Customers on the TurfSides Partner app: everyone who booked the owner's turfs, one row per
 * person (by phone), counting each booking once, with a private note and tag. Staff can't see it (not in STAFF_ROUTES).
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
async function newOwner() {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const s = await call('POST', '/v1/owner/auth/signup/start', {
    name: 'Customer Owner',
    phone,
    email: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
  });
  return (await call('POST', '/v1/owner/auth/signup/verify', { phone, code: s.json.devCode })).json as { accessToken: string };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Customer Test Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};

d('partner customers', () => {
  it('lists each customer once, counts bookings not slots, keeps a note and tag', async () => {
    const o = await newOwner();
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const phone = `017${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const walkin = (day: string, starts: number[], amount: number, p = phone, name = 'Karim Uddin') =>
      call(
        'POST',
        '/v1/owner/bookings',
        { venueId: v.id, day, starts, guestName: name, guestPhone: p, guestEmail: `k${randomUUID().slice(0, 8)}@test.turfsides.dev`, amount },
        o.accessToken,
        { 'Idempotency-Key': randomUUID() },
      );
    expect((await walkin(dayIn(2), [420, 480], 2000)).status).toBe(200); // two slots, one booking
    expect((await walkin(dayIn(3), [1020], 1200)).status).toBe(200);
    const other = await walkin(dayIn(3), [1080], 1500, `018${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, 'Rahim');
    expect(other.status).toBe(200);
    expect((await call('POST', `/v1/owner/bookings/${other.json.bookings[0].id}/cancel`, { reason: 'Rain' }, o.accessToken)).status).toBe(200);

    const list = await call('GET', '/v1/owner/customers?sort=spent', undefined, o.accessToken);
    expect(list.status).toBe(200);
    expect(list.json.total).toBe(2);
    const karim = list.json.items[0];
    expect(karim).toMatchObject({ name: 'Karim Uddin', bookings: 2, cancelled: 0, spent: 3200, lastDay: dayIn(3), firstDay: dayIn(2), tag: null });
    expect(karim.key).toBe(phone.slice(-10));
    expect(list.json.items[1]).toMatchObject({ name: 'Rahim', bookings: 0, cancelled: 1, spent: 0 });

    // Their bookings, by their key (three slots: two on one ticket, one on another).
    const theirs = (await call('GET', `/v1/owner/bookings?customer=${encodeURIComponent(karim.key)}`, undefined, o.accessToken)).json;
    expect(theirs.total).toBe(3);
    expect((theirs.items as { customer: { name: string } }[]).every((b) => b.customer.name === 'Karim Uddin')).toBe(true);
    expect((await call('GET', `/v1/owner/bookings?customer=${encodeURIComponent(karim.key)}`, undefined, (await newOwner()).accessToken)).json.total ?? 0).toBe(0);

    // Search by name or phone.
    expect((await call('GET', `/v1/owner/customers?q=${phone.slice(-6)}`, undefined, o.accessToken)).json.items).toHaveLength(1);
    expect((await call('GET', '/v1/owner/customers?q=rahim', undefined, o.accessToken)).json.items[0].name).toBe('Rahim');

    // A private note and tag.
    const n = await call('PUT', `/v1/owner/customers/${karim.key}/note`, { note: 'Pays cash, plays Fridays', tag: 'regular' }, o.accessToken);
    expect(n.status).toBe(200);
    expect((await call('GET', `/v1/owner/customers/${karim.key}`, undefined, o.accessToken)).json).toMatchObject({ note: 'Pays cash, plays Fridays', tag: 'regular' });
    expect((await call('GET', '/v1/owner/customers?tag=regular', undefined, o.accessToken)).json.total).toBe(1);
    expect((await call('PUT', `/v1/owner/customers/${karim.key}/note`, { tag: 'nope' }, o.accessToken)).status).toBe(400);

    // Another owner can't see or note them.
    const o2 = await newOwner();
    expect((await call('GET', `/v1/owner/customers/${karim.key}`, undefined, o2.accessToken)).status).toBe(404);
    expect((await call('PUT', `/v1/owner/customers/${karim.key}/note`, { note: 'x' }, o2.accessToken)).status).toBe(404);
    expect((await call('GET', '/v1/owner/customers', undefined, o2.accessToken)).json.total).toBe(0);

  });
});
