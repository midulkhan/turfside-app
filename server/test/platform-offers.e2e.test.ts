/**
 * TurfSides offers: an admin offer for chosen turfs, applied at checkout by its code. The player
 * pays the offer price; the turf still earns on the full price (TurfSides pays the difference).
 * The cards and the link answer publicly; other turfs and a second use are refused.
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

const entries = async (boss: string, ownerId: string) =>
  (await call('GET', `/v1/admin/earnings?ownerId=${ownerId}&limit=50`, undefined, boss)).json.items as Json[];

d('TurfSides offers', () => {
  it('offer price at chosen turfs, paid by TurfSides', async () => {
    const o = await owner();
    const [a, b, other] = [await arena(o), await arena(o), await arena(o)];
    const boss = await adminToken('boss@test.turfsides.dev');
    const sup = await addAdmin('support');
    const code = `T${rand().toUpperCase()}`.replace(/[^A-Z0-9]/g, '').slice(0, 12).padEnd(5, 'X');
    const input = { code, title: 'Weekend deal', subtitle: 'Any slot ৳999', imageUrl: 'https://example.com/card.jpg', kind: 'price', value: 99900, venueIds: [a.id, b.id], perPlayer: 1 };

    expect((await call('POST', '/v1/admin/platform-offers', input, sup)).status).toBe(403);
    expect((await call('POST', '/v1/admin/platform-offers', { ...input, kind: 'percent', value: 95 }, boss)).status).toBe(400);
    const made = await call('POST', '/v1/admin/platform-offers', input, boss);
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    expect(made.json).toMatchObject({ code, state: 'live', dealText: 'Slots for ৳999', link: expect.stringMatching(new RegExp(`/o/${code}$`)) });
    expect(made.json.turfs.map((t: Json) => t.id)).toEqual([a.id, b.id]);
    expect((await call('POST', '/v1/admin/platform-offers', input, boss)).status).toBe(409);

    // Public: the card and the link.
    const cards = (await call('GET', '/v1/offers')).json.items as Json[];
    expect(cards.find((c) => c.code === code)).toMatchObject({ title: 'Weekend deal', imageUrl: 'https://example.com/card.jpg' });
    expect((await call('GET', `/v1/offers/${code.toLowerCase()}`)).json).toMatchObject({ code, live: true });
    expect((await call('GET', '/v1/offers/NOPE123')).status).toBe(404);

    // Not for the other turf.
    const p = await player('Offer Player');
    const h = await hold(p, other.id, dayIn(7), 4);
    const no = await call('PUT', `/v1/holds/${h}/promo`, { code }, p.token);
    expect(no.status).toBe(400);
    expect(no.json.error.message).toMatch(/isn’t for this turf/);
    await call('DELETE', `/v1/holds/${h}`, undefined, p.token);

    // ৳1,500 slot for ৳999: the turf earns on ৳1,500.
    const bk = await book(p, a.id, dayIn(7), 5, code);
    expect(bk.status).toBe('confirmed');
    const sale = (await entries(boss, o.id)).find((e) => e.booking.id === bk.id && e.kind === 'sale')!;
    expect(sale.gross).toBe(150000);
    expect(sale.collected).toBe(150000);
    const paid = (await call('GET', `/v1/admin/bookings/${bk.id}`, undefined, boss)).json;
    expect(JSON.stringify(paid)).toContain('99900');

    // Once per player.
    const h2 = await hold(p, b.id, dayIn(7), 6);
    expect((await call('PUT', `/v1/holds/${h2}/promo`, { code }, p.token)).status).toBe(400);
    await call('DELETE', `/v1/holds/${h2}`, undefined, p.token);

    const list = (await call('GET', '/v1/admin/platform-offers', undefined, sup)).json.items as Json[];
    expect(list.find((x) => x.code === code)).toMatchObject({ used: 1, cost: 150000 - 99900, sales: 99900 });

    // Off: gone from the cards, the link says so.
    expect((await call('POST', `/v1/admin/platform-offers/${made.json.id}/off`, undefined, boss)).json.state).toBe('off');
    expect(((await call('GET', '/v1/offers')).json.items as Json[]).some((c) => c.code === code)).toBe(false);
    expect((await call('GET', `/v1/offers/${code}`)).json.live).toBe(false);
  });
});
