/**
 * Fixes from the Dec 2026 review, end to end on a fresh owner turf:
 *  - a walk-in with an advance: the player sees what was paid and what is due, never the turf's note;
 *    counter collection checks the due the app showed (no double counting on a retry);
 *  - the owner sees what a cancel would refund; after it the player's payment reads failed + refund pending;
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

async function db() {
  const pg = await import('pg');
  const c = new pg.default.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  return c;
}
/** Moves these slots (keeping their gaps) so the first starts `inMin` minutes from now (negative = already played). */
async function startSoon(ids: string[], inMin: number) {
  const c = await db();
  try {
    const rows = (
      await c.query<{ id: string; s: string; e: string }>(
        'select id, extract(epoch from lower(during)) * 1000 s, extract(epoch from upper(during)) * 1000 e from bookings where id = any($1::uuid[]) order by lower(during)',
        [ids],
      )
    ).rows;
    const shift = Date.now() + inMin * 60_000 - Number(rows[0]!.s);
    const day = new Date(Number(rows[0]!.s) + shift + 6 * 3600_000).toISOString().slice(0, 10);
    const midnight = Date.parse(`${day}T00:00:00Z`) - 6 * 3600_000;
    for (const r of rows) {
      const s = new Date(Number(r.s) + shift);
      const e = new Date(Number(r.e) + shift);
      const start = Math.round((s.getTime() - midnight) / 60_000);
      await c.query('update bookings set day = $2, start_min = $3, end_min = $4, during = tstzrange($5, $6) where id = $1', [
        r.id, day, start, start + Math.round((e.getTime() - s.getTime()) / 60_000), s, e,
      ]);
    }
  } finally {
    await c.end();
  }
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

  it('owner sees the refund a cancel would make; the player then reads failed with a refund on its way', async () => {
    const o = await newUser('owner');
    const p = await newUser('player');
    const day = dayIn(4);
    const v = await turf(o, day);
    const { paymentId, bookingId } = await pay(p.accessToken, [v.slots[2].id]);
    const b = (await call('GET', `/v1/owner/bookings/${bookingId}`, undefined, o.accessToken)).json;
    expect(b.refundIfCancelled).toEqual({ amount: 1800, whole: true });
    expect((await call('POST', `/v1/owner/bookings/${bookingId}/cancel`, { reason: 'Pitch flooded' }, o.accessToken)).status).toBe(200);
    expect((await call('GET', `/v1/owner/bookings/${bookingId}`, undefined, o.accessToken)).json.refundIfCancelled).toBeNull();
    // Older apps know only pending/confirmed/failed; newer ones read `refund`.
    expect((await call('GET', `/v1/payments/${paymentId}`, undefined, p.accessToken)).json).toMatchObject({ status: 'failed', refund: 'pending' });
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

  it('squads: one game time only; members only', async () => {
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
    // Squads are public to read (no names for guests); a bad token is a 401 so the app refreshes it.
    const guest = await call('GET', `/v1/matches/${m.json.id}`);
    expect(guest.status).toBe(200);
    expect(guest.json.faces[0].name).toBe('Player');
    expect((await call('GET', '/v1/matches')).status).toBe(200);
    expect((await call('GET', `/v1/matches/${m.json.id}`, undefined, 'not-a-token')).status).toBe(401);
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
  it('a retried hold (same key) gets the same hold, also when sent twice at once', async () => {
    const o = await newUser('owner');
    const p = await newUser('player');
    const v = await turf(o, dayIn(8));
    const key = randomUUID();
    const [a, b] = await Promise.all([1, 2].map(() => call('POST', '/v1/holds', { slotIds: [v.slots[1].id] }, p.accessToken, { 'Idempotency-Key': key })));
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json.holdId).toBe(a.json.holdId);
    const again = await call('POST', '/v1/holds', { slotIds: [v.slots[1].id] }, p.accessToken, { 'Idempotency-Key': key });
    expect(again.json.holdId).toBe(a.json.holdId);
    // Someone else's key is refused.
    const q = await newUser('player');
    expect((await call('POST', '/v1/holds', { slotIds: [v.slots[2].id] }, q.accessToken, { 'Idempotency-Key': key })).status).toBe(409);
  });

  it('walk-ins and cash collection: a retry with the same key never records twice', async () => {
    const o = await newUser('owner');
    const day = dayIn(9);
    const v = await turf(o, day);
    const key = randomUUID();
    const body = { venueId: v.id, day, starts: [600], guestName: 'Retry Guest', guestPhone: '01711000456', guestEmail: 'retry@walkin.test', amount: 1800, paid: 500 };
    const [w1, w2] = await Promise.all([1, 2].map(() => call('POST', '/v1/owner/bookings', body, o.accessToken, { 'Idempotency-Key': key })));
    expect(w1.status, JSON.stringify(w1.json)).toBe(200);
    expect(w2.status, JSON.stringify(w2.json)).toBe(200);
    expect(w2.json.bookings[0].id).toBe(w1.json.bookings[0].id);
    const list = (await call('GET', `/v1/owner/bookings?venueId=${v.id}&group=ticket&source=walkin`, undefined, o.accessToken)).json;
    expect(list.items).toHaveLength(1);

    const id = w1.json.bookings[0].id as string;
    const ck = randomUUID();
    const c1 = await call('POST', `/v1/owner/bookings/${id}/collect`, { amount: 500, due: 1300 }, o.accessToken, { 'Idempotency-Key': ck });
    expect(c1.status, JSON.stringify(c1.json)).toBe(200);
    expect(c1.json.balance.due).toBe(800);
    // The answer was lost and the owner taps Save again: the same key and amounts get that receipt.
    const c2 = await call('POST', `/v1/owner/bookings/${id}/collect`, { amount: 500, due: 1300 }, o.accessToken, { 'Idempotency-Key': ck });
    expect(c2.status).toBe(200);
    expect(c2.json.balance.due).toBe(800);
    // The same key with another amount is not that collection: refused, nothing recorded.
    const c3 = await call('POST', `/v1/owner/bookings/${id}/collect`, { amount: 300, due: 1300 }, o.accessToken, { 'Idempotency-Key': ck });
    expect(c3.status).toBe(409);
    // A new key for it, still sending the old balance: the balance check stops it.
    const c4 = await call('POST', `/v1/owner/bookings/${id}/collect`, { amount: 300, due: 1300 }, o.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(c4.status).toBe(409);
    expect((await call('GET', `/v1/owner/bookings/${id}`, undefined, o.accessToken)).json.balance.due).toBe(800);
  });

  it('a walk-in cancelled part-way: money paid counts toward the time that stays', async () => {
    const o = await newUser('owner');
    const day = dayIn(10);
    const v = await turf(o, day);
    // Two sessions (৳1,000 each), ৳1,000 paid up front.
    const w = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day, starts: [420, 510], guestName: 'Part Cancel', guestPhone: '01711000789', guestEmail: 'part@walkin.test', amount: 2000, paid: 1000 },
      o.accessToken,
    );
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    const b = w.json.bookings[0];
    await startSoon(b.slotIds, -100); // the first is over, the second is being played
    expect((await call('POST', `/v1/owner/bookings/${b.id}/cancel`, { reason: 'Rain' }, o.accessToken)).status).toBe(200);
    const after = (await call('GET', `/v1/owner/bookings/${b.id}`, undefined, o.accessToken)).json;
    expect(after.balance?.due ?? 0).toBe(0);
  });

  it('refresh retry grace: only shortly after the swap', async () => {
    const p = await newUser('player');
    const r1 = (await call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken })).json;
    expect(r1.refreshToken).toBeTruthy();
    // The swap happened 31 minutes ago: the old token is just old now (no sign-out of the new one).
    const c = await db();
    try {
      await c.query("update sessions set revoked_at = now() - interval '31 minutes' where user_id = $1 and replaced_by is not null", [p.user.id]);
    } finally {
      await c.end();
    }
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken })).status).toBe(401);
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: r1.refreshToken })).status).toBe(200);
  });

  it('a weekly walk-in cut short: a retry with the same key makes the missing weeks', async () => {
    const o = await newUser('owner');
    const day = dayIn(2);
    const v = await turf(o, day);
    const key = randomUUID();
    const body = { venueId: v.id, day, starts: [690], guestName: 'Weekly Guest', guestPhone: '01711000321', guestEmail: 'weekly@walkin.test', repeatWeeks: 3 };
    const w = await call('POST', '/v1/owner/bookings', body, o.accessToken, { 'Idempotency-Key': key });
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    expect(w.json.series.weeks).toBe(3);
    const series = w.json.series.id as string;
    // As if the server stopped after week one: weeks 2 and 3 never made, the key not finished.
    const c = await db();
    try {
      const later = (await c.query<{ order_id: string }>('select distinct b.order_id from bookings b join orders o on o.id = b.order_id where o.series_id = $1 and b.day > $2', [series, day])).rows.map((r) => r.order_id);
      expect(later).toHaveLength(2);
      await c.query('delete from bookings where order_id = any($1::uuid[])', [later]);
      await c.query('delete from orders where id = any($1::uuid[])', [later]);
      await c.query(`update idempotency_keys set response = response - 'skipped' || '{"done": false}'::jsonb where key = $1`, [key]);
    } finally {
      await c.end();
    }
    const [r1, r2] = await Promise.all([1, 2].map(() => call('POST', '/v1/owner/bookings', body, o.accessToken, { 'Idempotency-Key': key })));
    expect(r1.status, JSON.stringify(r1.json)).toBe(200);
    expect(r2.status, JSON.stringify(r2.json)).toBe(200);
    expect(r1.json.bookings[0].id).toBe(w.json.bookings[0].id);
    expect(r1.json.series).toMatchObject({ id: series, weeks: 3, skipped: [] });
    const c2 = await db();
    try {
      const n = (await c2.query<{ n: string }>('select count(*) n from orders where series_id = $1', [series])).rows[0]!.n;
      expect(Number(n)).toBe(3); // two retries at once still made each week once
    } finally {
      await c2.end();
    }
    // Finished: a later retry just answers, with the same series.
    const r3 = await call('POST', '/v1/owner/bookings', body, o.accessToken, { 'Idempotency-Key': key });
    expect(r3.json.series).toMatchObject({ id: series, weeks: 3, skipped: [] });
  });

  it('two lost refresh answers in a row: the third try still keeps the player signed in', async () => {
    const p = await newUser('player');
    const b = await call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken }); // answer lost
    const c = await call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken }); // lost too
    expect([b.status, c.status]).toEqual([200, 200]);
    const d3 = await call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken });
    expect(d3.status, JSON.stringify(d3.json)).toBe(200);
    const next = await call('POST', '/v1/auth/refresh', { refreshToken: d3.json.refreshToken });
    expect(next.status).toBe(200);
    expect((await call('GET', '/v1/me', undefined, next.json.accessToken)).status).toBe(200);
    // Once the phone has really used a newer token, the old one coming back is a stolen copy.
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: p.refreshToken })).status).toBe(401);
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: next.json.refreshToken })).status).toBe(401);
  });

  it('a ticket shows everything paid: the turf price and the service fee', async () => {
    const o = await newUser('owner');
    const p = await newUser('player');
    const v = await turf(o, dayIn(11));
    const hold = await call('POST', '/v1/holds', { slotIds: [v.slots[3].id] }, p.accessToken);
    const fee = ((hold.json.priceLines ?? hold.json.lines ?? []) as Json[]).find((l) => l.label === 'Service fee')?.amount ?? 0;
    await call('DELETE', `/v1/holds/${hold.json.holdId}`, undefined, p.accessToken);
    const { bookingId } = await pay(p.accessToken, [v.slots[3].id]);
    const t = (await call('GET', `/v1/bookings/${bookingId}`, undefined, p.accessToken)).json;
    expect(t.serviceFee).toBe(fee);
    expect(t.totalPaid).toBe(t.amountPaid + fee);
    expect(t.dueAtVenue).toBe(0);
  });
});
