/**
 * System logs and the overview for any dates: a paid checkout, a stopped one, a failed request and a
 * crash report each land in the logs (masked, and only for admin owners), logs past 48 hours are
 * deleted, and /insights counts the booking today but not last year.
 *   API_URL=http://localhost:4010 DATABASE_URL=… npm test
 */
import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
const APP = { 'X-Device': encodeURIComponent('Pixel 8 · Android 15') };

async function adminToken(email: string) {
  const s = await call('POST', '/v1/admin/auth/email/start', { email });
  return (await call('POST', '/v1/admin/auth/email/verify', { ticket: s.json.ticket, code: s.json.devCode })).json.accessToken as string;
}
async function support() {
  const email = fresh('sup');
  await call('POST', '/v1/admin/team', { name: 'Support person', email, role: 'support' }, undefined, { 'X-Admin-Key': KEY });
  return adminToken(email);
}
async function player() {
  const s = await call('POST', '/v1/auth/signup/start', { name: 'Ops Player', phone: freshPhone(), email: fresh('ops') });
  const v = await call('POST', '/v1/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  return { token: v.json.accessToken as string, id: v.json.user.id as string };
}
async function arena() {
  const s = await call('POST', '/v1/owner/auth/signup/start', { name: 'Ops Partner', email: fresh('own'), phone: freshPhone() });
  const o = await call('POST', '/v1/owner/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode });
  const v = await call(
    'POST',
    '/v1/owner/venues',
    {
      name: `Ops Arena ${rand()}`, area: 'Banani', city: 'Dhaka', address: 'Road 11, Banani', lat: 23.79, lng: 90.4, formats: ['5-a-side'],
      schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 }, pricing: { hourly: 1500 }, status: 'published',
    },
    o.json.accessToken,
  );
  expect(v.status, JSON.stringify(v.json)).toBe(200);
  return v.json as Json;
}
async function checkout(p: { token: string }, venueId: string, index: number, action: 'pay' | 'cancel') {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${dayIn(9)}`)).json.slots as Json[];
  const h = await call('POST', '/v1/holds', { slotIds: [slots[index]!.id] }, p.token);
  const pay = await call('POST', '/v1/payments', { holdId: h.json.holdId }, p.token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=${action}`,
  });
  return pay.json.paymentId as string;
}

