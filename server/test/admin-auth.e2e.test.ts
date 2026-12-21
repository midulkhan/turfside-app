/**
 * Admin (company back office) sign-in, roles and team.
 * The test server must have ADMIN_OWNER_EMAILS=boss@test.turfsides.dev (see deploy-server.yml).
 *   API_URL=http://localhost:4010 npm test
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;
const KEY = process.env.ADMIN_API_KEY ?? 'ci_admin_key_0123456789abcdefghijklmnop';
const BOSS = 'boss@test.turfsides.dev';

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const fresh = (pre: string) => `${pre}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@test.turfsides.dev`;

async function signIn(email: string) {
  const s = await call('POST', '/v1/admin/auth/email/start', { email });
  expect(s.status).toBe(200);
  expect(s.json.devCode).toMatch(/^\d{6}$/);
  const v = await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status).toBe(200);
  return v.json as { admin: Json; accessToken: string; refreshToken: string };
}

d('admin sign-in and team', () => {
  it('the first owner signs in from ADMIN_OWNER_EMAILS; unknown emails get the same answer and no way in', async () => {
    const boss = await signIn(BOSS);
    expect(boss.admin).toMatchObject({ email: BOSS, role: 'owner', disabled: false });
    expect((await call('GET', '/v1/admin/me', undefined, boss.accessToken)).json.email).toBe(BOSS);

    const s = await call('POST', '/v1/admin/auth/email/start', { email: fresh('nobody') });
    expect(s.status).toBe(200);
    expect(s.json.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.json.devCode).toBeUndefined();
    expect((await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: '123456' })).status).toBe(400);
  });

  it('wrong codes count down and end the code', async () => {
    // Its own admin, so these wrong guesses don't pause the owner's inbox for the other tests.
    const email = fresh('guess');
    expect((await call('POST', '/v1/admin/team', { name: 'Guess Test', email, role: 'support' }, undefined, { 'X-Admin-Key': KEY })).status).toBe(200);
    const s = await call('POST', '/v1/admin/auth/email/start', { email });
    const bad = s.json.devCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect((await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: bad })).status).toBe(400);
    expect((await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: bad })).status).toBe(429);
    expect((await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).status).toBe(400);
  });

  it('no token, or a token that is not an admin one, opens nothing', async () => {
    expect((await call('GET', '/v1/admin/me')).status).toBe(401);
    expect((await call('GET', '/v1/admin/me', undefined, 'not.a.token')).status).toBe(401);
    expect((await call('GET', '/v1/admin/finance/summary')).status).toBe(401);
  });

  it('roles: finance sees money, support does not; only owners manage the team and commission', async () => {
    const boss = await signIn(BOSS);
    const finEmail = fresh('fin');
    const supEmail = fresh('sup');
    const add = await call('POST', '/v1/admin/team', { name: 'Fin Person', email: finEmail, role: 'finance' }, boss.accessToken);
    expect(add.status).toBe(200);
    expect(add.json).toMatchObject({ role: 'finance', email: finEmail });
    expect((await call('POST', '/v1/admin/team', { name: 'Fin Again', email: finEmail.toUpperCase(), role: 'support' }, boss.accessToken)).status).toBe(409);
    const sup = await call('POST', '/v1/admin/team', { name: 'Sup Person', email: supEmail, role: 'support' }, boss.accessToken);
    expect(sup.status).toBe(200);

    const fin = await signIn(finEmail);
    const sp = await signIn(supEmail);
    expect((await call('GET', '/v1/admin/finance/summary', undefined, fin.accessToken)).status).toBe(200);
    expect((await call('GET', '/v1/admin/finance/summary', undefined, sp.accessToken)).status).toBe(403);
    expect((await call('GET', '/v1/admin/team', undefined, fin.accessToken)).status).toBe(403);
    expect((await call('POST', '/v1/admin/commission', { rateBp: 500 }, fin.accessToken)).status).toBe(403);
    expect((await call('GET', '/v1/admin/me', undefined, sp.accessToken)).json.role).toBe('support');

    const team = (await call('GET', '/v1/admin/team', undefined, boss.accessToken)).json as Json[];
    expect(team.map((a) => a.email)).toEqual(expect.arrayContaining([BOSS, finEmail, supEmail]));

    // A new role ends their sessions at once.
    const ch = await call('PATCH', `/v1/admin/team/${sup.json.id}`, { role: 'finance' }, boss.accessToken);
    expect(ch.json.role).toBe('finance');
    expect((await call('GET', '/v1/admin/me', undefined, sp.accessToken)).status).toBe(401);
    expect((await call('POST', '/v1/admin/auth/refresh', { refreshToken: sp.refreshToken })).status).toBe(401);

    // Turned off: out at once and can't get a code that works.
    expect((await call('PATCH', `/v1/admin/team/${add.json.id}`, { disabled: true }, boss.accessToken)).json.disabled).toBe(true);
    expect((await call('GET', '/v1/admin/me', undefined, fin.accessToken)).status).toBe(401);
    const s = await call('POST', '/v1/admin/auth/email/start', { email: finEmail });
    expect(s.json.devCode).toBeUndefined();

    // Nobody changes their own role, and the last owner stays.
    expect((await call('PATCH', `/v1/admin/team/${boss.admin.id}`, { role: 'support' }, boss.accessToken)).status).toBe(403);
    expect((await call('PATCH', `/v1/admin/team/${boss.admin.id}`, { role: 'support' }, undefined, { 'X-Admin-Key': KEY })).status).toBe(409);

    // Everything is in the activity log.
    const log = (await call('GET', '/v1/admin/audit?limit=20', undefined, boss.accessToken)).json;
    expect(log.items.map((i: Json) => i.action)).toEqual(expect.arrayContaining(['admin.add', 'admin.update', 'admin.signin']));
  });

  it('refresh rotates; a used-up refresh token signs the admin out everywhere', async () => {
    const a = await signIn(BOSS);
    const r1 = await call('POST', '/v1/admin/auth/refresh', { refreshToken: a.refreshToken });
    expect(r1.status).toBe(200);
    expect((await call('GET', '/v1/admin/me', undefined, r1.json.accessToken)).status).toBe(200);
    expect((await call('POST', '/v1/admin/auth/refresh', { refreshToken: a.refreshToken })).status).toBe(401);
    expect((await call('GET', '/v1/admin/me', undefined, r1.json.accessToken)).status).toBe(401);

    const b = await signIn(BOSS);
    expect((await call('POST', '/v1/admin/auth/logout', undefined, b.accessToken)).status).toBe(200);
    expect((await call('GET', '/v1/admin/me', undefined, b.accessToken)).status).toBe(401);
  });

  it('the X-Admin-Key still works as an owner for scripts', async () => {
    expect((await call('GET', '/v1/admin/team', undefined, undefined, { 'X-Admin-Key': KEY })).status).toBe(200);
    expect((await call('GET', '/v1/admin/team', undefined, undefined, { 'X-Admin-Key': 'wrong' })).status).toBe(401);
  });
});
