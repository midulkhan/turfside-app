/**
 * Admin turfs and partners: overview counts, approval before going live, taking a turf off and
 * putting it back, partner list. Needs ADMIN_OWNER_EMAILS=boss@test.turfsides.dev on the test server.
 *   API_URL=http://localhost:4010 npm test
 */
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
const fresh = (pre: string) => `${pre}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@test.turfsides.dev`;
const freshPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const asKey = { 'X-Admin-Key': KEY };

async function adminToken(email: string) {
  const s = await call('POST', '/v1/admin/auth/email/start', { email });
  return (await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).json.accessToken as string;
}
async function owner() {
  const name = `Admin Test Partner ${Math.random().toString(36).slice(2, 6)}`;
  const s = await call('POST', '/v1/owner/auth/signup/start', { name, email: fresh('own'), phone: freshPhone() });
  const v = await call('POST', '/v1/owner/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status).toBe(200);
  return { token: v.json.accessToken as string, id: v.json.user.id as string, name };
}
const turf = (name: string, status: 'published' | 'draft' = 'published') => ({
  name, area: 'Banani', city: 'Dhaka', address: 'Road 11, Banani', lat: 23.79, lng: 90.40,
  formats: ['5-a-side'], floodlit: true, amenities: [], rules: [], about: 'Admin test turf.',
  schedule: { opens: '06:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 2000 },
  photos: ['/static/seed/venue-arena.webp'], status,
});
const isPublic = async (id: string) => (await call('GET', `/v1/venues/${id}`)).status === 200;

d('admin turfs and partners', () => {
  it('take a live turf off the app and put it back; the owner cannot publish it meanwhile', async () => {
    const o = await owner();
    const v = (await call('POST', '/v1/owner/venues', turf('Hold Test Arena'), o.token)).json;
    expect(v.status).toBe('published');
    expect(await isPublic(v.id)).toBe(true);

    const boss = await adminToken('boss@test.turfsides.dev');
    expect((await call('POST', `/v1/admin/venues/${v.id}/hold`, { reason: '' }, boss)).status).toBe(400);
    const held = await call('POST', `/v1/admin/venues/${v.id}/hold`, { reason: 'Owner details not checked' }, boss);
    expect(held.status).toBe(200);
    expect(held.json).toMatchObject({ state: 'held', hold: { reason: 'Owner details not checked' } });
    expect(await isPublic(v.id)).toBe(false);

    // The owner saves it as published: it stays off.
    expect((await call('PUT', `/v1/owner/venues/${v.id}`, turf('Hold Test Arena'), o.token)).status).toBe(200);
    expect(await isPublic(v.id)).toBe(false);

    const back = await call('POST', `/v1/admin/venues/${v.id}/release`, undefined, boss);
    expect(back.json.state).toBe('live');
    expect(await isPublic(v.id)).toBe(true);
    expect((await call('POST', `/v1/admin/venues/${v.id}/release`, undefined, boss)).status).toBe(409);

    const one = (await call('GET', `/v1/admin/venues/${v.id}`, undefined, boss)).json;
    expect(one.owner).toMatchObject({ id: o.id, name: o.name });
    expect(one.history.map((h: Json) => h.action)).toEqual(['admin.venue_release', 'admin.venue_hold']);
  });

  it('with approval on, a new turf waits until an admin approves it; live turfs are not touched', async () => {
    const o = await owner();
    const before = (await call('POST', '/v1/owner/venues', turf('Already Live Arena'), o.token)).json;
    const boss = await adminToken('boss@test.turfsides.dev');
    expect((await call('PATCH', '/v1/admin/settings', { turfApproval: true }, boss)).json.turfApproval).toBe(true);
    try {
      const v = (await call('POST', '/v1/owner/venues', turf('Needs Approval Arena'), o.token)).json;
      expect(v.status).toBe('pending');
      expect(await isPublic(v.id)).toBe(false);
      expect(await isPublic(before.id)).toBe(true);

      const waiting = (await call('GET', '/v1/admin/venues?state=waiting&size=100', undefined, boss)).json;
      expect(waiting.items.map((i: Json) => i.id)).toContain(v.id);
      expect((await call('GET', '/v1/admin/stats', undefined, boss)).json.turfs.waiting).toBeGreaterThanOrEqual(1);

      const ok = await call('POST', `/v1/admin/venues/${v.id}/approve`, undefined, boss);
      expect(ok.json.state).toBe('live');
      expect(await isPublic(v.id)).toBe(true);

      // A draft approved early stays a draft until its owner publishes, then goes live at once.
      const draft = (await call('POST', '/v1/owner/venues', turf('Draft First Arena', 'draft'), o.token)).json;
      expect((await call('POST', `/v1/admin/venues/${draft.id}/approve`, undefined, boss)).json.state).toBe('draft');
      expect((await call('PUT', `/v1/owner/venues/${draft.id}`, turf('Draft First Arena'), o.token)).json.status).toBe('published');
    } finally {
      await call('PATCH', '/v1/admin/settings', { turfApproval: false }, boss);
    }
  });

  it('partners: listed with their turfs; support can hold turfs but not change settings; finance only reads', async () => {
    const o = await owner();
    const v = (await call('POST', '/v1/owner/venues', turf('Partner List Arena'), o.token)).json;
    const list = (await call('GET', `/v1/admin/owners?q=${encodeURIComponent(o.name)}`, undefined, undefined, asKey)).json;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: o.id, turfs: 1, turfsLive: 1 });
    const one = (await call('GET', `/v1/admin/owners/${o.id}`, undefined, undefined, asKey)).json;
    expect(one.turfList.map((t: Json) => t.id)).toEqual([v.id]);

    const sup = fresh('sup');
    const fin = fresh('fin');
    await call('POST', '/v1/admin/team', { name: 'Support Person', email: sup, role: 'support' }, undefined, asKey);
    await call('POST', '/v1/admin/team', { name: 'Finance Person', email: fin, role: 'finance' }, undefined, asKey);
    const s = await adminToken(sup);
    const f = await adminToken(fin);
    expect((await call('POST', `/v1/admin/venues/${v.id}/hold`, { reason: 'Checking photos' }, s)).status).toBe(200);
    expect((await call('POST', `/v1/admin/venues/${v.id}/release`, undefined, f)).status).toBe(403);
    expect((await call('GET', `/v1/admin/venues/${v.id}`, undefined, f)).status).toBe(200);
    expect((await call('PATCH', '/v1/admin/settings', { turfApproval: true }, s)).status).toBe(403);
    expect((await call('POST', `/v1/admin/venues/${v.id}/release`, undefined, s)).json.state).toBe('live');
    expect((await call('GET', '/v1/admin/venues/v_doesnotexist', undefined, s)).status).toBe(404);
  });
});
