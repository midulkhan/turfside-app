/**
 * Turf and swimming pool in one checkout: added to the cart, held together, paid once, one QR code,
 * refunded together; the turf's earnings; and pool bookings on the partner's Bookings list.
 */
import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const ADMIN = process.env.ADMIN_API_KEY ?? 'ci_admin_key_0123456789abcdefghijklmnop';
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'X-Forwarded-For': '10.20.30.44', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function sql<T = Json>(text: string, args: unknown[] = []) {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return (await c.query(text, args)).rows as T[];
  } finally {
    await c.end();
  }
}
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const email = `ex${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const s = await call('POST', `${A}/signup/start`, { name: `Combo ${role}`, phone, email, password: 'owner pass 123', role });
  const r = (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json;
  return { token: r.accessToken as string, id: r.user.id as string, email };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

d('turf and swimming pool in one checkout', () => {
  let owner = { token: '', id: '', email: '' };
  let v = '';
  const api = (m: string, p: string, b?: unknown) => call(m, p, b, owner.token);
  const cart = async (token: string, slots: [string, number][]) => {
    const r = await call('POST', '/v1/holds', { slotIds: slots.map(([day, s]) => `${v}:${day}:${s}`) }, token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return r.json;
  };
  const addPool = (token: string, hold: Json, b: Json) => call('PUT', `/v1/holds/${hold.holdId}/pool`, b, token);
  const start = (token: string, hold: Json, b: Json = {}) => call('POST', '/v1/payments', { holdId: hold.holdId, ...b }, token, { 'Idempotency-Key': randomUUID() });
  const sim = (id: string, action: string) =>
    fetch(`${API}/v1/payments/simulate/${id}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}` });
  const pay = async (token: string, hold: Json, b: Json = {}) => {
    const p = await start(token, hold, b);
    expect(p.status, JSON.stringify(p.json)).toBe(200);
    await sim(p.json.paymentId, 'pay');
    const s = (await call('GET', `/v1/payments/${p.json.paymentId}`, undefined, token)).json;
    expect(s.status).toBe('confirmed');
    const amount = Number((await sql<{ amount: string }>('select amount from payments where id = $1', [p.json.paymentId]))[0]!.amount);
    return { amount, bookingId: s.bookingId as string, paymentId: p.json.paymentId as string };
  };
  const poolAt = async (day: string, s: number) => ((await api('GET', `/v1/owner/venues/${v}/pool/day?day=${day}`)).json.sessions as Json[]).find((x) => x.start === s)!;
  const pending = async () => (await api('GET', `/v1/owner/earnings?range=all&venueId=${v}`)).json.balance.pending as number;

  beforeAll(async () => {
    owner = await newUser('owner');
    v = (await api('POST', '/v1/owner/venues', {
      name: 'Combo Arena', area: 'Savar', city: 'Dhaka', address: 'Radio Colony, Savar', lat: 23.86, lng: 90.26, formats: ['5-a-side'],
      schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 2000 }, status: 'published',
    })).json.id;
    await api('PUT', `/v1/owner/venues/${v}/pool`, { price: 200, turfPrice: 100, turfLimit: 14, capacity: 20, opens: '08:00', closes: '20:00', sessionMinutes: 60 });
    await call('POST', '/v1/admin/commission', { ownerId: owner.id, rateBp: 1000 }, undefined, { 'X-Admin-Key': ADMIN });
    await sql('update venues set free_until = null where id = $1', [v]).catch(() => undefined);
  });

  it('adds the pool to the cart, holds its places, and prices both', async () => {
    const [p, other] = [await newUser('player'), await newUser('player')];
    const day = dayIn(3);
    let h = await cart(p.token, [[day, 960]]); // 4–5 PM
    expect(h.pool).toMatchObject({ price: 20000, turfPrice: 10000, turfLimit: 14, capacity: 20, chosen: null, days: [{ day, suggested: 1020 }] });
    expect(h.total).toBe(200000);
    h = (await addPool(p.token, h, { day, start: 1020, people: 16 })).json;
    expect(h.pool.chosen).toMatchObject({ day, start: 1020, end: 1080, people: 16, amount: 180000 });
    expect(h.total).toBe(380000);
    expect(h.lines.at(-1)).toEqual({ label: 'Swimming pool · 5:00–6:00 PM · 16 people', detail: '14 × ৳100 + 2 × ৳200', amount: 180000 });
    expect(h.partial).toMatchObject({ available: true, now: 50000, atTurf: 330000 });
    // Held for them: others see 4 places; their own cart still sees 20.
    expect(await poolAt(day, 1020)).toMatchObject({ people: 16, left: 4, bookings: [] });
    expect(h.pool.days[0].slots.find((s: Json) => s.start === 1020).left).toBe(20);
    const o = await cart(other.token, [[day, 1080]]);
    const full = await addPool(other.token, o, { day, start: 1020, people: 5 });
    expect(full.status).toBe(409);
    expect(full.json.error.message).toBe('Only 4 places left in the pool at that time.');
    // Changing frees the old choice; a wrong day or time is refused; it can't be someone else's cart.
    h = (await addPool(p.token, h, { day, start: 1080, people: 2 })).json;
    expect(h.total).toBe(220000);
    expect(await poolAt(day, 1020)).toMatchObject({ people: 0 });
    expect((await addPool(p.token, h, { day: dayIn(4), start: 1080, people: 2 })).status).toBe(400);
    expect((await addPool(p.token, h, { day, start: 1085, people: 2 })).status).toBe(400);
    expect((await addPool(other.token, h, { day, start: 1080, people: 2 })).status).toBe(410);
    // Taken out again.
    h = (await call('DELETE', `/v1/holds/${h.holdId}/pool`, undefined, p.token)).json;
    expect([h.total, h.pool.chosen]).toEqual([200000, null]);
    // A new cart, or leaving, frees the places at once.
    h = (await addPool(p.token, h, { day, start: 1020, people: 5 })).json;
    await call('DELETE', `/v1/holds/${h.holdId}`, undefined, p.token);
    expect(await poolAt(day, 1020)).toMatchObject({ people: 0 });
    // No turf time left on its day: the pool leaves the cart too.
    h = await cart(p.token, [[day, 960], [dayIn(4), 960]]);
    h = (await addPool(p.token, h, { day, start: 1020, people: 5 })).json;
    h = (await call('DELETE', `/v1/holds/${h.holdId}/slots/${v}:${day}:960`, undefined, p.token)).json.hold;
    expect([h.total, h.pool.chosen]).toEqual([200000, null]);
  });

  it('one payment and one ticket; the turf earns both; a cancel refunds both', async () => {
    const p = await newUser('player');
    const day = dayIn(5);
    const was = await pending();
    let h = await cart(p.token, [[day, 960]]);
    h = (await addPool(p.token, h, { day, start: 1020, people: 14 })).json;
    // The pay button's amount is checked with the pool in it.
    expect((await start(p.token, h, { expectedAmount: 200000 })).status).toBe(409);
    const paid = await pay(p.token, h, { expectedAmount: 340000 });
    expect(paid.amount).toBe(340000);
    const t = (await call('GET', `/v1/bookings/${paid.bookingId}`, undefined, p.token)).json;
    expect(t).toMatchObject({ status: 'confirmed', total: 340000, amountPaid: 340000, totalPaid: 340000, dueAtVenue: 0, serviceFee: 0 });
    expect(t.pool).toMatchObject([{ day, start: 1020, end: 1080, people: 14, status: 'confirmed', total: 140000, paid: 140000, dueAtVenue: 0, online: true }]);
    // Commission on both, each once.
    const rate = (await api('GET', `/v1/owner/bookings/${paid.bookingId}`)).json.earning.commissionPercent / 100;
    expect((await pending()) - was).toBe(340000 * (1 - rate));
    const e = (await api('GET', `/v1/owner/earnings?range=all&venueId=${v}`)).json;
    expect(e.sales).toMatchObject({ bookings: 1, gross: 340000 });
    const entries = (await api('GET', `/v1/owner/earnings/entries?venueId=${v}`)).json.items as Json[];
    expect(entries.map((x) => [x.gross, !!x.poolBookingId, x.booking.id]).sort()).toEqual([[140000, true, paid.bookingId], [200000, false, paid.bookingId]]);
    // The partner: on the day, on the turf's booking, in the confirmation email, one QR code.
    expect(await poolAt(day, 1020)).toMatchObject({ people: 14, bookings: [{ source: 'app', people: 14, amount: 1400, paidOnline: 1400, customer: { name: 'Combo player' } }] });
    const own = (await api('GET', `/v1/owner/bookings/${paid.bookingId}`)).json;
    expect(own).toMatchObject({ amount: 2000, refundIfCancelled: { amount: 3400, whole: true } });
    const scan = (await api('POST', '/v1/passes/verify', { token: t.passToken })).json;
    expect(scan.pool).toMatchObject([{ people: 14, start: 1020, came: 0, balance: { due: 0 } }]);
    await new Promise((r) => setTimeout(r, 500));
    const mails = ((await call('GET', '/v1/test/emails')).json.sent as Json[]).filter((m) => m.paymentId === paid.paymentId);
    expect(mails).toHaveLength(2);
    for (const m of mails) expect(m.text).toMatch(/Swimming pool: .*5:00 PM – 6:00 PM · 14 people/);
    expect((await api('GET', '/v1/owner/notifications')).json.items[0].body).toContain('+ swimming pool, 14 people (৳3,400)');
    // Paid online: never cancelled alone, made smaller, repriced, or kept without its turf.
    const id = own.pool[0].id;
    expect((await api('POST', `/v1/owner/pool-bookings/${id}/cancel`, {})).status).toBe(409);
    expect((await api('PATCH', `/v1/owner/pool-bookings/${id}`, { people: 10 })).status).toBe(409);
    expect((await api('PATCH', `/v1/owner/pool-bookings/${id}`, { amount: 100 })).status).toBe(409);
    expect((await api('POST', `/v1/owner/bookings/${paid.bookingId}/cancel`, { pool: 'keep' })).status).toBe(409);
    // Extra friends and another time that day are fine; the extra is paid at the turf.
    const more = (await api('PATCH', `/v1/owner/pool-bookings/${id}`, { people: 15, day, start: 1080 })).json;
    expect(more).toMatchObject({ people: 15, start: 1080, balance: { total: 1600, paid: 1400, due: 200 } });
    expect((await call('GET', `/v1/bookings/${paid.bookingId}`, undefined, p.token)).json).toMatchObject({ total: 360000, amountPaid: 340000, serviceFee: 0, dueAtVenue: 20000 });
    // The player cancels: turf and pool go together and all of it is refunded.
    expect((await call('POST', `/v1/bookings/${paid.bookingId}/cancel`, {}, p.token)).status).toBe(200);
    expect(await poolAt(day, 1080)).toMatchObject({ people: 0 });
    expect(await pending()).toBe(was);
    expect((await sql('select status, refund_amount::int from payments where id = $1', [paid.paymentId]))[0]).toEqual({ status: 'refund_required', refund_amount: 340000 });
    expect((await call('GET', `/v1/bookings/${paid.bookingId}`, undefined, p.token)).json).toMatchObject({ status: 'cancelled', pool: [{ status: 'cancelled' }] });
  });

  it('part payment: the turf’s advance now, the pool at the turf', async () => {
    const p = await newUser('player');
    const day = dayIn(6);
    const was = await pending();
    let h = await cart(p.token, [[day, 960]]);
    h = (await addPool(p.token, h, { day, start: 1020, people: 14 })).json;
    const paid = await pay(p.token, h, { mode: 'partial' });
    expect(paid.amount).toBe(50000);
    expect((await call('GET', `/v1/bookings/${paid.bookingId}`, undefined, p.token)).json).toMatchObject({ total: 340000, amountPaid: 50000, dueAtVenue: 290000, pool: [{ paid: 0, dueAtVenue: 140000 }] });
    const own = (await api('GET', `/v1/owner/bookings/${paid.bookingId}`)).json;
    const rate = own.earning.commissionPercent / 100;
    expect((await pending()) - was).toBe(50000 - 340000 * rate);
    const id = own.pool[0].id;
    expect((await api('POST', `/v1/owner/pool-bookings/${id}/collect`, {})).json.balance).toEqual({ total: 1400, paid: 1400, due: 0 });
    // The turf cancels: only what was paid online goes back.
    expect((await api('POST', `/v1/owner/bookings/${paid.bookingId}/cancel`, {})).status).toBe(200);
    expect((await sql('select status, refund_amount::int from payments where id = $1', [paid.paymentId]))[0]).toEqual({ status: 'refund_required', refund_amount: 50000 });
    expect(await pending()).toBe(was);
    // Nothing paid online for the pool: the partner can cancel just the pool.
    h = await cart(p.token, [[day, 1080]]);
    h = (await addPool(p.token, h, { day, start: 1140, people: 3 })).json;
    const two = await pay(p.token, h, { mode: 'partial' });
    const pid = (await api('GET', `/v1/owner/bookings/${two.bookingId}`)).json.pool[0].id;
    expect((await api('POST', `/v1/owner/pool-bookings/${pid}/cancel`, {})).json.status).toBe('cancelled');
    expect((await call('GET', `/v1/bookings/${two.bookingId}`, undefined, p.token)).json).toMatchObject({ status: 'confirmed', total: 200000, serviceFee: 0, pool: [] });
  });

  it('promo codes stay on the turf; a dropped payment gives the cart back with its pool', async () => {
    const p = await newUser('player');
    const day = dayIn(7);
    const code = `POOL${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const made = await api('POST', '/v1/owner/promos', { code, kind: 'percent', value: 10 });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    let h = await cart(p.token, [[day, 960]]);
    h = (await addPool(p.token, h, { day, start: 1020, people: 10 })).json;
    h = (await call('PUT', `/v1/holds/${h.holdId}/promo`, { code }, p.token)).json;
    expect(h.total).toBe(180000 + 100000);
    const s = await start(p.token, h);
    await sim(s.json.paymentId, 'cancel');
    h = (await call('GET', `/v1/holds/${h.holdId}`, undefined, p.token)).json;
    expect([h.total, h.pool.chosen.people]).toEqual([280000, 10]);
    expect(await poolAt(day, 1020)).toMatchObject({ people: 10 });
    expect((await pay(p.token, h)).amount).toBe(280000);
  });

  it('paid after the hold ran out: confirmed while the pool has room, else all of it is refunded', async () => {
    const late = async (day: string, fill: number) => {
      const p = await newUser('player');
      let h = await cart(p.token, [[day, 960]]);
      h = (await addPool(p.token, h, { day, start: 1020, people: 14 })).json;
      const s = await start(p.token, h);
      await sql("update bookings set status = 'expired' where order_id = $1", [h.holdId]);
      await sql("update orders set status = 'expired', hold_expires_at = now() - interval '1 minute' where id = $1", [h.holdId]);
      expect(await poolAt(day, 1020)).toMatchObject({ people: 0 }); // it followed the order
      if (fill) await api('POST', '/v1/owner/pool-bookings', { venueId: v, day, start: 1020, people: fill, guestName: 'Rahim Mia', guestPhone: '01712345678' });
      await sim(s.json.paymentId, 'pay');
      return { pay: (await call('GET', `/v1/payments/${s.json.paymentId}`, undefined, p.token)).json, order: h.holdId as string };
    };
    const ok = await late(dayIn(8), 6);
    expect(ok.pay.status).toBe('confirmed');
    expect(await poolAt(dayIn(8), 1020)).toMatchObject({ people: 20, left: 0 });
    const was = await pending();
    const no = await late(dayIn(9), 7);
    expect(no.pay).toMatchObject({ status: 'failed', refund: 'pending' });
    expect(await poolAt(dayIn(9), 1020)).toMatchObject({ people: 7 });
    expect(await sql('select distinct status from bookings where order_id = $1', [no.order])).toEqual([{ status: 'expired' }]);
    expect(await pending()).toBe(was);
  });

  it('two players racing for the last places: one gets them', async () => {
    const day = dayIn(10);
    const [a, b] = [await newUser('player'), await newUser('player')];
    const [ha, hb] = [await cart(a.token, [[day, 960]]), await cart(b.token, [[day, 1080]])];
    const r = await Promise.all([addPool(a.token, ha, { day, start: 1020, people: 12 }), addPool(b.token, hb, { day, start: 1020, people: 12 })]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await poolAt(day, 1020)).toMatchObject({ people: 12 });
  });

  it('the Bookings list: turf bookings with their pool, pools on their own, filters and pages', async () => {
    const day = dayIn(12);
    const p = await newUser('player');
    let h = await cart(p.token, [[day, 960]]);
    h = (await addPool(p.token, h, { day, start: 1020, people: 14 })).json;
    await pay(p.token, h);
    const own = (await api('POST', '/v1/owner/pool-bookings', { venueId: v, day, start: 600, people: 3, guestName: 'Karim Sheikh', guestPhone: '01811111111' })).json;
    await api('POST', '/v1/owner/bookings', { venueId: v, day, starts: [420], guestName: 'Rahim Mia', guestPhone: '01712345678' });
    const list = async (x = '') => (await api('GET', `/v1/owner/bookings/all?venueId=${v}&from=${day}&to=${day}&sort=day_asc${x}`)).json;
    const all = await list();
    expect(all.total).toBe(3);
    expect(all.items.map((i: Json) => [i.place, i.start, i.people ?? i.pool.length])).toEqual([['turf', 420, 0], ['pool', 600, 3], ['turf', 960, 1]]);
    expect(all.items[2].pool[0]).toMatchObject({ people: 14, start: 1020 });
    expect((await list('&place=pool')).items.map((i: Json) => i.start)).toEqual([600, 1020]);
    expect((await list('&place=turf')).total).toBe(2);
    expect((await list('&q=karim')).items.map((i: Json) => i.code)).toEqual([own.code]);
    expect((await list(`&q=${all.items[2].pool[0].code}`)).items).toMatchObject([{ place: 'pool', people: 14 }]);
    expect((await list('&source=walkin')).total).toBe(2);
    expect((await list('&status=cancelled')).total).toBe(0);
    const one = await list('&limit=2');
    expect([one.items.length, one.nextCursor]).toEqual([2, 2]);
    expect((await list('&limit=2&cursor=2')).items.map((i: Json) => i.start)).toEqual([960]);
    // The older list is unchanged: turf bookings only.
    expect((await api('GET', `/v1/owner/bookings?venueId=${v}&from=${day}&to=${day}&group=ticket`)).json.total).toBe(2);
    const o = await newUser('owner');
    expect((await call('GET', `/v1/owner/bookings/all?venueId=${v}`, undefined, o.token)).status).not.toBe(200);
  });
});
