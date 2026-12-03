/** Owner turf management, using the exact demo JSON from docs/postman/demo-turfs.json. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;
// The demo photos live on images.turfsides.com; point them at this server's R2 domain (a stand-in in CI).
const R2 = (process.env.R2_PUBLIC_URL ?? 'https://images.turfsides.com').replace(/\/+$/, '');
const demo: Json[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'docs', 'postman', 'demo-turfs.json'), 'utf8').replaceAll('https://images.turfsides.com', R2));

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, { name: `Test ${role}`, phone, email: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`, password: 'owner pass 123', role });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as { accessToken: string; user: Json };
}
const tomorrow = () => new Date(Date.now() + 6 * 3600_000 + 86400_000).toISOString().slice(0, 10);

d('owner turfs', () => {
  it('creates the 5 demo turfs and players can find and book them', async () => {
    const o = await newUser('owner');
    expect(o.user.roles).toContain('owner');
    const made: Json[] = [];
    for (const t of demo) {
      const r = await call('POST', '/v1/owner/venues', t, o.accessToken);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ name: t.name, status: 'published', schedule: { opens: t.schedule.opens, closes: t.schedule.closes }, pricing: { hourly: t.pricing.hourly } });
      made.push(r.json);
    }
    expect((await call('GET', '/v1/owner/venues', undefined, o.accessToken)).json).toHaveLength(5);

    // Players see it (prices in poisha), with slots running past midnight.
    const banani = made[0];
    const v = (await call('GET', `/v1/venues/${banani.id}`)).json;
    expect(v.photos).toEqual(demo[0].photos);
    const slots = (await call('GET', `/v1/venues/${banani.id}/slots?day=${tomorrow()}`)).json.slots;
    expect(slots).toHaveLength(20); // 06:00 → 02:00, 60 min
    expect(slots.at(-1).end).toBe(26 * 60);
    const uttara = (await call('GET', `/v1/venues/${made[4].id}/slots?day=${tomorrow()}`)).json.slots;
    expect(uttara[1].start - uttara[0].start).toBe(75); // 60 min + 15 min break
    const near = await call('GET', `/v1/venues/explore?lat=23.7937&lng=90.4045&q=banani`);
    expect([...near.json.near, ...near.json.further].map((x: Json) => x.id)).toContain(banani.id);

    // Edit, then hide.
    const edited = await call('PUT', `/v1/owner/venues/${banani.id}`, { ...demo[0], name: 'Banani Arena Fresh', pricing: { hourly: 2200 } }, o.accessToken);
    expect(edited.json.pricing).toEqual({ hourly: 2200, per: 'hour', byWeekday: {}, specialDates: {} });

    // Prices per slot: each session costs the rate, whatever its length; later saves that don't
    // say keep it per slot. Decimals are refused in plain words.
    const perSlot = { ...demo[0], schedule: { ...demo[0].schedule, sessionMinutes: 120, breakMinutes: 0 }, pricing: { hourly: 3400, per: 'slot', byWeekday: { fri: 4000 } } };
    const ps = await call('PUT', `/v1/owner/venues/${banani.id}`, perSlot, o.accessToken);
    expect(ps.status, JSON.stringify(ps.json)).toBe(200);
    expect(ps.json.pricing).toMatchObject({ hourly: 3400, per: 'slot' });
    const tue = (() => { const x = new Date(Date.now() + 6 * 3600_000); x.setUTCDate(x.getUTCDate() + ((9 - x.getUTCDay()) % 7 || 7)); return x.toISOString().slice(0, 10); })();
    const fri = (() => { const x = new Date(Date.now() + 6 * 3600_000); x.setUTCDate(x.getUTCDate() + ((12 - x.getUTCDay()) % 7 || 7)); return x.toISOString().slice(0, 10); })();
    const tueSlots = (await call('GET', `/v1/venues/${banani.id}/slots?day=${tue}`)).json.slots;
    expect(tueSlots[0].end - tueSlots[0].start).toBe(120);
    expect(new Set(tueSlots.map((x: Json) => x.price))).toEqual(new Set([340000]));
    expect((await call('GET', `/v1/venues/${banani.id}/slots?day=${fri}`)).json.slots[0].price).toBe(400000);
    expect((await call('GET', `/v1/venues/${banani.id}`)).json.startingPrice).toEqual({ per: 'session', amount: 340000, minutes: 120 });
    const kept = await call('PUT', `/v1/owner/venues/${banani.id}`, { ...perSlot, pricing: { hourly: 3000 } }, o.accessToken);
    expect(kept.json.pricing).toMatchObject({ hourly: 3000, per: 'slot' });
    const dec = await call('PUT', `/v1/owner/venues/${banani.id}`, { ...perSlot, pricing: { hourly: 3000.5, per: 'slot' } }, o.accessToken);
    expect(dec.status).toBe(400);
    expect(dec.json.error).toMatchObject({ message: 'Standard price: Use whole taka only, with no decimals (e.g. 1500).', field: 'pricing.hourly' });
    // Back to per hour for the checks below.
    expect((await call('PUT', `/v1/owner/venues/${banani.id}`, { ...demo[0], name: 'Banani Arena Fresh', pricing: { hourly: 2200, per: 'hour' } }, o.accessToken)).status).toBe(200);
    // Saving clears that turf's cache: the very next read shows the change, with a new version.
    const after = (await call('GET', `/v1/venues/${banani.id}`)).json;
    expect(after.name).toBe('Banani Arena Fresh');
    expect(after.version).not.toBe(v.version);
    expect((await call('GET', `/v1/venues/${banani.id}`)).json.version).toBe(after.version); // cached, not rebuilt
    const fresh = (await call('GET', `/v1/venues/${banani.id}/slots?day=${tomorrow()}`)).json.slots;
    expect(fresh.some((x: Json) => x.price === 220_000)).toBe(true);
    expect((await call('GET', `/v1/venues/${banani.id}/slots?day=${tomorrow()}`)).json.turfVersion).toBe(after.version);
    // A turf that has been live can't be deleted, even unpublished; a never-published draft can.
    expect((await call('DELETE', `/v1/owner/venues/${made[3].id}`, undefined, o.accessToken)).status).toBe(409);
    const unpublished = await call('PUT', `/v1/owner/venues/${made[3].id}`, { ...demo[3], status: 'draft' }, o.accessToken);
    expect(unpublished.json).toMatchObject({ status: 'draft', everPublished: true });
    expect((await call('DELETE', `/v1/owner/venues/${made[3].id}`, undefined, o.accessToken)).status).toBe(409);
    const draft = await call('POST', '/v1/owner/venues', { ...demo[3], name: 'Never Live Draft', status: 'draft' }, o.accessToken);
    expect(draft.json).toMatchObject({ status: 'draft', everPublished: false });
    expect((await call('DELETE', `/v1/owner/venues/${draft.json.id}`, undefined, o.accessToken)).status).toBe(200);
    expect((await call('GET', `/v1/venues/${draft.json.id}`)).status).toBe(404);
    // Deleted = archived: kept, listed under the owner's archive, gone from their turfs.
    const archived = (await call('GET', '/v1/owner/venues/archived', undefined, o.accessToken)).json;
    expect(archived.map((x: Json) => x.id)).toContain(draft.json.id);
    expect(archived[0].archivedAt).toBeTruthy();
    expect((await call('GET', '/v1/owner/venues', undefined, o.accessToken)).json.map((x: Json) => x.id)).not.toContain(draft.json.id);
  });

  it('keeps owners in their own lane', async () => {
    const player = await newUser('player');
    expect((await call('POST', '/v1/owner/venues', demo[0], player.accessToken)).status).toBe(401);
    const a = await newUser('owner');
    const b = await newUser('owner');
    const t = (await call('POST', '/v1/owner/venues', demo[1], a.accessToken)).json;
    expect((await call('PUT', `/v1/owner/venues/${t.id}`, demo[1], b.accessToken)).status).toBe(404);
    expect((await call('DELETE', `/v1/owner/venues/${t.id}`, undefined, b.accessToken)).status).toBe(404);
    const bad = await call('POST', '/v1/owner/venues', { ...demo[0], schedule: { ...demo[0].schedule, opens: '6am' } }, a.accessToken);
    expect(bad.status).toBe(400);
    expect(bad.json.error.message).toMatch(/^Opening time: /);
    const foreignPhoto = await call('POST', '/v1/owner/venues', { ...demo[0], photos: ['https://evil.example/x.jpg'] }, a.accessToken);
    expect(foreignPhoto.status).toBe(400);
  });
});
