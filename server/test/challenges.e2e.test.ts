/**
 * Find an opponent without a booking ("open challenges"), end to end: a host opens a request with a
 * turf, a day and a time range → teams challenge → the host accepts one (the rest are declined) →
 * the host books a session inside the range and links it → it is a normal opponent game with that
 * team confirmed. Plus: who can see what, take-backs, cancelling, the 30-minute public cut-off and
 * expiry at the last kick-off.
 *   API_URL=… (BKASH_MODE=simulate) [DATABASE_URL=… for the time cases] npm test
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = process.env.API_URL;
const d = API ? describe : describe.skip;
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json: Json = {};
  try {
    json = JSON.parse(await res.text());
  } catch {
    /* empty */
  }
  return { status: res.status, json };
}
const phone = () => `17${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
async function newUser(name: string) {
  const p = phone();
  const start = await call('POST', '/v1/auth/signup/start', {
    name,
    phone: p,
    email: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
  });
  const v = await call('POST', '/v1/auth/signup/verify', { ticket: start.json.ticket, code: start.json.devCode });
  return { token: v.json.accessToken as string, id: v.json.user.id as string, phone: p };
}
/** Dhaka's calendar day `n` days from now. */
const dayIn = (n: number) => new Date(Date.now() + 6 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const notes = async (token: string) => (await call('GET', '/v1/me/notifications', undefined, token)).json as Json[];
const feedIds = async (token: string, day: string) =>
  ((await call('GET', `/v1/challenges?day=${day}&limit=20`, undefined, token)).json.items as Json[]).map((x) => x.id);

/** Book and pay (simulated) the session starting at `start` on `day`; returns the booking id. */
async function book(token: string, venueId: string, day: string, pick: (s: Json[]) => Json | undefined) {
  const slots = (await call('GET', `/v1/venues/${venueId}/slots?day=${day}`)).json.slots as Json[];
  const slot = pick(slots.filter((s) => s.status === 'available'));
  expect(slot, 'a free session to book').toBeTruthy();
  const hold = await call('POST', '/v1/holds', { slotId: slot!.id }, token, { 'Idempotency-Key': randomUUID() });
  expect(hold.status, JSON.stringify(hold.json)).toBe(200);
  const pay = await call('POST', '/v1/payments', { holdId: hold.json.holdId }, token, { 'Idempotency-Key': randomUUID() });
  await fetch(`${API}/v1/payments/simulate/${pay.json.paymentId}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'action=pay',
  });
  const st = await call('GET', `/v1/payments/${pay.json.paymentId}`, undefined, token);
  expect(st.json.status).toBe('confirmed');
  return { bookingId: st.json.bookingId as string, start: slot!.start as number, end: slot!.end as number };
}

const V = 'v_mirpur_dome'; // 6:00 AM – 6:00 AM next day, 60-minute sessions, seeded
const team = { teamSize: 5, level: 'regular', sharePhone: true };

