/**
 * Where a booking came from: the player website (browser, Origin header) is 'web', the phone apps
 * are 'app'. The owner list can show either, or both as "online".
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'X-Forwarded-For': '10.20.30.42', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, {
    name: `Move ${role}`,
    phone,
    email: `ex${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Move Arena',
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
const sheet = async (venueId: string, day: string, token: string) =>
  (await call('GET', `/v1/owner/venues/${venueId}/day?day=${day}`, undefined, token)).json as Json;
const at = (s: Json, start: number) => (s.sessions as Json[]).find((x) => x.start === start && x.kind === 'session') as Json;

d('reserve a slot for someone, and move bookings', () => {
  it('a reserved slot shows who it is for, is taken for players, and becomes a walk-in in one step', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const day = dayIn(3);
    // Who it's for is required.
    expect((await call('POST', '/v1/owner/blocks', { venueId: v.id, from: day, start: '08:00', end: '09:00', kind: 'reserved' }, o.accessToken)).status).toBe(400);
    const r = await call(
      'POST',
      '/v1/owner/blocks',
      { venueId: v.id, from: day, start: '08:00', end: '09:00', kind: 'reserved', holdName: 'Rahim Mia', holdPhone: '01712345678' },
      o.accessToken,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    let s = await sheet(v.id, day, o.accessToken);
    expect(at(s, 480)).toMatchObject({ status: 'blocked', block: { kind: 'reserved', holdName: 'Rahim Mia', holdPhone: '+8801712345678' } });
    expect(s.summary).toMatchObject({ blocked: 1, reserved: 1 });
    // Players can't book it, and see nothing about who it's for.
    const pub = (await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json;
    expect(JSON.stringify(pub)).not.toContain('Rahim');
    const slot = (pub.slots as Json[]).find((x) => x.start === 480)!;
    expect(slot.status ?? slot.available).not.toBe('available');
    // A plain walk-in can't take it; with the reservation's id it can, and the reservation goes.
    const w = { venueId: v.id, day, starts: [480], guestName: 'Rahim Mia', guestPhone: '01712345678' };
    expect((await call('POST', '/v1/owner/bookings', w, o.accessToken, { 'Idempotency-Key': randomUUID() })).status).toBe(409);
    const ok = await call('POST', '/v1/owner/bookings', { ...w, releaseBlockId: at(s, 480).block.id }, o.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    s = await sheet(v.id, day, o.accessToken);
    expect((s.sessions as Json[]).find((x) => x.start === 480)).toMatchObject({ kind: 'booking', status: 'booked' });
    expect(s.summary).toMatchObject({ blocked: 0, reserved: 0 });
    // releaseBlockId never removes a real closure.
    await call('POST', '/v1/owner/blocks', { venueId: v.id, from: day, start: '10:00', end: '11:00', kind: 'maintenance' }, o.accessToken);
    s = await sheet(v.id, day, o.accessToken);
    const closed = await call('POST', '/v1/owner/bookings', { ...w, starts: [600], releaseBlockId: at(s, 600).block.id }, o.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(closed.status).toBe(409);
  });

  it('moves app and walk-in bookings to a free session; refuses taken, closed and past times', async () => {
    const o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const day = dayIn(4);
    const slots = (await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[];
    const p = await newUser('player');
    const hold = await call('POST', '/v1/holds', { slotIds: [slots[1]!.id] }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, p.accessToken, { 'Idempotency-Key': randomUUID() });
    await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'action=pay',
    });
    const app = ((await call('GET', `/v1/owner/bookings?venueId=${v.id}&group=ticket`, undefined, o.accessToken)).json.items as Json[])[0]!;
    expect(app).toMatchObject({ source: 'app', start: 480 });
    const walk = (await call('POST', '/v1/owner/bookings', { venueId: v.id, day, starts: [600], guestName: 'Karim Uddin', guestPhone: '01712345678' }, o.accessToken, { 'Idempotency-Key': randomUUID() })).json.bookings[0] as Json;

    // Onto the walk-in's time: taken.
    expect((await call('POST', `/v1/owner/bookings/${app.id}/move`, { day, start: 600 }, o.accessToken)).status).toBe(409);
    // Onto a closed time: refused.
    await call('POST', '/v1/owner/blocks', { venueId: v.id, from: day, start: '12:00', end: '13:00', kind: 'closed' }, o.accessToken);
    expect((await call('POST', `/v1/owner/bookings/${app.id}/move`, { day, start: 720 }, o.accessToken)).status).toBe(409);
    // A time that isn't a session, and the past: refused.
    expect((await call('POST', `/v1/owner/bookings/${app.id}/move`, { day, start: 485 }, o.accessToken)).status).toBe(400);
    expect((await call('POST', `/v1/owner/bookings/${app.id}/move`, { day: dayIn(-1), start: 480 }, o.accessToken)).status).toBe(400);

    // To the next day at 7 PM: done, price unchanged, the player is told.
    const moved = await call('POST', `/v1/owner/bookings/${app.id}/move`, { day: dayIn(5), start: 1140 }, o.accessToken);
    expect(moved.status, JSON.stringify(moved.json)).toBe(200);
    expect(moved.json).toMatchObject({ day: dayIn(5), start: 1140, end: 1200, amount: app.amount, code: app.code, source: 'app' });
    expect(at(await sheet(v.id, day, o.accessToken), 480).status).toBe('available');
    const inbox = (await call('GET', '/v1/me/notifications', undefined, p.accessToken)).json;
    expect(JSON.stringify(inbox)).toContain('Booking time changed');

    // Walk-ins move through the same route.
    const w2 = await call('POST', `/v1/owner/bookings/${walk.id}/move`, { day, start: 480 }, o.accessToken);
    expect(w2.status, JSON.stringify(w2.json)).toBe(200);
    expect(w2.json).toMatchObject({ day, start: 480, source: 'walkin' });

    // Someone else's booking: not found.
    const other = await newUser('owner');
    expect((await call('POST', `/v1/owner/bookings/${app.id}/move`, { day, start: 900 }, other.accessToken)).status).toBe(404);
  });
});
