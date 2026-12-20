/**
 * A signed-out phone still holds a token that is valid for minutes: it must not be able to use it.
 *   API_URL=… [DATABASE_URL=…] npm test
 */
import { randomUUID } from 'node:crypto';

import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Idempotency-Key': randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
type Session = { accessToken: string; refreshToken: string };
async function account(base: string) {
  const email = `so${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const s = await call('POST', `${base}/signup/start`, { name: 'Signed Out', email, phone });
  const first = (await call('POST', `${base}/signup/verify`, { ticket: s.json.ticket, code: s.json.devCode })).json as Session;
  const signIn = async () => {
    const r = await call('POST', `${base}/email/start`, { email });
    return (await call('POST', `${base}/email/verify`, { ticket: r.json.ticket, code: r.json.devCode })).json as Session;
  };
  return { first, signIn };
}

d('signed-out devices', () => {
  it('a player’s other phone can neither read nor book once signed out', async () => {
    const { first: lost, signIn } = await account('/v1/auth');
    const mine = await signIn();
    expect((await call('GET', '/v1/me', undefined, lost.accessToken)).status).toBe(200);
    expect((await call('POST', '/v1/me/sessions/revoke-others', {}, mine.accessToken)).status).toBe(200);
    expect((await call('GET', '/v1/me', undefined, lost.accessToken)).status).toBe(401);
    expect((await call('POST', '/v1/me/notifications/read', {}, lost.accessToken)).status).toBe(401);
    expect((await call('POST', '/v1/me/notifications/read', {}, mine.accessToken)).status).toBe(200);
  });

  it('an owner’s token stops working at sign-out; signing out twice is fine', async () => {
    const { first } = await account('/v1/owner/auth');
    expect((await call('GET', '/v1/owner/venues', undefined, first.accessToken)).status).toBe(200);
    expect((await call('POST', '/v1/owner/auth/logout', undefined, first.accessToken)).status).toBe(200);
    expect((await call('GET', '/v1/owner/venues', undefined, first.accessToken)).status).toBe(401);
    expect((await call('POST', '/v1/owner/auth/logout', undefined, first.accessToken)).status).toBe(200);
  });

  it('a token from just before a refresh keeps working (requests already on their way)', async () => {
    const { first } = await account('/v1/auth');
    const r = await call('POST', '/v1/auth/refresh', { refreshToken: first.refreshToken });
    expect(r.status).toBe(200);
    expect((await call('POST', '/v1/me/notifications/read', {}, first.accessToken)).status).toBe(200);
  });
});

(process.env.DATABASE_URL ? describe : describe.skip)('database', () => {
  it('every table has row level security on', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      const r = await c.query("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and not relrowsecurity");
      expect(r.rows).toEqual([]);
    } finally {
      await c.end();
    }
  });
});
