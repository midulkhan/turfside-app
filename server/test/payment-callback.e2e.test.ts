/**
 * bKash's "cancel"/"failure" redirect is a plain link anyone can open, so it must never close a
 * payment that bKash took (or might have taken).
 *   API_URL=… (BKASH_MODE=simulate) npm test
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

async function newPlayer() {
  const email = `cb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const s = await call('POST', '/v1/auth/signup/start', { name: 'Callback Player', email, phone });
  const v = await call('POST', '/v1/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status).toBe(200);
  return v.json.accessToken as string;
}

/** A started (unpaid) payment on a free slot. */
async function checkout(token: string) {
  const day = new Date(Date.now() + 6 * 3600_000 + 17 * 86400_000).toISOString().slice(0, 10);
  const free = ((await call('GET', `/v1/venues/v_bashundhara/slots?day=${day}`)).json.slots as Json[]).find((x) => x.status === 'available')!;
  const h = await call('POST', '/v1/holds', { slotId: free.id }, token, { 'Idempotency-Key': randomUUID() });
  expect(h.status).toBe(200);
  const p = await call('POST', '/v1/payments', { holdId: h.json.holdId }, token, { 'Idempotency-Key': randomUUID() });
  expect(p.status).toBe(200);
  return { holdId: h.json.holdId as string, paymentId: p.json.paymentId as string };
}

const simulate = (id: string, action: string) =>
  fetch(`${API}/v1/payments/simulate/${id}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `action=${action}`,
  });
/** What the browser does when bKash sends it back (no sign-in). */
async function callback(paymentId: string, status: string) {
  const r = await fetch(`${API}/v1/payments/bkash/callback?paymentID=SIM${paymentId.replaceAll('-', '').slice(0, 16)}&status=${status}`, { redirect: 'manual' });
  expect(r.status).toBe(302);
  return new URL(r.headers.get('location')!).searchParams.get('status');
}
const status = async (id: string, token: string) => (await call('GET', `/v1/payments/${id}`, undefined, token)).json;

d('bKash cancel / failure callback', () => {
  it('an unpaid payment is closed and the slot can be paid for again', async () => {
    const token = await newPlayer();
    for (const s of ['cancel', 'failure']) {
      const { holdId, paymentId } = await checkout(token);
      expect(await callback(paymentId, s)).toBe(s);
      expect((await status(paymentId, token)).status).toBe('failed');
      expect(await callback(paymentId, s)).toBe(s); // opened twice: same answer
      const again = await call('POST', '/v1/payments', { holdId }, token, { 'Idempotency-Key': randomUUID() });
      expect(again.status).toBe(200);
      await simulate(again.json.paymentId, 'cancel');
      await call('DELETE', `/v1/holds/${holdId}`, undefined, token);
    }
  });

  it('a payment bKash already took is confirmed, not cancelled', async () => {
    const token = await newPlayer();
    for (const s of ['cancel', 'failure']) {
      const { paymentId } = await checkout(token);
      expect((await simulate(paymentId, 'approve')).status).toBe(200); // paid, our server hasn't heard
      expect(await callback(paymentId, s)).toBe('confirmed');
      const st = await status(paymentId, token);
      expect(st.status).toBe('confirmed');
      expect((await call('GET', `/v1/bookings/${st.bookingId}`, undefined, token)).json.status).toBe('confirmed');
      expect(await callback(paymentId, s)).toBe('confirmed'); // and it can't be undone afterwards
    }
  });

  it('when bKash can’t be asked, the payment stays open and still confirms later', async () => {
    const token = await newPlayer();
    const { paymentId } = await checkout(token);
    await simulate(paymentId, 'silent');
    expect(await callback(paymentId, 'cancel')).toBe('pending');
    expect((await status(paymentId, token)).status).toBe('pending');
    await simulate(paymentId, 'approve'); // bKash answers again: it was paid
    expect((await status(paymentId, token)).status).toBe('confirmed');
  });
});

d('the same payment request sent twice at once', () => {
  it('is one payment, and both answers carry it', async () => {
    const token = await newPlayer();
    for (let i = 0; i < 3; i++) {
      const day = new Date(Date.now() + 6 * 3600_000 + 18 * 86400_000).toISOString().slice(0, 10);
      const free = ((await call('GET', `/v1/venues/v_bashundhara/slots?day=${day}`)).json.slots as Json[]).find((x) => x.status === 'available')!;
      const h = await call('POST', '/v1/holds', { slotId: free.id }, token, { 'Idempotency-Key': randomUUID() });
      const key = randomUUID();
      const both = await Promise.all([1, 2].map(() => call('POST', '/v1/payments', { holdId: h.json.holdId }, token, { 'Idempotency-Key': key })));
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      expect(both[0]!.json.paymentId).toBe(both[1]!.json.paymentId);
      expect(both[0]!.json.checkoutUrl).toBeTruthy();
      expect(both[1]!.json.checkoutUrl).toBe(both[0]!.json.checkoutUrl);
      await simulate(both[0]!.json.paymentId, 'cancel');
      await call('DELETE', `/v1/holds/${h.json.holdId}`, undefined, token);
    }
  });
});
