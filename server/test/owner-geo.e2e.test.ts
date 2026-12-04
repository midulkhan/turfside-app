/**
 * POST /v1/owner/geo/resolve (the turf editor's map picker): Partner accounts only, a checked
 * body, and pasted coordinates or a Google Maps link with the point in it resolve without any
 * network call. (Short links that need Google are covered by geo.unit.test.ts helpers.)
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
async function newUser(role: 'player' | 'owner') {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const A = role === 'owner' ? '/v1/owner/auth' : '/v1/auth';
  const s = await call('POST', `${A}/signup/start`, {
    name: `Geo ${role}`,
    phone,
    email: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
    password: 'owner pass 123',
    role,
  });
  return (await call('POST', `${A}/signup/verify`, role === 'owner' ? { phone, code: s.json.devCode } : { ticket: s.json.ticket, code: s.json.devCode })).json as {
    accessToken: string;
  };
}

d('owner geo resolve', () => {
  it('needs a Partner account', async () => {
    expect((await call('POST', '/v1/owner/geo/resolve', { text: '23.8103, 90.4125' })).status).toBe(401);
    const player = await newUser('player');
    const r = await call('POST', '/v1/owner/geo/resolve', { text: '23.8103, 90.4125' }, player.accessToken);
    expect([401, 403]).toContain(r.status);
  });

  it('checks the body and explains what to paste', async () => {
    const o = await newUser('owner');
    expect((await call('POST', '/v1/owner/geo/resolve', {}, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/geo/resolve', { text: 'ab' }, o.accessToken)).status).toBe(400);
    expect((await call('POST', '/v1/owner/geo/resolve', { text: 'x'.repeat(2001) }, o.accessToken)).status).toBe(400);
    const words = await call('POST', '/v1/owner/geo/resolve', { text: 'near the big mosque' }, o.accessToken);
    expect(words.status).toBe(400);
    expect(words.json.error.message).toMatch(/Google Maps link or coordinates/);
    const other = await call('POST', '/v1/owner/geo/resolve', { text: 'https://example.com/place' }, o.accessToken);
    expect(other.status).toBe(400);
    expect(other.json.error.message).toMatch(/Google Maps link/);
  });

  it('resolves pasted coordinates and a Maps link with the point in it', async () => {
    const o = await newUser('owner');
    const direct = await call('POST', '/v1/owner/geo/resolve', { text: '23.8103, 90.4125' }, o.accessToken);
    expect(direct.status, JSON.stringify(direct.json)).toBe(200);
    expect(direct.json).toMatchObject({ lat: 23.8103, lng: 90.4125 });
    const link = await call('POST', '/v1/owner/geo/resolve', { text: 'https://www.google.com/maps/@23.8615,90.2648,17z' }, o.accessToken);
    expect(link.status, JSON.stringify(link.json)).toBe(200);
    expect(link.json.lat).toBeCloseTo(23.8615, 3);
    expect(link.json.lng).toBeCloseTo(90.2648, 3);
  });
});
