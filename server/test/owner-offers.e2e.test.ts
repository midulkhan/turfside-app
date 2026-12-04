/**
 * Offers: automatic discounts (no code).
 *  - The owner runs 10% off on one weekday morning; players see the lower price and "10% off" on
 *    those sessions only, the cart charges it, a promo code still works on top, and the owner's
 *    booking and offer stats show it.
 *  - Switching it off puts the price back for new carts; another owner can't touch it.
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
    name: `Offer ${role}`,
    phone,
    email: `of${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const dow = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const base = {
  name: 'Offer Arena',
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

d('offers', () => {
  it('takes 10% off chosen sessions for everyone, with a code on top', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const day = dayIn(5);
    const other = dayIn(6);

    // Bad input is refused.
    expect((await call('POST', '/v1/owner/offers', { name: 'Big', percent: 95 }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/offers', { name: 'Half', percent: 10, from: 420 }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/offers', { name: 'Back', percent: 10, from: 720, to: 420 }, o.accessToken)).status).toBe(400);

    const made = await call('POST', '/v1/owner/offers', { name: 'Morning deal', percent: 10, weekdays: [dow(day)], from: 420, to: 720 }, o.accessToken);
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    expect(made.json).toMatchObject({ name: 'Morning deal', percent: 10, weekdays: [dow(day)], from: 420, to: 720, state: 'live', bookings: 0 });

    // Players see it on that weekday's morning sessions only.
    const slots = (await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[];
    const morning = slots.find((s) => s.start === 480)!;
    const evening = slots.find((s) => s.start === 1200)!;
    expect(morning).toMatchObject({ price: 108000, offer: { percent: 10, was: 120000 } });
    expect(evening.price).toBe(120000);
    expect(evening.offer).toBeUndefined();
    const next = (await call('GET', `/v1/venues/${v.id}/slots?day=${other}`)).json.slots as Json[];
    expect(next.find((s) => s.start === 480)!.offer).toBeUndefined();

    // The cart charges it and says so; a promo code comes off the lower price.
    await call('POST', '/v1/owner/promos', { code: 'FIVE', kind: 'percent', value: 5 }, o.accessToken);
    const p = await newUser('player');
    const hold = (await call('POST', '/v1/holds', { slotIds: [morning.id, evening.id] }, p.accessToken, { 'Idempotency-Key': randomUUID() })).json;
    expect(hold.total).toBe(108000 + 120000);
    expect(hold.lines.find((l: Json) => l.amount === 108000).label).toMatch(/10% off$/);
    const coded = (await call('PUT', `/v1/holds/${hold.holdId}/promo`, { code: 'FIVE' }, p.accessToken)).json;
    expect(coded.total).toBe(228000 - 11400);
    expect(coded.lines.find((l: Json) => l.amount === 108000).label).toMatch(/10% off$/);

    const pay = await call('POST', '/v1/payments', { holdId: hold.holdId }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'action=pay',
    });
    const st = (await call('GET', `/v1/payments/${pay.json.paymentId}`, undefined, p.accessToken)).json;
    expect(st.status).toBe('confirmed');

    const ob = (await call('GET', `/v1/owner/bookings/${st.bookingId}`, undefined, o.accessToken)).json;
    expect(ob.offer).toEqual({ percent: 10, discount: 120 });
    const list = (await call('GET', '/v1/owner/offers', undefined, o.accessToken)).json.items as Json[];
    expect(list[0]).toMatchObject({ id: made.json.id, bookings: 1, discountGiven: 120 });

    // Switched off: the price is back for everyone.
    expect((await call('PATCH', `/v1/owner/offers/${made.json.id}`, { active: false }, o.accessToken)).json.state).toBe('off');
    const after = (await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[];
    expect(after.find((s) => s.start === 540)).toMatchObject({ price: 120000 });
    expect(after.find((s) => s.start === 540)!.offer).toBeUndefined();

    // Someone else's.
    const o2 = await newUser('owner');
    expect((await call('PATCH', `/v1/owner/offers/${made.json.id}`, { active: true }, o2.accessToken)).status).toBe(404);
    expect((await call('GET', '/v1/owner/offers', undefined, o2.accessToken)).json.items).toEqual([]);
    expect((await call('POST', '/v1/owner/offers', { name: 'Theirs', percent: 10, venueIds: [v.id] }, o2.accessToken)).status).toBe(404);
    // Used: deleting switches it off and keeps the record.
    expect((await call('DELETE', `/v1/owner/offers/${made.json.id}`, undefined, o.accessToken)).json).toEqual({ ok: true, switchedOff: true });
  });

  it('runs on chosen dates only, for chosen turfs', async () => {
    const o = await newUser('owner');
    const [a, b] = await Promise.all([
      call('POST', '/v1/owner/venues', { ...base, name: 'Offer A' }, o.accessToken),
      call('POST', '/v1/owner/venues', { ...base, name: 'Offer B' }, o.accessToken),
    ]);
    const day = dayIn(8);
    const made = await call('POST', '/v1/owner/offers', { name: 'Eid week', percent: 20, venueIds: [a.json.id], startsOn: day, endsOn: day }, o.accessToken);
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    const on = (await call('GET', `/v1/venues/${a.json.id}/slots?day=${day}`)).json.slots as Json[];
    expect(on[0]).toMatchObject({ price: 96000, offer: { percent: 20, was: 120000 } });
    expect(((await call('GET', `/v1/venues/${a.json.id}/slots?day=${dayIn(9)}`)).json.slots as Json[])[0].offer).toBeUndefined();
    expect(((await call('GET', `/v1/venues/${b.json.id}/slots?day=${day}`)).json.slots as Json[])[0].offer).toBeUndefined();
    // Unused: deleting removes it.
    expect((await call('DELETE', `/v1/owner/offers/${made.json.id}`, undefined, o.accessToken)).json).toEqual({ ok: true, switchedOff: false });
    expect((await call('GET', '/v1/owner/offers', undefined, o.accessToken)).json.items).toEqual([]);
  });
});
