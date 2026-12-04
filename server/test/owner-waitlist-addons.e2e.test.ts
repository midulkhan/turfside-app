/**
 * Waitlist and add-ons.
 *  - A player waits on a booked session; the partner day sheet shows it; when the booking is
 *    cancelled, the player is told (a notification) and leaves the list.
 *  - The owner sells extras; a player adds them at checkout with a promo code; the cart, the
 *    payment and the owner's booking all agree.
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
    name: `Wait ${role}`,
    phone,
    email: `wa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Waitlist Arena',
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
async function pay(token: string, holdId: string) {
  const p = await call('POST', '/v1/payments', { holdId }, token, { 'Idempotency-Key': randomUUID() });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  await fetch(`${API}/v1/payments/simulate/${p.json.paymentId}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'action=pay',
  });
  const st = await call('GET', `/v1/payments/${p.json.paymentId}`, undefined, token);
  expect(st.json.status).toBe('confirmed');
  return { bookingId: st.json.bookingId as string, amount: p.json.amount as number | undefined };
}

d('waitlist', () => {
  it('a player waits on a booked time and is told when it frees up', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const [a, b] = await Promise.all([newUser('player'), newUser('player')]);
    const day = dayIn(5);
    const slot = ((await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[])[3];

    // Free: nothing to wait for.
    expect((await call('PUT', `/v1/venues/${v.id}/waitlist`, { day, start: slot.start }, b.accessToken)).status).toBe(400);

    const hold = await call('POST', '/v1/holds', { slotIds: [slot.id] }, a.accessToken, { 'Idempotency-Key': randomUUID() });
    const { bookingId } = await pay(a.accessToken, hold.json.holdId);

    const w = await call('PUT', `/v1/venues/${v.id}/waitlist`, { day, start: slot.start }, b.accessToken);
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    expect(w.json.items).toEqual([{ venueId: v.id, day, start: slot.start }]);
    expect((await call('PUT', `/v1/venues/${v.id}/waitlist`, { day, start: slot.start })).status).toBe(401);

    const sheet = (await call('GET', `/v1/owner/venues/${v.id}/day?day=${day}`, undefined, o.accessToken)).json;
    expect(sheet.sessions.find((s: Json) => s.kind === 'booking' && s.start === slot.start).waiting).toBe(1);

    // The booking is cancelled: the waiting player hears and leaves the list.
    expect((await call('POST', `/v1/owner/bookings/${bookingId}/cancel`, { reason: 'Team can’t come' }, o.accessToken)).status).toBe(200);
    const news = (await call('GET', '/v1/me/notifications', undefined, b.accessToken)).json;
    const items = (news.items ?? news) as Json[];
    expect(items.find((n) => n.title === 'A slot you wanted is free')).toBeTruthy();
    expect((await call('GET', '/v1/me/waitlist', undefined, b.accessToken)).json.items).toEqual([]);
  });
});

d('add-ons', () => {
  it('owner sells extras; a player adds them with a promo code; everything adds up', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    expect((await call('POST', `/v1/owner/venues/${v.id}/addons`, { name: 'B', price: 100 }, o.accessToken)).status).toBe(400);
    const bibs = (await call('POST', `/v1/owner/venues/${v.id}/addons`, { name: 'Bibs', price: 100 }, o.accessToken)).json;
    const ball = (await call('POST', `/v1/owner/venues/${v.id}/addons`, { name: 'Match ball', price: 150 }, o.accessToken)).json;
    const gone = (await call('POST', `/v1/owner/venues/${v.id}/addons`, { name: 'Referee', price: 500, active: false }, o.accessToken)).json;
    expect((await call('GET', `/v1/owner/venues/${v.id}/addons`, undefined, o.accessToken)).json.items).toHaveLength(3);
    await call('POST', '/v1/owner/promos', { code: 'TEN', kind: 'percent', value: 10 }, o.accessToken);

    const p = await newUser('player');
    const slots = (await call('GET', `/v1/venues/${v.id}/slots?day=${dayIn(6)}`)).json.slots as Json[];
    const hold = (await call('POST', '/v1/holds', { slotIds: [slots[1].id, slots[2].id] }, p.accessToken, { 'Idempotency-Key': randomUUID() })).json;
    expect(hold.addons.available.map((a: Json) => a.name)).toEqual(['Bibs', 'Match ball']); // switched-off extras aren't sold

    expect((await call('PUT', `/v1/holds/${hold.holdId}/addons`, { items: [{ id: gone.id, qty: 1 }] }, p.accessToken)).status).toBe(400);
    const withExtras = await call('PUT', `/v1/holds/${hold.holdId}/addons`, { items: [{ id: bibs.id, qty: 2 }, { id: ball.id, qty: 1 }] }, p.accessToken);
    expect(withExtras.status, JSON.stringify(withExtras.json)).toBe(200);
    expect(withExtras.json.total).toBe(240000 + 20000 + 15000);
    expect(withExtras.json.lines).toEqual(
      expect.arrayContaining([
        { label: 'Bibs × 2', amount: 20000 },
        { label: 'Match ball', amount: 15000 },
      ]),
    );
    expect(withExtras.json.addons.chosen).toEqual([{ id: bibs.id, qty: 2 }, { id: ball.id, qty: 1 }]);

    // A promo code is on everything; taking an extra out keeps the code.
    expect((await call('PUT', `/v1/holds/${hold.holdId}/promo`, { code: 'TEN' }, p.accessToken)).json.total).toBe(275000 - 27500);
    const fewer = await call('PUT', `/v1/holds/${hold.holdId}/addons`, { items: [{ id: ball.id, qty: 1 }] }, p.accessToken);
    expect(fewer.json.total).toBe(255000 - 25500);
    expect(fewer.json.promo).toEqual({ code: 'TEN', discount: 25500 });
    expect(fewer.json.slots.map((s: Json) => s.price)).toEqual([120000, 120000]);

    const { bookingId } = await pay(p.accessToken, hold.holdId);
    const ob = (await call('GET', `/v1/owner/bookings/${bookingId}`, undefined, o.accessToken)).json;
    expect(ob.amount).toBe(2295);
    expect(ob.addons).toEqual([{ name: 'Match ball', qty: 1, price: 150 }]);
    expect(ob.promo).toEqual({ code: 'TEN', discount: 255 });
    expect(ob.earning.price).toBe(2295);

    // Another owner can't touch these extras.
    const o2 = await newUser('owner');
    expect((await call('PATCH', `/v1/owner/addons/${bibs.id}`, { price: 1 }, o2.accessToken)).status).toBe(404);
    expect((await call('GET', `/v1/owner/venues/${v.id}/addons`, undefined, o2.accessToken)).status).toBe(404);
    expect((await call('DELETE', `/v1/owner/addons/${bibs.id}`, undefined, o.accessToken)).json).toEqual({ ok: true });
  });
});
