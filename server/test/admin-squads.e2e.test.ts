/**
 * Admin squads and promos: find a squad, close it (waiting requests turned down, it leaves the
 * feed, players already in stay), and see partners' promo codes and turf offers.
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

d('admin squads and promos', () => {
  it('close a squad: nobody new can join, waiting requests are turned down', async () => {
    const o = await owner();
    const v = await arena(o);
    const org = await player('Squad Organiser');
    const b = await book(org, v.id, dayIn(5), 4);
    const m = await call('POST', '/v1/matches', { bookingId: b.id, level: 'casual', openSpots: 3, title: 'Admin close test', sharePhone: true }, org.token);
    expect(m.status, JSON.stringify(m.json)).toBe(200);
    const p1 = await player('Squad Asker');
    expect((await call('POST', `/v1/matches/${m.json.id}/join`, { sharePhone: true }, p1.token)).json.my).toBe('pending');

    const boss = await adminToken('boss@test.turfsides.dev');
    const fin = await addAdmin('finance');
    const found = (await call('GET', '/v1/admin/squads?q=Admin%20close%20test&state=open', undefined, boss)).json;
    const item = found.items.find((x: Json) => x.id === m.json.id);
    expect(item).toMatchObject({ state: 'open', waiting: 1, venue: { id: v.id }, organiser: { name: 'Squad Organiser' }, booking: { code: b.code } });

    expect((await call('POST', `/v1/admin/squads/${m.json.id}/close`, { reason: 'Spam' }, fin)).status).toBe(403);
    const closed = await call('POST', `/v1/admin/squads/${m.json.id}/close`, { reason: 'Rude title' }, boss);
    expect(closed.status, JSON.stringify(closed.json)).toBe(200);
    expect(closed.json).toMatchObject({ state: 'closed', waiting: 0, history: [{ action: 'squad.close', reason: 'Rude title' }] });
    expect(closed.json.members[0]).toMatchObject({ name: 'Squad Asker', status: 'declined' });
    expect((await call('POST', `/v1/admin/squads/${m.json.id}/close`, { reason: 'Again' }, boss)).status).toBe(409);

    const p2 = await player('Late Asker');
    expect((await call('POST', `/v1/matches/${m.json.id}/join`, { sharePhone: true }, p2.token)).status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify((await call('GET', '/v1/me/notifications', undefined, org.token)).json)).toContain('Squad closed');
  });

  it('partners’ promo codes and turf offers, view only', async () => {
    const o = await owner();
    const code = `ADM${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    expect((await call('POST', '/v1/owner/promos', { code, kind: 'amount', value: 200, maxUses: 5 }, o.token)).status).toBe(200);
    expect((await call('POST', '/v1/owner/offers', { name: 'Admin mornings', percent: 15, from: 420, to: 600 }, o.token)).status).toBe(200);
    const sup = await addAdmin('support');

    const promos = (await call('GET', `/v1/admin/promos?q=${code}`, undefined, sup)).json;
    expect(promos.items).toHaveLength(1);
    expect(promos.items[0]).toMatchObject({ code, kind: 'amount', value: 20000, maxUses: 5, state: 'live', uses: 0, turfs: null, owner: { id: o.id } });
    const offers = (await call('GET', `/v1/admin/offers?ownerId=${o.id}`, undefined, sup)).json;
    expect(offers.items[0]).toMatchObject({ name: 'Admin mornings', percent: 15, startMin: 420, endMin: 600, state: 'live' });
    expect((await call('GET', '/v1/admin/promos?state=off&ownerId=' + o.id, undefined, sup)).json.items).toEqual([]);
  });
});
