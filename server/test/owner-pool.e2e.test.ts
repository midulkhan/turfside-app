/**
 * The swimming pool at a turf: settings, its day, people added by the turf, the lower price with a
 * turf booking (up to a limit), turf + pool packages, letting people in, money, cancelling, closures.
 */
import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    // Its own address: the per-minute limits on partner writes are shared by the whole suite otherwise.
    headers: { 'X-Forwarded-For': '10.20.30.41', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, {
    name: `Pool ${role}`,
    phone,
    email: `ex${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as { accessToken: string };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const venue = {
  name: 'Pool Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 2000 },
  status: 'published',
};
const POOL = { price: 200, turfPrice: 100, turfLimit: 14, capacity: 20, opens: '08:00', closes: '20:00', sessionMinutes: 60, breakMinutes: 0 };
const PKG = { name: 'Turf + pool', price: 3500, people: 14, turfSlots: 1 };
const who = { guestName: 'Rahim Mia', guestPhone: '01712345678' };

d('swimming pool', () => {
  let t = '';
  let v = '';
  const api = (m: string, p: string, b?: unknown, h?: Record<string, string>) => call(m, p, b, t, h);
  const pool = (b: Json) => api('PUT', `/v1/owner/venues/${v}/pool`, { ...POOL, ...b });
  const dayOf = async (day: string) => (await api('GET', `/v1/owner/venues/${v}/pool/day?day=${day}`)).json;
  const at = (x: Json, start: number) => (x.sessions as Json[]).find((s) => s.start === start)!;
  const add = (b: Json, h?: Record<string, string>) => api('POST', '/v1/owner/pool-bookings', { venueId: v, start: 600, people: 4, ...who, ...b }, h);
  const turf = async (day: string, start: number, b: Json = {}) =>
    (await api('POST', '/v1/owner/bookings', { venueId: v, day, starts: [start], ...who, ...b })).json.bookings[0] as Json;

  beforeAll(async () => {
    t = (await newUser('owner')).accessToken;
    v = (await api('POST', '/v1/owner/venues', venue)).json.id;
    const r = await pool({ packages: [PKG] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  });

  it('settings: none at first, saved whole, checked, and only the owner’s own', async () => {
    const o = await newUser('owner');
    const mine = (await call('POST', '/v1/owner/venues', venue, o.accessToken)).json.id;
    expect((await call('GET', `/v1/owner/venues/${mine}/pool`, undefined, o.accessToken)).json).toEqual({ pool: null });
    expect((await call('GET', `/v1/owner/venues/${mine}/pool/day?day=${dayIn(1)}`, undefined, o.accessToken)).status).toBe(404);
    expect((await call('GET', '/v1/owner/pools', undefined, o.accessToken)).json).toEqual({ venueIds: [] });
    expect((await api('GET', '/v1/owner/pools')).json).toEqual({ venueIds: [v] });
    // Someone else's turf.
    expect((await call('GET', `/v1/owner/venues/${v}/pool`, undefined, o.accessToken)).status).toBe(404);
    expect((await call('PUT', `/v1/owner/venues/${v}/pool`, POOL, o.accessToken)).status).toBe(404);
    expect((await call('GET', `/v1/owner/venues/${v}/pool`)).status).toBe(401);

    const g = (await api('GET', `/v1/owner/venues/${v}/pool`)).json.pool;
    expect(g).toMatchObject({ active: true, price: 200, turfPrice: 100, turfLimit: 14, capacity: 20, opens: '08:00', closes: '20:00', days: [0, 1, 2, 3, 4, 5, 6] });
    expect(g.packages).toMatchObject([{ ...PKG, active: true }]);
    for (const bad of [{ turfPrice: 300 }, { closes: '08:30' }, { days: [] }, { price: 0 }, { capacity: 0 }, { packages: [{ ...PKG, people: 21 }] }, { photos: ['https://evil.example/x.webp'] }])
      expect((await pool(bad)).status, JSON.stringify(bad)).toBe(400);
    // Packages: keep, change and drop.
    const r = (await pool({ packages: [{ ...g.packages[0], price: 3600 }, { ...PKG, name: 'Two hours', turfSlots: 2 }] })).json.pool;
    expect(r.packages.map((p: Json) => [p.name, p.price])).toEqual([['Turf + pool', 3600], ['Two hours', 3500]]);
    expect(r.packages[0].id).toBe(g.packages[0].id);
    const back = (await pool({ packages: [{ ...r.packages[0], price: 3500 }] })).json.pool;
    expect(back.packages).toHaveLength(1);
  });

  it('has its own times and limit of people, apart from the pitch', async () => {
    const day = dayIn(3);
    let x = await dayOf(day);
    expect(x.sessions).toHaveLength(12);
    expect(at(x, 600)).toMatchObject({ end: 660, people: 0, left: 20, closed: null, bookings: [] });
    const a = await add({ day, people: 6 });
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    expect(a.json).toMatchObject({ kind: 'pool', people: 6, amount: 1200, status: 'confirmed', balance: { total: 1200, paid: 1200, due: 0 }, turf: null, customer: { name: 'Rahim Mia', phone: '+8801712345678' } });
    expect(a.json.code).toMatch(/^SP-\d{6}-\d{4}$/);
    // The same time takes more people, until it's full.
    expect((await add({ day, people: 12, paid: 500 })).json.balance).toEqual({ total: 2400, paid: 500, due: 1900 });
    x = await dayOf(day);
    expect(at(x, 600)).toMatchObject({ people: 18, left: 2 });
    expect(x.summary).toMatchObject({ people: 18, bookings: 2, came: 0, revenue: 3600 });
    const over = await add({ day, people: 3 });
    expect(over.status).toBe(409);
    expect(over.json.error.message).toBe('Only 2 places left at that time.');
    expect((await add({ day, people: 2 })).status).toBe(200);
    expect((await add({ day, people: 1 })).json.error.message).toMatch(/full/);
    expect((await add({ day, start: 660, people: 20 })).status).toBe(200);
    // The pitch at 10:00 is still free, and players' own routes are as before.
    const sheet = (await api('GET', `/v1/owner/venues/${v}/day?day=${day}`)).json;
    expect((sheet.sessions as Json[]).find((s) => s.start === 600)!.status).toBe('available');
    const pub = JSON.stringify((await call('GET', `/v1/venues/${v}`)).json) + JSON.stringify((await call('GET', `/v1/venues/${v}/slots?day=${day}`)).json);
    expect(pub).not.toMatch(/pool/i.test(venue.name) ? /"pool"|Rahim/ : /pool/i);
    // Not a session, or a wrong number.
    expect((await add({ day, start: 610 })).status).toBe(400);
    expect((await add({ day, guestPhone: '123' })).status).toBe(400);
    expect((await add({ day: dayIn(400) })).status).toBe(400);
  });

  it('two people adding at the same moment can’t overfill it', async () => {
    const day = dayIn(4);
    const r = await Promise.all(Array.from({ length: 6 }, () => add({ day, people: 7 })));
    expect(r.filter((x) => x.status === 200)).toHaveLength(2);
    expect(at(await dayOf(day), 600).people).toBe(14);
  });

  it('a retry with the same key makes one booking', async () => {
    const day = dayIn(5);
    const h = { 'Idempotency-Key': `pool-${randomUUID()}` };
    const [a, b] = [await add({ day }, h), await add({ day }, h)];
    expect(b.json.id).toBe(a.json.id);
    expect(at(await dayOf(day), 600).people).toBe(4);
  });

  it('with a turf booking that day: the lower price for up to 14, then the normal one', async () => {
    const day = dayIn(6);
    const b = await turf(day, 1080);
    let x = await dayOf(day);
    expect(x.turfBookings).toMatchObject([{ id: b.id, code: b.code, name: 'Rahim Mia', poolPeople: 0, times: [{ start: 1080, end: 1140 }] }]);
    const p = await add({ day, people: 10, turfBookingId: b.id });
    expect(p.json).toMatchObject({ kind: 'turf', amount: 1000, turf: { bookingId: b.id, code: b.code } });
    // Six more on the same turf booking: four at 100, two at 200.
    const more = await add({ day, start: 660, people: 6, turfBookingId: b.id });
    expect(more.json.amount).toBe(800);
    expect(more.json.lines).toMatchObject([{ people: 4, each: 100 }, { people: 2, each: 200 }]);
    x = await dayOf(day);
    expect(x.turfBookings[0].poolPeople).toBe(14);
    // The turf booking shows its pool.
    expect((await api('GET', `/v1/owner/bookings/${b.id}`)).json.pool.map((q: Json) => q.people)).toEqual([10, 6]);
    // Another day's turf booking doesn't count.
    expect((await add({ day: dayIn(7), turfBookingId: b.id })).status).toBe(409);
    // Added later to someone who had only the pool: cheaper; taken off again: the normal price.
    const alone = await add({ day, start: 720, people: 2, paid: 100 });
    expect(alone.json.balance).toEqual({ total: 400, paid: 100, due: 300 });
    const c = await turf(day, 1140);
    const linked = await api('PATCH', `/v1/owner/pool-bookings/${alone.json.id}`, { turfBookingId: c.id });
    expect(linked.json).toMatchObject({ kind: 'turf', balance: { total: 200, paid: 100, due: 100 } });
    expect((await api('PATCH', `/v1/owner/pool-bookings/${alone.json.id}`, { turfBookingId: null })).json).toMatchObject({ kind: 'pool', balance: { total: 400, due: 300 } });
  });

  it('a package books the turf and the pool for one price, all or nothing', async () => {
    const day = dayIn(8);
    const pkg = (await dayOf(day)).pool.packages[0];
    expect((await add({ day, people: 14, packageId: pkg.id })).status).toBe(400); // no turf time
    expect((await add({ day, people: 14, packageId: pkg.id, turfStarts: [1080, 1140] })).status).toBe(400); // one session only
    const r = await add({ day, people: 14, packageId: pkg.id, turfStarts: [1080], paid: 1000 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ kind: 'package', amount: 3500, package: { name: 'Turf + pool' }, balance: { total: 3500, paid: 1000, due: 2500 }, turf: { normalPrice: 2000 } });
    // On the turf: one ticket with the whole price.
    const tb = (await api('GET', `/v1/owner/bookings/${r.json.turf.bookingId}`)).json;
    expect(tb).toMatchObject({ amount: 3500, start: 1080, customer: { name: 'Rahim Mia' }, balance: { total: 3500, paid: 1000, due: 2500 } });
    expect(tb.pool).toHaveLength(1);
    // Extra people: the ticket goes up by their price; the limit counts the package's people.
    expect((await api('PATCH', `/v1/owner/pool-bookings/${r.json.id}`, { people: 16 })).json).toMatchObject({ people: 16, amount: 3900, balance: { total: 3900, paid: 1000, due: 2900 } });
    // Paid at the counter: one balance.
    expect((await api('POST', `/v1/owner/pool-bookings/${r.json.id}/collect`, { due: 2900 })).json.balance).toEqual({ total: 3900, paid: 3900, due: 0 });
    // The pool full: the turf isn't booked either.
    const full = await add({ day, people: 14, packageId: pkg.id, turfStarts: [1140] });
    expect(full.status).toBe(409);
    const sheet = (await api('GET', `/v1/owner/venues/${v}/day?day=${day}`)).json;
    expect((sheet.sessions as Json[]).find((s) => s.start === 1140)!.status).toBe('available');
    // The turf taken: no pool booking.
    expect((await add({ day, start: 720, people: 14, packageId: pkg.id, turfStarts: [1080] })).status).toBe(409);
    expect(at(await dayOf(day), 720).people).toBe(0);
    // The pool's money doesn't count a package twice.
    const s = (await api('GET', `/v1/owner/stats?venueId=${v}&from=${day}&to=${day}`)).json;
    expect(s.current.revenue).toBe(3900);
    expect(s.pool).toEqual({ bookings: 1, people: 16, revenue: 0, taken: 0, due: 0 });
  });

  it('cancelling a package: both, or only the pool with the turf back at its own price', async () => {
    const day = dayIn(9);
    const pkg = (await dayOf(day)).pool.packages[0];
    const make = async (start: number, turfStart: number) => (await add({ day, start, people: 10, packageId: pkg.id, turfStarts: [turfStart] })).json;
    const a = await make(600, 1080);
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/cancel`, {})).status).toBe(400);
    const kept = await api('POST', `/v1/owner/pool-bookings/${a.id}/cancel`, { turf: 'keep' });
    expect(kept.json.status).toBe('cancelled');
    expect((await api('GET', `/v1/owner/bookings/${a.turf.bookingId}`)).json).toMatchObject({ status: 'confirmed', amount: 2000, balance: { due: 0 } });
    const b = await make(660, 1140);
    expect((await api('POST', `/v1/owner/pool-bookings/${b.id}/cancel`, { turf: 'cancel' })).json.status).toBe('cancelled');
    expect((await api('GET', `/v1/owner/bookings/${b.turf.bookingId}`)).json.status).toBe('cancelled');
    expect((await dayOf(day)).summary.people).toBe(0);
  });

  it('cancelling the turf takes the pool with it, unless the partner keeps it at the normal price', async () => {
    const day = dayIn(10);
    const a = await turf(day, 1080);
    const pa = (await add({ day, people: 5, turfBookingId: a.id })).json;
    // As the phone app does it (no word about the pool).
    expect((await api('POST', `/v1/owner/bookings/${a.id}/cancel`, { reason: 'Rain' })).status).toBe(200);
    expect((await api('GET', `/v1/owner/pool-bookings/${pa.id}`)).json).toMatchObject({ status: 'cancelled', cancelReason: 'The turf booking was cancelled.' });
    const b = await turf(day, 1140);
    const pb = (await add({ day, people: 5, turfBookingId: b.id })).json;
    expect(pb.amount).toBe(500);
    expect((await api('POST', `/v1/owner/bookings/${b.id}/cancel`, { pool: 'keep' })).json.status).toBe('cancelled');
    expect((await api('GET', `/v1/owner/pool-bookings/${pb.id}`)).json).toMatchObject({ status: 'confirmed', kind: 'pool', amount: 1000, balance: { total: 1000, paid: 500, due: 500 }, turf: null });
    // A package kept: what was paid for it counts toward the pool.
    const pkg = (await dayOf(day)).pool.packages[0];
    const c = (await add({ day, start: 720, people: 10, packageId: pkg.id, turfStarts: [1200], paid: 1500 })).json;
    await api('POST', `/v1/owner/bookings/${c.turf.bookingId}/cancel`, { pool: 'keep' });
    expect((await api('GET', `/v1/owner/pool-bookings/${c.id}`)).json).toMatchObject({ kind: 'pool', package: null, balance: { total: 2000, paid: 1500, due: 500 } });
  });

  it('changes: more people, another time, the amount; room is checked again', async () => {
    const day = dayIn(11);
    const a = (await add({ day, people: 4, paid: 0 })).json;
    await add({ day, people: 14 });
    expect((await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, { people: 7 })).status).toBe(409);
    expect((await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, { people: 6, note: 'Two kids' })).json).toMatchObject({ people: 6, note: 'Two kids', balance: { total: 1200, paid: 0, due: 1200 } });
    expect((await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, { amount: 1000 })).json.balance.total).toBe(1000);
    const moved = await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, { day, start: 780 });
    expect(moved.json).toMatchObject({ start: 780, end: 840, people: 6, amount: 1000 });
    expect((await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, { day, start: 781 })).status).toBe(400);
    expect((await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, {})).status).toBe(400);
    const p = await api('POST', `/v1/owner/pool-bookings/${a.id}/collect`, { amount: 400 });
    expect(p.json.balance).toEqual({ total: 1000, paid: 400, due: 600 });
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/collect`, { due: 1000 })).status).toBe(409); // an old screen
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/collect`, { due: 600 })).json.balance.due).toBe(0);
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/collect`)).status).toBe(409);
  });

  it('lets people in from an hour before, a few at a time', async () => {
    const early = (await add({ day: dayIn(12) })).json;
    expect((await api('POST', `/v1/owner/pool-bookings/${early.id}/check-in`, {})).status).toBe(409);
    // A pool open around the clock always has a session on now.
    await pool({ opens: '00:00', closes: '00:00', packages: [] });
    const m = new Date(Date.now() + 6 * 3600_000);
    const start = m.getUTCHours() * 60;
    const a = (await add({ day: dayIn(0), start, people: 5 })).json;
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/check-in`, { came: 3 })).json).toMatchObject({ came: 3 });
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/check-in`, { came: 6 })).status).toBe(400);
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/check-in`, {})).json.came).toBe(5);
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/cancel`, {})).status).toBe(409);
    expect((await api('PATCH', `/v1/owner/pool-bookings/${a.id}`, { people: 4 })).status).toBe(400);
    expect((await api('POST', `/v1/owner/pool-bookings/${a.id}/check-in`, { came: 0 })).json).toMatchObject({ came: 0, checkedInAt: null });
    await pool({ packages: [PKG] });
  });

  it('new times keep the old bookings, which still take up room', async () => {
    const day = dayIn(13);
    await add({ day, start: 600, people: 9 });
    await pool({ sessionMinutes: 90, packages: [PKG] });
    const x = await dayOf(day);
    expect(at(x, 600)).toMatchObject({ end: 660, current: false, people: 9 });
    expect(at(x, 570)).toMatchObject({ end: 660, current: true, people: 9, left: 11, bookings: [] });
    await pool({ packages: [PKG] });
  });

  it('closed weekdays, closed times and a pool that is switched off take nobody', async () => {
    const day = dayIn(14);
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    await pool({ days: [0, 1, 2, 3, 4, 5, 6].filter((x) => x !== dow), packages: [PKG] });
    expect((await dayOf(day)).sessions).toEqual([]);
    expect((await add({ day })).status).toBe(400);
    await pool({ packages: [PKG] });
    const url = `/v1/owner/venues/${v}/pool/closures`;
    const c = await api('POST', url, { from: day, start: '10:00', end: '12:00', reason: 'Cleaning' });
    expect(c.json).toMatchObject({ from: day, to: day, start: 600, end: 720, reason: 'Cleaning' });
    expect(at(await dayOf(day), 660).closed).toMatchObject({ reason: 'Cleaning' });
    expect((await add({ day })).status).toBe(409);
    expect((await add({ day, start: 720 })).status).toBe(200);
    const clash = await api('POST', url, { from: dayIn(13), to: dayIn(15) });
    expect(clash.status).toBe(409);
    expect(clash.json.error.message).toMatch(/already booked/);
    expect((await api('GET', `${url}?from=${dayIn(0)}&to=${dayIn(60)}`)).json).toHaveLength(1);
    expect((await api('DELETE', `/v1/owner/pool-closures/${c.json.id}`)).status).toBe(200);
    expect((await add({ day })).status).toBe(200);
    await pool({ active: false, packages: [PKG] });
    expect((await add({ day, start: 780 })).status).toBe(409);
    expect((await api('GET', '/v1/owner/pools')).json).toEqual({ venueIds: [] });
    await pool({ packages: [PKG] });
  });

  it('players browse pools on their own: list, filters, page and times, without names', async () => {
    const day = dayIn(17);
    await add({ day, people: 20 });
    await add({ day, start: 660, people: 5 });
    await new Promise((r) => setTimeout(r, 300));
    const list = async (x = '') => (await call('GET', `/v1/pools?limit=30&q=Pool%20Arena&day=${day}${x}`)).json;
    const mine = (l: Json) => (l.items as Json[]).find((p) => p.venueId === v);
    const near = '&lat=23.86&lng=90.26';
    expect(mine(await list(near))).toMatchObject({ name: 'Pool Arena', distanceKm: 0, price: 20000, turfPrice: 10000, turfLimit: 14, capacity: 20, freeSessions: 11, nextFree: { start: 480, left: 20 } });
    expect(mine(await list())!.distanceKm).toBeNull();
    expect(mine(await list('&lat=22.35&lng=91.80&radius=50'))).toBeUndefined();
    expect(mine(await list('&maxPrice=19900'))).toBeUndefined();
    expect(mine(await list('&available=true'))).toBeDefined();
    const page = (await call('GET', `/v1/venues/${v}/pool`)).json;
    expect(page).toMatchObject({ venueId: v, opens: '08:00', closes: '20:00', photos: [], rules: [] });
    const slots = (await call('GET', `/v1/venues/${v}/pool/slots?day=${day}`)).json;
    expect(slots.slots.slice(2, 4)).toEqual([{ start: 600, end: 660, left: 0, status: 'full' }, { start: 660, end: 720, left: 15, status: 'available' }]);
    expect(JSON.stringify([page, slots, await list()])).not.toContain('Rahim');
    expect((await call('GET', `/v1/venues/${v}/pool/slots?day=${dayIn(-1)}`)).status).toBe(400);
    // Closed that day: nothing free, so the filter leaves it out.
    const c = (await api('POST', `/v1/owner/venues/${v}/pool/closures`, { from: dayIn(18) })).json;
    expect((await call('GET', `/v1/venues/${v}/pool/slots?day=${dayIn(18)}`)).json.slots[0]).toMatchObject({ status: 'closed', left: 0 });
    expect(mine((await call('GET', `/v1/pools?limit=30&q=Pool%20Arena&available=true&day=${dayIn(18)}`)).json)).toBeUndefined();
    await api('DELETE', `/v1/owner/pool-closures/${c.id}`);
    // Switched off or not published: gone for players.
    await pool({ active: false });
    expect((await call('GET', `/v1/venues/${v}/pool`)).status).toBe(404);
    expect(mine(await list())).toBeUndefined();
    await pool({ packages: [PKG] });
  });

  it('is private to the owner', async () => {
    const a = (await add({ day: dayIn(16) })).json;
    const o = (await newUser('owner')).accessToken;
    for (const [m, p] of [['GET', ''], ['PATCH', ''], ['POST', '/cancel'], ['POST', '/check-in'], ['POST', '/collect']] as const)
      expect((await call(m, `/v1/owner/pool-bookings/${a.id}${p}`, m === 'GET' ? undefined : m === 'PATCH' ? { people: 1 } : {}, o)).status, m + p).toBe(404);
    const player = (await newUser('player')).accessToken;
    expect((await call('GET', `/v1/owner/pool-bookings/${a.id}`, undefined, player)).status).toBeGreaterThanOrEqual(401);
  });
});
