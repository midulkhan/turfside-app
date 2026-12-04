/**
 * The owner's payout account on the TurfSides Partner app: set a wallet or bank account, change
 * it (the owner is emailed each time), remove it. Checked inputs; other owners and staff can't
 * see it. Needs EMAIL_DRY_RUN (change notices are collected at /v1/test/emails).
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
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
  const email = `pa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const s = await call('POST', '/v1/owner/auth/signup/start', { name: 'Payout Owner', phone, email, password: 'owner pass 123' });
  return { ...((await call('POST', '/v1/owner/auth/signup/verify', { phone, code: s.json.devCode })).json as { accessToken: string }), email };
}
const notices = async (to: string) => ((await call('GET', '/v1/test/emails')).json.partner as Json[]).filter((m) => m.to === to);

d('partner payout account', () => {
  it('sets, checks, changes (with an email each time) and removes the payout account', async () => {
    const o = await newOwner();
    expect((await call('GET', '/v1/owner/payout-account', undefined, o.accessToken)).json).toEqual({ account: null });

    // Bad inputs.
    expect((await call('PUT', '/v1/owner/payout-account', { method: 'bkash', accountName: 'Karim', accountNumber: '12345' }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', '/v1/owner/payout-account', { method: 'paypal', accountName: 'Karim', accountNumber: '01711000000' }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', '/v1/owner/payout-account', { method: 'bank', accountName: 'Karim', accountNumber: '1234567890' }, o.accessToken)).status).toBe(400);

    const w = await call('PUT', '/v1/owner/payout-account', { method: 'bkash', accountName: 'Karim Uddin', accountNumber: '+880 1711-000000' }, o.accessToken);
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    expect(w.json.account).toMatchObject({ method: 'bkash', accountName: 'Karim Uddin', accountNumber: '01711000000', bankName: null });
    expect(await notices(o.email)).toHaveLength(1);

    // Same account again: no second email.
    await call('PUT', '/v1/owner/payout-account', { method: 'bkash', accountName: 'Karim U.', accountNumber: '01711000000' }, o.accessToken);
    expect(await notices(o.email)).toHaveLength(1);

    const b = await call(
      'PUT',
      '/v1/owner/payout-account',
      { method: 'bank', accountName: 'Karim Uddin', accountNumber: '1234 5678 9012', bankName: 'BRAC Bank', branch: 'Savar', routing: '060270001' },
      o.accessToken,
    );
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json.account).toMatchObject({ method: 'bank', accountNumber: '123456789012', bankName: 'BRAC Bank', branch: 'Savar', routing: '060270001' });
    const sent = await notices(o.email);
    expect(sent).toHaveLength(2);
    expect(sent[1].subject).toContain('changed');
    expect(sent[1].text).toContain('Bank ending 9012');
    expect(sent[1].text).toContain('bKash ending 0000');

    // Other owners see only their own.
    const o2 = await newOwner();
    expect((await call('GET', '/v1/owner/payout-account', undefined, o2.accessToken)).json.account).toBeNull();
    expect((await call('GET', '/v1/owner/payout-account')).status).toBe(401);

    expect((await call('DELETE', '/v1/owner/payout-account', undefined, o.accessToken)).json).toEqual({ account: null });
    expect((await call('DELETE', '/v1/owner/payout-account', undefined, o.accessToken)).status).toBe(404);
  });
});
