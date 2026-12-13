/**
 * api.turfsides.com/privacy: the policy lives on the website (turfsides.com/privacy). Old links to the
 * API address (store listings, older app builds) get a permanent redirect there.
 *   API_URL=http://localhost:3901 npm test
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;

d('privacy page', () => {
  it('redirects permanently to the website policy', async () => {
    const res = await fetch(`${API}/privacy`, { redirect: 'manual' });
    expect(res.status).toBe(301);
    const to = new URL(res.headers.get('location') ?? '');
    expect(to.pathname).toBe('/privacy');
    expect(to.protocol).toBe('https:');
  });
});
