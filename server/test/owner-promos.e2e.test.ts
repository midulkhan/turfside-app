/**
 * Promo codes and special-day prices from the TurfSides Partner app.
 *  - The owner makes a code; a player puts it on their cart at checkout; the discount comes off
 *    the turf's price (and so off the owner's earning); limits, dates and minimum spend hold.
 *  - A special-day price beats the usual price on that date.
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
  name: 'Promo Test Arena',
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
  return st.json.bookingId as string;
}

d('promo codes', () => {
  it('owner makes a code; a player uses it once; the turf gets the discounted price', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base(), o.accessToken)).json;
    expect(v.id).toBeTruthy();

    // Bad codes.
    expect((await call('POST', '/v1/owner/promos', { code: 'no spaces', kind: 'percent', value: 10 }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/promos', { code: 'BIG', kind: 'percent', value: 95 }, o.accessToken)).status).toBe(400);

    const c = await call('POST', '/v1/owner/promos', { code: 'eid10', kind: 'percent', value: 10, maxUses: 5 }, o.accessToken);
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json).toMatchObject({ code: 'EID10', kind: 'percent', value: 10, state: 'live', uses: 0 });
    expect((await call('POST', '/v1/owner/promos', { code: 'EID10', kind: 'amount', value: 100 }, o.accessToken)).status).toBe(409);
    await call('POST', '/v1/owner/promos', { code: 'BIGSPEND', kind: 'amount', value: 300, minSpend: 3000 }, o.accessToken);

    const p = await newUser('player');
    const slots = await slotsOn(v.id, dayIn(4));
    const hold = await call('POST', '/v1/holds', { slotIds: [slots[1].id, slots[2].id] }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(hold.status, JSON.stringify(hold.json)).toBe(200);
    expect(hold.json.total).toBe(240000);

    // Wrong code, a code for a bigger booking.
    expect((await call('PUT', `/v1/holds/${hold.json.holdId}/promo`, { code: 'NOPE' }, p.accessToken)).status).toBe(400);
    const big = await call('PUT', `/v1/holds/${hold.json.holdId}/promo`, { code: 'bigspend' }, p.accessToken);
    expect(big.status).toBe(400);
    expect(big.json.error.message).toContain('3,000');

    const on = await call('PUT', `/v1/holds/${hold.json.holdId}/promo`, { code: ' eid10 ' }, p.accessToken);
    expect(on.status, JSON.stringify(on.json)).toBe(200);
    expect(on.json.total).toBe(216000);
    expect(on.json.promo).toEqual({ code: 'EID10', discount: 24000 });
    expect(on.json.lines.at(-1)).toEqual({ label: 'Promo EID10', amount: -24000 });
    expect(on.json.slots.map((s: Json) => s.price)).toEqual([120000, 120000]); // each slot's own price

    // Take it off and put it back: same price each time.
    expect((await call('DELETE', `/v1/holds/${hold.json.holdId}/promo`, undefined, p.accessToken)).json.total).toBe(240000);
    expect((await call('PUT', `/v1/holds/${hold.json.holdId}/promo`, { code: 'EID10' }, p.accessToken)).json.total).toBe(216000);

    // One slot leaves the cart: the code is worked out again on what's left.
    const left = await call('DELETE', `/v1/holds/${hold.json.holdId}/slots/${encodeURIComponent(slots[2].id)}`, undefined, p.accessToken);
    expect(left.status, JSON.stringify(left.json)).toBe(200);
    expect(left.json.hold.total).toBe(108000);
    expect(left.json.hold.promo).toEqual({ code: 'EID10', discount: 12000 });

    const bookingId = await pay(p.accessToken, hold.json.holdId);
    const ob = (await call('GET', `/v1/owner/bookings/${bookingId}`, undefined, o.accessToken)).json;
    expect(ob.amount).toBe(1080);
    expect(ob.earning.price).toBe(1080); // the owner's earning is on the discounted price

    const list = (await call('GET', '/v1/owner/promos', undefined, o.accessToken)).json.items as Json[];
    expect(list.find((x) => x.code === 'EID10')).toMatchObject({ uses: 1, discountGiven: 120, sales: 1080 });

    // Once per player.
    const again = await call('POST', '/v1/holds', { slotIds: [slots[5].id] }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    const used = await call('PUT', `/v1/holds/${again.json.holdId}/promo`, { code: 'EID10' }, p.accessToken);
    expect(used.status).toBe(400);
    expect(used.json.error.message).toContain('already used');
    await call('DELETE', `/v1/holds/${again.json.holdId}`, undefined, p.accessToken);

    // Switched off: nobody can use it; a used code is switched off instead of deleted.
    const id = list.find((x) => x.code === 'EID10')!.id;
    expect((await call('PATCH', `/v1/owner/promos/${id}`, { active: false }, o.accessToken)).json.state).toBe('off');
    const p2 = await newUser('player');
    const h2 = await call('POST', '/v1/holds', { slotIds: [slots[7].id] }, p2.accessToken, { 'Idempotency-Key': randomUUID() });
    expect((await call('PUT', `/v1/holds/${h2.json.holdId}/promo`, { code: 'EID10' }, p2.accessToken)).status).toBe(400);
    await call('DELETE', `/v1/holds/${h2.json.holdId}`, undefined, p2.accessToken);
    expect((await call('DELETE', `/v1/owner/promos/${id}`, undefined, o.accessToken)).json).toEqual({ deleted: false, switchedOff: true });

    // Another owner's code doesn't work here, and they can't see or change this owner's codes.
    const o2 = await newUser('owner');
    await call('POST', '/v1/owner/promos', { code: 'OTHER50', kind: 'percent', value: 50 }, o2.accessToken);
    const h3 = await call('POST', '/v1/holds', { slotIds: [slots[8].id] }, p2.accessToken, { 'Idempotency-Key': randomUUID() });
    expect((await call('PUT', `/v1/holds/${h3.json.holdId}/promo`, { code: 'OTHER50' }, p2.accessToken)).status).toBe(400);
    await call('DELETE', `/v1/holds/${h3.json.holdId}`, undefined, p2.accessToken);
    expect((await call('PATCH', `/v1/owner/promos/${id}`, { active: true }, o2.accessToken)).status).toBe(404);
    expect((await call('GET', '/v1/owner/promos', undefined, o2.accessToken)).json.items).toHaveLength(1);

    // An amount off bigger than the cart takes at most 90%: never a free (unpayable) cart.
    await call('POST', '/v1/owner/promos', { code: 'HUGE', kind: 'amount', value: 50_000 }, o.accessToken);
    const p3 = await newUser('player');
    const h4 = await call('POST', '/v1/holds', { slotIds: [slots[9].id] }, p3.accessToken, { 'Idempotency-Key': randomUUID() });
    const huge = await call('PUT', `/v1/holds/${h4.json.holdId}/promo`, { code: 'HUGE' }, p3.accessToken);
    expect(huge.status, JSON.stringify(huge.json)).toBe(200);
    expect(huge.json.total).toBe(12000);
    expect(huge.json.promo).toEqual({ code: 'HUGE', discount: 108000 });
    await call('DELETE', `/v1/holds/${h4.json.holdId}`, undefined, p3.accessToken);
  });

  it('a special-day price beats the usual price on that date', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base({ [dayIn(6)]: 2000 }), o.accessToken)).json;
    expect((await slotsOn(v.id, dayIn(6)))[0].price).toBe(200000);
    expect((await slotsOn(v.id, dayIn(5)))[0].price).toBe(120000);
  });
});
