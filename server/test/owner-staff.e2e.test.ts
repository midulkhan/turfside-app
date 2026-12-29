/**
 * Staff on the TurfSides Partner app: the owner adds staff by email; staff sign in with a code
 * and can scan, check in, add walk-ins and see bookings for the owner's turfs, but not money,
 * prices, settings, cancellations or other staff. Removing them signs them out.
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
    name: `Staff ${role}`,
    phone,
    email: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
    refreshToken: string;
    user: Json;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Staff Test Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};
async function pay(token: string, slotIds: string[]) {
  const hold = await call('POST', '/v1/holds', { slotIds }, token);
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const p = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${p.json.paymentId}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'action=pay',
  });
  expect((await call('GET', `/v1/payments/${p.json.paymentId}`, undefined, token)).json.status).toBe('confirmed');
}

const freshEmail = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@test.turfsides.dev`;
async function emailSignIn(email: string) {
  const s = await call('POST', '/v1/owner/auth/email/start', { email });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return (await call('POST', '/v1/owner/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).json as { accessToken: string };
}

d('partner staff', () => {
  it('staff work the gate and walk-ins for their owner, and nothing more', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const email = freshEmail('staff');

    // Only valid input; the owner's own email can't be staff.
    expect((await call('POST', '/v1/owner/staff', { name: 'S', email }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/staff', { name: 'Self', email: o.user.email }, o.accessToken)).status).toBe(400);
    const add = await call('POST', '/v1/owner/staff', { name: 'Gate Rafi', email }, o.accessToken);
    expect(add.status, JSON.stringify(add.json)).toBe(200);
    expect(add.json).toMatchObject({ name: 'Gate Rafi', email, access: 'staff' }); // the default
    expect((await call('POST', '/v1/owner/staff', { name: 'Gate Rafi', email }, o.accessToken)).status).toBe(409);
    // Someone with their own turfs can't be staff.
    const other = await newUser('owner');
    await call('POST', '/v1/owner/venues', { ...base, name: 'Other Arena' }, other.accessToken);
    expect((await call('POST', '/v1/owner/staff', { name: 'Other', email: other.user.email }, o.accessToken)).status).toBe(409);

    // The invite says where to sign in and where to get the app.
    const invite = ((await call('GET', '/v1/test/emails')).json.partner as Json[]).find((m) => m.to === email);
    expect(invite?.text).toContain('https://partner.turfsides.com/login');
    expect(invite?.text).toContain('https://apps.apple.com/app/id6847484656');

    const s = await emailSignIn(email);
    expect((await call('GET', '/v1/owner/role', undefined, s.accessToken)).json).toMatchObject({ role: 'staff', owner: { id: o.user.id } });
    expect((await call('GET', '/v1/owner/role', undefined, o.accessToken)).json).toMatchObject({ role: 'owner', owner: null });

    // What staff can do, on the owner's turf.
    const venues = (await call('GET', '/v1/owner/venues', undefined, s.accessToken)).json as Json[];
    expect(venues.map((x) => x.id)).toEqual([v.id]);
    const day = dayIn(4);
    expect((await call('GET', `/v1/owner/venues/${v.id}/day?day=${day}`, undefined, s.accessToken)).status).toBe(200);
    const w = await call('POST', '/v1/owner/bookings', { venueId: v.id, day, starts: [480], guestName: 'Walk Karim', guestPhone: '01711000991', guestEmail: freshEmail('walk') }, s.accessToken);
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    const bid = w.json.bookings[0].id;
    const seen = await call('GET', `/v1/owner/bookings/${bid}`, undefined, s.accessToken);
    expect(seen.status).toBe(200);
    expect(seen.json.earning).toBeUndefined(); // no owner money for staff
    expect(((await call('GET', `/v1/owner/bookings?venueId=${v.id}`, undefined, s.accessToken)).json.items as Json[]).every((b) => b.earning === undefined)).toBe(true);
    expect((await call('GET', `/v1/owner/bookings/${bid}`, undefined, o.accessToken)).json.earning).toBeDefined();
    // The day sheet doesn't carry it either; the owner's day sheet does.
    const sheetOf = async (token: string) =>
      ((await call('GET', `/v1/owner/venues/${v.id}/day?day=${day}`, undefined, token)).json.sessions as Json[]).filter((x) => x.booking);
    expect((await sheetOf(s.accessToken)).every((x) => x.booking.earning === undefined)).toBe(true);
    expect((await sheetOf(o.accessToken)).some((x) => x.booking.earning !== undefined)).toBe(true);
    const t = (await call('GET', `/v1/owner/bookings/${bid}/ticket`, undefined, s.accessToken)).json;
    // Staff can scan it (it's days away, so it can't be checked in yet).
    expect((await call('POST', '/v1/passes/verify', { token: t.pass }, s.accessToken)).json).toMatchObject({ ok: false, booking: { status: 'confirmed' }, early: { message: expect.any(String) } });

    // What stays with the owner.
    const no = async (method: string, path: string, body?: unknown) => (await call(method, path, body, s.accessToken)).status;
    expect(await no('GET', `/v1/owner/stats?from=${day}&to=${day}`)).toBe(403);
    expect(await no('GET', '/v1/owner/earnings?range=7d')).toBe(403);
    expect(await no('GET', '/v1/owner/payouts')).toBe(403);
    expect(await no('PUT', `/v1/owner/venues/${v.id}`, base)).toBe(403);
    expect(await no('POST', '/v1/owner/venues', base)).toBe(403);
    expect(await no('POST', `/v1/owner/bookings/${bid}/cancel`, { reason: 'x' })).toBe(403);
    expect(await no('PATCH', `/v1/owner/bookings/${bid}`, { amount: 1 })).toBe(403);
    expect(await no('POST', '/v1/owner/blocks', { venueId: v.id, from: day })).toBe(403);
    // The swimming pool, the same way: they see the day and add people; settings, changes and closing are the owner's.
    expect((await call('GET', '/v1/owner/pools', undefined, s.accessToken)).status).toBe(200);
    const noPool = '/v1/owner/venues/v_none/pool';
    expect((await call('GET', noPool, undefined, s.accessToken)).status).toBe(404); // allowed in; no such turf
    expect(await no('PUT', noPool, {})).toBe(403);
    expect(await no('POST', `${noPool}/closures`, {})).toBe(403);
    expect(await no('PATCH', '/v1/owner/pool-bookings/00000000-0000-4000-8000-000000000000', { people: 2 })).toBe(403);
    expect(await no('POST', '/v1/owner/pool-bookings/00000000-0000-4000-8000-000000000000/cancel', {})).toBe(403);
    expect(await no('GET', '/v1/owner/staff')).toBe(403);
    expect(await no('POST', '/v1/owner/staff', { name: 'Friend', email: freshEmail('f') })).toBe(403);
    // Their own account still works.
    expect((await call('GET', '/v1/owner/me', undefined, s.accessToken)).status).toBe(200);

    // The owner sees them, removes them: signed out, and no access to the turf any more.
    const list = (await call('GET', '/v1/owner/staff', undefined, o.accessToken)).json as Json[];
    expect(list).toEqual([expect.objectContaining({ id: add.json.id, name: 'Gate Rafi' })]);
    expect((await call('DELETE', `/v1/owner/staff/${add.json.id}`, undefined, o.accessToken)).status).toBe(200);
    expect((await call('GET', '/v1/owner/venues', undefined, s.accessToken)).status).toBe(401);
    expect((await call('GET', `/v1/owner/bookings/${bid}`, undefined, s.accessToken)).status).toBe(401);
    expect((await call('GET', '/v1/owner/staff', undefined, o.accessToken)).json).toEqual([]);
  });

  it('full access: everything but the payout account and the team, until the owner turns it off', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const email = freshEmail('full');
    const add = await call('POST', '/v1/owner/staff', { name: 'Full Nila', email, access: 'full' }, o.accessToken);
    expect(add.json, JSON.stringify(add.json)).toMatchObject({ name: 'Full Nila', access: 'full' });
    const s = await emailSignIn(email);
    // From another address: adding staff is limited to 10 a minute per address, and the tests share one.
    const as = async (method: string, path: string, body?: unknown) => call(method, path, body, s.accessToken, { 'X-Forwarded-For': '10.20.30.40' });
    expect((await as('GET', '/v1/owner/role')).json).toMatchObject({ role: 'staff', access: 'full', owner: { id: o.user.id } });

    // Money, prices, bookings, closures, on the owner's turf.
    const day = dayIn(5);
    expect((await as('GET', `/v1/owner/stats?from=${day}&to=${day}`)).status).toBe(200);
    expect((await as('GET', '/v1/owner/earnings?range=7d')).status).toBe(200);
    expect((await as('GET', '/v1/owner/payouts')).status).toBe(200);
    expect((await as('GET', '/v1/owner/customers')).status).toBe(200);
    expect((await as('PUT', `/v1/owner/venues/${v.id}`, { ...base, pricing: { hourly: 1500 } })).status).toBe(200);
    const w = await as('POST', '/v1/owner/bookings', { venueId: v.id, day, starts: [480], guestName: 'Walk Rahim', guestPhone: '01711000992' });
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    expect(w.json.bookings[0].earning).toBeDefined();
    expect((await as('POST', `/v1/owner/bookings/${w.json.bookings[0].id}/cancel`, { reason: 'x' })).status).toBe(200);
    // A turf they add belongs to the owner.
    const v2 = await as('POST', '/v1/owner/venues', { ...base, name: 'Second Arena' });
    expect(v2.status, JSON.stringify(v2.json)).toBe(200);
    expect(((await call('GET', '/v1/owner/venues', undefined, o.accessToken)).json as Json[]).map((x) => x.id)).toContain(v2.json.id);

    // Never: where the money goes, or who is on the team (their own access included).
    const acct = { method: 'bkash', accountName: 'Nila', accountNumber: '01711000992' };
    for (const [m, p, b] of [
      ['GET', '/v1/owner/payout-account'],
      ['PUT', '/v1/owner/payout-account', acct],
      ['DELETE', '/v1/owner/payout-account'],
      ['GET', '/v1/owner/payout-account/history'],
      ['GET', '/v1/owner/staff'],
      ['POST', '/v1/owner/staff', { name: 'Friend', email: freshEmail('f'), access: 'full' }],
      ['PATCH', `/v1/owner/staff/${add.json.id}`, { access: 'full' }],
      ['DELETE', `/v1/owner/staff/${add.json.id}`],
    ] as [string, string, unknown?][])
      expect((await as(m, p, b)).status, `${m} ${p}`).toBe(403);

    expect((await call('PATCH', `/v1/owner/staff/${add.json.id}`, { access: 'boss' }, o.accessToken)).status).toBe(400);
    // Another owner can't touch them; their own owner turns it off, and it applies at once.
    const other = await newUser('owner');
    expect((await call('PATCH', `/v1/owner/staff/${add.json.id}`, { access: 'staff' }, other.accessToken)).status).toBe(404);
    expect((await call('PATCH', `/v1/owner/staff/${add.json.id}`, { access: 'staff' }, o.accessToken)).json).toMatchObject({ access: 'staff' });
    expect((await as('GET', '/v1/owner/earnings?range=7d')).status).toBe(403);
    expect((await as('PUT', `/v1/owner/venues/${v.id}`, base)).status).toBe(403);
    expect((await as('GET', '/v1/owner/bookings')).status).toBe(200);
    expect((await as('GET', '/v1/owner/role')).json).toMatchObject({ access: 'staff' });
    expect((await call('PATCH', `/v1/owner/staff/${add.json.id}`, { access: 'full' }, o.accessToken)).status).toBe(200);
    expect((await as('GET', '/v1/owner/earnings?range=7d')).status).toBe(200);
  });
});
