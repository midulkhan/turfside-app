/**
 * Photo gallery and photo files: uploads are optimized in the background, the gallery shows where
 * each photo is used, unused ones can be deleted, a photo can be optimized again or replaced
 * (everything showing it moves to the new file), and photos taken off or deleted with a turf are
 * deleted from storage. Needs photo storage (R2) on the test server; skipped without it.
 *   API_URL=http://localhost:4010 npm test
 */
import { randomUUID } from 'node:crypto';

import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;
const KEY = process.env.ADMIN_API_KEY ?? 'ci_admin_key_0123456789abcdefghijklmnop';

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const rand = () => Math.random().toString(36).slice(2, 8);
const fresh = (pre: string) => `${pre}${Date.now().toString(36)}${rand()}@test.turfsides.dev`;
const freshPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

async function adminToken(email: string) {
  const s = await call('POST', '/v1/admin/auth/email/start', { email });
  return (await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).json.accessToken as string;
}
async function addAdmin(role: 'finance' | 'support') {
  const email = fresh(role.slice(0, 3));
  const r = await call('POST', '/v1/admin/team', { name: `${role} person`, email, role }, undefined, { 'X-Admin-Key': KEY });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return adminToken(email);
}
async function player(name = 'Block Test Player') {
  const email = fresh('pl');
  const phone = freshPhone();
  const s = await call('POST', '/v1/auth/signup/start', { name, phone, email });
  const v = await call('POST', '/v1/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return { token: v.json.accessToken as string, refresh: v.json.refreshToken as string, id: v.json.user.id as string, email, phone };
}
async function owner() {
  const s = await call('POST', '/v1/owner/auth/signup/start', { name: 'People Test Partner', email: fresh('own'), phone: freshPhone() });
  const v = await call('POST', '/v1/owner/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  return { token: v.json.accessToken as string, id: v.json.user.id as string };
}
async function arena(o: { token: string }) {
  const v = await call(
    'POST',
    '/v1/owner/venues',
    {
      name: `People Arena ${rand()}`, area: 'Banani', city: 'Dhaka', address: 'Road 11, Banani', lat: 23.79, lng: 90.4,
      formats: ['5-a-side'], schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 1500 },
      status: 'published',
    },
    o.token,
  );
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return v.json as Json;
}
async function hold(p: { token: string }, venueId: string, day: string, index: number) {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];
  const h = await call('POST', '/v1/holds', { slotIds: [slots[index]!.id] }, p.token);
  expect(h.status, JSON.stringify(h.json)).toBe(200);
  return h.json.holdId as string;
}
async function book(p: { token: string }, venueId: string, day: string, index: number, code?: string) {
  const holdId = await hold(p, venueId, day, index);
  if (code) {
    const a = await call('PUT', `/v1/holds/${holdId}/promo`, { code }, p.token);
    expect(a.status, JSON.stringify(a.json)).toBe(200);
  }
  const pay = await call('POST', '/v1/payments', { holdId }, p.token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=pay',
  });
  const all = (await call('GET', '/v1/me/bookings?filter=open&limit=20', undefined, p.token)).json.items as Json[];
  return all.find((b) => b.venue.id === venueId && b.day === day)!;
}



const R2 = process.env.R2_PUBLIC_URL && process.env.R2_ENDPOINT;
const dm = API && R2 ? describe : describe.skip;

function bigJpeg(w = 2600, h = 1800, tint = 120) {
  const data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = ((i % w) * 7) % 255;
    data[i * 4 + 1] = (Math.floor(i / w) * 3) % 255;
    data[i * 4 + 2] = tint;
    data[i * 4 + 3] = 255;
  }
  return new Uint8Array(jpeg.encode({ data, width: w, height: h }, 95).data);
}
async function upload(token: string, bytes: Uint8Array) {
  const u = await call('POST', '/v1/uploads', { purpose: 'venue', contentType: 'image/jpeg', size: bytes.byteLength }, token);
  expect(u.status, JSON.stringify(u.json)).toBe(200);
  const put = await fetch(u.json.uploadUrl, { method: 'PUT', headers: u.json.headers, body: Buffer.from(bytes) });
  expect(put.ok).toBe(true);
  return { key: u.json.key as string, url: u.json.publicUrl as string };
}
// Read straight from storage (the public address isn't served in tests).
const head = async (url: string) => {
  const key = url.slice((process.env.R2_PUBLIC_URL ?? '').replace(/\/+$/, '').length + 1);
  const r = await fetch(`${process.env.R2_ENDPOINT!.replace(/\/+$/, '')}/${process.env.R2_BUCKET}/${key}`);
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
};
const isWebp = (b: Uint8Array | null) => !!b && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP';

