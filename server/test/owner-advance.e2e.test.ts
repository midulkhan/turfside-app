/**
 * Part payment per turf: the owner sets the taka a player pays per slot at checkout (the rest at
 * the turf), or switches it off so players pay in full. New turfs start at 500 tk, on.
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
    name: `Advance ${role}`,
    phone,
    email: `ad${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const dow = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const base = {
  name: 'Advance Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
  status: 'published',
};

d('part payment per turf', () => {
  it('lets the owner set the taka per slot, or switch part payment off', async () => {
    const o = await newUser('owner');
    const u = await newUser('player');
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    // New turfs: on, 500 tk.
    expect(v.advance).toEqual({ enabled: true, perSlot: 500 });

    // Bad amounts are refused; another owner can't change it.
    expect((await call('PUT', `/v1/owner/venues/${v.id}/advance`, { enabled: true, perSlot: 50 }, o.accessToken)).status).toBe(400);
    expect((await call('PUT', `/v1/owner/venues/${v.id}/advance`, { enabled: true, perSlot: 20_000 }, o.accessToken)).status).toBe(400);
    const other = await newUser('owner');
    expect((await call('PUT', `/v1/owner/venues/${v.id}/advance`, { enabled: true, perSlot: 300 }, other.accessToken)).status).toBe(404);

    const set = await call('PUT', `/v1/owner/venues/${v.id}/advance`, { enabled: true, perSlot: 300 }, o.accessToken);
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.advance).toEqual({ enabled: true, perSlot: 300 });

    // Checkout quotes 300 tk per slot, and the payment takes that.
    const day = dayIn(7);
    const two = ((await call('GET', `/v1/venues/${v.id}/slots?day=${day}`)).json.slots as Json[]).filter((s) => s.status === 'available').slice(-2).map((s) => s.id);
    const hold = await call('POST', '/v1/holds', { slotIds: two }, u.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(hold.status, JSON.stringify(hold.json)).toBe(200);
    expect(hold.json.partial).toEqual({ available: true, perSlot: 30_000, now: 60_000, atTurf: 240_000 - 60_000 });

    // Switched off: no part-payment option, and a stale checkout asking for it is refused.
    expect((await call('PUT', `/v1/owner/venues/${v.id}/advance`, { enabled: false, perSlot: 300 }, o.accessToken)).json.advance).toEqual({ enabled: false, perSlot: 300 });
    const again = (await call('GET', `/v1/holds/${hold.json.holdId}`, undefined, u.accessToken)).json;
    expect(again.partial.available).toBe(false);
    const refused = await call('POST', '/v1/payments', { holdId: hold.json.holdId, mode: 'partial' }, u.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(refused.status).toBe(400);

    // Back on at 300: the player pays 300 tk per slot.
    await call('PUT', `/v1/owner/venues/${v.id}/advance`, { enabled: true, perSlot: 300 }, o.accessToken);
    const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId, mode: 'partial' }, u.accessToken, { 'Idempotency-Key': randomUUID() });
    expect(pay.status, JSON.stringify(pay.json)).toBe(200);
    await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=pay' });
    const st = (await call('GET', `/v1/payments/${pay.json.paymentId}`, undefined, u.accessToken)).json;
    expect(st.status).toBe('confirmed');
    const b = (await call('GET', `/v1/bookings/${st.bookingId}`, undefined, u.accessToken)).json;
    expect(b).toMatchObject({ payMode: 'partial', amountPaid: 60_000, dueAtVenue: 180_000 });
    // The ticket link shows what was paid in the app and the rest due at the turf, not the full price.
    const t = (await call('GET', `/v1/owner/bookings/${st.bookingId}/ticket`, undefined, o.accessToken)).json;
    const page = await (await fetch(t.url.replace(/^https:\/\/turfsides\.com/, API))).text();
    expect(page).toMatch(/<span>Paid<\/span><span>৳600 /);
    expect(page).toMatch(/<span>Due at the turf<\/span><span><b>৳1,800<\/b>/);

    // The payout is what TurfSides received (the advance) less its fee on the full price; the rest
    // was paid at the turf. Before, it paid the full price less the fee.
    const e = (await call('GET', '/v1/owner/earnings?range=7d', undefined, o.accessToken)).json;
    const fee = Math.floor((240_000 * e.commissionPercent * 100 + 5000) / 10000);
    expect(e.balance.pending).toBe(60_000 - fee);
    expect(e.balance.nextPayout).toBe(60_000 - fee);
    const entries = (await call('GET', '/v1/owner/earnings/entries', undefined, o.accessToken)).json.items as Json[];
    expect(entries.reduce((t, x) => t + x.gross, 0)).toBe(240_000);
    expect(entries.reduce((t, x) => t + x.collected, 0)).toBe(60_000);
    expect(entries.reduce((t, x) => t + x.payable, 0)).toBe(60_000 - fee);
  });
});
