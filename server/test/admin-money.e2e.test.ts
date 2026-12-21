/**
 * Admin commission rules and registration fees: a turf's fixed amount is charged once per booking
 * (however many slots) and given back when it's cancelled; a partner's percent beats the default;
 * fees recorded by hand show on the overview. Never changes the default rule (other tests use it).
 * Needs ADMIN_OWNER_EMAILS=boss@test.turfsides.dev on the test server.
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
async function book(p: { token: string }, venueId: string, day: string, index: number, count = 1) {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];
  const hold = await call('POST', '/v1/holds', { slotIds: slots.slice(index, index + count).map((s) => s.id) }, p.token);
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, p.token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=pay',
  });
  const all = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.token)).json.items as Json[];
  return all.find((b) => b.venue.id === venueId && b.day === day)!;
}

const entries = async (boss: string, ownerId: string) =>
  (await call('GET', `/v1/admin/earnings?ownerId=${ownerId}&limit=50`, undefined, boss)).json.items as Json[];

d('admin commission rules and registration fees', () => {
  it('a turf’s fixed amount: once per booking, back on cancel; a partner’s percent', async () => {
    const o = await owner();
    const v = await arena(o);
    const boss = await adminToken('boss@test.turfsides.dev');
    const fin = await addAdmin('finance');

    // Only owners change commission.
    expect((await call('POST', '/v1/admin/commission/rules', { scope: 'turf', id: v.id, kind: 'amount', amount: 5000 }, fin)).status).toBe(403);
    expect((await call('POST', '/v1/admin/commission/rules', { scope: 'turf', id: v.id, kind: 'amount' }, boss)).status).toBe(400);
    expect((await call('POST', '/v1/admin/commission/rules', { scope: 'default', kind: 'inherit' }, boss)).status).toBe(400);
    const set = await call('POST', '/v1/admin/commission/rules', { scope: 'turf', id: v.id, kind: 'amount', amount: 5000, note: 'Launch deal' }, boss);
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.turfs.find((t: Json) => t.id === v.id)).toMatchObject({ rule: { kind: 'amount', amount: 5000 }, owner: { id: o.id } });

    // Two slots in one booking: ৳50 once.
    const p = await player('Commission Player');
    const b = await book(p, v.id, dayIn(6), 2, 2);
    const e1 = (await entries(boss, o.id)).filter((e) => e.kind === 'sale');
    expect(e1).toHaveLength(2);
    expect(e1.map((e) => e.commission).sort((a, z) => a - z)).toEqual([0, 5000]);

    // Cancelled: the ৳50 comes back.
    expect((await call('POST', `/v1/bookings/${b.id}/cancel`, {}, p.token)).status).toBe(200);
    const all = await entries(boss, o.id);
    expect(all.reduce((t, e) => t + e.commission, 0)).toBe(0);

    // A partner's own percent applies to their other turfs; the turf's own rule still wins there.
    expect((await call('POST', '/v1/admin/commission/rules', { scope: 'partner', id: o.id, kind: 'percent', percent: 10 }, boss)).status).toBe(200);
    const v2 = await arena(o);
    const b2 = await book(p, v2.id, dayIn(6), 3);
    const sale = (await entries(boss, o.id)).find((e) => e.booking.id === b2.id && e.kind === 'sale');
    expect(sale).toMatchObject({ gross: 150000, commission: 15000, ratePercent: 10 });

    // Ending the turf's rule: the partner's percent applies there too.
    const ended = (await call('POST', '/v1/admin/commission/rules', { scope: 'turf', id: v.id, kind: 'inherit' }, boss)).json;
    expect(ended.turfs.map((t: Json) => t.id)).not.toContain(v.id);
    expect(ended.partners.find((x: Json) => x.id === o.id).rule).toEqual({ kind: 'percent', percent: 10 });
    expect(ended.history[0]).toMatchObject({ scope: 'turf', rule: null });
  });

  it('registration fees: record, show on the overview, remove', async () => {
    const o = await owner();
    const boss = await adminToken('boss@test.turfsides.dev');
    const sup = await addAdmin('support');
    const before = (await call('GET', '/v1/admin/stats', undefined, boss)).json.money;
    const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

    expect((await call('POST', '/v1/admin/fees', { payer: 'X', amount: 100, paidOn: today, method: 'cash' }, sup)).status).toBe(403);
    expect((await call('POST', '/v1/admin/fees', { payer: 'Future FC', amount: 100, paidOn: dayIn(3), method: 'cash' }, boss)).status).toBe(400);
    const fee = await call('POST', '/v1/admin/fees', { ownerId: o.id, payer: 'People Test Partner', amount: 500000, paidOn: today, method: 'bkash', reference: 'BK123' }, boss);
    expect(fee.status, JSON.stringify(fee.json)).toBe(200);
    expect(fee.json).toMatchObject({ amount: 500000, partner: { id: o.id }, method: 'bkash', voided: null });

    const after = (await call('GET', '/v1/admin/stats', undefined, boss)).json.money;
    expect(after.registrationFees.today - before.registrationFees.today).toBe(500000);
    expect(after.registrationFees.allTime - before.registrationFees.allTime).toBe(500000);
    expect(after.totals.turfs.all).toBeGreaterThan(0);
    // Support sees counts but no money.
    const s = (await call('GET', '/v1/admin/stats', undefined, sup)).json;
    expect(s.money.registrationFees).toBeNull();
    expect(s.money.totals.turfs.all).toBeGreaterThan(0);

    const list = (await call('GET', `/v1/admin/fees?ownerId=${o.id}`, undefined, boss)).json;
    expect(list.items.map((x: Json) => x.id)).toEqual([fee.json.id]);
    const gone = await call('POST', `/v1/admin/fees/${fee.json.id}/void`, { reason: 'Typed twice' }, boss);
    expect(gone.json.voided).toMatchObject({ reason: 'Typed twice' });
    expect((await call('POST', `/v1/admin/fees/${fee.json.id}/void`, { reason: 'Again' }, boss)).status).toBe(409);
    const end = (await call('GET', '/v1/admin/stats', undefined, boss)).json.money;
    expect(end.registrationFees.allTime).toBe(before.registrationFees.allTime);
  });
});
