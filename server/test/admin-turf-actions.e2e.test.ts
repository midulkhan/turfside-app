/**
 * Admin turf actions: edit a turf's details, pause it (the partner can't undo it), delete it for
 * good. Each one tells the partner in their inbox and by email; payouts and refunds tell them too.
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
  const email = fresh('own');
  const s = await call('POST', '/v1/owner/auth/signup/start', { name: 'People Test Partner', email, phone: freshPhone() });
  const v = await call('POST', '/v1/owner/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  return { token: v.json.accessToken as string, id: v.json.user.id as string, email };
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


const notices = async (to: string) => ((await call('GET', '/v1/test/emails')).json.notices as Json[]).filter((n) => n.to === to);
const inbox = async (o: { token: string }) => (await call('GET', '/v1/owner/notifications', undefined, o.token)).json.items as Json[];

d('admin turf actions', () => {
  it('edits a turf and tells the partner', async () => {
    const o = await owner();
    const a = await arena(o);
    const boss = await adminToken('boss@test.turfsides.dev');
    const r = await call('PATCH', `/v1/admin/venues/${a.id}`, { name: 'Fixed Name Arena', about: 'Two pitches.', hourly: 1800, amenities: ['Parking'] }, boss);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ name: 'Fixed Name Arena', about: 'Two pitches.', hourly: 1800, amenities: ['Parking'] });
    const mine = (await call('GET', `/v1/owner/venues/${a.id}`, undefined, o.token)).json;
    expect(mine).toMatchObject({ name: 'Fixed Name Arena' });
    expect(mine.pricing.hourly).toBe(1800);
    expect((await call('PATCH', `/v1/admin/venues/${a.id}`, { name: 'x' }, boss)).status).toBe(400);
    const items = await inbox(o);
    expect(items.find((i) => i.kind === 'turfsides')).toMatchObject({ title: 'TurfSides updated Fixed Name Arena' });
    expect((await notices(o.email)).some((n) => n.subject === 'TurfSides updated Fixed Name Arena' && n.text.includes('name, about, facilities, price'))).toBe(true);
  });

  it('pauses a turf so the partner cannot publish it, then puts it back', async () => {
    const o = await owner();
    const a = await arena(o);
    const boss = await adminToken('boss@test.turfsides.dev');
    expect((await call('POST', `/v1/admin/venues/${a.id}/hold`, { reason: 'Wrong photos' }, boss)).status).toBe(200);
    const mine = (await call('GET', `/v1/owner/venues/${a.id}`, undefined, o.token)).json;
    const again = await call('PUT', `/v1/owner/venues/${a.id}`, { ...mine, photos: [], status: 'published' }, o.token);
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    expect(again.json.status).not.toBe('published');
    expect((await call('GET', `/v1/venues/${a.id}`)).status).toBe(404);
    expect((await notices(o.email)).some((n) => n.subject === `${a.name} is paused` && n.text.includes('Wrong photos'))).toBe(true);
    expect((await call('POST', `/v1/admin/venues/${a.id}/release`, {}, boss)).json.state).toBe('live');
    expect((await inbox(o)).map((i) => i.title)).toEqual(expect.arrayContaining([`${a.name} is paused`, `${a.name} is back on`]));
  });

  it('deletes a turf for good', async () => {
    const o = await owner();
    const [a, b] = [await arena(o), await arena(o)];
    const boss = await adminToken('boss@test.turfsides.dev');
    const sup = await addAdmin('support');
    expect((await call('POST', `/v1/admin/venues/${a.id}/delete`, { confirm: a.name }, sup)).status).toBe(403);
    expect((await call('POST', `/v1/admin/venues/${a.id}/delete`, { confirm: 'nope' }, boss)).status).toBe(400);

    // Never booked: gone with everything under it.
    const gone = await call('POST', `/v1/admin/venues/${a.id}/delete`, { confirm: a.name.toUpperCase() }, boss);
    expect(gone.json).toMatchObject({ ok: true, deleted: 'gone' });
    expect((await call('GET', `/v1/admin/venues/${a.id}`, undefined, boss)).status).toBe(404);
    expect((await notices(o.email)).some((n) => n.subject === `${a.name} was deleted`)).toBe(true);

    // Booked: refused while a booking is still to be played; after it's cancelled, hidden everywhere.
    const p = await player('Delete Player');
    const bk = await book(p, b.id, dayIn(6), 2);
    const busy = await call('POST', `/v1/admin/venues/${b.id}/delete`, { confirm: b.name }, boss);
    expect(busy.status).toBe(409);
    expect(busy.json.error.message).toContain('1 booking');
    expect((await call('POST', `/v1/bookings/${bk.id}/cancel`, {}, p.token)).status).toBe(200);
    const hidden = await call('POST', `/v1/admin/venues/${b.id}/delete`, { confirm: b.name }, boss);
    expect(hidden.json).toMatchObject({ ok: true, deleted: 'hidden' });
    expect((await call('GET', `/v1/admin/venues/${b.id}`, undefined, boss)).status).toBe(404);
    expect((await call('GET', `/v1/venues/${b.id}`)).status).toBe(404);
    expect((await call('GET', `/v1/owner/venues/${b.id}`, undefined, o.token)).status).toBe(404);
    const archive = (await call('GET', '/v1/owner/venues/archived', undefined, o.token)).json;
    expect(JSON.stringify(archive)).not.toContain(b.id);
    const list = (await call('GET', `/v1/admin/venues?ownerId=${o.id}&state=all`, undefined, boss)).json;
    expect(list.total).toBe(0);

    // A turf its owner removed can be deleted too.
    const c = (
      await call(
        'POST',
        '/v1/owner/venues',
        {
          name: `Draft Arena ${rand()}`, area: 'Banani', city: 'Dhaka', address: 'Road 11, Banani', lat: 23.79, lng: 90.4,
          formats: ['5-a-side'], schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 1500 },
          status: 'draft',
        },
        o.token,
      )
    ).json;
    expect((await call('DELETE', `/v1/owner/venues/${c.id}`, undefined, o.token)).status).toBe(200);
    expect((await call('GET', `/v1/admin/venues/${c.id}`, undefined, boss)).json.state).toBe('removed');
    expect((await call('POST', `/v1/admin/venues/${c.id}/delete`, { confirm: c.name }, boss)).json.ok).toBe(true);
  });
});
