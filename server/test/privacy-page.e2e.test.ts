/**
 * The public privacy policy page (the Play Store and App Store listings link to it).
 *   API_URL=http://localhost:3901 npm test
 */
import { describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;

d('privacy page', () => {
  it('serves the policy as HTML with the account deletion section', async () => {
    const res = await fetch(`${API}/privacy`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain('Privacy Policy');
    expect(html).toContain('TurfSides Partner');
    expect(html).toContain('id="delete"');
  });
});
