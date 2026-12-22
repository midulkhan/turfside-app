/** Turf share links (turfsides.com/FDJV346) and reference numbers (TS-5356). */
import { beforeAll, describe, expect, it } from 'vitest';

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
async function owner() {
  const phone = `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const email = `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`;
  const s = await call('POST', '/v1/owner/auth/signup/start', { name: 'Link Owner', phone, email, password: 'owner pass 123' });
  return (await call('POST', '/v1/owner/auth/signup/verify', { phone, code: s.json.devCode })).json.accessToken as string;
}
const venue = (name: string, status = 'published') => ({
  name,
  area: 'Gulshan',
  city: 'Dhaka',
  address: 'Road 1, Gulshan',
  lat: 23.79,
  lng: 90.41,
  formats: ['5-a-side'],
  schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 1800 },
  status,
});

d('turf links and reference numbers', () => {
  // One owner and four turfs for the whole file: creating turfs is rate-limited per address.
  let t = '';
  let made: { status: number; json: Json }[] = [];
  let draft: Json = {};
  beforeAll(async () => {
    t = await owner();
    for (const name of ['Link Arena 1', 'Code Lookup Arena', 'Preview <Arena> & Co']) made.push(await call('POST', '/v1/owner/venues', venue(name), t));
    draft = (await call('POST', '/v1/owner/venues', venue('Draft Arena', 'draft'), t)).json;
  });

  it('every new turf gets a unique TS-#### and a 7-character share link', async () => {
    for (const m of made) {
      expect(m.status, JSON.stringify(m.json)).toBe(200);
      expect(m.json.ref).toMatch(/^TS-\d{4}$/);
      expect(m.json.shortCode).toMatch(/^[A-HJ-NP-Z2-9]{7}$/);
      expect(m.json.shareUrl).toBe(`https://turfsides.com/${m.json.shortCode}`);
    }
    expect(new Set([...made.map((m) => m.json.ref), draft.ref]).size).toBe(4);
    expect(new Set([...made.map((m) => m.json.shortCode), draft.shortCode]).size).toBe(4);

    // They never change when the turf is edited.
    const v = made[0]!.json;
    const upd = await call('PUT', `/v1/owner/venues/${v.id}`, venue('Link Arena Renamed'), t);
    expect(upd.status, JSON.stringify(upd.json)).toBe(200);
    expect([upd.json.ref, upd.json.shortCode]).toEqual([v.ref, v.shortCode]);

    // Players see them on the turf page.
    const pub = (await call('GET', `/v1/venues/${v.id}`)).json;
    expect([pub.ref, pub.shortCode, pub.shareUrl]).toEqual([v.ref, v.shortCode, v.shareUrl]);
  });

  it('the app resolves a code to its turf; unknown, malformed and draft codes are not found', async () => {
    const v = made[1]!.json;
    const r = await call('GET', `/v1/venues/code/${v.shortCode}`);
    expect(r.json).toMatchObject({ id: v.id, name: 'Code Lookup Arena', ref: v.ref, shortCode: v.shortCode });
    expect((await call('GET', `/v1/venues/code/${v.shortCode.toLowerCase()}`)).json.id).toBe(v.id); // typed in lower case
    expect((await call('GET', '/v1/venues/code/ZZZZZZZ')).status).toBe(404);
    expect((await call('GET', '/v1/venues/code/abc')).status).toBe(404);
    expect((await call('GET', '/v1/venues/code/OOOO000')).status).toBe(404); // look-alikes are never issued

    expect(draft.shortCode).toMatch(/^[A-HJ-NP-Z2-9]{7}$/); // the owner can see it before publishing
    expect((await call('GET', `/v1/venues/code/${draft.shortCode}`)).status).toBe(404);
  });

  it('the share page shows the turf with a preview for WhatsApp and an open-in-app button', async () => {
    const v = made[2]!.json;
    const res = await fetch(`${API}/t/${v.shortCode}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Preview &lt;Arena&gt; &amp; Co'); // escaped
    expect(html).not.toContain('Preview <Arena>');
    expect(html).toContain(`<meta property="og:url" content="https://turfsides.com/${v.shortCode}">`);
    expect(html).toContain('og:image');
    expect(html).toContain(`turfsides://t/${v.shortCode}`);
    expect(html).toContain(v.ref);
    expect(html).toContain('From ৳1,800/hr');
    // The player app is public on the App Store: a real link, and Safari's own app bar on iPhone.
    expect(html).toContain('href="https://apps.apple.com/app/id6849754987">Download on the App Store</a>');
    expect(html).toContain('<meta name="apple-itunes-app" content="app-id=6849754987">');
    expect(html).not.toContain('App Store · coming soon');
    const missing = await fetch(`${API}/t/ZZZZZZZ`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain('isn’t active');
  });

  it('link previews get a branded 1200×630 JPEG card, small enough for WhatsApp', async () => {
    // A seeded turf: it has a (WebP) photo, which the card has to decode.
    const list = (await call('GET', '/v1/venues/explore?lat=23.78&lng=90.41')).json;
    const id = (list.near?.[0] ?? list.further?.[0])?.id as string;
    const pub = (await call('GET', `/v1/venues/${id}`)).json;
    const html = await (await fetch(`${API}/t/${pub.shortCode}`)).text();
    const img = /<meta property="og:image" content="([^"]+)">/.exec(html)?.[1];
    // On turfsides.com, like the link itself (the website serves /t/* from the API).
    expect(img).toMatch(new RegExp(`^https://turfsides\\.com/t/${pub.shortCode}/card\\.jpg\\?v=[0-9a-f]{10}$`));
    expect(html).not.toContain('api.turfsides.com/t/');
    expect(html).toContain('<meta property="og:image:width" content="1200">');
    expect(html).toContain('<meta property="og:image:type" content="image/jpeg">');
    const res = await fetch(img!.replace(/^https?:\/\/[^/]+/, API!));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    const buf = Buffer.from(await res.arrayBuffer());
    expect([buf[0], buf[1], buf[2]]).toEqual([0xff, 0xd8, 0xff]); // a real JPEG
    expect(buf.length).toBeGreaterThan(20_000); // the photo is in it, not a blank card
    expect(buf.length).toBeLessThan(600_000); // WhatsApp drops bigger images
    // Unknown code: the plain brand image instead.
    expect((await fetch(`${API}/t/ZZZZZZZ/card.jpg`, { redirect: 'manual' })).status).toBe(302);
  });

  it('the owner\'s Google Maps link is saved as is, and its pin becomes the coordinates', async () => {
    const v = made[0]!.json;
    const link = 'https://www.google.com/maps/place/Link+Arena/@23.84,90.25,17z/data=!3d23.845801!4d90.257712';
    const u = await call('PUT', `/v1/owner/venues/${v.id}`, { ...venue('Link Arena 1'), mapUrl: link }, t);
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect([u.json.mapUrl, u.json.lat, u.json.lng]).toEqual([link, 23.845801, 90.257712]);
    const pub = (await call('GET', `/v1/venues/${v.id}`)).json;
    expect([pub.mapUrl, pub.latitude, pub.longitude]).toEqual([link, 23.845801, 90.257712]);

    // Saving again without mapUrl (older dashboards) keeps the link; '' clears it, coordinates stay.
    const keep = await call('PUT', `/v1/owner/venues/${v.id}`, { ...venue('Link Arena 1'), lat: 23.845801, lng: 90.257712 }, t);
    expect(keep.json.mapUrl).toBe(link);
    const clear = await call('PUT', `/v1/owner/venues/${v.id}`, { ...venue('Link Arena 1'), lat: 23.845801, lng: 90.257712, mapUrl: '' }, t);
    expect([clear.json.mapUrl, clear.json.lat]).toEqual([null, 23.845801]);

    // Only Google Maps links (players will open it).
    const bad = await call('PUT', `/v1/owner/venues/${v.id}`, { ...venue('Link Arena 1'), mapUrl: 'https://evil.example/x' }, t);
    expect(bad.status).toBe(400);
    // A short link the server can't read still saves: the link is what players open.
    const short = await call('PUT', `/v1/owner/venues/${v.id}`, { ...venue('Link Arena 1'), lat: 23.845801, lng: 90.257712, mapUrl: 'https://maps.app.goo.gl/2m5QmFohHo5xcnkQA' }, t);
    expect(short.status, JSON.stringify(short.json)).toBe(200);
    expect(short.json.mapUrl).toBe('https://maps.app.goo.gl/2m5QmFohHo5xcnkQA');
  }, 20_000);

  it('search finds a turf by its ID: TS-####, just the digits, or the share code', async () => {
    const v = made[1].json; // Code Lookup Arena
    const digits = v.ref.slice(3);
    const ids = (r: Record<string, any>) => [...r.json.near, ...r.json.further].map((x: Record<string, any>) => x.id);
    for (const query of [v.ref, v.ref.toLowerCase().replace('-', ''), digits, `ts ${digits}`, v.shortCode]) {
      const r = await call('GET', `/v1/venues/explore?lat=23.79&lng=90.40&q=${encodeURIComponent(query)}&limit=10`);
      expect(r.status).toBe(200);
      expect(ids(r)[0], query).toBe(v.id); // an exact ID match comes first
    }
    const first = [...(await call('GET', `/v1/venues/explore?lat=23.79&lng=90.40&q=${encodeURIComponent(v.ref)}`)).json.near][0];
    expect(first?.ref ?? null).toBe(v.ref); // list items carry the ID
    // Drafts stay hidden, even by ID; one or two digits don't match IDs.
    expect(ids(await call('GET', `/v1/venues/explore?lat=23.79&lng=90.40&q=${encodeURIComponent(draft.ref)}`))).not.toContain(draft.id);
    expect(ids(await call('GET', `/v1/venues/explore?lat=23.79&lng=90.40&q=${digits.slice(0, 2)}`))).not.toContain(v.id);
  });

  it('seeded turfs got codes from the migration', async () => {
    const list = (await call('GET', '/v1/venues/explore?lat=23.78&lng=90.41')).json;
    const id = (list.near?.[0] ?? list.further?.[0])?.id as string;
    const pub = (await call('GET', `/v1/venues/${id}`)).json;
    expect(pub.ref).toMatch(/^TS-\d{4}$/);
    expect(pub.shortCode).toMatch(/^[A-HJ-NP-Z2-9]{7}$/);
  });
});
