/**
 * Cancelled bookings: whoever booked gets an email (player cancels, turf cancels, walk-in customer),
 * and a cancelled booking whose time is still ahead stays in the player's Open list as 'cancelled'
 * (never the "next game" on top); once its time has passed it is under Closed.
 *   API_URL=http://localhost:3901 npm test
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
const rand = () => Math.random().toString(36).slice(2, 9);
const newPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function newUser(role: 'player' | 'owner', name: string) {
  const phone = newPhone();
  const email = `c${Date.now().toString(36)}${rand()}@test.turfsides.dev`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, { name, phone, email, password: 'owner pass 123' });
  const v = (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as { accessToken: string };
  return { ...v, phone, email };
}
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const cancelMails = async (to: string) => ((await call('GET', '/v1/test/emails')).json.sent as Json[]).filter((m) => m.kind === 'cancel' && m.to === to);

async function arena(o: { accessToken: string }) {
  const v = await call(
    'POST',
    '/v1/owner/venues',
    {
      name: `Cancel Arena ${rand()}`,
      area: 'Banani',
      city: 'Dhaka',
      address: 'Road 11, Banani',
      lat: 23.79,
      lng: 90.4,
      formats: ['5-a-side'],
      schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
      pricing: { hourly: 1500 },
    },
    o.accessToken,
  );
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return v.json as Json;
}

async function book(p: { accessToken: string }, venueId: string, day: string, index: number) {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];
  const hold = await call('POST', '/v1/holds', { slotIds: [slots[index]!.id] }, p.accessToken);
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, p.accessToken, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'action=pay',
  });
  expect((await call('GET', `/v1/payments/${pay.json.paymentId}`, undefined, p.accessToken)).json.status).toBe('confirmed');
  const all = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.accessToken)).json.items as Json[];
  return all.find((b) => b.venue.id === venueId && b.day === day)!;
}

d('cancelled bookings', () => {
  it('player cancels: an email with the refund, and the booking stays in Open as cancelled', async () => {
    const o = await newUser('owner', 'Owner One');
    const v = await arena(o);
    const p = await newUser('player', 'Rafi Ahmed');
    const day = dayIn(3);
    const b = await book(p, v.id, day, 2);
    expect(b.status).toBe('confirmed');

    expect((await call('POST', `/v1/bookings/${b.id}/cancel`, {}, p.accessToken)).status).toBe(200);

    const [mail] = await cancelMails(p.email);
    expect(mail, 'cancel email').toBeDefined();
    expect(mail.subject).toMatch(new RegExp(`^Booking cancelled: ${v.name}, `));
    expect(mail.html).toContain('Your booking was cancelled');
    expect(mail.html).toContain(`You cancelled your booking at ${v.name}.`);
    expect(mail.html).toContain(b.code);
    expect(mail.html).toContain('back to your bKash account');
    expect(mail.text).toContain('Refund: ৳');

    // Still in Open (its time is ahead), marked cancelled; never the next game on top.
    const open = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.accessToken)).json;
    expect(open.items.map((x: Json) => [x.id, x.status])).toEqual([[b.id, 'cancelled']]);
    expect(open.next).toBeNull();
    const all = (await call('GET', '/v1/me/bookings?filter=all&limit=20', undefined, p.accessToken)).json;
    expect(all.items.find((x: Json) => x.id === b.id)?.status).toBe('cancelled');
    expect((await call('GET', '/v1/me/bookings?filter=closed&limit=20', undefined, p.accessToken)).json.items).toEqual([]);
    expect((await call('GET', `/v1/bookings/${b.id}`, undefined, p.accessToken)).json.status).toBe('cancelled');
  });

  it('the turf cancels: the player gets an email with the reason and the refund', async () => {
    const o = await newUser('owner', 'Owner Two');
    const v = await arena(o);
    const p = await newUser('player', 'Nadia Islam');
    const day = dayIn(4);
    const b = await book(p, v.id, day, 3);
    const c = await call('POST', `/v1/owner/bookings/${b.id}/cancel`, { reason: 'Pitch under repair' }, o.accessToken);
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.cancelledIds).toBeUndefined(); // internal fields stay internal

    const mails = await cancelMails(p.email);
    expect(mails).toHaveLength(1);
    expect(mails[0].html).toContain(`${v.name} cancelled your booking.`);
    expect(mails[0].html).toContain('Pitch under repair');
    expect(mails[0].html).toContain('back to your bKash account');
    const open = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.accessToken)).json;
    expect(open.items.find((x: Json) => x.id === b.id)?.status).toBe('cancelled');
  });

  it('a walk-in for a guest: the guest is emailed, without a refund line', async () => {
    const o = await newUser('owner', 'Owner Three');
    const v = await arena(o);
    const guest = `guest.${rand()}@example.com`;
    const w = await call(
      'POST',
      '/v1/owner/bookings',
      { venueId: v.id, day: dayIn(5), starts: [600, 660], guestName: 'Rahim Uddin', guestPhone: newPhone(), guestEmail: guest },
      o.accessToken,
    );
    expect(w.status, JSON.stringify(w.json)).toBe(200);
    expect((await call('POST', `/v1/owner/bookings/${w.json.bookings[0].id}/cancel`, { reason: 'Rain' }, o.accessToken)).status).toBe(200);
    const mails = await cancelMails(guest);
    expect(mails).toHaveLength(1);
    expect(mails[0].html).toContain('Rain');
    expect(mails[0].html).not.toContain('back to your bKash account');
    expect(mails[0].html).toContain('Contact the turf');
    expect(mails[0].html).toContain('10:00 AM – 12:00 PM'); // both back-to-back times, one ticket
  });
});
