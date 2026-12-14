/**
 * Player "Edit profile": name and mobile number saved in one PATCH /v1/me, no code. The number must
 * be a valid Bangladesh mobile and not on another account; a changed number emails a notice.
 *   API_URL=http://localhost:3901 npm test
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
const newPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function player(name: string) {
  const phone = newPhone();
  const email = `pf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const s = await call('POST', '/v1/auth/signup/start', { name, phone, email });
  const v = (await call('POST', '/v1/auth/signup/verify', { ticket: s.json.ticket, code: s.json.devCode })).json;
  return { token: v.accessToken as string, phone, email };
}

d('edit profile', () => {
  it('saves name and phone together without a code', async () => {
    const p = await player('Old Name');
    const next = newPhone();
    const r = await call('PATCH', '/v1/me', { name: 'New Name', phone: `0${next}` }, p.token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ name: 'New Name' });
    expect(r.json.phone).toContain(next.slice(-6));
    const me = (await call('GET', '/v1/me', undefined, p.token)).json;
    expect(me.name).toBe('New Name');
    expect(me.phone).toContain(next.slice(-6));
  });

  it('name alone still works (older apps), and the number stays', async () => {
    const p = await player('Only Name');
    const r = await call('PATCH', '/v1/me', { name: 'Renamed' }, p.token);
    expect(r.status).toBe(200);
    expect(r.json.name).toBe('Renamed');
    expect(r.json.phone).toContain(p.phone.slice(-6));
  });

  it('refuses a number another account has, and a number that is not a Bangladesh mobile', async () => {
    const a = await player('Player A');
    const b = await player('Player B');
    const taken = await call('PATCH', '/v1/me', { name: 'Player B', phone: a.phone }, b.token);
    expect(taken.status).toBe(409);
    expect(taken.json.error?.field ?? taken.json.field).toBe('phone');
    expect((await call('PATCH', '/v1/me', { name: 'Player B', phone: '12345' }, b.token)).status).toBe(400);
    expect((await call('GET', '/v1/me', undefined, b.token)).json.phone).toContain(b.phone.slice(-6));
  });

  it('needs a signed-in player', async () => {
    expect((await call('PATCH', '/v1/me', { name: 'Nobody', phone: newPhone() })).status).toBe(401);
  });
});