dm('photo gallery', () => {
  it('optimizes uploads, shows where photos are used, deletes unused, optimizes again and replaces', async () => {
    const o = await owner();
    const boss = await adminToken('boss@test.turfsides.dev');
    const big = bigJpeg();
    const a = await upload(o.token, big);
    const b = await upload(o.token, big);
    const orphan = await upload(o.token, bigJpeg(800, 600)); // never saved to anything
    const t = await arena(o);
    const mine = (await call('GET', `/v1/owner/venues/${t.id}`, undefined, o.token)).json;
    const saved = await call('PUT', `/v1/owner/venues/${t.id}`, { ...mine, photos: [a.url, b.url] }, o.token);
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);

    // New uploads are optimized in place: same address, a smaller WebP.
    await call('POST', '/v1/test/media-jobs', { fresh: true });
    const after = await head(a.url);
    expect(isWebp(after)).toBe(true);
    expect(after!.byteLength).toBeLessThan(big.byteLength / 2);

    const used = (await call('GET', '/v1/admin/media?filter=used&folder=turfs&size=100', undefined, boss)).json;
    const item = used.items.find((x: Json) => x.key === a.key);
    expect(item.usedBy[0]).toMatchObject({ kind: 'turf', id: t.id, href: `/turfs/${t.id}` });
    expect(item.optimized.before).toBe(big.byteLength);
    const unused = (await call('GET', '/v1/admin/media?filter=unused&size=100', undefined, boss)).json;
    expect(unused.items.map((x: Json) => x.key)).toContain(orphan.key);
    expect(unused.items.map((x: Json) => x.key)).not.toContain(a.key);

    // Delete: unused ones go, used ones are skipped.
    const del = (await call('POST', '/v1/admin/media/delete', { keys: [orphan.key, a.key] }, boss)).json;
    expect(del).toMatchObject({ deleted: 1, skipped: [a.key] });
    expect(await head(orphan.url)).toBeNull();
    expect(await head(a.url)).not.toBeNull();

    // Optimize again (already small: kept as is).
    const again = await call('POST', '/v1/admin/media/optimize', { key: a.key }, boss);
    expect(again.status, JSON.stringify(again.json)).toBe(200);

    // Replace: the turf shows the new file; a save with the old link gets the new one.
    const res = await fetch(`${API}/v1/admin/media/replace?key=${encodeURIComponent(a.key)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${boss}`, 'Content-Type': 'image/jpeg' },
      body: Buffer.from(bigJpeg(1200, 900, 30)),
    });
    const rep = (await res.json()) as Json;
    expect(res.status, JSON.stringify(rep)).toBe(200);
    expect(rep.key).not.toBe(a.key);
    const now = (await call('GET', `/v1/owner/venues/${t.id}`, undefined, o.token)).json;
    expect(now.photos).toEqual([rep.url, b.url]);
    const stale = await call('PUT', `/v1/owner/venues/${t.id}`, { ...now, photos: [a.url, b.url] }, o.token);
    expect(stale.json.photos).toEqual([rep.url, b.url]);
    expect(await head(a.url)).not.toBeNull(); // the old file stays a day

    await call('POST', '/v1/test/media-jobs'); // back to the normal wait for other tests
    // A photo taken off the turf is deleted from storage.
    const off = await call('PUT', `/v1/owner/venues/${t.id}`, { ...now, photos: [rep.url] }, o.token);
    expect(off.status).toBe(200);
    expect(await head(b.url)).toBeNull();

    // A payout receipt: stored for that partner, optimized.
    const rec = await fetch(`${API}/v1/admin/payouts/receipt?ownerId=${o.id}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${boss}`, 'Content-Type': 'image/jpeg' },
      body: Buffer.from(bigJpeg(1000, 1800, 200)),
    });
    const r = (await rec.json()) as Json;
    expect(rec.status, JSON.stringify(r)).toBe(200);
    expect(r.url).toContain(`/receipts/${o.id}/`);
    expect(isWebp(await head(r.url))).toBe(true);
    // A receipt that isn't this partner's is refused.
    const bad = await call('POST', '/v1/admin/payouts', { ownerId: o.id, receiptUrl: 'https://example.com/x.webp' }, boss);
    expect(bad.status).toBe(400);

    // Deleting the turf deletes its photos.
    const sup = await call('POST', `/v1/admin/venues/${t.id}/delete`, { confirm: t.name }, boss);
    expect(sup.json.ok).toBe(true);
    expect(await head(rep.url)).toBeNull();
  });
});
