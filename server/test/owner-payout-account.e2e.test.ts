/**
 * The owner's payout account on the TurfSides Partner app: set a wallet or bank account, change
 * it (confirmed with an emailed code; the owner is emailed each time), remove it, and the history
 * of every change. Checked inputs; other owners and staff can't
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
/** The 6-digit code the server emails to confirm a change (test servers return it as devCode). */
async function confirm(token: string) {
  const r = await call('POST', '/v1/owner/me/confirm/start', {}, token);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { ticket: r.json.ticket as string, code: r.json.devCode as string };
}
const history = async (token: string) => (await call('GET', '/v1/owner/payout-account/history', undefined, token)).json.items as Json[];
const BKASH = { method: 'bkash', accountName: 'Payout Owner', accountNumber: '+880 1711-000000' };
const BANK = { method: 'bank', accountName: 'Payout Owner', accountNumber: '1234 5678 9012', bankName: 'BRAC Bank', branch: 'Savar', routing: '060270001' };

d('partner payout account', () => {
  it('sets, checks, changes (with a code and an email each time) and removes the payout account', async () => {
    const o = await newOwner();
    expect((await call('GET', '/v1/owner/payout-account', undefined, o.accessToken)).json).toEqual({ account: null });

    // Bad inputs.
    expect((await call('PUT', '/v1/owner/payout-account', { method: 'bkash', accountName: 'Payout Owner', accountNumber: '12345' }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', '/v1/owner/payout-account', { method: 'paypal', accountName: 'Payout Owner', accountNumber: '01711000000' }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', '/v1/owner/payout-account', { method: 'bank', accountName: 'Payout Owner', accountNumber: '1234567890' }, o.accessToken)).status).toBe(400);

    // Setting where the money goes needs the emailed code.
    const noCode = await call('PUT', '/v1/owner/payout-account', BKASH, o.accessToken);
    expect(noCode.status).toBe(400);
    expect(noCode.json.error?.field ?? noCode.json.field).toBe('code');
    const c1 = await confirm(o.accessToken);
    const wrong = c1.code === '000000' ? '111111' : '000000';
    expect((await call('PUT', '/v1/owner/payout-account', { ...BKASH, ticket: c1.ticket, code: wrong }, o.accessToken)).status).toBe(400);
    expect((await call('GET', '/v1/owner/payout-account', undefined, o.accessToken)).json.account).toBeNull();

    const w = await call('PUT', '/v1/owner/payout-account', { ...BKASH, ...c1 }, o.accessToken);
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    expect(w.json.account).toMatchObject({ method: 'bkash', accountName: 'Payout Owner', accountNumber: '01711000000', bankName: null });
    expect(await notices(o.email)).toHaveLength(1);

    // A code works once.
    expect((await call('PUT', '/v1/owner/payout-account', { ...BANK, ...c1 }, o.accessToken)).status).toBe(400);

    // Renaming only: no code, but the owner is told, and it's in the history.
    const rn = await call('PUT', '/v1/owner/payout-account', { ...BKASH, accountName: 'Payout O.' }, o.accessToken);
    expect(rn.status, JSON.stringify(rn.json)).toBe(200);
    expect(await notices(o.email)).toHaveLength(2);
    // Same account again: nothing new anywhere.
    await call('PUT', '/v1/owner/payout-account', { ...BKASH, accountName: 'Payout O.' }, o.accessToken);
    expect(await notices(o.email)).toHaveLength(2);

    // Another owner's code can't confirm this owner's change.
    const o2 = await newOwner();
    const theirs = await confirm(o2.accessToken);
    expect((await call('PUT', '/v1/owner/payout-account', { ...BANK, ...theirs }, o.accessToken)).status).toBe(400);

    const b = await call('PUT', '/v1/owner/payout-account', { ...BANK, ...(await confirm(o.accessToken)) }, o.accessToken);
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json.account).toMatchObject({ method: 'bank', accountNumber: '123456789012', bankName: 'BRAC Bank', branch: 'Savar', routing: '060270001' });
    const sent = await notices(o.email);
    expect(sent).toHaveLength(3);
    expect(sent[2].subject).toContain('changed');
    expect(sent[2].text).toContain('Bank ending 9012');
    expect(sent[2].text).toContain('bKash ending 0000');

    // A new branch is a new destination too.
    expect((await call('PUT', '/v1/owner/payout-account', { ...BANK, branch: 'Uttara' }, o.accessToken)).status).toBe(400);

    // Other owners see only their own.
    expect((await call('GET', '/v1/owner/payout-account', undefined, o2.accessToken)).json.account).toBeNull();
    expect(await history(o2.accessToken)).toEqual([]);
    expect((await call('GET', '/v1/owner/payout-account')).status).toBe(401);
    expect((await call('GET', '/v1/owner/payout-account/history')).status).toBe(401);

    expect((await call('DELETE', '/v1/owner/payout-account', undefined, o.accessToken)).json).toEqual({ account: null });
    expect((await call('DELETE', '/v1/owner/payout-account', undefined, o.accessToken)).status).toBe(404);
    // Removing it is emailed too (payouts stop until a new one is added).
    const last = (await notices(o.email)).at(-1)!;
    expect(last.subject).toContain('removed');
    expect(last.text).toContain('Bank ending 9012');

    // History: newest first, every change, last 4 digits only.
    const h = await history(o.accessToken);
    expect(h.map((x) => [x.action, x.confirmed])).toEqual([
      ['removed', false],
      ['changed', true],
      ['changed', false],
      ['set', true],
    ]);
    expect(h[3]).toMatchObject({ before: null, after: { method: 'bkash', accountName: 'Payout Owner', last4: '0000' } });
    expect(h[2]).toMatchObject({ before: { accountName: 'Payout Owner' }, after: { accountName: 'Payout O.' } });
    expect(h[1]).toMatchObject({ before: { method: 'bkash', last4: '0000' }, after: { method: 'bank', last4: '9012', bankName: 'BRAC Bank', branch: 'Savar' } });
    expect(h[0]).toMatchObject({ before: { method: 'bank', last4: '9012' }, after: null });
    expect(JSON.stringify(h)).not.toContain('123456789012');
    expect(JSON.stringify(h)).not.toContain('01711000000');
  });
});
