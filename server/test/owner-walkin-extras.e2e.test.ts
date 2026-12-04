/**
 * Walk-ins on the TurfSides Partner app: an advance with the rest due at the turf, collected later;
 * and a reminder about a day before each game (each week of a weekly booking gets its own, nearer
 * the time). Needs EMAIL_DRY_RUN (reminders are collected at /v1/test/emails).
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
async function newOwner() {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const s = await call('POST', '/v1/owner/auth/signup/start', {
    name: 'Walkin Owner',
    phone,
    email: `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
  });
  return (await call('POST', '/v1/owner/auth/signup/verify', { phone, code: s.json.devCode })).json as { accessToken: string };
}
const base = {
  name: 'Walkin Extras Arena',
  area: 'Savar',
  city: 'Dhaka',
  address: 'Radio Colony, Savar',
  lat: 23.86,
  lng: 90.26,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1200 },
};
const DHAKA = 6 * 3600_000;
/** A session 8–20 hours from now that's inside opening hours (Dhaka time). */
function soon() {
  for (let h = 8; h <= 20; h++) {
    const t = new Date(Date.now() + DHAKA + h * 3600_000);
    if (t.getUTCHours() >= 7 && t.getUTCHours() <= 21) return { day: t.toISOString().slice(0, 10), start: t.getUTCHours() * 60 };
  }
  throw new Error('no session in the window');
}
const email = () => `g${randomUUID().slice(0, 8)}@test.turfsides.dev`;

d('walk-in balance and reminders', () => {
  it('takes an advance, then collects the rest', async () => {
    const o = await newOwner();
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    const day = new Date(Date.now() + DHAKA + 3 * 86400_000).toISOString().slice(0, 10);
    const w = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day, starts: [600, 660], guestName: 'Rafi Ahmed', guestPhone: '01711000111', guestEmail: email(), amount: 2000, paid: 500 },
      o.accessToken,
      { 'Idempotency-Key': randomUUID() },
    );
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    const id = w.json.bookings[0].id;
    expect(w.json.bookings[0].balance).toEqual({ total: 2000, paid: 500, due: 1500 });

    const c1 = await call('POST', `/v1/owner/bookings/${id}/collect`, { amount: 1000 }, o.accessToken);
    expect(c1.status, JSON.stringify(c1.json)).toBe(200);
    expect(c1.json.balance).toEqual({ total: 2000, paid: 1500, due: 500 });
    expect((await call('POST', `/v1/owner/bookings/${id}/collect`, {}, o.accessToken)).json.balance).toEqual({ total: 2000, paid: 2000, due: 0 });
    expect((await call('POST', `/v1/owner/bookings/${id}/collect`, {}, o.accessToken)).status).toBe(409);

    // Paid in full when no advance is given (as before).
    const full = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day, starts: [780], guestName: 'Karim', guestPhone: '01711000222', guestEmail: email(), amount: 1200 },
      o.accessToken,
      { 'Idempotency-Key': randomUUID() },
    );
    expect(full.json.bookings[0].balance).toEqual({ total: 1200, paid: 1200, due: 0 });

    // Another owner can't collect on it.
    const o2 = await newOwner();
    expect((await call('POST', `/v1/owner/bookings/${id}/collect`, {}, o2.accessToken)).status).toBe(404);
  });

  it('reminds each walk-in once, about a day before; owners can turn it off', async () => {
    const o = await newOwner();
    const v = (await call('POST', '/v1/owner/venues', base, o.accessToken)).json;
    expect((await call('GET', '/v1/owner/walkin-settings', undefined, o.accessToken)).json.reminders).toBe(true);
    const s = soon();
    const to = email();
    // Booked a week early as a weekly booking: this week is a day away, next week isn't yet.
    const w = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day: s.day, starts: [s.start], guestName: 'Nadia Islam', guestPhone: '01711000333', guestEmail: to, repeatWeeks: 2 },
      o.accessToken,
      { 'Idempotency-Key': randomUUID() },
    );
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    // Booked just now: too soon after booking for a reminder.
    await call('POST', '/v1/test/run-jobs');
    const mine = async () => ((await call('GET', '/v1/test/emails')).json.reminders as Json[]).filter((m) => m.to === to);
    expect(await mine()).toHaveLength(0);

    // As if it had been booked yesterday.
    const pg = await import('pg');
    const db = new pg.default.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query("update orders set created_at = now() - interval '2 days' where series_id = $1", [w.json.series.id]);
      await call('POST', '/v1/test/run-jobs');
      const sent = await mine();
      expect(sent).toHaveLength(1);
      expect(sent[0].subject).toContain('Walkin Extras Arena');
      expect(sent[0].text).toContain(w.json.bookings[0].code);
      await call('POST', '/v1/test/run-jobs');
      expect(await mine()).toHaveLength(1); // once

      // Turned off: no reminders for this owner.
      expect((await call('PUT', '/v1/owner/walkin-settings', { reminders: false }, o.accessToken)).json.reminders).toBe(false);
      const to2 = email();
      const s2 = { ...s, start: s.start === 7 * 60 ? s.start + 60 : s.start - 60 };
      const w2 = await call(
        'POST',
        '/v1/owner/bookings',
        { venueId: v.id, day: s2.day, starts: [s2.start], guestName: 'Late One', guestPhone: '01711000444', guestEmail: to2 },
        o.accessToken,
        { 'Idempotency-Key': randomUUID() },
      );
      if (w2.status === 200) {
        await db.query("update orders set created_at = now() - interval '2 days' where id = $1", [w2.json.bookings[0].orderId]);
        await call('POST', '/v1/test/run-jobs');
        expect(((await call('GET', '/v1/test/emails')).json.reminders as Json[]).filter((m) => m.to === to2)).toHaveLength(0);
      }
    } finally {
      await db.end();
    }
  });
});
