/**
 * Admin players, bookings, refunds and reported reviews: block a player (signed out, can't sign in),
 * find a booking, refund a cancelled payment once (never twice), remove a reported review.
 * Needs ADMIN_OWNER_EMAILS=boss@test.turfsides.dev and DATABASE_URL on the test server.
 *   API_URL=http://localhost:4010 npm test
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;
const KEY = process.env.ADMIN_API_KEY ?? 'ci_admin_key_0123456789abcdefghijklmnop';

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const rand = () => Math.random().toString(36).slice(2, 8);
const fresh = (pre: string) => `${pre}${Date.now().toString(36)}${rand()}@test.turfsides.dev`;
const freshPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

async function adminToken(email: string) {
  const s = await call('POST', '/v1/admin/auth/email/start', { email });
  return (await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).json.accessToken as string;
}
async function addAdmin(role: 'finance' | 'support') {
  const email = fresh(role.slice(0, 3));
  const r = await call('POST', '/v1/admin/team', { name: `${role} person`, email, role }, undefined, { 'X-Admin-Key': KEY });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return adminToken(email);
}
async function player(name = 'Block Test Player') {
  const email = fresh('pl');
  const phone = freshPhone();
  const s = await call('POST', '/v1/auth/signup/start', { name, phone, email });
  const v = await call('POST', '/v1/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return { token: v.json.accessToken as string, refresh: v.json.refreshToken as string, id: v.json.user.id as string, email, phone };
}
async function owner() {
  const s = await call('POST', '/v1/owner/auth/signup/start', { name: 'People Test Partner', email: fresh('own'), phone: freshPhone() });
  const v = await call('POST', '/v1/owner/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  return { token: v.json.accessToken as string, id: v.json.user.id as string };
}
async function arena(o: { token: string }) {
  const v = await call(
    'POST',
    '/v1/owner/venues',
    {
      name: `People Arena ${rand()}`, area: 'Banani', city: 'Dhaka', address: 'Road 11, Banani', lat: 23.79, lng: 90.4,
      formats: ['5-a-side'], schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 1500 },
      status: 'published',
    },
    o.token,
  );
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return v.json as Json;
}
async function book(p: { token: string }, venueId: string, day: string, index: number) {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];
  const hold = await call('POST', '/v1/holds', { slotIds: [slots[index]!.id] }, p.token);
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, p.token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=pay',
  });
  const all = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.token)).json.items as Json[];
  return all.find((b) => b.venue.id === venueId && b.day === day)!;
}

d('admin players, bookings, refunds and reports', () => {
  it('block a player: signed out at once, can’t sign in again until unblocked', async () => {
    const p = await player();
    const boss = await adminToken('boss@test.turfsides.dev');
    const fin = await addAdmin('finance');

    const found = await call('GET', `/v1/admin/players?q=${p.phone.slice(-6)}`, undefined, boss);
    expect(found.json.items.map((x: Json) => x.id)).toContain(p.id);

    expect((await call('POST', `/v1/admin/players/${p.id}/block`, { reason: 'Spam' }, fin)).status).toBe(403);
    expect((await call('POST', `/v1/admin/players/${p.id}/block`, { reason: '' }, boss)).status).toBe(400);
    expect((await call('POST', `/v1/admin/players/${p.id}/block`, { reason: 'Fake bookings' }, boss)).status).toBe(200);

    expect((await call('GET', '/v1/me', undefined, p.token)).status).toBe(401);
    expect((await call('POST', '/v1/auth/refresh', { refreshToken: p.refresh })).status).toBe(401);
    const s = await call('POST', '/v1/auth/email/start', { email: p.email });
    const v = await call('POST', '/v1/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode });
    expect(v.status).toBe(403);

    const one = (await call('GET', `/v1/admin/players/${p.id}`, undefined, boss)).json;
    expect(one.blocked).toMatchObject({ reason: 'Fake bookings' });
    expect(one.history[0]).toMatchObject({ action: 'player.block', reason: 'Fake bookings' });
    expect((await call('GET', '/v1/admin/players?state=blocked', undefined, boss)).json.items.map((x: Json) => x.id)).toContain(p.id);

    expect((await call('POST', `/v1/admin/players/${p.id}/unblock`, undefined, boss)).status).toBe(200);
    const s2 = await call('POST', '/v1/auth/email/start', { email: p.email });
    expect((await call('POST', '/v1/auth/email/verify', { ticket: s2.json.ticket, code: s2.json.devCode })).status).toBe(200);
  });

  it('find a booking; refund its cancelled payment once, with the amount on screen', async () => {
    const o = await owner();
    const v = await arena(o);
    const p = await player('Refund Player');
    const b = await book(p, v.id, dayIn(4), 3);
    expect(b.status).toBe('confirmed');
    const boss = await adminToken('boss@test.turfsides.dev');
    const sup = await addAdmin('support');

    const list = (await call('GET', `/v1/admin/bookings?q=${b.code}`, undefined, boss)).json;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ code: b.code, status: 'confirmed', payment: 'completed', customer: { id: p.id } });

    expect((await call('POST', `/v1/bookings/${b.id}/cancel`, {}, p.token)).status).toBe(200);
    const one = (await call('GET', `/v1/admin/bookings/${b.id}`, undefined, boss)).json;
    expect(one.status).toBe('cancelled');
    const pay = one.payments[0];
    expect(pay.status).toBe('refund_required');

    expect((await call('GET', '/v1/admin/refunds', undefined, sup)).status).toBe(403);
    const waiting = (await call('GET', '/v1/admin/refunds?size=100', undefined, boss)).json;
    const item = waiting.items.find((x: Json) => x.id === pay.id);
    expect(item).toMatchObject({ refundAmount: pay.refundAmount, booking: { code: b.code } });

    expect((await call('POST', `/v1/admin/refunds/${pay.id}`, { method: 'manual', expectedAmount: pay.refundAmount }, boss)).status).toBe(400);
    expect((await call('POST', `/v1/admin/refunds/${pay.id}`, { method: 'manual', expectedAmount: pay.refundAmount + 100, reference: 'TRX1' }, boss)).status).toBe(409);
    const [a, z] = await Promise.all([
      call('POST', `/v1/admin/refunds/${pay.id}`, { method: 'manual', expectedAmount: pay.refundAmount, reference: 'BKTRX123' }, boss),
      call('POST', `/v1/admin/refunds/${pay.id}`, { method: 'manual', expectedAmount: pay.refundAmount, reference: 'BKTRX123' }, boss),
    ]);
    expect([a.status, z.status].sort()).toEqual([200, 409]);
    const ok = a.status === 200 ? a.json : z.json;
    expect(ok).toMatchObject({ status: 'refunded', refund: { method: 'manual', reference: 'BKTRX123' } });

    const notes = (await call('GET', '/v1/me/notifications', undefined, p.token)).json;
    expect(JSON.stringify(notes)).toContain('Refund sent');
    const done = (await call('GET', '/v1/admin/refunds?state=done&size=100', undefined, boss)).json;
    expect(done.items.map((x: Json) => x.id)).toContain(pay.id);
  });

  it('remove a reported review, then put it back', async () => {
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const o = await owner();
      const v = await arena(o);
      const id = (await db.query<{ id: string }>("insert into reviews (venue_id, author_name, rating, body) values ($1, 'Test P.', 1, 'Rude words') returning id", [v.id])).rows[0]!.id;
      const p = await player('Reporter');
      expect((await call('POST', `/v1/venues/${v.id}/reviews/${id}/report`, { reason: 'abuse' }, p.token)).status).toBe(200);

      const boss = await adminToken('boss@test.turfsides.dev');
      const open = (await call('GET', '/v1/admin/reports?size=100', undefined, boss)).json;
      expect(open.items.find((x: Json) => x.id === id)).toMatchObject({ reasons: ['abuse'], reports: 1, removed: false });

      expect((await call('POST', `/v1/admin/reports/${id}`, { action: 'remove' }, boss)).json.removed).toBe(true);
      const pub = (await call('GET', `/v1/venues/${v.id}/reviews`)).json;
      expect(JSON.stringify(pub)).not.toContain('Rude words');
      expect((await call('GET', '/v1/admin/reports?size=100', undefined, boss)).json.items.map((x: Json) => x.id)).not.toContain(id);
      expect((await call('GET', '/v1/admin/reports?state=done&size=100', undefined, boss)).json.items.find((x: Json) => x.id === id).removed).toBe(true);

      await call('POST', `/v1/admin/reports/${id}`, { action: 'keep' }, boss);
      expect(JSON.stringify((await call('GET', `/v1/venues/${v.id}/reviews`)).json)).toContain('Rude words');
    } finally {
      await db.end();
    }
  });
});
