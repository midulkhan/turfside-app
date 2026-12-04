/**
 * Expenses and the daily summary (Partner app).
 *  - The owner notes what the turf spends; another owner can't see or delete it.
 *  - The summary for a day adds up app bookings (after the fee), walk-in money taken (and what's
 *    still owed), the expenses and what's left.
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
  name: 'Ledger Arena',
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

d('expenses and daily summary', () => {
  it('adds up a day', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;

    // An app booking, paid in full.
    const p = await newUser('player');
    const slot = ((await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[])[2];
    const hold = await call('POST', '/v1/holds', { slotIds: [slot.id] }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'action=pay',
    });
    expect((await call('GET', `/v1/payments/${pay.json.paymentId}`, undefined, p.accessToken)).json.status).toBe('confirmed');

    // A walk-in (2 hours, ৳2000) with ৳500 taken so far.
    const w = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day, starts: [1200, 1260], guestName: 'Rafi Ahmed', guestPhone: '01711000222', guestEmail: `w${randomUUID().slice(0, 8)}@test.turfsides.dev`, amount: 2000, paid: 500 },
      o.accessToken,
      { 'Idempotency-Key': randomUUID() },
    );
    expect(w.status, JSON.stringify(w.json)).toBe(200);

    // Expenses: bad ones are refused; one for this turf, one for every turf, one on another day.
    expect((await call('POST', '/v1/owner/expenses', { day, category: 'fun', amount: 10 }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/expenses', { day, category: 'other', amount: 0 }, o.accessToken)).status).toBe(400);
    const light = await call('POST', '/v1/owner/expenses', { venueId: v.id, day, category: 'electricity', amount: 350.5, note: 'Floodlights' }, o.accessToken);
    expect(light.status, JSON.stringify(light.json)).toBe(200);
    expect(light.json).toMatchObject({ venueId: v.id, venueName: 'Ledger Arena', day, category: 'electricity', amount: 350.5, note: 'Floodlights' });
    await call('POST', '/v1/owner/expenses', { day, category: 'staff', amount: 800 }, o.accessToken);
    const other = (await call('POST', '/v1/owner/expenses', { day: '2026-01-01', category: 'rent', amount: 5000 }, o.accessToken)).json;

    const list = (await call('GET', `/v1/owner/expenses?from=${day}&venueId=${v.id}`, undefined, o.accessToken)).json;
    expect(list.items).toHaveLength(2);
    expect(list.total).toBe(1150.5);

    const s = await call('GET', `/v1/owner/summary?from=${day}&venueId=${v.id}`, undefined, o.accessToken);
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    const sum = s.json;
    expect(sum.bookings).toMatchObject({ app: 1, walkin: 1, hours: 3 });
    expect(sum.app.price).toBe(1200);
    expect(sum.app.youGet).toBe(sum.app.price - sum.app.fee);
    expect(sum.walkin).toEqual({ price: 2000, taken: 500, due: 1500 });
    expect(sum.expenses).toBe(1150.5);
    expect(sum.income).toBe(sum.app.youGet + 500);
    expect(sum.net).toBeCloseTo(sum.income - 1150.5, 2);
    expect(sum.byCategory).toEqual([
      { category: 'staff', amount: 800 },
      { category: 'electricity', amount: 350.5 },
    ]);
    expect(sum.days).toEqual([{ day, income: sum.income, expenses: 1150.5, net: sum.net }]);

    // Collecting the rest moves it from "due" to "taken".
    await call('POST', `/v1/owner/bookings/${w.json.bookings[0].id}/collect`, {}, o.accessToken);
    expect((await call('GET', `/v1/owner/summary?from=${day}`, undefined, o.accessToken)).json.walkin).toEqual({ price: 2000, taken: 2000, due: 0 });

    // A week: one row a day.
    const week = (await call('GET', `/v1/owner/summary?from=${day}&to=${new Date(Date.parse(day) + 6 * 86400_000).toISOString().slice(0, 10)}`, undefined, o.accessToken)).json;
    expect(week.days).toHaveLength(7);
    expect((await call('GET', `/v1/owner/summary?from=2026-01-01&to=2026-12-31`, undefined, o.accessToken)).status).toBe(400);

    // Someone else's.
    const o2 = await newUser('owner');
    expect((await call('GET', `/v1/owner/expenses?from=${day}`, undefined, o2.accessToken)).json.items).toEqual([]);
    expect((await call('DELETE', `/v1/owner/expenses/${light.json.id}`, undefined, o2.accessToken)).status).toBe(404);
    expect((await call('GET', `/v1/owner/summary?from=${day}&venueId=${v.id}`, undefined, o2.accessToken)).status).toBe(404);
    expect((await call('DELETE', `/v1/owner/expenses/${other.id}`, undefined, o.accessToken)).json).toEqual({ ok: true });
  });
});
