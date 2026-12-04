/**
 * Review replies on the TurfSides Partner app: the owner posts, edits and removes the turf's
 * public reply; players see it under the review. Other owners can't reply.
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
    name: 'Reply Owner',
    phone,
    email: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
  });
  return (await call('POST', '/v1/owner/auth/signup/verify', { phone, code: s.json.devCode })).json as { accessToken: string };
}

const base = {
  name: 'Reply Test Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};

d('review replies', () => {
  let db: pg.Client;
  let o: { accessToken: string };
  let venue = '';
  let reviewId = '';
  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    // Its own turf, so it never races the other review tests.
    o = await newOwner();
    venue = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json.id;
    await db.query("update venues set status = 'published' where id = $1", [venue]);
    reviewId = (
      await db.query<{ id: string }>(
        `insert into reviews (venue_id, author_name, rating, body) values ($1, 'Test P.', 3, 'Lights were dim') returning id`,
        [venue],
      )
    ).rows[0]!.id;
  });
  afterAll(async () => {
    await db?.end();
  });

  it('the owner replies, edits and removes; players see it; others cannot', async () => {
    const r = await call('PUT', `/v1/owner/reviews/${reviewId}/reply`, { text: 'Thanks! New LED lights went in this week.' }, o.accessToken);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.reply.text).toBe('Thanks! New LED lights went in this week.');

    const mine = (await call('GET', `/v1/owner/reviews?venueId=${venue}`, undefined, o.accessToken)).json.items as Json[];
    expect(mine.find((x) => x.id === reviewId)?.reply?.text).toBe('Thanks! New LED lights went in this week.');

    const pub = (await call('GET', `/v1/venues/${venue}/reviews`)).json.items as Json[];
    expect(pub.find((x) => x.id === reviewId)?.reply?.text).toBe('Thanks! New LED lights went in this week.');

    expect((await call('PUT', `/v1/owner/reviews/${reviewId}/reply`, { text: 'x'.repeat(1001) }, o.accessToken)).status).toBe(400);

    // Another owner can't reply.
    const other = await newOwner();
    expect((await call('PUT', `/v1/owner/reviews/${reviewId}/reply`, { text: 'Hi' }, other.accessToken)).status).toBe(404);

    // Empty text removes it.
    expect((await call('PUT', `/v1/owner/reviews/${reviewId}/reply`, { text: '' }, o.accessToken)).json.reply).toBeNull();
    const after = (await call('GET', `/v1/venues/${venue}/reviews`)).json.items as Json[];
    expect(after.find((x) => x.id === reviewId)?.reply).toBeNull();
  });
});
