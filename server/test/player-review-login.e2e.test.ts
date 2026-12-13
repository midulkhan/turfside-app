/**
 * Player app store review sign-in: playreview@turfsides.com signs in to the player app with the fixed
 * code 123456 (review_logins, 059). Nothing is emailed; every other account still needs its own code.
 *   API_URL=http://localhost:3901 npm test
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;
const P = '/v1/auth';
const REVIEW = 'playreview@turfsides.com';

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const freshEmail = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
const freshPhone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

/** The server makes the account on start; wait for it rather than racing the boot. */
async function startReview() {
  for (let i = 0; i < 20; i++) {
    const s = await call('POST', `${P}/email/start`, { email: REVIEW });
    if (s.status === 200) return s;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('review player account was not created');
}

d('player review sign-in', () => {
  it('the review account signs in with the fixed code, gets no email, and is a plain player', async () => {
    const start = await startReview();
    expect(start.json.devCode).toBeUndefined(); // no code was made or emailed
    expect((await call('POST', `${P}/code/resend`, { ticket: start.json.ticket })).status).toBe(200);
    expect((await call('POST', `${P}/email/verify`, { ticket: start.json.ticket, code: '000000' })).status).toBe(400);
    const v = await call('POST', `${P}/email/verify`, { ticket: start.json.ticket, code: '123456' });
    expect(v.status).toBe(200);
    expect(v.json.user.email).toBe(REVIEW);
    expect(v.json.user.roles).toEqual(['player']);
    expect((await call('GET', '/v1/me', undefined, v.json.accessToken)).status).toBe(200);
  });

  it('the fixed code opens no other player account', async () => {
    const email = freshEmail();
    const s = await call('POST', `${P}/signup/start`, { name: 'Other Player', email, phone: freshPhone() });
    expect(s.status).toBe(200);
    expect((await call('POST', `${P}/signup/verify`, { ticket: s.json.ticket, code: s.json.devCode })).status).toBe(200);
    const o = await call('POST', `${P}/email/start`, { email });
    expect(o.status).toBe(200);
    expect((await call('POST', `${P}/email/verify`, { ticket: o.json.ticket, code: '123456' })).status).toBe(400);
  });

  it('the review code is for sign-in only, not sign-up as someone new', async () => {
    const s = await call('POST', `${P}/signup/start`, { name: 'Copy Cat', email: REVIEW, phone: freshPhone() });
    expect(s.status).toBe(409); // the review account already exists
  });
});
