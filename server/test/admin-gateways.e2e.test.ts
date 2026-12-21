/**
 * Admin payment gateway settings: owners save them, secrets are stored encrypted and never come
 * back (only "set, ends in …"), a gateway can't be turned on until it's filled in.
 * Needs DATABASE_URL on the test runner to check the stored value is not plain text.
 */

import pg from 'pg';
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
d('admin payment gateways', () => {
  it('keeps secrets out of every answer and the database', async () => {
    const boss = await adminToken('boss@test.turfsides.dev');
    const fin = await addAdmin('finance');
    const list = await call('GET', '/v1/admin/gateways', undefined, fin);
    expect(list.status).toBe(200);
    expect(list.json.items.map((g: Json) => g.id)).toEqual(['sslcommerz', 'bkash', 'nagad', 'rocket', 'bangla_qr']);

    expect((await call('PUT', '/v1/admin/gateways/sslcommerz', { values: { storeId: 'x' } }, fin)).status).toBe(403);
    expect((await call('PUT', '/v1/admin/gateways/sslcommerz', { values: { nope: 'x' } }, boss)).status).toBe(400);
    expect((await call('PUT', '/v1/admin/gateways/paypal', {}, boss)).status).toBe(404);
    // Not filled in: can't turn on.
    expect((await call('PUT', '/v1/admin/gateways/sslcommerz', { enabled: true, values: { storeId: 'turfs01' } }, boss)).status).toBe(400);

    const secret = 'super-secret-pass-9f3a';
    const saved = await call('PUT', '/v1/admin/gateways/sslcommerz', { enabled: true, mode: 'sandbox', values: { storeId: 'turfs01', storePassword: secret } }, boss);
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(JSON.stringify(saved.json)).not.toContain(secret);
    expect(saved.json).toMatchObject({ enabled: true, mode: 'sandbox', ready: true });
    expect(saved.json.fields.find((f: Json) => f.key === 'storePassword')).toMatchObject({ set: true, endsWith: '9f3a', value: null });

    // Empty secret keeps the stored one; clearing it turns the gateway's readiness off.
    const kept = await call('PUT', '/v1/admin/gateways/sslcommerz', { values: { storeId: 'turfs02', storePassword: '' } }, boss);
    expect(kept.json.fields.find((f: Json) => f.key === 'storePassword').set).toBe(true);
    expect((await call('PUT', '/v1/admin/gateways/sslcommerz', { clear: ['storePassword'] }, boss)).status).toBe(400);

    const all = JSON.stringify((await call('GET', '/v1/admin/gateways', undefined, boss)).json);
    expect(all).not.toContain(secret);
    if (process.env.DATABASE_URL) {
      const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      const r = await db.query("select secrets::text s from payment_gateways where id = 'sslcommerz'");
      await db.end();
      expect(r.rows[0].s).not.toContain(secret);
      expect(r.rows[0].s).toContain('v1.');
    }
    const off = await call('PUT', '/v1/admin/gateways/sslcommerz', { enabled: false, clear: ['storePassword'] }, boss);
    expect(off.json).toMatchObject({ enabled: false, ready: false });
  });
});
