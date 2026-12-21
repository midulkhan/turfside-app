/**
 * Admin report for a partner and a turf: a paid booking counts as a booking, an order, sales and
 * commission today and in every longer period (not yesterday); cancelling it counts a cancellation
 * and gives the commission back. The payouts preview lists each partner's turfs.
 *   API_URL=http://localhost:4010 npm test
 */
import { randomUUID } from 'node:crypto';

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
async function hold(p: { token: string }, venueId: string, day: string, index: number) {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];
  const h = await call('POST', '/v1/holds', { slotIds: [slots[index]!.id] }, p.token);
  expect(h.status, JSON.stringify(h.json)).toBe(200);
  return h.json.holdId as string;
}
async function book(p: { token: string }, venueId: string, day: string, index: number, code?: string) {
  const holdId = await hold(p, venueId, day, index);
  if (code) {
    const a = await call('PUT', `/v1/holds/${holdId}/promo`, { code }, p.token);
    expect(a.status, JSON.stringify(a.json)).toBe(200);
  }
  const pay = await call('POST', '/v1/payments', { holdId }, p.token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=pay',
  });
  const all = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.token)).json.items as Json[];
  return all.find((b) => b.venue.id === venueId && b.day === day)!;
}


d('admin report', () => {
  it('counts per period for a turf and its partner', async () => {
    const o = await owner();
    const [a, b] = [await arena(o), await arena(o)];
    const boss = await adminToken('boss@test.turfsides.dev');
    const p = await player('Report Player');
    const bk = await book(p, a.id, dayIn(8), 3);
    await book(p, b.id, dayIn(8), 4);

    const t = (await call('GET', `/v1/admin/report?venueId=${a.id}`, undefined, boss)).json;
    for (const k of ['today', 'days7', 'month', 'days30', 'days365', 'all'])
      expect(t.periods[k], k).toMatchObject({ bookings: 1, appBookings: 1, orders: 1, sales: 150000, cancelled: 0 });
    expect(t.periods.yesterday.bookings).toBe(0);
    expect(t.periods.today.commission).toBeGreaterThan(0);
    expect(t.owedNow).toBe(150000 - t.periods.today.commission);

    const all = (await call('GET', `/v1/admin/report?ownerId=${o.id}`, undefined, boss)).json;
    expect(all.periods.today).toMatchObject({ bookings: 2, orders: 2, sales: 300000 });

    expect((await call('POST', `/v1/bookings/${bk.id}/cancel`, {}, p.token)).status).toBe(200);
    const after = (await call('GET', `/v1/admin/report?venueId=${a.id}`, undefined, boss)).json;
    expect(after.periods.today).toMatchObject({ cancelled: 1, commission: 0 });

    expect((await call('GET', '/v1/admin/report', undefined, boss)).status).toBe(400);
    const sup = await addAdmin('support');
    expect((await call('GET', `/v1/admin/report?venueId=${a.id}`, undefined, sup)).status).toBe(403);

    const prev = (await call('GET', `/v1/admin/payouts/preview?ownerId=${o.id}&cutoff=${encodeURIComponent(new Date().toISOString())}`, undefined, boss)).json;
    expect(prev.owners[0].turfs.map((x: Json) => x.id).sort()).toEqual([a.id, b.id].sort());
  });
});
