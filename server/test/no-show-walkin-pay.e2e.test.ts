/**
 * Owner QA fixes (Dec 2026): mark a no-show (only once started, not checked in or cancelled; undo
 * works; money unchanged), walk-ins without an email, and how a walk-in paid at the counter.
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'X-Forwarded-For': '10.20.30.43', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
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
  name: 'No-show Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200, specialDates: special },
});
const walkin = (venueId: string, day: string, start: number, extra: Json = {}) => ({
  venueId,
  day,
  starts: [start],
  guestName: 'Karim Uddin',
  guestPhone: '01712345678',
  ...extra,
});

d('no-show and walk-in payment details', () => {
  it('walk-ins can skip the email and say how they paid', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base(), o.accessToken)).json;
    const a = await call('POST', '/v1/owner/bookings', walkin(v.id, dayIn(1), 420, { payMethod: 'bkash' }), o.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    expect(a.json.bookings[0]).toMatchObject({ source: 'walkin', payMethod: 'bkash', noShowAt: null, customer: { email: null } });
    const b = await call('POST', '/v1/owner/bookings', walkin(v.id, dayIn(1), 480, { guestEmail: '  ' }), o.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json.bookings[0]).toMatchObject({ payMethod: null, customer: { email: null } });
    // Older clients still send an email; a bad method is refused.
    const c = await call('POST', '/v1/owner/bookings', walkin(v.id, dayIn(1), 540, { guestEmail: 'k@test.turfsides.dev', payMethod: 'cash' }), o.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(c.json.bookings[0]).toMatchObject({ payMethod: 'cash', customer: { email: 'k@test.turfsides.dev' } });
    expect((await call('POST', '/v1/owner/bookings', walkin(v.id, dayIn(1), 600, { payMethod: 'cheque' }), o.accessToken)).status).toBe(400);
  });

  it('a no-show can be marked once the booking has started, and undone', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base(), o.accessToken)).json;
    const made = async (day: string, start: number) =>
      (await call('POST', '/v1/owner/bookings', walkin(v.id, day, start), o.accessToken, { 'Idempotency-Key': randomUUID() })).json.bookings[0] as Json;
    const past = await made(dayIn(-1), 420);
    const future = await made(dayIn(2), 420);

    const ns = await call('POST', `/v1/owner/bookings/${past.id}/no-show`, {}, o.accessToken);
    expect(ns.status, JSON.stringify(ns.json)).toBe(200);
    expect(ns.json.noShowAt).toBeTruthy();
    expect(ns.json).toMatchObject({ status: 'completed', amount: past.amount });
    expect((await call('GET', `/v1/owner/bookings/${past.id}`, undefined, o.accessToken)).json.noShowAt).toBe(ns.json.noShowAt);
    const undo = await call('POST', `/v1/owner/bookings/${past.id}/no-show`, { noShow: false }, o.accessToken);
    expect(undo.json.noShowAt).toBeNull();

    expect((await call('POST', `/v1/owner/bookings/${future.id}/no-show`, {}, o.accessToken)).status).toBe(409);
    await call('POST', `/v1/owner/bookings/${future.id}/cancel`, { reason: 'Rain' }, o.accessToken);
    expect((await call('POST', `/v1/owner/bookings/${future.id}/no-show`, {}, o.accessToken)).status).toBe(409);
    const checked = await made(dayIn(-1), 480);
    await call('POST', `/v1/owner/bookings/${checked.id}/check-in`, {}, o.accessToken);
    expect((await call('POST', `/v1/owner/bookings/${checked.id}/no-show`, {}, o.accessToken)).status).toBe(409);
    // Another owner can't.
    const o2 = await newUser('owner');
    expect((await call('POST', `/v1/owner/bookings/${past.id}/no-show`, {}, o2.accessToken)).status).toBe(404);
  });
});