d('system logs and insights', () => {
  let boss = '';
  let db: Client;
  beforeAll(async () => {
    boss = await adminToken('boss@test.turfsides.dev');
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });
  afterAll(() => db?.end());
  /** Lines are written every couple of seconds. */
  const logs = async (query: string, enough = 1) => {
    for (let i = 0; ; i++) {
      const r = (await call('GET', `/v1/admin/logs?${query}`, undefined, boss)).json.items as Json[];
      if (r.length >= enough || i > 24) return r;
      await new Promise((s) => setTimeout(s, 250));
    }
  };

  it('logs a payment that went through and one that was stopped, once each', async () => {
    const [v, p] = [await arena(), await player()];
    const paid = await checkout(p, v.id, 3, 'pay');
    const stopped = await checkout(p, v.id, 4, 'cancel');
    // Asking again never logs it again.
    await call('GET', `/v1/payments/${paid}`, undefined, p.token);
    const a = await logs(`kind=payment&q=${paid}`, 2);
    expect(a.map((x) => x.code)).toEqual(['paid', 'started']);
    expect(a[0]).toMatchObject({ level: 'info', amount: 150000, userId: p.id, paymentId: paid });
    expect(a[0]!.details.trxId).toMatch(/^SIMTRX/);
    const b = await logs(`kind=payment&q=${stopped}`, 2);
    expect(b.map((x) => x.code)).toEqual(['cancelled', 'started']);

    const list = await call('GET', `/v1/admin/payments?q=${paid}&from=${dayIn(0)}&to=${dayIn(0)}`, undefined, boss);
    expect(list.json).toMatchObject({ total: 1, items: [{ id: paid, status: 'completed', amount: 150000 }] });
    expect((await call('GET', `/v1/admin/payments?q=${paid}&state=failed`, undefined, boss)).json.total).toBe(0);
    expect((await call('GET', `/v1/admin/payments?q=${stopped}&state=failed`, undefined, boss)).json.total).toBe(1);

    const i = await call('GET', `/v1/admin/insights?from=${dayIn(0)}&to=${dayIn(0)}`, undefined, boss);
    expect(i.status, JSON.stringify(i.json)).toBe(200);
    expect(i.json.current.bookings.total).toBeGreaterThanOrEqual(1);
    expect(i.json.current.payments.paid).toBeGreaterThanOrEqual(1);
    expect(i.json.current.payments.stopped).toBeGreaterThanOrEqual(1);
    expect(i.json.series).toHaveLength(1);
    expect(i.json.series[0].sales).toBe(i.json.current.money.sales);
    expect(i.json.hours.reduce((t: number, h: Json) => t + h.bookings, 0)).toBeLessThanOrEqual(i.json.current.bookings.total);
    const old = await call('GET', '/v1/admin/insights?from=2025-01-01&to=2025-12-31', undefined, boss);
    expect(old.json.current.bookings.total).toBe(0);
    expect(old.json).toMatchObject({ step: 'month', topTurfs: [] });
    expect(old.json.series).toHaveLength(12);
    const all = await call('GET', '/v1/admin/insights', undefined, boss);
    expect(all.json).toMatchObject({ allTime: true, previous: null });
    expect(all.json.current.bookings.total).toBeGreaterThanOrEqual(i.json.current.bookings.total);
  });

  it('logs failed requests by app, counts repeats, and leaves out expired sign-ins', async () => {
    const p = await player();
    const missing = randomUUID();
    for (let i = 0; i < 3; i++) await call('GET', `/v1/payments/${missing}`, undefined, p.token, APP);
    const r = (await logs(`kind=api&source=player_app&q=${p.id}`))[0]!;
    expect(r).toMatchObject({ method: 'GET', route: '/v1/payments/:id', status: 404, code: 'not_found', level: 'warn', device: 'Pixel 8 · Android 15' });
    await call('GET', '/v1/me/bookings', undefined, 'not-a-token', { ...APP, 'X-Device': 'Expired401' });
    await new Promise((s) => setTimeout(s, 2500));
    expect(await call('GET', '/v1/admin/logs?q=Expired401', undefined, boss)).toMatchObject({ json: { items: [] } });
  });

  it('takes crash reports without an account, masked and cut to size', async () => {
    const tag = `Boom ${rand()}`;
    const c = await call('POST', '/v1/crash-reports', {
      source: 'player_app', message: `${tag} for someone@example.com 01712345678`, stack: 'x'.repeat(9000), screen: '/checkout?token=secret', fatal: true, version: '1.0.1',
    });
    expect(c).toMatchObject({ status: 200, json: { ok: true } });
    const r = (await logs(`kind=crash&q=${encodeURIComponent(tag)}`))[0]!;
    expect(r).toMatchObject({ level: 'error', source: 'player_app', route: '/checkout', version: '1.0.1', message: `${tag} for [email] [phone]` });
    expect(r.details.stack).toHaveLength(5000);
    expect((await call('POST', '/v1/crash-reports', { source: 'admin', message: 'x' })).status).toBe(400);
    const s = await call('GET', '/v1/admin/logs/summary?hours=48', undefined, boss);
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect(s.json.crashes.fatal).toBeGreaterThanOrEqual(1);
    expect(s.json.series).toHaveLength(48);
  });

  it('is for admin owners, and support sees no money', async () => {
    const s = await support();
    expect((await call('GET', '/v1/admin/logs', undefined, s)).status).toBe(403);
    expect((await call('GET', '/v1/admin/logs/summary', undefined, s)).status).toBe(403);
    expect((await call('GET', '/v1/admin/payments', undefined, s)).status).toBe(403);
    expect((await call('GET', '/v1/admin/logs')).status).toBe(401);
    const i = (await call('GET', `/v1/admin/insights?from=${dayIn(-6)}&to=${dayIn(0)}`, undefined, s)).json;
    expect(i.current.money).toBeNull();
    expect(i.previous.money).toBeNull();
    expect(i.series.every((x: Json) => x.sales === null && x.commission === null)).toBe(true);
    expect(i.topTurfs.every((x: Json) => x.sales === null)).toBe(true);
    for (const bad of ['from=2026-02-31&to=2026-03-01', 'from=2026-03-02&to=2026-03-01', 'from=2026-03-02'])
      expect((await call('GET', `/v1/admin/insights?${bad}`, undefined, s)).status, bad).toBe(400);
  });

  it('deletes logs after 48 hours and touches nothing else', async () => {
    const put = (hours: number) =>
      db.query("insert into ops.logs (at, kind, level, source, message) values (now() - make_interval(hours => $1), 'api', 'warn', 'other', 'age test') returning id", [hours]).then((r) => r.rows[0].id);
    const [old, young] = [await put(49), await put(47)];
    const before = (await db.query('select (select count(*) from bookings) b, (select count(*) from payments) p, (select count(*) from users) u')).rows[0];
    await db.query('select ops.purge()');
    const left = (await db.query('select id from ops.logs where id = any($1)', [[old, young]])).rows.map((r) => r.id);
    expect(left).toEqual([young]);
    expect((await db.query('select (select count(*) from bookings) b, (select count(*) from payments) p, (select count(*) from users) u')).rows[0]).toEqual(before);
    // No link of any kind between the logs and the business tables.
    const links = await db.query("select 1 from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace where c.contype = 'f' and (n.nspname = 'ops' or c.confrelid::regclass::text like 'ops.%')");
    expect(links.rowCount).toBe(0);
  });
});
