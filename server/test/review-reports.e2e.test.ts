/**
 * Reported reviews: gone for the player who reported, an email to support with a signed link, and
 * removing hides it for everyone (list, count and rating) while keeping or putting back shows it.
 *   API_URL=… DATABASE_URL=… npm test
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API && process.env.DATABASE_URL ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newOwner() {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const s = await call('POST', '/v1/owner/auth/signup/start', {
    name: 'Report Owner',
    phone,
    email: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
  });
  return (await call('POST', '/v1/owner/auth/signup/verify', { phone, code: s.json.devCode })).json as { accessToken: string };
}

const base = {
  name: 'Report Test Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};

async function newPlayer() {
  const s = await call('POST', '/v1/auth/signup/start', {
    name: 'Report Player',
    phone: `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    email: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
  });
  return (await call('POST', '/v1/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode })).json as { accessToken: string };
}

d('reported reviews', () => {
  let db: pg.Client;
  let o: { accessToken: string };
  let venue = '';
  let bad = '';
  const list = async (token?: string) => (await call('GET', `/v1/venues/${venue}/reviews`, undefined, token)).json;
  const page = async (path: string, method = 'GET') => {
    const r = await fetch(`${API}${path}`, { method });
    return { status: r.status, html: await r.text() };
  };
  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    o = await newOwner();
    venue = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json.id;
    await db.query("update venues set status = 'published' where id = $1", [venue]);
    const add = async (rating: number, body: string) =>
      (await db.query<{ id: string }>(`insert into reviews (venue_id, author_name, rating, body) values ($1, 'Test P.', $2, $3) returning id`, [venue, rating, body])).rows[0]!.id;
    await add(5, 'Great turf');
    bad = await add(1, '<b>Rude words</b>');
  });
  afterAll(async () => {
    await db?.end();
  });

  it('hides it for the reporter, emails support, and the link removes or restores it', async () => {
    const a = await newPlayer();
    const path = `/v1/venues/${venue}/reviews/${bad}/report`;
    expect((await call('POST', path, { reason: 'abuse' })).status).toBe(401);
    expect((await call('POST', path, { reason: 'nope' }, a.accessToken)).status).toBe(400);
    expect((await call('POST', path, { reason: 'abuse' }, a.accessToken)).status).toBe(200);
    expect((await call('POST', path, { reason: 'abuse' }, a.accessToken)).status).toBe(200); // again: no second email
    expect((await list(a.accessToken)).items.map((r: Json) => r.id)).not.toContain(bad);
    expect((await list()).count).toBe(2); // others still see it

    const mails = ((await call('GET', '/v1/test/emails')).json.reports as Json[]).filter((m) => m.text.includes(bad));
    expect(mails).toHaveLength(1);
    const link = new URL(/https?:\/\/\S+/.exec(mails[0]!.text)![0]).pathname;

    const seen = await page(link);
    expect(seen.status).toBe(200);
    expect(seen.html).toContain('&lt;b&gt;Rude words&lt;/b&gt;');
    expect((await list()).count).toBe(2); // opening it changes nothing
    expect((await page(`${link.slice(0, -1)}${link.endsWith('A') ? 'B' : 'A'}?do=remove`, 'POST')).status).toBe(404);
    expect((await list()).count).toBe(2);

    expect((await page(`${link}?do=remove`, 'POST')).html).toContain('Removed.');
    const gone = await list();
    expect([gone.count, gone.average, gone.items.length]).toEqual([1, 5, 1]);
    expect((await db.query('select review_count, rating::float rating from venues where id = $1', [venue])).rows[0]).toEqual({ review_count: 1, rating: 5 });
    expect(((await call('GET', `/v1/owner/reviews?venueId=${venue}`, undefined, o.accessToken)).json.items as Json[]).map((r) => r.id)).not.toContain(bad);

    expect((await page(`${link}?do=keep`, 'POST')).html).toContain('Kept.');
    expect((await list()).count).toBe(2);
  });
});
