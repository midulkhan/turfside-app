/**
 * Push on the TurfSides Partner app: a partner's phone gets each piece of inbox news once
 * (new booking, review…), keeps getting it after the login refreshes, and stops at sign-out.
 * Needs PUSH_DRY_RUN (pushes are collected at /v1/test/pushes instead of sent).
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, {
    name: `Push ${role}`,
    phone,
    email: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
    refreshToken: string;
    user: Json;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const base = {
  name: 'Push Test Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};
async function pay(token: string, slotIds: string[]) {
  const hold = await call('POST', '/v1/holds', { slotIds }, token);
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const p = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${p.json.paymentId}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'action=pay',
  });
  expect((await call('GET', `/v1/payments/${p.json.paymentId}`, undefined, token)).json.status).toBe('confirmed');
}

d('partner push', () => {
  it('sends each new booking once, follows a login refresh, stops at sign-out', async () => {
    let o = await newUser('owner');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const token = `ExponentPushToken[partner${randomUUID().replace(/-/g, '').slice(0, 16)}]`;
    const mine = async () => ((await call('GET', '/v1/test/pushes')).json.sent as Json[]).filter((m) => m.to === token);

    expect((await call('PUT', '/v1/owner/push-token', { token: 'nope', platform: 'ios' }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', '/v1/owner/push-token', { token, platform: 'ios' }, o.accessToken)).status).toBe(200);
    // A player token can't register a partner phone.
    const p = await newUser('player');
    expect((await call('PUT', '/v1/owner/push-token', { token, platform: 'ios' }, p.accessToken)).status).toBe(401);

    const slots = (await call('GET', `/v1/venues/${v.id}/slots?day=${dayIn(5)}`)).json.slots as Json[];
    await pay(p.accessToken, [slots[2].id, slots[3].id]);
    const first = await mine();
    // One booking (two slots, one payment) is one push.
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ title: 'New booking', data: { kind: 'booking', partner: true } });
    expect(first[0].body).toContain('Push player');
    expect(await mine()).toHaveLength(1); // never sent twice

    // The app refreshes its login: the phone keeps getting news.
    const r = await call('POST', '/v1/owner/auth/refresh', { refreshToken: o.refreshToken });
    expect(r.status).toBe(200);
    o = { ...o, accessToken: r.json.accessToken, refreshToken: r.json.refreshToken };
    await pay(p.accessToken, [slots[6].id]);
    expect(await mine()).toHaveLength(2);

    // Signed out on that phone: no more pushes.
    expect((await call('POST', '/v1/owner/auth/logout', undefined, o.accessToken)).status).toBe(200);
    await pay(p.accessToken, [slots[8].id]);
    expect(await mine()).toHaveLength(2);
  });
});
