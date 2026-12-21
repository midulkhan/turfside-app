/**
 * Commission presets: the rule each new partner and each new turf gets automatically, optionally
 * for its first N days. A new turf skips the turf preset when its partner has its own rule.
 *   API_URL=http://localhost:4010 npm test
 */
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

d('commission presets', () => {
  it('gives new partners and new turfs their preset rule, for N days when set', async () => {
    const boss = await adminToken('boss@test.turfsides.dev');
    const fin = await addAdmin('finance');
    expect((await call('PUT', '/v1/admin/commission/presets', { partner: null, turf: null }, fin)).status).toBe(403);
    try {
      // New partners: 1.5% for their first 30 days.
      const p = await call('PUT', '/v1/admin/commission/presets', { partner: { kind: 'percent', percent: 1.5, days: 30 }, turf: { kind: 'amount', amount: 5000 } }, boss);
      expect(p.status, JSON.stringify(p.json)).toBe(200);
      expect(p.json.presets).toEqual({ partner: { kind: 'percent', percent: 1.5, days: 30 }, turf: { kind: 'amount', amount: 5000, days: null } });

      const a = await owner();
      const ta = await arena(a);
      let rules = (await call('GET', '/v1/admin/commission/rules', undefined, boss)).json;
      const pa = (rules.partners as Json[]).find((x) => x.id === a.id)!;
      expect(pa.rule).toEqual({ kind: 'percent', percent: 1.5 });
      const days = (new Date(pa.until).getTime() - Date.now()) / 86400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThan(30.1);
      // Their turf follows the partner's rule, not the turf preset.
      expect((rules.turfs as Json[]).some((x) => x.id === ta.id)).toBe(false);

      // No partner preset: a new partner's new turf gets the turf preset, for good.
      await call('PUT', '/v1/admin/commission/presets', { partner: null, turf: { kind: 'amount', amount: 5000 } }, boss);
      const b = await owner();
      const tb = await arena(b);
      rules = (await call('GET', '/v1/admin/commission/rules', undefined, boss)).json;
      expect((rules.partners as Json[]).some((x) => x.id === b.id)).toBe(false);
      const t = (rules.turfs as Json[]).find((x) => x.id === tb.id)!;
      expect(t.rule).toEqual({ kind: 'amount', amount: 5000 });
      expect(t.until).toBeNull();

      const bad = await call('PUT', '/v1/admin/commission/presets', { partner: { kind: 'percent' }, turf: null }, boss);
      expect(bad.status).toBe(400);
    } finally {
      await call('PUT', '/v1/admin/commission/presets', { partner: null, turf: null }, boss);
    }
  });
});
