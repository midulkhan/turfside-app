/**
 * Partner app: Delete account (Apple guideline 5.1.1(v)). Confirmed with an emailed code; the account
 * is anonymised, every session ends, and the email can be used for a new account.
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
const freshEmail = () => `del${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
const freshPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

async function signUp(email = freshEmail(), phone = freshPhone()) {
  const s = await call('POST', `${O}/signup/start`, { name: 'Leaving Owner', email, phone });
  expect(s.status).toBe(200);
  const v = await call('POST', `${O}/signup/verify`, { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status).toBe(200);
  return { email, phone, token: v.json.accessToken as string };
}

d('owner delete account', () => {
  it('needs the emailed code, then closes the account and ends its sessions; erased after 90 days', async () => {
    const { email, phone, token } = await signUp();

    // Without a code, or with a wrong one, nothing happens.
    expect((await call('POST', '/v1/owner/me/delete', {}, token)).status).toBe(400);
    const start = await call('POST', '/v1/owner/me/confirm/start', {}, token);
    expect(start.status).toBe(200);
    const bad = await call('POST', '/v1/owner/me/delete', { ticket: start.json.ticket, code: start.json.devCode === '000000' ? '111111' : '000000' }, token);
    expect(bad.status).toBe(400);
    expect((await call('GET', '/v1/owner/me', undefined, token)).status).toBe(200);

    const again = await call('POST', '/v1/owner/me/confirm/start', {}, token);
    const del = await call('POST', '/v1/owner/me/delete', { ticket: again.json.ticket, code: again.json.devCode }, token);
    expect(del.status).toBe(200);
    expect(del.json.deleted).toBe(true);

    // Signed out everywhere; after 90 days the email and phone are free for a new account.
    expect((await call('GET', '/v1/owner/me/sessions', undefined, token)).status).toBe(401);
    expect(new Date(del.json.deleteAfter).getTime() - Date.now()).toBeGreaterThan(89 * 86400_000);
    expect((await call('POST', '/v1/test/account-jobs', { days: 91 })).json.erased).toBeGreaterThanOrEqual(1);
    const fresh = await signUp(email, phone);
    const me = await call('GET', '/v1/owner/me', undefined, fresh.token);
    expect(me.status).toBe(200);
    expect(me.json.email).toBe(email);
  });

  it('signing in again within 90 days restores the partner; their turfs come back as drafts TurfSides reviews', async () => {
    const o = await signUp();
    const t = await call(
      'POST',
      '/v1/owner/venues',
      {
        name: `Comeback Arena ${Date.now().toString(36)}`, area: 'Banani', city: 'Dhaka', address: 'Road 11, Banani', lat: 23.79, lng: 90.4,
        formats: ['5-a-side'], schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 1500 },
        status: 'published',
      },
      o.token,
    );
    expect(t.status, JSON.stringify(t.json)).toBe(200);
    expect(t.json.status).toBe('published');
    const c = await call('POST', '/v1/owner/me/confirm/start', {}, o.token);
    expect((await call('POST', '/v1/owner/me/delete', { ticket: c.json.ticket, code: c.json.devCode }, o.token)).status).toBe(200);
    expect((await call('GET', `/v1/venues/${t.json.id}`)).status).toBe(404);

    const s = await call('POST', `${O}/email/start`, { email: o.email });
    expect(s.status).toBe(200);
    const v = await call('POST', `${O}/email/verify`, { ticket: s.json.ticket, code: s.json.devCode });
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const back = v.json.accessToken as string;
    const mine = (await call('GET', `/v1/owner/venues/${t.json.id}`, undefined, back)).json;
    expect(mine.status).toBe('draft');
    // Publishing sends it to TurfSides for review (even with approval off), not straight live.
    const pub = await call('PUT', `/v1/owner/venues/${t.json.id}`, { ...mine, photos: [], status: 'published' }, back);
    expect(pub.status, JSON.stringify(pub.json)).toBe(200);
    expect(pub.json.status).toBe('pending');
    const sa = await call('POST', '/v1/admin/auth/email/start', { email: 'boss@test.turfsides.dev' });
    const boss = (await call('POST', '/v1/admin/auth/email/verify', { ticket: sa.json.ticket, code: sa.json.devCode })).json.accessToken as string;
    expect((await call('POST', `/v1/admin/venues/${t.json.id}/approve`, {}, boss)).json.state).toBe('live');
    // Restored for good: the nightly job leaves it alone.
    await call('POST', '/v1/test/account-jobs', { days: 91 });
    expect((await call('GET', '/v1/owner/me', undefined, back)).status).toBe(200);
  });

  it('a staff member deleting their account leaves the owner’s team', async () => {
    const owner = await signUp();
    const staffEmail = freshEmail();
    const add = await call('POST', '/v1/owner/staff', { name: 'Gate Staff', email: staffEmail }, owner.token);
    expect(add.status).toBe(200);
    expect(((await call('GET', '/v1/owner/staff', undefined, owner.token)).json as Json[]).length).toBe(1);

    const s = await call('POST', `${O}/email/start`, { email: staffEmail });
    expect(s.status).toBe(200);
    const v = await call('POST', `${O}/email/verify`, { ticket: s.json.ticket, code: s.json.devCode });
    expect(v.status).toBe(200);
    const c = await call('POST', '/v1/owner/me/confirm/start', {}, v.json.accessToken);
    expect((await call('POST', '/v1/owner/me/delete', { ticket: c.json.ticket, code: c.json.devCode }, v.json.accessToken)).status).toBe(200);

    expect(((await call('GET', '/v1/owner/staff', undefined, owner.token)).json as Json[]).length).toBe(0);
  });

  it('the store review account can be deleted with its fixed code and comes straight back', async () => {
    const email = 'playreview@turfsides.com';
    const signIn = async () => {
      const s = await call('POST', `${O}/email/start`, { email });
      if (s.status !== 200) return null;
      const v = await call('POST', `${O}/email/verify`, { ticket: s.json.ticket, code: '123456' });
      return v.status === 200 ? (v.json.accessToken as string) : null;
    };
    let token = await signIn();
    if (!token) {
      // Made on first start; on a fresh test database make it here.
      const s = await call('POST', `${O}/signup/start`, { name: 'Play Review', email, phone: freshPhone() });
      if (s.status === 200) await call('POST', `${O}/signup/verify`, { ticket: s.json.ticket, code: s.json.devCode });
      token = await signIn();
    }
    expect(token).toBeTruthy();

    const c = await call('POST', '/v1/owner/me/confirm/start', {}, token!);
    expect(c.status).toBe(200);
    expect(c.json.devCode).toBeUndefined(); // nothing is emailed: the fixed code works here too
    const del = await call('POST', '/v1/owner/me/delete', { ticket: c.json.ticket, code: '123456' }, token!);
    expect(del.status).toBe(200);

    let back: string | null = null;
    for (let i = 0; i < 20 && !back; i++) {
      back = await signIn();
      if (!back) await new Promise((r) => setTimeout(r, 500));
    }
    expect(back).toBeTruthy();
    let turfs: Json[] = [];
    for (let i = 0; i < 20 && !turfs.length; i++) {
      turfs = (await call('GET', '/v1/owner/venues', undefined, back!)).json as Json[];
      if (!turfs.length) await new Promise((r) => setTimeout(r, 500));
    }
    expect(turfs[0]?.status).toBe('draft');
    // …and its demo staff member is back on the team (Team screen not empty for the reviewer).
    let team: Json[] = [];
    for (let i = 0; i < 20 && !team.length; i++) {
      team = (await call('GET', '/v1/owner/staff', undefined, back!)).json as Json[];
      if (!team.length) await new Promise((r) => setTimeout(r, 500));
    }
    expect(team.map((m) => m.email)).toContain('review-staff@turfsides.com');
  });
});
