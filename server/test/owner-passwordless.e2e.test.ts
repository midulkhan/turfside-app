/**
 * Owner app sign-in and sign-up with an emailed code (no password), the same ticket flow as
 * players but on owner accounts. The owner web dashboard's password routes keep working.
 *   API_URL=http://localhost:3901 npm test
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;
const O = '/v1/owner/auth';

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const freshEmail = (pre = 'o') => `${pre}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
const freshPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const wrong = (c: string) => (c === '000000' ? '111111' : '000000');

async function signUp(email = freshEmail(), phone = freshPhone()) {
  const s = await call('POST', `${O}/signup/start`, { name: 'Code Owner', email, phone });
  expect(s.status).toBe(200);
  expect(s.json.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const v = await call('POST', `${O}/signup/verify`, { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status).toBe(200);
  return { email, phone, session: v.json as { accessToken: string; user: Json } };
}

d('owner passwordless', () => {
  it('the store review account signs in with its fixed code and gets no email', async () => {
    const email = 'playreview@turfsides.com';
    const s = await call('POST', `${O}/signup/start`, { name: 'Play Review', email, phone: freshPhone() });
    if (s.status === 200) expect((await call('POST', `${O}/signup/verify`, { ticket: s.json.ticket, code: s.json.devCode })).status).toBe(200);
    else expect(s.status).toBe(409); // made on an earlier run

    const start = await call('POST', `${O}/email/start`, { email });
    expect(start.status).toBe(200);
    expect(start.json.devCode).toBeUndefined(); // no code is made or emailed
    expect((await call('POST', `${O}/code/resend`, { ticket: start.json.ticket })).status).toBe(200);
    expect((await call('POST', `${O}/email/verify`, { ticket: start.json.ticket, code: '000000' })).status).toBe(400);
    const v = await call('POST', `${O}/email/verify`, { ticket: start.json.ticket, code: '123456' });
    expect(v.status).toBe(200);
    expect(v.json.user.email).toBe(email);

    // The server gives it a draft demo turf (players never see it) for the reviewer to use.
    let turfs: Json[] = [];
    for (let i = 0; i < 20 && !turfs.length; i++) {
      turfs = (await call('GET', '/v1/owner/venues', undefined, v.json.accessToken)).json as Json[];
      if (!turfs.length) await new Promise((r) => setTimeout(r, 500));
    }
    expect(turfs[0]?.status).toBe('draft');

    // Its sign-in code is shared, so nothing it makes may reach players: no new live turf, no draft made live.
    const turf = {
      name: 'Review Live Turf', area: 'Gulshan', city: 'Dhaka', address: 'Road 1, Gulshan', lat: 23.79, lng: 90.41,
      formats: ['5-a-side'], floodlit: true, amenities: [], rules: [], about: 'Should never go live.',
      schedule: { opens: '06:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 2000 },
      photos: ['/static/seed/venue-arena.webp'], status: 'published',
    };
    expect((await call('POST', '/v1/owner/venues', turf, v.json.accessToken)).status).toBe(403);
    expect((await call('PUT', `/v1/owner/venues/${turfs[0]!.id}`, turf, v.json.accessToken)).status).toBe(403);
    const after = (await call('GET', '/v1/owner/venues', undefined, v.json.accessToken)).json as Json[];
    expect(after.every((t) => t.status === 'draft')).toBe(true);
    // Saving the draft still works for the reviewer.
    expect((await call('PUT', `/v1/owner/venues/${turfs[0]!.id}`, { ...turf, name: turfs[0]!.name, status: 'draft' }, v.json.accessToken)).status).toBe(200);

    // Only that account: anyone else still needs their emailed code.
    const { email: other } = await signUp();
    const o = await call('POST', `${O}/email/start`, { email: other });
    expect((await call('POST', `${O}/email/verify`, { ticket: o.json.ticket, code: '123456' })).status).toBe(400);
  });

  it('signs up and signs in with an emailed code, no password', async () => {
    const { email, session } = await signUp();
    expect(session.user.roles).toContain('owner');
    expect((await call('GET', '/v1/owner/me', undefined, session.accessToken)).status).toBe(200);

    const start = await call('POST', `${O}/email/start`, { email: `  ${email.toUpperCase()} ` });
    expect(start.status).toBe(200);
    expect(start.json.email).toContain('***');
    const v = await call('POST', `${O}/email/verify`, { ticket: start.json.ticket, code: start.json.devCode });
    expect(v.status).toBe(200);
    expect(v.json.user.email).toBe(email);

    // The code alone, or a used code, opens nothing.
    expect((await call('POST', `${O}/email/verify`, { ticket: start.json.ticket, code: start.json.devCode })).status).toBe(400);
  });

  it('keeps owner and player accounts apart', async () => {
    const { email } = await signUp();
    // No player account with this email, and an owner ticket doesn't work on the player route.
    expect((await call('POST', '/v1/auth/email/start', { email })).status).toBe(404);
    const s = await call('POST', `${O}/email/start`, { email });
    expect((await call('POST', '/v1/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).status).toBe(400);
    // Unknown owner email is told so plainly.
    const none = await call('POST', `${O}/email/start`, { email: freshEmail('nobody') });
    expect(none.status).toBe(404);
    expect(none.json.error.message).toMatch(/TurfSides Partner account/);
  });

  it('refuses duplicates, counts wrong codes, and resends on the same ticket', async () => {
    const { email, phone } = await signUp();
    expect((await call('POST', `${O}/signup/start`, { name: 'Again', email, phone: freshPhone() })).status).toBe(409);
    expect((await call('POST', `${O}/signup/start`, { name: 'Again', email: freshEmail(), phone })).status).toBe(409);

    const s = await call('POST', `${O}/email/start`, { email });
    const bad = await call('POST', `${O}/email/verify`, { ticket: s.json.ticket, code: wrong(s.json.devCode) });
    expect(bad.status).toBe(400);
    expect(bad.json.error.message).toMatch(/4 tries left/);
    const r = await call('POST', `${O}/code/resend`, { ticket: s.json.ticket });
    expect(r.status).toBe(200);
    expect((await call('POST', `${O}/email/verify`, { ticket: s.json.ticket, code: s.json.devCode })).status).toBe(400);
    expect((await call('POST', `${O}/email/verify`, { ticket: s.json.ticket, code: r.json.devCode })).status).toBe(200);
  });

  it('changes the mobile number with a code emailed to the account', async () => {
    const { session } = await signUp();
    const t = session.accessToken;
    const c = await call('POST', '/v1/owner/me/confirm/start', {}, t);
    expect(c.status).toBe(200);
    const phone = freshPhone();
    expect((await call('POST', '/v1/owner/me/phone', { phone, ticket: c.json.ticket, code: wrong(c.json.devCode) }, t)).status).toBe(400);
    const ok = await call('POST', '/v1/owner/me/phone', { phone, ticket: c.json.ticket, code: c.json.devCode }, t);
    expect(ok.status).toBe(200);
    expect(ok.json.phone).toBe(phone);
  });

  it('a code-only owner has no password to sign in with on the web dashboard', async () => {
    const { email } = await signUp();
    expect((await call('POST', `${O}/login`, { identifier: email, password: 'anything 123' })).status).toBe(401);
  });

  it('web dashboard password sign-up still works', async () => {
    const phone = freshPhone();
    const s = await call('POST', `${O}/signup/start`, { name: 'Web Owner', phone, email: freshEmail('w'), password: 'owner pass 123' });
    expect(s.status).toBe(200);
    expect(s.json.ticket).toBeUndefined();
    expect((await call('POST', `${O}/signup/verify`, { phone, code: s.json.devCode })).status).toBe(200);
  });
});
