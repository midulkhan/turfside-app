/**
 * Partner terms: walk-in limit per day/week/month, a fixed charge per walk-in taken off the payout
 * (given back when it's cancelled), and the free start for new partners (no commission, no walk-in
 * charge). Defaults are platform-wide; a partner's own values beat them.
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


const later = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
async function walkin(o: { token: string }, venueId: string, day: string, start = 600) {
  return call('POST', '/v1/owner/bookings', { venueId, day, starts: [start], guestName: 'Walk In', guestPhone: '01711000111', amount: 1500 }, o.token, {
    'Idempotency-Key': randomUUID(),
  });
}

d('partner terms', () => {
  it('limits walk-ins, charges for each, gives it back on cancel; the free start charges nothing', async () => {
    const boss = await adminToken('boss@test.turfsides.dev');
    const o = await owner();
    const v = await arena(o);
    // Not free, one walk-in a day, ৳30 each.
    const set = await call('PUT', `/v1/admin/owners/${o.id}/terms`, { freeDays: 0, freeOrders: 0, walkinLimit: 1, walkinPeriod: 'day', walkinFee: 30 }, boss);
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.applies).toMatchObject({ walkinLimit: 1, walkinPeriod: 'day', walkinFee: 30 });
    expect(set.json.status.free).toBe(false);

    const w1 = await walkin(o, v.id, later(2));
    expect(w1.status, JSON.stringify(w1.json)).toBe(200);
    const w2 = await walkin(o, v.id, later(3));
    expect(w2.status).toBe(409);
    expect(w2.json.error.message).toMatch(/1 walk-in bookings today/);

    // The charge is off the next payout: a walk-in entry, payable −৳30 (poisha here).
    const entries = (await call('GET', '/v1/owner/earnings/entries', undefined, o.token)).json.items as Json[];
    const fee = entries.find((e) => e.walkin);
    expect(fee).toMatchObject({ kind: 'sale', gross: 0, commission: 3000, payable: -3000 }); // poisha
    // Cancelled: the charge comes back, and the day's walk-in is free again.
    expect((await call('POST', `/v1/owner/bookings/${w1.json.bookings[0].id}/cancel`, { reason: 'x' }, o.token)).status).toBe(200);
    const after = (await call('GET', '/v1/owner/earnings/entries', undefined, o.token)).json.items as Json[];
    expect(after.filter((e) => e.walkin).reduce((t, e) => t + e.payable, 0)).toBe(0);
    expect((await walkin(o, v.id, later(4))).status).toBe(200);

    // The partner sees their terms.
    const mine = (await call('GET', '/v1/owner/terms', undefined, o.token)).json;
    expect(mine).toMatchObject({ walkinLimit: 1, walkinPeriod: 'day', walkinFee: 30, walkinsUsed: 1, free: false });

    // Free start: no walk-in charge, no commission on app bookings.
    const free = await call('PUT', `/v1/admin/owners/${o.id}/terms`, { freeDays: 40, freeOrders: 50, walkinLimit: 5 }, boss);
    expect(free.json.status.free).toBe(true);
    const w3 = await walkin(o, v.id, later(5));
    expect(w3.status).toBe(200);
    const now = (await call('GET', '/v1/owner/earnings/entries', undefined, o.token)).json.items as Json[];
    expect(now.filter((e) => e.walkin && e.kind === 'sale')).toHaveLength(2); // w1 and the one after its cancel were charged; w3 (free start) not
    const p = await player();
    const b = await book(p, v.id, later(6), 3);
    expect(b).toBeTruthy();
    const sale = ((await call('GET', '/v1/owner/earnings/entries', undefined, o.token)).json.items as Json[]).find((e) => !e.walkin);
    expect(sale).toMatchObject({ kind: 'sale', commission: 0 });

    // A partner told about it in their inbox.
    const inbox = (await call('GET', '/v1/owner/notifications', undefined, o.token)).json;
    expect(JSON.stringify(inbox)).toMatch(/Your TurfSides terms changed/);

    // Partner apps up to 1.0.1 crash on the 'turfsides' kind: they get one they know. Everyone else gets the real one.
    const kindFor = async (headers: Record<string, string>) =>
      ((await call('GET', '/v1/owner/notifications', undefined, o.token, headers)).json.items as Json[]).find((i) => /terms changed/.test(i.title + i.body))?.kind;
    const app = { 'X-Device': encodeURIComponent('TurfSides Partner · iPhone 16 Pro') };
    expect(await kindFor(app)).toBe('tournament');
    expect(await kindFor({ ...app, 'X-Inbox': '2' })).toBe('turfsides');
    expect(await kindFor({ 'X-Device': encodeURIComponent('TurfSides Owner · Web') })).toBe('turfsides');
  });

  it('defaults are platform-wide; only owner and finance change them', async () => {
    const boss = await adminToken('boss@test.turfsides.dev');
    const before = (await call('GET', '/v1/admin/partner-terms', undefined, boss)).json;
    expect(before).toHaveProperty('walkinPeriod');
    const support = await addAdmin('support');
    expect((await call('PUT', '/v1/admin/partner-terms', { ...before }, support)).status).toBe(403);
    const r = await call('PUT', '/v1/admin/partner-terms', { ...before }, boss);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toEqual(before);
  });

  it('presets give new partners and new turfs their terms; a turf’s own terms beat its partner’s', async () => {
    const boss = await adminToken('boss@test.turfsides.dev');
    const support = await addAdmin('support');
    expect((await call('PUT', '/v1/admin/partner-terms/presets', { partner: null, turf: null }, support)).status).toBe(403);
    try {
      const pr = await call('PUT', '/v1/admin/partner-terms/presets', { partner: { freeDays: 40, freeOrders: 50 }, turf: { walkinLimit: 2, walkinPeriod: 'week', walkinFee: 15 } }, boss);
      expect(pr.status, JSON.stringify(pr.json)).toBe(200);
      expect(pr.json.presets.partner).toMatchObject({ freeDays: 40, freeOrders: 50, walkinLimit: null });
      expect(pr.json.presets.turf).toMatchObject({ walkinLimit: 2, walkinPeriod: 'week', walkinFee: 15 });

      // A new partner gets the partner preset as their own terms; their turf skips the turf preset.
      const a = await owner();
      const va = await arena(a);
      const ta = (await call('GET', `/v1/admin/owners/${a.id}/terms`, undefined, boss)).json;
      expect(ta.own).toMatchObject({ freeDays: 40, freeOrders: 50 });
      const tva = (await call('GET', `/v1/admin/venues/${va.id}/terms`, undefined, boss)).json;
      expect(tva.own).toEqual({ freeDays: null, freeOrders: null, walkinLimit: null, walkinPeriod: null, walkinFee: null });

      // No partner preset: a new partner's turf gets the turf preset.
      await call('PUT', '/v1/admin/partner-terms/presets', { partner: null, turf: { walkinLimit: 2, walkinPeriod: 'week', walkinFee: 15 } }, boss);
      const b = await owner();
      const vb = await arena(b);
      const vb2 = await (async () => {
        await call('PUT', '/v1/admin/partner-terms/presets', { partner: null, turf: null }, boss);
        return arena(b);
      })();
      const tvb = (await call('GET', `/v1/admin/venues/${vb.id}/terms`, undefined, boss)).json;
      await call('PUT', `/v1/admin/venues/${vb.id}/terms`, { freeDays: 0, freeOrders: 0 }, boss); // not free, so the charge shows
      expect(tvb.own).toMatchObject({ walkinLimit: 2, walkinPeriod: 'week', walkinFee: 15 });
      expect(tvb.status.ownWalkin).toBe(true);

      // The turf's own limit counts that turf only; the other turf has no limit.
      const wb1 = await walkin(b, vb.id, later(2));
      const wb2 = await walkin(b, vb.id, later(3));
      expect(wb1.status).toBe(200);
      expect(wb2.status).toBe(200);
      const over = await walkin(b, vb.id, later(4));
      expect(over.status).toBe(409);
      expect(over.json.error.message).toMatch(/2 walk-in bookings this week at this turf/);
      expect((await walkin(b, vb2.id, later(4))).status).toBe(200);
      // ৳15 each at the limited turf; nothing at the other.
      const entries = ((await call('GET', '/v1/owner/earnings/entries', undefined, b.token)).json.items as Json[]).filter((e) => e.walkin);
      expect(entries).toHaveLength(2);
      expect(entries.every((e) => e.commission === 1500)).toBe(true);
      // Cancel them: the charges come back, so this test leaves no money owed either way.
      for (const w of [wb1, wb2]) expect((await call('POST', `/v1/owner/bookings/${w.json.bookings[0].id}/cancel`, { reason: 'x' }, b.token)).status).toBe(200);

      // Custom per turf: change it, the partner hears about it; the overview lists it.
      const ch = await call('PUT', `/v1/admin/venues/${vb.id}/terms`, { walkinLimit: null, walkinFee: null, walkinPeriod: null }, boss);
      expect(ch.status, JSON.stringify(ch.json)).toBe(200);
      expect(ch.json.status.ownWalkin).toBe(false);
      expect((await walkin(b, vb.id, later(5))).status).toBe(200);
      await call('PUT', `/v1/admin/venues/${vb2.id}/terms`, { freeDays: 10 }, boss);
      const ov = (await call('GET', '/v1/admin/partner-terms/overview', undefined, boss)).json;
      expect((ov.turfs as Json[]).some((t) => t.id === vb2.id && t.own.freeDays === 10)).toBe(true);
      expect((ov.partners as Json[]).some((p) => p.id === a.id)).toBe(true);
      const inbox = JSON.stringify((await call('GET', '/v1/owner/notifications', undefined, b.token)).json);
      expect(inbox).toMatch(/Your terms at People Arena/);
    } finally {
      await call('PUT', '/v1/admin/partner-terms/presets', { partner: null, turf: null }, boss);
    }
  });
});