d('find an opponent without a booking', () => {
  let host: Awaited<ReturnType<typeof newUser>>;
  let a: Awaited<ReturnType<typeof newUser>>;
  let b: Awaited<ReturnType<typeof newUser>>;
  let cc: Awaited<ReturnType<typeof newUser>>;
  let outsider: Awaited<ReturnType<typeof newUser>>;
  const day = dayIn(4);
  let id = '';

  beforeAll(async () => {
    [host, a, b, cc, outsider] = await Promise.all([
      newUser('Host Habib'),
      newUser('Captain Arif'),
      newUser('Captain Badal'),
      newUser('Captain Chanchal'),
      newUser('Other Omar'),
    ]);
  });

  it('anyone can read the list; acting needs a signed-in user', async () => {
    expect((await call('GET', '/v1/challenges')).status).toBe(200);
    expect((await call('GET', '/v1/challenges/mine')).status).toBe(401);
    expect(
      (
        await call('POST', '/v1/challenges', {
          venueId: V,
          day,
          from: 1080,
          to: 1320,
          level: 'casual',
          teamName: 'Mirpur Lions',
          sharePhone: true,
        })
      ).status,
    ).toBe(401);
  });

  it('refuses requests that could never be played', async () => {
    const base = { venueId: V, day, from: 1080, to: 1320, level: 'casual', teamName: 'Mirpur Lions', sharePhone: true };
    const bad = async (body: Json) => (await call('POST', '/v1/challenges', body, host.token)).status;
    expect(await bad({ ...base, sharePhone: undefined })).toBe(400); // consent to share a number is required
    expect(await bad({ ...base, teamName: 'x' })).toBe(400);
    expect(await bad({ ...base, day: dayIn(61) })).toBe(400); // beyond the booking window (60 days)
    expect(await bad({ ...base, day: dayIn(-1) })).toBe(400); // the past
    expect(await bad({ ...base, from: 1320, to: 1080 })).toBe(400); // backwards
    expect(await bad({ ...base, from: 1090, to: 1140 })).toBe(400); // shorter than an hour
    expect(await bad({ ...base, format: '12-a-side' })).toBe(400); // 5-a-side to 11-a-side only
    expect(await bad({ ...base, from: 1500, to: 1620 })).toBe(400); // must start on the day picked
    expect(await bad({ ...base, opponentPercent: 40 })).toBe(400); // half or the host pays
    expect(await bad({ ...base, venueId: 'v_nope' })).toBe(404);
  });

  it('opens a request: any size, the range is free time, the last kick-off is an hour before it ends', async () => {
    const r = await call(
      'POST',
      '/v1/challenges',
      { venueId: V, day, from: 1080, to: 1320, level: 'regular', teamName: 'Mirpur Lions', sharePhone: true },
      host.token,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    id = r.json.id;
    expect(r.json).toMatchObject({
      kind: 'challenge',
      status: 'open',
      open: true,
      my: 'owner',
      day,
      from: 1080,
      to: 1320,
      lastStart: 1260,
      teamName: 'Mirpur Lions',
      opponentPercent: 50,
      opponent: null,
      matchId: null,
      pendingCount: 0,
    });
    expect(r.json.sessions.map((s: Json) => s.start)).toEqual([1080, 1140, 1200, 1260]); // the turf's sessions starting in the range
    // A range that matches none of the turf's sessions, and a size the turf doesn't list, are both fine.
    const free = await call(
      'POST',
      '/v1/challenges',
      {
        venueId: 'v_kickoff_uttara',
        day,
        from: 1095,
        to: 1215,
        format: '11-a-side',
        level: 'casual',
        teamName: 'Mirpur Lions',
        sharePhone: true,
      },
      host.token,
    );
    expect(free.status, JSON.stringify(free.json)).toBe(200);
    expect(free.json).toMatchObject({ lastStart: 1155, format: '11-a-side', playersTotal: 22, teamSizeMax: 11 });
    expect((await call('DELETE', `/v1/challenges/${free.json.id}`, undefined, host.token)).json.status).toBe('cancelled');
    expect(r.json.teamSizeMax).toBe(r.json.playersTotal / 2);
    expect(r.json.host.phone).toBeUndefined();
    // One live request per turf and day.
    expect(
      (
        await call(
          'POST',
          '/v1/challenges',
          { venueId: V, day, from: 1100, to: 1300, level: 'casual', teamName: 'Mirpur Lions', sharePhone: true },
          host.token,
        )
      ).status,
    ).toBe(409);
  });

  it('shows in the challenges list for everyone, never in the booked-games feeds older apps read', async () => {
    expect(await feedIds(a.token, day)).toContain(id);
    expect(await feedIds(host.token, day)).toContain(id); // the host sees their own (marked as theirs)
    const opp = ((await call('GET', '/v1/matches?type=opponent&limit=20', undefined, a.token)).json.items as Json[]).map((m) => m.id);
    expect(opp).not.toContain(id);
    expect((await call('GET', `/v1/challenges/${id}`, undefined, a.token)).json.my).toBe('none');
    // Guests see it too, on the list and on its own, but never who posted it or a number.
    const list = (await call('GET', `/v1/challenges?day=${day}&limit=20`)).json.items as Json[];
    expect(list.map((c) => c.id)).toContain(id);
    const guest = await call('GET', `/v1/challenges/${id}`);
    expect(guest.status).toBe(200);
    expect(guest.json).toMatchObject({ my: 'none', host: { name: 'Host', avatar: null }, opponent: null, matchId: null });
    expect(guest.json.pendingCount).toBeUndefined();
    expect(JSON.stringify(guest.json)).not.toMatch(/\+880/);
  });

  it('teams challenge: not your own, within half the squad, once', async () => {
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Mirpur Lions' }, host.token)).status).toBe(403);
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Arif XI', teamSize: 99 }, a.token)).status).toBe(400);
    expect(
      (await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Arif XI', sharePhone: undefined }, a.token)).status,
    ).toBe(400);
    const r = await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Arif XI' }, a.token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.my).toBe('pending');
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Arif XI' }, a.token)).status).toBe(200); // idempotent
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Badal FC' }, b.token)).status).toBe(200);
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Chanchal United' }, cc.token)).status).toBe(200);
    const n = await notes(host.token);
    expect(n.filter((x) => x.data?.type === 'challenge_answer' && x.data?.challengeId === id).length).toBe(3);
    expect(n.find((x) => x.data?.challengeId === id)!.data.matchId).toBeUndefined(); // older apps: no game to open
  });

  it('only the host sees the list of teams; no numbers before accepting', async () => {
    expect((await call('GET', `/v1/challenges/${id}/answers`, undefined, a.token)).status).toBe(404);
    const r = await call('GET', `/v1/challenges/${id}/answers`, undefined, host.token);
    expect(r.json.pendingCount).toBe(3);
    expect(r.json.answers.map((x: Json) => x.teamName)).toEqual(['Arif XI', 'Badal FC', 'Chanchal United']);
    expect(r.json.answers.every((x: Json) => x.phone === undefined)).toBe(true);
  });

  it('declining one team tells them; they can’t challenge again', async () => {
    expect((await call('POST', `/v1/challenges/${id}/answers/${b.id}/decline`, undefined, outsider.token)).status).toBe(404);
    expect((await call('POST', `/v1/challenges/${id}/answers/${b.id}/decline`, undefined, host.token)).status).toBe(200);
    expect((await call('GET', `/v1/challenges/${id}`, undefined, b.token)).json.my).toBe('declined');
    expect((await notes(b.token)).some((x) => x.data?.type === 'challenge_declined' && x.data?.challengeId === id)).toBe(true);
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Badal FC' }, b.token)).status).toBe(403);
  });

  it('accepting one team declines the rest, takes it off the list and shares the captains’ numbers', async () => {
    const r = await call('POST', `/v1/challenges/${id}/answers/${a.id}/accept`, undefined, host.token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.status).toBe('matched');
    expect(r.json.answers).toHaveLength(1);
    expect(r.json.answers[0]).toMatchObject({ teamName: 'Arif XI', status: 'accepted', phone: a.phone });
    expect(r.json.opponent).toMatchObject({ teamName: 'Arif XI', size: 5, phone: a.phone });
    expect((await call('GET', `/v1/challenges/${id}`, undefined, cc.token)).json.my).toBe('declined');
    expect((await notes(cc.token)).some((x) => x.data?.type === 'challenge_declined' && x.data?.challengeId === id)).toBe(true);
    expect((await notes(a.token)).some((x) => x.data?.type === 'challenge_accepted' && x.data?.challengeId === id)).toBe(true);
    const mine = (await call('GET', `/v1/challenges/${id}`, undefined, a.token)).json;
    expect(mine).toMatchObject({ my: 'accepted', status: 'matched', host: { phone: host.phone } });
    const other = (await call('GET', `/v1/challenges/${id}`, undefined, cc.token)).json;
    expect(other.host.phone).toBeUndefined();
    expect(other.opponent).toBeNull();
    expect(await feedIds(outsider.token, day)).not.toContain(id);
    // One team only.
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Omar FC' }, outsider.token)).status).toBe(403);
  });

  it('the accepted team pulls out before booking: the request opens again', async () => {
    const r = await call('DELETE', `/v1/challenges/${id}/answer`, undefined, a.token);
    expect(r.status).toBe(200);
    expect(r.json.my).toBe('withdrawn');
    expect((await call('GET', `/v1/challenges/${id}`, undefined, host.token)).json.status).toBe('open');
    expect((await notes(host.token)).some((x) => x.data?.type === 'challenge_left' && x.data?.challengeId === id)).toBe(true);
    expect(await feedIds(outsider.token, day)).toContain(id);
    // …and can challenge again; the host accepts again.
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Arif XI' }, a.token)).json.my).toBe('pending');
    expect((await call('POST', `/v1/challenges/${id}/answers/${a.id}/accept`, undefined, host.token)).json.status).toBe('matched');
  });

  it('links only the host’s own booking at this turf, on this day, inside the range', async () => {
    const elsewhere = await book(host.token, 'v_badda_pitch', day, (s) => s.find((x) => x.start >= 1080 && x.end <= 1320));
    expect((await call('POST', `/v1/challenges/${id}/booking`, { bookingId: elsewhere.bookingId }, host.token)).status).toBe(400);
    const outside = await book(host.token, V, day, (s) => s.find((x) => x.start >= 600 && x.end <= 900)); // starts before the range
    expect((await call('POST', `/v1/challenges/${id}/booking`, { bookingId: outside.bookingId }, host.token)).status).toBe(400);
    const inside = await book(host.token, V, day, (s) => s.find((x) => x.start >= 1080 && x.end <= 1320));
    expect((await call('POST', `/v1/challenges/${id}/booking`, { bookingId: inside.bookingId }, a.token)).status).toBe(404); // not their request
    const r = await call('POST', `/v1/challenges/${id}/booking`, { bookingId: inside.bookingId }, host.token);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.challenge.status).toBe('booked');
    const matchId = r.json.matchId as string;
    expect(r.json.challenge.matchId).toBe(matchId);
    expect((await call('POST', `/v1/challenges/${id}/booking`, { bookingId: inside.bookingId }, host.token)).status).toBe(409);

    // It is a normal opponent game now, with Arif XI confirmed and half the turf to pay at the turf.
    const total = (await call('GET', `/v1/bookings/${inside.bookingId}`, undefined, host.token)).json.amountPaid as number;
    const g = (await call('GET', `/v1/matches/${matchId}`, undefined, a.token)).json;
    expect(g).toMatchObject({
      type: 'opponent',
      my: 'paid',
      teamName: 'Mirpur Lions',
      opponentPercent: 50,
      opponent: { teamName: 'Arif XI', size: 5 },
      start: inside.start,
    });
    expect(g.share).toBe(Math.ceil((total * 0.5) / 100) * 100);
    expect(g.host.phone).toBe(host.phone);
    expect((await notes(a.token)).some((x) => x.data?.type === 'match_accepted' && x.data?.matchId === matchId)).toBe(true);
    const joined = ((await call('GET', '/v1/matches/joined', undefined, a.token)).json as Json[]).map((m) => m.id);
    expect(joined).toContain(matchId);
    const hosting = (await call('GET', '/v1/matches/mine', undefined, host.token)).json.matches.map((m: Json) => m.id);
    expect(hosting).toContain(matchId);
    // Not in any public list: it has its opponent.
    const opp = ((await call('GET', '/v1/matches?type=opponent&limit=20', undefined, outsider.token)).json.items as Json[]).map(
      (m) => m.id,
    );
    expect(opp).not.toContain(matchId);
    expect(await feedIds(outsider.token, day)).not.toContain(id);

    // From here the game's own rules apply.
    expect((await call('DELETE', `/v1/challenges/${id}`, undefined, host.token)).status).toBe(403);
    expect((await call('DELETE', `/v1/challenges/${id}/answer`, undefined, a.token)).status).toBe(403);
    // A booking used for a game can't be used twice.
    expect(
      (
        await call(
          'POST',
          '/v1/matches',
          { bookingId: inside.bookingId, level: 'casual', type: 'opponent', teamName: 'Again', sharePhone: true },
          host.token,
        )
      ).json.id,
    ).toBe(matchId);
  });

  it('keeps past and finished requests on the host’s and the teams’ lists', async () => {
    expect(((await call('GET', '/v1/challenges/mine', undefined, host.token)).json as Json[]).map((x) => x.id)).toContain(id);
    const ans = (await call('GET', '/v1/challenges/answered', undefined, cc.token)).json as Json[];
    expect(ans.find((x) => x.id === id)?.my).toBe('declined');
  });

  it('the host pays: the other team’s share is nothing', async () => {
    const r = await call(
      'POST',
      '/v1/challenges',
      { venueId: V, day: dayIn(5), from: 1140, to: 1320, level: 'casual', teamName: 'Mirpur Lions', opponentPercent: 0, sharePhone: true },
      host.token,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.opponentPercent).toBe(0);
    await call('POST', `/v1/challenges/${r.json.id}/answer`, { ...team, teamName: 'Badal FC' }, b.token);
    expect((await call('POST', `/v1/challenges/${r.json.id}/booking`, { bookingId: randomUUID() }, host.token)).status).toBe(404);
    await call('POST', `/v1/challenges/${r.json.id}/answers/${b.id}/accept`, undefined, host.token);
    const bk = await book(host.token, V, dayIn(5), (s) => s.find((x) => x.start >= 1140 && x.end <= 1320));
    const l = await call('POST', `/v1/challenges/${r.json.id}/booking`, { bookingId: bk.bookingId }, host.token);
    expect(l.status, JSON.stringify(l.json)).toBe(200);
    const g = (await call('GET', `/v1/matches/${l.json.matchId}`, undefined, b.token)).json;
    expect(g).toMatchObject({ my: 'paid', opponentPercent: 0, share: 0 });
  });

  it('linking needs an accepted team', async () => {
    const r = await call(
      'POST',
      '/v1/challenges',
      { venueId: 'v_badda_pitch', day: dayIn(3), from: 1080, to: 1260, level: 'casual', teamName: 'Lonely FC', sharePhone: true },
      outsider.token,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const bk = await book(outsider.token, 'v_badda_pitch', dayIn(3), (s) => s.find((x) => x.start >= 1080 && x.end <= 1260));
    expect((await call('POST', `/v1/challenges/${r.json.id}/booking`, { bookingId: bk.bookingId }, outsider.token)).status).toBe(403);
    expect((await call('DELETE', `/v1/challenges/${r.json.id}`, undefined, outsider.token)).status).toBe(200);
  });

  it('cancelling tells the teams; outsiders no longer see it', async () => {
    const r = await call(
      'POST',
      '/v1/challenges',
      { venueId: V, day: dayIn(2), from: 1200, to: 1380, level: 'casual', teamName: 'Mirpur Lions', sharePhone: true },
      host.token,
    );
    const cid = r.json.id;
    await call('POST', `/v1/challenges/${cid}/answer`, { ...team, teamName: 'Chanchal United' }, cc.token);
    expect((await call('DELETE', `/v1/challenges/${cid}`, undefined, a.token)).status).toBe(404); // not theirs
    const x = await call('DELETE', `/v1/challenges/${cid}`, undefined, host.token);
    expect(x.json.status).toBe('cancelled');
    expect((await notes(cc.token)).some((n) => n.data?.type === 'challenge_cancelled' && n.data?.challengeId === cid)).toBe(true);
    expect((await call('GET', `/v1/challenges/${cid}`, undefined, outsider.token)).status).toBe(404);
    expect((await call('GET', `/v1/challenges/${cid}`)).status).toBe(404); // nor guests
    expect((await call('GET', `/v1/challenges/${cid}`, undefined, cc.token)).json.status).toBe('cancelled');
    expect(await feedIds(outsider.token, dayIn(2))).not.toContain(cid);
    expect((await call('POST', `/v1/challenges/${cid}/answer`, { ...team, teamName: 'Omar FC' }, outsider.token)).status).toBe(404);
  });

  it('at most 3 live requests per person', async () => {
    const u = await newUser('Busy Bashir');
    const venues = ['v_badda_pitch', 'v_mirpur_dome', 'v_dhanmondi_box', 'v_bashundhara'];
    const res: number[] = [];
    for (const v of venues)
      res.push(
        (
          await call(
            'POST',
            '/v1/challenges',
            { venueId: v, day: dayIn(6), from: 900, to: 1200, level: 'casual', teamName: 'Busy FC', sharePhone: true },
            u.token,
          )
        ).status,
      );
    expect(res).toEqual([200, 200, 200, 403]);
  });
});

d('open challenges: sports', () => {
  it('the host picks one of the turf’s sports and a size made for it; the game keeps the sport', async () => {
    // An owner's turf for cricket and badminton (published at once, 7 AM – 11 PM, 60-minute sessions).
    const ophone = phone();
    const os = await call('POST', '/v1/owner/auth/signup/start', {
      name: 'Owner Rafiq',
      phone: ophone,
      email: `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@test.turfsides.dev`,
      password: 'owner pass 123',
      role: 'owner',
    });
    const owner = (await call('POST', '/v1/owner/auth/signup/verify', { phone: ophone, code: os.json.devCode })).json;
    const venue = await call(
      'POST',
      '/v1/owner/venues',
      {
        name: 'Shuttle & Bat Arena',
        area: 'Uttara',
        city: 'Dhaka',
        address: 'Sector 7, Uttara',
        lat: 23.87,
        lng: 90.39,
        formats: ['5-a-side'],
        sports: ['cricket', 'badminton'],
        schedule: { opens: '07:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
        pricing: { hourly: 1200, specialDates: {} },
      },
      owner.accessToken,
    );
    expect(venue.status, JSON.stringify(venue.json)).toBe(200);
    const SV = venue.json.id as string;
    const [h, t] = await Promise.all([newUser('Host Sakib'), newUser('Captain Tamim')]);
    const day = dayIn(3);
    const base = { venueId: SV, day, from: 1080, to: 1260, level: 'regular', teamName: 'Uttara Smashers', sharePhone: true };
    const open = (body: Json) => call('POST', '/v1/challenges', body, h.token);

    // Not a sport this turf takes (and older apps that send none mean football), not a sport at all,
    // or a size that isn't made for the sport: refused, saying which field.
    for (const body of [
      base,
      { ...base, sport: 'football', format: '5-a-side' },
      { ...base, sport: 'tennis' },
      { ...base, sport: 'cricket', format: '5-a-side' },
      { ...base, sport: 'badminton', format: '3-a-side' },
    ]) {
      const r = await open(body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect((await open({ ...base, sport: 'football', format: '5-a-side' })).json.error.field).toBe('sport');
    expect((await open({ ...base, sport: 'cricket', format: '5-a-side' })).json.error.field).toBe('format');

    // Football turfs: football, as before (no sport sent).
    const fb = await call('POST', '/v1/challenges', { ...base, venueId: V, day: dayIn(2), teamName: 'Old App FC' }, t.token);
    expect(fb.status, JSON.stringify(fb.json)).toBe(200);
    expect(fb.json).toMatchObject({ sport: 'football', format: '5-a-side' });
    expect((await call('DELETE', `/v1/challenges/${fb.json.id}`, undefined, t.token)).status).toBe(200);

    // Any day turfs can be booked, not just this week.
    const far = await call('POST', '/v1/challenges', { ...base, venueId: V, day: dayIn(45), teamName: 'Plan Ahead FC' }, t.token);
    expect(far.status, JSON.stringify(far.json)).toBe(200);
    expect(far.json.day).toBe(dayIn(45));
    expect((await call('DELETE', `/v1/challenges/${far.json.id}`, undefined, t.token)).status).toBe(200);

    // Badminton singles: a 2-player game, one player a side.
    const r = await open({ ...base, sport: 'badminton', format: '1-a-side' });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ sport: 'badminton', format: '1-a-side', playersTotal: 2, teamSizeMax: 1 });
    expect((await call('GET', `/v1/challenges/${r.json.id}`, undefined, t.token)).json.sport).toBe('badminton');
    expect((await call('POST', `/v1/challenges/${r.json.id}/answer`, { ...team, teamSize: 2, teamName: 'Tamim' }, t.token)).status).toBe(
      400,
    );
    expect((await call('POST', `/v1/challenges/${r.json.id}/answer`, { ...team, teamSize: 1, teamName: 'Tamim' }, t.token)).status).toBe(
      200,
    );
    expect((await call('POST', `/v1/challenges/${r.json.id}/answers/${t.id}/accept`, undefined, h.token)).status).toBe(200);
    const bk = await book(h.token, SV, day, (s) => s.find((x) => x.start >= 1080 && x.start < 1260));
    const l = await call('POST', `/v1/challenges/${r.json.id}/booking`, { bookingId: bk.bookingId }, h.token);
    expect(l.status, JSON.stringify(l.json)).toBe(200);
    const g = (await call('GET', `/v1/matches/${l.json.matchId}`, undefined, t.token)).json;
    expect(g).toMatchObject({ sport: 'badminton', format: '1-a-side', my: 'paid' });

    // Cricket: its own sizes.
    const cr = await open({ ...base, day: dayIn(4), sport: 'cricket', format: '8-a-side' });
    expect(cr.status, JSON.stringify(cr.json)).toBe(200);
    expect(cr.json).toMatchObject({ sport: 'cricket', format: '8-a-side', playersTotal: 16 });
  });
});

// The time rules, made true by moving a request's day in the database (needs DATABASE_URL).
const dt = API && process.env.DATABASE_URL ? describe : describe.skip;
dt('open challenges over time', () => {
  let db: pg.Client;
  let host: Awaited<ReturnType<typeof newUser>>;
  let team2: Awaited<ReturnType<typeof newUser>>;
  beforeAll(async () => {
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [host, team2] = await Promise.all([newUser('Timely Tanvir'), newUser('Late Liton')]);
  });
  afterAll(async () => db?.end());

  /** Moves a request so its last kick-off is `mins` from now; returns its (Dhaka) day. */
  async function kickoffIn(id: string, mins: number) {
    const at = new Date(Date.now() + 6 * 3600_000 + mins * 60_000); // Dhaka wall clock at kick-off
    const day = at.toISOString().slice(0, 10);
    const m = at.getUTCHours() * 60 + at.getUTCMinutes();
    await db.query(
      'update open_challenges set day = $2, from_min = greatest(0, $3 - 60), to_min = $3 + 60, last_start_min = $3 where id = $1',
      [id, day, m],
    );
    return day;
  }

  it('drops off the public list 30 minutes before the last kick-off, and stops taking challenges', async () => {
    const r = await call(
      'POST',
      '/v1/challenges',
      { venueId: 'v_dhanmondi_box', day: dayIn(5), from: 1080, to: 1260, level: 'casual', teamName: 'Timely FC', sharePhone: true },
      host.token,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const id = r.json.id;
    expect(await feedIds(team2.token, await kickoffIn(id, 45))).toContain(id);
    expect(await feedIds(team2.token, await kickoffIn(id, 20))).not.toContain(id);
    expect((await call('GET', `/v1/challenges/${id}`, undefined, team2.token)).json.open).toBe(false);
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Late FC' }, team2.token)).status).toBe(403);
    // Still on the host's own list.
    expect(((await call('GET', '/v1/challenges/mine', undefined, host.token)).json as Json[]).map((x) => x.id)).toContain(id);
  });

  it('expires at the last kick-off if never booked; the host (and an accepted team) are told', async () => {
    const r = await call(
      'POST',
      '/v1/challenges',
      { venueId: 'v_gulshan_goal', day: dayIn(6), from: 1080, to: 1260, level: 'casual', teamName: 'Timely FC', sharePhone: true },
      host.token,
    );
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const id = r.json.id;
    await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Late FC' }, team2.token);
    await call('POST', `/v1/challenges/${id}/answers/${team2.id}/accept`, undefined, host.token);
    await kickoffIn(id, -5);
    expect((await call('GET', `/v1/challenges/${id}`, undefined, host.token)).json.status).toBe('expired'); // before the job runs
    const job = await fetch(`${API}/internal/reconcile`, { method: 'POST', headers: { 'x-cron-secret': process.env.CRON_SECRET ?? '' } });
    expect(job.status).toBe(200);
    expect((await db.query('select status from open_challenges where id = $1', [id])).rows[0].status).toBe('expired');
    expect((await notes(host.token)).some((x) => x.data?.type === 'challenge_expired' && x.data?.challengeId === id)).toBe(true);
    expect((await notes(team2.token)).some((x) => x.data?.type === 'challenge_expired' && x.data?.challengeId === id)).toBe(true);
    // Nothing more can happen to it.
    expect((await call('POST', `/v1/challenges/${id}/answer`, { ...team, teamName: 'Later FC' }, host.token)).status).toBe(403);
    expect((await call('DELETE', `/v1/challenges/${id}`, undefined, host.token)).json.status).toBe('expired');
  });
});
