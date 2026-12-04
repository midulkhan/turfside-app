/**
 * Fixes from the Dec 2026 review, end to end on a fresh owner turf:
 *  - a walk-in with an advance: the player sees what was paid and what is due, never the turf's note;
 *    counter collection checks the due the app showed (no double counting on a retry);
 *  - the owner sees what a cancel would refund; after it the player's payment reads refund_pending;
 *  - checkout refuses a total the player didn't see (expectedAmount);
 *  - squads: one game time only; guests see no names;
 *  - refresh token rotation: two refreshes at once, only one wins.
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    redirect: 'manual',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newUser(role: 'player' | 'owner', name = `Fix ${role}`) {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const email = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, { name, phone, email, password: 'owner pass 123', role });
  const v = await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return { ...(v.json as { accessToken: string; refreshToken: string; user: Json }), email };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Review Fix Arena',
  area: 'Gulshan',
  city: 'Dhaka',
  address: 'Road 90, Gulshan 2, Dhaka',
  lat: 23.79,
  lng: 90.41,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 90, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};
async function turf(owner: { accessToken: string }, day: string) {
  const v = await call('POST', '/v1/owner/venues', base, owner.accessToken);
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  const slots = (await call('GET', `/v1/venues/${v.json.id}/slots?day=${day}`)).json.slots as Json[];
  return { id: v.json.id as string, slots };
}
async function pay(token: string, slotIds: string[]) {
  const hold = await call('POST', '/v1/holds', { slotIds }, token);
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const p = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, token, { 'Idempotency-Key': randomUUID() });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  await fetch(`${API}/v1/payments/simulate/${p.json.paymentId}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'action=pay',
  });
  const st = await call('GET', `/v1/payments/${p.json.paymentId}`, undefined, token);
  expect(st.json.status).toBe('confirmed');
  return { paymentId: p.json.paymentId as string, bookingId: st.json.bookingId as string };
}

d('review fixes', () => {
  it('walk-in with an advance: player sees paid and due, not the note; collect checks the due', async () => {
    const o = await newUser('owner');
    const p = await newUser('player', 'Walkin Player');
    const day = dayIn(5);
    const v = await turf(o, day);
    const walk = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day, starts: [420], guestName: 'Walkin Player', guestPhone: '01711000123', guestEmail: p.email, amount: 1800, paid: 500, note: 'Owes for last week too' },
      o.accessToken,
    );
    expect(walk.status, JSON.stringify(walk.json)).toBe(200);
    const id = walk.json.bookings[0].id as string;

    const mine = await call('GET', `/v1/bookings/${id}`, undefined, p.accessToken);
    expect(mine.status, JSON.stringify(mine.json)).toBe(200);
    expect(mine.json).toMatchObject({ amountPaid: 50_000, dueAtVenue: 130_000, note: null });

    // The app showed ৳1,000 due but it's ৳1,300: refused, nothing recorded.
    const stale = await call('POST', `/v1/owner/bookings/${id}/collect`, { amount: 1300, due: 1000 }, o.accessToken);
    expect(stale.status).toBe(409);
    expect(stale.json.error.message).toMatch(/balance changed/);
    expect((await call('GET', `/v1/bookings/${id}`, undefined, p.accessToken)).json.dueAtVenue).toBe(130_000);
    // The right due: recorded once; a retry of the same tap finds nothing due.
    expect((await call('POST', `/v1/owner/bookings/${id}/collect`, { due: 1300 }, o.accessToken)).status).toBe(200);
    expect((await call('POST', `/v1/owner/bookings/${id}/collect`, { due: 1300 }, o.accessToken)).status).toBe(409);
    expect((await call('GET', `/v1/bookings/${id}`, undefined, p.accessToken)).json).toMatchObject({ amountPaid: 180_000, dueAtVenue: 0 });
  });

  it('owner sees the refund a cancel would make; the player then reads refund_pending', async () => {
    const o = await newUser('owner');
    const p = await newUser('player');
    const day = dayIn(4);
    const v = await turf(o, day);
    const { paymentId, bookingId } = await pay(p.accessToken, [v.slots[2].id]);
    const b = (await call('GET', `/v1/owner/bookings/${bookingId}`, undefined, o.accessToken)).json;
    expect(b.refundIfCancelled).toEqual({ amount: 1800, whole: true });
    expect((await call('POST', `/v1/owner/bookings/${bookingId}/cancel`, { reason: 'Pitch flooded' }, o.accessToken)).status).toBe(200);
    expect((await call('GET', `/v1/owner/bookings/${bookingId}`, undefined, o.accessToken)).json.refundIfCancelled).toBeNull();
    expect((await call('GET', `/v1/payments/${paymentId}`, undefined, p.accessToken)).json.status).toBe('refund_pending');
  });

  it('checkout refuses a total the player did not see', async () => {
    const o = await newUser('owner');
    const p = await newUser('player');
    const day = dayIn(6);
    const v = await turf(o, day);
    const hold = await call('POST', '/v1/holds', { slotIds: [v.slots[3].id] }, p.accessToken);
    expect(hold.status, JSON.stringify(hold.json)).toBe(200);
    const total = hold.json.total as number;
    const wrong = await call('POST', '/v1/payments', { holdId: hold.json.holdId, expectedAmount: total - 100 }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(wrong.status).toBe(409);
    expect(wrong.json.error.message).toMatch(/Your total is now ৳/);
    const right = await call('POST', '/v1/payments', { holdId: hold.json.holdId, expectedAmount: total }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(right.status, JSON.stringify(right.json)).toBe(200);
  });

  it('squads: one game time only; guests see no names', async () => {
    const o = await newUser('owner');
    const p = await newUser('player', 'Squad Host');
    const day = dayIn(7);
    const v = await turf(o, day);
    // Two times with a gap: one ticket, two game times.
    const split = await pay(p.accessToken, [v.slots[0].id, v.slots[2].id]);
    const refused = await call('POST', '/v1/matches', { bookingId: split.bookingId, level: 'casual', openSpots: 3, sharePhone: true }, p.accessToken);
    expect(refused.status).toBe(400);
    expect(refused.json.error.message).toMatch(/one game time/);
    const mine = (await call('GET', '/v1/matches/mine', undefined, p.accessToken)).json;
    expect(mine.bookings.map((b: Json) => b.id)).not.toContain(split.bookingId);

    const one = await pay(p.accessToken, [v.slots[5].id]);
    const m = await call('POST', '/v1/matches', { bookingId: one.bookingId, level: 'casual', openSpots: 3, sharePhone: true }, p.accessToken);
    expect(m.status, JSON.stringify(m.json)).toBe(200);
    const guest = (await call('GET', `/v1/matches/${m.json.id}`)).json;
    expect(JSON.stringify(guest)).not.toMatch(/Squad Host/);
    expect(guest.faces.every((f: Json) => f.name === 'Player' && f.avatar === null)).toBe(true);
    const signedIn = (await call('GET', `/v1/matches/${m.json.id}`, undefined, p.accessToken)).json;
    expect(signedIn.faces[0].name).toBe('Squad Host');
  });

  it('a lost refresh answer (or two at once) keeps the player signed in; a stolen copy still ends it', async () => {
    const p = await newUser('player');
    // Two refreshes with the same token at once: both get a working login, nobody is signed out.
    const both = await Promise.all([1, 2].map(() => call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken })));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const going = await call('POST', '/v1/auth/refresh', { refreshToken: both[1]!.json.refreshToken });
    expect(going.status, JSON.stringify(going.json)).toBe(200);
    expect((await call('GET', '/v1/me', undefined, going.json.accessToken)).status).toBe(200);

    // A copied token used after the real one moved on: every session ends.
    const q = await newUser('player');
    const r1 = (await call('POST', '/v1/auth/refresh', { refreshToken: q.refreshToken })).json;
    const r2 = (await call('POST', '/v1/auth/refresh', { refreshToken: r1.refreshToken })).json;
    expect(r2.refreshToken).toBeTruthy();
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: q.refreshToken })).status).toBe(401);
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: r2.refreshToken })).status).toBe(401);
  });
});
