/**
 * Early partner sign-ups from the website's lock page: POST /v1/partners/interest emails the turf name
 * and phone to the team (PARTNER_SIGNUP_EMAIL) through the API's mail sender. No account needed.
 *   API_URL=… npm test
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
const post = async (body: unknown) => {
  const res = await fetch(`${API}/v1/partners/interest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, any> };
};

d('early partner sign-ups', () => {
  it('needs a turf name and a Bangladesh mobile number', async () => {
    expect((await post({ turfName: 'x', phone: '01712345678' })).json.error?.field).toBe('turfName');
    expect((await post({ turfName: 'Goal Zone', phone: '12345' })).status).toBe(400);
    expect((await post({ phone: '01712345678' })).status).toBe(400);
  });

  it('emails the team when email is set up, and says so when it isn’t', async () => {
    const r = await post({ turfName: 'Goal Zone Gulshan', phone: '01712345678', page: 'https://turfsides.com/unlock' });
    if (r.status === 503) expect(r.json.error?.code).toBe('not_configured');
    else expect(r).toMatchObject({ status: 200, json: { ok: true } });
  });
});
