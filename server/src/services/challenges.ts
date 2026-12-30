import type { PoolClient } from 'pg';

import { config } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { publicUrl, storageEnabled } from '../lib/storage';
import { addDays, dhakaToday, instant, isDayKey, sessionsFor } from '../lib/time';

import { squadSize, squadTicket, teamShare, type Level } from './matches';
import { getVenueRow, getVenueRowExact, photoUrl, slotRules, venueSports, type VenueRow } from './venues';

/**
 * Find an opponent without a booking ("open challenges").
 *
 * A host names a turf, a day and a time range and asks for an opponent team before booking.
 * Teams challenge with their name and size; the host accepts one (the others are declined); the
 * host then books a session inside the range at that turf and links it. Linking turns the request
 * into a normal opponent game (player_requests, type 'opponent') with the accepted team already
 * confirmed, so from there everything works like any other game. Nothing is paid in the app: the
 * other team pays its share to the host at the turf (half), or nothing when the host pays.
 *
 * The range is when the team is free to play: it isn't tied to the turf's sessions, and the match size is
 * the host's choice. The "last kick-off" is an hour before the range ends (the latest a game can start).
 * Time rules:
 *  - opening needs that kick-off at least an hour away;
 *  - the public list, new challenges and accepting stop 30 minutes before it;
 *  - at the last kick-off a request that was never booked expires.
 */

export type ChallengeStatus = 'open' | 'matched' | 'booked' | 'cancelled' | 'expired';
export type AnswerStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn';
export type MyChallengeStatus = 'owner' | 'none' | AnswerStatus;

const OPEN_AHEAD_MIN = 60;
const CLOSE_BEFORE_MIN = 30;
const MAX_LIVE = 3;
export const PAGE_SIZE = 10;
/** 50 = the other team pays half the turf; 0 = the host pays it all. */
export const CHALLENGE_PERCENTS = [50, 0] as const;

const avatar = (key: string | null) => (key && storageEnabled() ? publicUrl(key) : null);
/** As far ahead as turfs can be booked. */
const lastDay = () => addDays(dhakaToday(), config.BOOKING_HORIZON_DAYS);
const kickoffOf = (r: { day: string; last_start_min: number }) => instant(r.day, r.last_start_min).getTime();

export const CHALLENGE_SPORTS = ['football', 'cricket', 'badminton'] as const;
export type Sport = (typeof CHALLENGE_SPORTS)[number];
/** Match sizes a host can ask for, per sport (badminton: 1-a-side = singles, 2-a-side = doubles). */
export const SPORT_FORMATS: Record<Sport, string[]> = {
  football: ['5-a-side', '6-a-side', '7-a-side', '8-a-side', '9-a-side', '10-a-side', '11-a-side'],
  cricket: ['6-a-side', '7-a-side', '8-a-side', '11-a-side'],
  badminton: ['1-a-side', '2-a-side'],
};
/** Football sizes (kept for older callers). */
export const CHALLENGE_FORMATS = SPORT_FORMATS.football;
const SIZE_HELP: Record<Sport, string> = {
  football: 'Choose a match size from 5-a-side to 11-a-side.',
  cricket: 'Choose a cricket match size: 6, 7, 8 or 11-a-side.',
  badminton: 'Choose singles or doubles.',
};
/** A game needs at least an hour: the range is at least that long, and the last kick-off is an hour before it ends. */
const MIN_RANGE = 60;
export const lastStartOf = (from: number, to: number) => Math.max(from, to - MIN_RANGE);

/** The turf's sessions on `day` that start inside [from, to): the ones the host can book for the game. */
export function sessionsInRange(v: VenueRow, day: string, from: number, to: number) {
  return sessionsFor(slotRules(v), day)
    .filter((s) => s.start >= from && s.start < to)
    .map((s) => ({ start: s.start, end: s.end }));
}

type Row = {
  id: string;
  user_id: string;
  venue_id: string;
  day: string;
  from_min: number;
  to_min: number;
  last_start_min: number;
  sport: Sport;
  format: string;
  level: Level;
  team_name: string;
  opponent_percent: number;
  status: ChallengeStatus;
  match_id: string | null;
  created_at: Date;
  host_name: string;
  host_avatar: string | null;
  host_phone: string | null;
  pending: number;
  my_status: AnswerStatus | null;
  opp_user: string | null;
  opp_team: string | null;
  opp_size: number | null;
  opp_name: string | null;
  opp_phone: string | null;
};

/** $1 = viewer id. */
const SELECT = `
  select c.id, c.user_id, c.venue_id, c.day::text, c.from_min, c.to_min, c.last_start_min, c.sport, c.format, c.level, c.team_name,
         c.opponent_percent, c.status, c.match_id, c.created_at,
         h.name host_name, h.avatar_key host_avatar,
         case when c.phone_consent_at is not null then coalesce(c.contact_phone, h.phone) end host_phone,
         (select count(*) from open_challenge_answers a where a.challenge_id = c.id and a.status = 'pending')::int pending,
         me.status my_status,
         acc.user_id opp_user, acc.team_name opp_team, acc.team_size opp_size, ou.name opp_name,
         case when acc.phone_consent_at is not null then coalesce(acc.contact_phone, ou.phone) end opp_phone
    from open_challenges c
    join users h on h.id = c.user_id
    left join open_challenge_answers me on me.challenge_id = c.id and me.user_id = $1
    left join open_challenge_answers acc on acc.challenge_id = c.id and acc.status = 'accepted'
    left join users ou on ou.id = acc.user_id`;

/** A request that was never booked is over once its last kick-off has passed (the job marks it too). */
const liveStatus = (r: Pick<Row, 'status' | 'day' | 'last_start_min'>): ChallengeStatus =>
  (r.status === 'open' || r.status === 'matched') && kickoffOf(r) <= Date.now() ? 'expired' : r.status;

async function shape(r: Row, viewerId: string | null) {
  const v = await getVenueRow(r.venue_id).catch(() => null);
  const owner = !!viewerId && r.user_id === viewerId;
  // Guests (not signed in) see the request, never who posted it: no name or photo.
  const guest = !viewerId;
  const status = liveStatus(r);
  const my: MyChallengeStatus = owner ? 'owner' : (r.my_status ?? 'none');
  // The two captains see each other once the host has accepted (each agreed to share a number).
  const together = (owner || my === 'accepted') && !!r.opp_user && (status === 'matched' || status === 'booked');
  const playersTotal = squadSize(r.format);
  const closesAt = kickoffOf(r) - CLOSE_BEFORE_MIN * 60_000;
  return {
    id: r.id,
    kind: 'challenge' as const,
    status,
    venue: {
      id: r.venue_id,
      name: v?.name ?? 'Turf',
      area: v?.area ?? '',
      city: v?.city ?? '',
      photo: v?.photos?.[0] ? photoUrl(v.photos[0]) : null,
      latitude: v?.lat ?? null,
      longitude: v?.lng ?? null,
    },
    day: r.day,
    /** The range the host's team can play in (minutes after the day's midnight; past 1440 = after midnight). */
    from: r.from_min,
    to: r.to_min,
    /** The latest kick-off in the range (an hour before it ends). */
    lastStart: r.last_start_min,
    /** The turf's sessions that start in the range (live availability: GET /v1/venues/:id/slots). */
    sessions: v ? sessionsInRange(v, r.day, r.from_min, r.to_min) : [],
    /** football | cricket | badminton (one of the turf's sports). */
    sport: r.sport,
    format: r.format,
    level: r.level,
    teamName: r.team_name,
    /** The other team's share of the turf once booked: 50 = half, 0 = the host pays. */
    opponentPercent: r.opponent_percent,
    playersTotal,
    /** The most players a challenging team can bring. */
    teamSizeMax: Math.floor(playersTotal / 2),
    host: guest
      ? { name: 'Host', avatar: null }
      : { name: r.host_name, avatar: avatar(r.host_avatar), ...(together && r.host_phone ? { phone: r.host_phone } : {}) },
    /** New challenges and answers close at this time (ms). */
    closesAt,
    open: status === 'open' && Date.now() < closesAt,
    my,
    /** Challenges waiting for the host's answer (count; the host gets the list from /answers). */
    pendingCount: owner ? r.pending : undefined,
    /** The accepted team (host and that captain only). */
    opponent:
      together && r.opp_team
        ? {
            teamName: r.opp_team,
            size: r.opp_size,
            captain: r.opp_name ?? 'Captain',
            ...(owner && r.opp_phone ? { phone: r.opp_phone } : {}),
          }
        : null,
    /** Once booked: the opponent game (GET /v1/matches/:id), for the host and the accepted team. */
    matchId: owner || my === 'accepted' ? r.match_id : null,
    createdAt: new Date(r.created_at).getTime(),
  };
}
export type ChallengeOut = Awaited<ReturnType<typeof shape>>;

async function notify(
  c: { query: (s: string, p: unknown[]) => Promise<unknown> },
  userId: string,
  title: string,
  body: string,
  data: Record<string, unknown>,
) {
  // No matchId: apps that don't know these yet open the notifications list when tapped.
  await c.query("insert into notifications (user_id, kind, title, body, data) values ($1, 'match', $2, $3, $4)", [
    userId,
    title,
    body,
    JSON.stringify(data),
  ]);
}
const db = { query: (s: string, p: unknown[]) => q(s, p) };

const clock = (m: number) => {
  const mm = ((m % 1440) + 1440) % 1440;
  const h = Math.floor(mm / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(mm % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const whenLabel = (r: { day: string; from_min: number; to_min: number }) => {
  const d = instant(r.day, 0).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', weekday: 'short', day: 'numeric', month: 'short' });
  return `${d}, ${clock(r.from_min)} – ${clock(r.to_min)}`;
};
const venueName = async (id: string) => (await getVenueRow(id).catch(() => null))?.name ?? 'the turf';

async function load(id: string, viewerId: string | null) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Request not found.');
  const r = await one<Row>(`${SELECT} where c.id = $2`, [viewerId, id]);
  if (!r) throw new ApiError('not_found', 'Request not found.');
  return r;
}

/** One request. `viewerId` null: a guest (public view, no names). */
export async function get(viewerId: string | null, id: string) {
  const r = await load(id, viewerId);
  // A cancelled request stays visible to the host and the teams that challenged it, nobody else.
  if (r.status === 'cancelled' && r.user_id !== viewerId && !r.my_status)
    throw new ApiError('not_found', 'This request is no longer available.');
  return shape(r, viewerId);
}

// ── Open ───────────────────────────────────────────────────────────────────

export async function open(
  userId: string,
  input: {
    venueId: string;
    day: string;
    from: number;
    to: number;
    sport?: Sport;
    format?: string;
    level: Level;
    teamName: string;
    opponentPercent: number;
    contactPhone?: string;
  },
) {
  const v = await getVenueRowExact(input.venueId);
  if (v.booking_paused) throw new ApiError('forbidden', 'This turf is not taking bookings right now, so it can’t take a request.');
  const sport: Sport = input.sport ?? 'football';
  if (!CHALLENGE_SPORTS.includes(sport)) throw new ApiError('invalid', 'Choose football, cricket or badminton.', 'sport');
  if (!venueSports(v).includes(sport)) throw new ApiError('invalid', `This turf doesn’t take ${sport} bookings. Pick one of its sports.`, 'sport');
  const format = input.format ?? SPORT_FORMATS[sport][0]!;
  if (!SPORT_FORMATS[sport].includes(format)) throw new ApiError('invalid', SIZE_HELP[sport], 'format');
  if (!isDayKey(input.day) || input.day < dhakaToday() || input.day > lastDay())
    throw new ApiError('invalid', `Pick a day from today to ${config.BOOKING_HORIZON_DAYS} days ahead.`, 'day');
  if (!(input.to > input.from)) throw new ApiError('invalid', 'The end of the time range must be after the start.', 'to');
  if (input.to - input.from < MIN_RANGE) throw new ApiError('invalid', 'Give a time range of at least an hour.', 'to');
  if (input.from >= 1440) throw new ApiError('invalid', 'Start the time range on the day you picked.', 'from');
  if (!(CHALLENGE_PERCENTS as readonly number[]).includes(input.opponentPercent))
    throw new ApiError('invalid', 'Choose who pays for the turf.', 'opponentPercent');
  const teamName = input.teamName.trim();
  if (teamName.length < 2 || teamName.length > 40) throw new ApiError('invalid', 'Give your team a name.', 'teamName');
  const last = lastStartOf(input.from, input.to);
  if (instant(input.day, last).getTime() - Date.now() < OPEN_AHEAD_MIN * 60_000)
    throw new ApiError('forbidden', 'That time is too soon. The range must end at least two hours from now.', 'to');

  const live = await one<{ n: number }>(
    `select count(*)::int n from open_challenges
      where user_id = $1 and status in ('open', 'matched')
        and (day::timestamp + make_interval(mins => last_start_min)) at time zone 'Asia/Dhaka' > now()`,
    [userId],
  );
  if ((live?.n ?? 0) >= MAX_LIVE)
    throw new ApiError('forbidden', `You can have ${MAX_LIVE} open requests at a time. Cancel one to open another.`);

  let id: string;
  try {
    const row = await one<{ id: string }>(
      `insert into open_challenges (user_id, venue_id, day, from_min, to_min, last_start_min, format, level, team_name, opponent_percent, contact_phone, phone_consent_at, sport)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), $12) returning id`,
      [
        userId,
        v.id,
        input.day,
        input.from,
        input.to,
        last,
        format,
        input.level,
        teamName,
        input.opponentPercent,
        input.contactPhone ? `+880${input.contactPhone}` : null,
        sport,
      ],
    );
    id = row!.id;
  } catch (e) {
    if ((e as { code?: string }).code === '23505') {
      // An old request on that day that has already expired doesn't count: close it and try once more.
      const old = await q<{ id: string }>(
        `update open_challenges set status = 'expired', updated_at = now()
          where user_id = $1 and venue_id = $2 and day = $3 and status in ('open', 'matched')
            and (day::timestamp + make_interval(mins => last_start_min)) at time zone 'Asia/Dhaka' <= now() returning id`,
        [userId, v.id, input.day],
      );
      if (!old.length) throw new ApiError('conflict', 'You already have a request at this turf on that day.');
      return open(userId, input);
    }
    throw e;
  }
  return get(userId, id);
}

// ── Lists ──────────────────────────────────────────────────────────────────

/** Open requests anyone can challenge, soonest first. Gone 30 minutes before the last kick-off. */
export async function feed(
  viewerId: string | null,
  p: { lat?: number; lng?: number; nearby?: boolean; day?: string; cursor?: number; limit?: number },
) {
  const limit = Math.min(p.limit ?? PAGE_SIZE, 20);
  const offset = p.cursor ?? 0;
  const near = p.nearby && p.lat !== undefined && p.lng !== undefined;
  const rows = await q<Row>(
    `${SELECT}
       join venues v on v.id = c.venue_id and v.status = 'published'
      where c.status = 'open'
        and (c.day::timestamp + make_interval(mins => c.last_start_min)) at time zone 'Asia/Dhaka' > now() + make_interval(mins => ${CLOSE_BEFORE_MIN})
        and ($2::date is null or c.day = $2)
        and (not $3::boolean or 6371 * acos(least(1, cos(radians($4)) * cos(radians(v.lat)) * cos(radians(v.lng) - radians($5)) + sin(radians($4)) * sin(radians(v.lat)))) <= 10)
      order by c.day, c.from_min, c.id
      offset $6 limit $7`,
    [viewerId, p.day ?? null, !!near, p.lat ?? 0, p.lng ?? 0, offset, limit + 1],
  );
  const page = rows.slice(0, limit);
  return { items: await Promise.all(page.map((r) => shape(r, viewerId))), nextCursor: rows.length > limit ? offset + limit : null };
}

/** Your own requests, every status, newest day first (past ones too: they stay on your profile). */
export async function mine(userId: string) {
  const rows = await q<Row>(`${SELECT} where c.user_id = $1 order by c.day desc, c.from_min desc limit 50`, [userId]);
  return Promise.all(rows.map((r) => shape(r, userId)));
}

/** Requests you challenged, newest day first. */
export async function answered(userId: string) {
  const rows = await q<Row>(`${SELECT} where me.user_id is not null order by c.day desc, c.from_min desc limit 50`, [userId]);
  return Promise.all(rows.map((r) => shape(r, userId)));
}

/** The host's list of teams that challenged (pending first), with numbers only for the accepted one. */
export async function answers(userId: string, id: string) {
  const r = await load(id, userId);
  if (r.user_id !== userId) throw new ApiError('not_found', 'Request not found.');
  const rows = await q<{
    user_id: string;
    name: string;
    avatar_key: string | null;
    team_name: string;
    team_size: number;
    level: Level;
    status: AnswerStatus;
    created_at: Date;
    phone: string | null;
  }>(
    `select a.user_id, u.name, u.avatar_key, a.team_name, a.team_size, a.level, a.status, a.created_at,
            case when a.status = 'accepted' and a.phone_consent_at is not null then coalesce(a.contact_phone, u.phone) end phone
       from open_challenge_answers a join users u on u.id = a.user_id
      where a.challenge_id = $1 and a.status in ('pending', 'accepted')
      order by (a.status = 'accepted') desc, a.created_at`,
    [id],
  );
  return {
    ...(await shape(r, userId)),
    answers: rows.map((a) => ({
      userId: a.user_id,
      captain: a.name,
      avatar: avatar(a.avatar_key),
      teamName: a.team_name,
      teamSize: a.team_size,
      level: a.level,
      status: a.status,
      at: new Date(a.created_at).getTime(),
      ...(a.phone ? { phone: a.phone } : {}),
    })),
  };
}

// ── Teams ──────────────────────────────────────────────────────────────────

type Locked = {
  user_id: string;
  venue_id: string;
  day: string;
  from_min: number;
  to_min: number;
  last_start_min: number;
  format: string;
  status: ChallengeStatus;
  team_name: string;
};
async function lock(c: PoolClient, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Request not found.');
  const r = (
    await c.query<Locked>(
      'select user_id, venue_id, day::text, from_min, to_min, last_start_min, format, status, team_name from open_challenges where id = $1 for update',
      [id],
    )
  ).rows[0];
  if (!r) throw new ApiError('not_found', 'Request not found.');
  return r;
}
const closed = (r: Locked) => kickoffOf(r) - Date.now() < CLOSE_BEFORE_MIN * 60_000;

/** Challenge an open request with your team. Asking again while waiting changes nothing. */
export async function challenge(
  userId: string,
  id: string,
  input: { teamName: string; teamSize: number; level: Level; contactPhone?: string },
) {
  await tx(async (c) => {
    const r = await lock(c, id);
    if (r.user_id === userId) throw new ApiError('forbidden', 'This is your own request.');
    if (r.status === 'cancelled') throw new ApiError('not_found', 'This request is no longer available.');
    if (r.status === 'matched' || r.status === 'booked') throw new ApiError('forbidden', 'This request already has an opponent.');
    if (r.status !== 'open' || closed(r)) throw new ApiError('forbidden', 'Challenges have closed for this request.');
    const teamName = input.teamName.trim();
    if (teamName.length < 2 || teamName.length > 40) throw new ApiError('invalid', 'Give your team a name.', 'teamName');
    const side = Math.floor(squadSize(r.format) / 2);
    if (input.teamSize < 1 || input.teamSize > side) throw new ApiError('invalid', `Your team can have up to ${side} players.`, 'teamSize');
    const m = (
      await c.query<{ status: AnswerStatus }>(
        'select status from open_challenge_answers where challenge_id = $1 and user_id = $2 for update',
        [id, userId],
      )
    ).rows[0];
    if (m?.status === 'pending' || m?.status === 'accepted') return;
    if (m?.status === 'declined') throw new ApiError('forbidden', 'The host already answered your challenge.');
    await c.query(
      `insert into open_challenge_answers (challenge_id, user_id, team_name, team_size, level, contact_phone, phone_consent_at, status, created_at, decided_at)
       values ($1, $2, $3, $4, $5, $6, now(), 'pending', now(), null)
       on conflict (challenge_id, user_id) do update set team_name = $3, team_size = $4, level = $5, contact_phone = $6, phone_consent_at = now(),
         status = 'pending', created_at = now(), decided_at = null`,
      [id, userId, teamName, input.teamSize, input.level, input.contactPhone ? `+880${input.contactPhone}` : null],
    );
    const who = (await c.query<{ name: string }>('select name from users where id = $1', [userId])).rows[0]?.name ?? 'A captain';
    await notify(
      c,
      r.user_id,
      'New challenge',
      `${teamName} (captain ${who}) wants to play ${r.team_name} at ${await venueName(r.venue_id)}, ${whenLabel(r)}.`,
      {
        type: 'challenge_answer',
        challengeId: id,
      },
    );
  });
  return get(userId, id);
}

/**
 * Take your challenge back. Waiting: it just goes. Accepted but not booked yet: the request opens
 * again for other teams (if there's still time) and the host is told. Booked: it's a game now, so
 * the team leaves it from the game (DELETE /v1/matches/:id/join).
 */
export async function withdraw(userId: string, id: string) {
  await tx(async (c) => {
    const r = await lock(c, id);
    const m = (
      await c.query<{ status: AnswerStatus; team_name: string }>(
        'select status, team_name from open_challenge_answers where challenge_id = $1 and user_id = $2 for update',
        [id, userId],
      )
    ).rows[0];
    if (!m || m.status === 'withdrawn' || m.status === 'declined') return;
    if (m.status === 'pending') {
      await c.query("update open_challenge_answers set status = 'withdrawn', decided_at = now() where challenge_id = $1 and user_id = $2", [
        id,
        userId,
      ]);
      return;
    }
    if (r.status === 'booked') throw new ApiError('forbidden', 'This game is booked. Leave it from the game page.');
    await c.query("update open_challenge_answers set status = 'withdrawn', decided_at = now() where challenge_id = $1 and user_id = $2", [
      id,
      userId,
    ]);
    if (r.status !== 'matched') return;
    const reopen = !closed(r);
    await c.query(`update open_challenges set status = $2, updated_at = now() where id = $1`, [id, reopen ? 'open' : 'expired']);
    await notify(
      c,
      r.user_id,
      'Your opponent pulled out',
      reopen
        ? `${m.team_name} can’t play any more. Your request at ${await venueName(r.venue_id)} is open again for other teams.`
        : `${m.team_name} can’t play any more, and it’s too late to find another team for ${whenLabel(r)}.`,
      { type: 'challenge_left', challengeId: id },
    );
  });
  return get(userId, id);
}

// ── Host ───────────────────────────────────────────────────────────────────

/** Accept one team (every other waiting team is told no) or decline one. */
export async function decide(userId: string, id: string, memberId: string, accept: boolean) {
  await tx(async (c) => {
    const r = await lock(c, id);
    if (r.user_id !== userId) throw new ApiError('not_found', 'Request not found.');
    const m = (
      await c.query<{ status: AnswerStatus; team_name: string }>(
        'select status, team_name from open_challenge_answers where challenge_id = $1 and user_id = $2 for update',
        [id, memberId],
      )
    ).rows[0];
    if (!m || m.status !== 'pending') throw new ApiError('conflict', 'This challenge was already answered or taken back.');
    const venue = await venueName(r.venue_id);
    if (!accept) {
      await c.query("update open_challenge_answers set status = 'declined', decided_at = now() where challenge_id = $1 and user_id = $2", [
        id,
        memberId,
      ]);
      await notify(
        c,
        memberId,
        'Not this time',
        `${r.team_name} picked another team for ${venue}. Plenty more teams are looking for opponents.`,
        { type: 'challenge_declined', challengeId: id },
      );
      return;
    }
    if (r.status === 'cancelled' || r.status === 'expired' || liveStatus(r) === 'expired')
      throw new ApiError('forbidden', 'This request is closed.');
    if (r.status !== 'open') throw new ApiError('conflict', 'You already accepted a team.');
    if (closed(r)) throw new ApiError('forbidden', 'It is too close to the last kick-off to accept a team.');
    await c.query("update open_challenge_answers set status = 'accepted', decided_at = now() where challenge_id = $1 and user_id = $2", [
      id,
      memberId,
    ]);
    await c.query("update open_challenges set status = 'matched', updated_at = now() where id = $1", [id]);
    await notify(
      c,
      memberId,
      'Challenge accepted',
      `${r.team_name} will play you at ${venue}, ${whenLabel(r)}. They book the time next; we’ll tell you when it’s set.`,
      {
        type: 'challenge_accepted',
        challengeId: id,
      },
    );
    const others = await c.query<{ user_id: string }>(
      "update open_challenge_answers set status = 'declined', decided_at = now() where challenge_id = $1 and status = 'pending' returning user_id",
      [id],
    );
    for (const o of others.rows)
      await notify(
        c,
        o.user_id,
        'Not this time',
        `${r.team_name} picked another team for ${venue}. Plenty more teams are looking for opponents.`,
        { type: 'challenge_declined', challengeId: id },
      );
  });
  return answers(userId, id);
}

/** Cancel a request that isn't booked yet. Teams that challenged are told. */
export async function cancel(userId: string, id: string) {
  await tx(async (c) => {
    const r = await lock(c, id);
    if (r.user_id !== userId) throw new ApiError('not_found', 'Request not found.');
    if (r.status === 'cancelled' || r.status === 'expired') return;
    if (r.status === 'booked') throw new ApiError('forbidden', 'This request is a booked game now. Manage it from the game page.');
    await c.query("update open_challenges set status = 'cancelled', updated_at = now() where id = $1", [id]);
    const told = await c.query<{ user_id: string }>(
      "update open_challenge_answers set status = 'declined', decided_at = now() where challenge_id = $1 and status in ('pending', 'accepted') returning user_id",
      [id],
    );
    const venue = await venueName(r.venue_id);
    for (const t of told.rows)
      await notify(c, t.user_id, 'Request cancelled', `${r.team_name} cancelled their request at ${venue}, ${whenLabel(r)}.`, {
        type: 'challenge_cancelled',
        challengeId: id,
      });
  });
  return get(userId, id);
}

/**
 * Link the booking the host made for the game: the request becomes an opponent game with the accepted
 * team already confirmed. The booking must be the host's, at this turf, on this day, one game time that
 * starts inside the range, not started, and not already used for another game.
 */
export async function link(userId: string, id: string, bookingId: string) {
  const t = await squadTicket(userId, bookingId);
  if (!t) throw new ApiError('not_found', 'Booking not found.');
  let matchId = '';
  await tx(async (c) => {
    const r = await lock(c, id);
    if (r.user_id !== userId) throw new ApiError('not_found', 'Request not found.');
    if (r.status === 'booked') throw new ApiError('conflict', 'This request is already booked.');
    if (r.status !== 'matched' || liveStatus(r) !== 'matched') throw new ApiError('forbidden', 'Accept a team before you link a booking.');
    if (t.venue_id !== r.venue_id || t.day !== r.day) throw new ApiError('invalid', 'That booking is at another turf or on another day.');
    if (t.blocks > 1) throw new ApiError('invalid', 'That booking has more than one game time. Use a booking with one.');
    if (t.start_min < r.from_min || t.start_min >= r.to_min)
      throw new ApiError('invalid', 'That booking doesn’t start inside the time you asked for.');
    if (instant(t.day, t.start_min).getTime() <= Date.now()) throw new ApiError('forbidden', 'That game has already started.');
    const used = await c.query("select 1 from player_requests where booking_id = any($1::uuid[]) and status <> 'cancelled'", [t.ids]);
    if (used.rowCount) throw new ApiError('conflict', 'That booking is already used for another game.');
    const opp = (
      await c.query<{ user_id: string; team_name: string; team_size: number; level: Level; contact_phone: string | null }>(
        "select user_id, team_name, team_size, level, contact_phone from open_challenge_answers where challenge_id = $1 and status = 'accepted' for update",
        [id],
      )
    ).rows[0];
    if (!opp) throw new ApiError('forbidden', 'Accept a team before you link a booking.');
    const ch = (
      await c.query<{ level: Level; opponent_percent: number; contact_phone: string | null; sport: Sport }>(
        'select level, opponent_percent, contact_phone, sport from open_challenges where id = $1',
        [id],
      )
    ).rows[0]!;
    const share = ch.opponent_percent > 0 ? teamShare(t.total, ch.opponent_percent) : 0;
    const created = (
      await c.query<{ id: string }>(
        `insert into player_requests (booking_id, user_id, spots_total, spots_filled, share, status, title, level, format, players_total, phone_consent_at, contact_phone,
                                      type, team_name, opponent_percent, sport)
         values ($1, $2, 1, 1, $3, 'full', $4, $5, $6, $7, now(), $8, 'opponent', $9, $10, $11) returning id`,
        [
          t.id,
          userId,
          share,
          `${r.team_name} vs ${opp.team_name}`.slice(0, 60),
          ch.level,
          r.format,
          squadSize(r.format),
          ch.contact_phone,
          r.team_name,
          ch.opponent_percent,
          ch.sport,
        ],
      )
    ).rows[0]!;
    matchId = created.id;
    await c.query(
      `insert into player_request_members (request_id, user_id, status, position, level, spots, created_at, decided_at, paid_at, phone_consent_at, contact_phone, team_name, team_size)
       values ($1, $2, 'paid', 'any', $3, 1, now(), now(), now(), now(), $4, $5, $6)`,
      [matchId, opp.user_id, opp.level, opp.contact_phone, opp.team_name, opp.team_size],
    );
    await c.query("update open_challenges set status = 'booked', match_id = $2, updated_at = now() where id = $1", [id, matchId]);
    const venue = await venueName(r.venue_id);
    const when = instant(t.day, t.start_min).toLocaleString('en-GB', {
      timeZone: 'Asia/Dhaka',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    await notify(
      c,
      opp.user_id,
      'Game on!',
      share > 0
        ? `${r.team_name} booked ${venue}, ${when}. Your team pays ৳${Math.round(share / 100).toLocaleString('en-IN')} to the host at the turf.`
        : `${r.team_name} booked ${venue}, ${when}. The host pays for the turf.`,
      { type: 'match_accepted', matchId },
    );
  });
  return { challenge: await get(userId, id), matchId };
}

// ── Jobs ───────────────────────────────────────────────────────────────────

/** Requests never booked by their last kick-off expire; the host and any accepted team are told. */
export async function expireChallenges() {
  const gone = await q<{
    id: string;
    user_id: string;
    venue_id: string;
    day: string;
    from_min: number;
    to_min: number;
    was: ChallengeStatus;
    team_name: string;
  }>(
    `with x as (
       select id, status was from open_challenges
        where status in ('open', 'matched') and (day::timestamp + make_interval(mins => last_start_min)) at time zone 'Asia/Dhaka' <= now()
        for update skip locked)
     update open_challenges c set status = 'expired', updated_at = now() from x where c.id = x.id
     returning c.id, c.user_id, c.venue_id, c.day::text, c.from_min, c.to_min, x.was, c.team_name`,
  );
  for (const g of gone) {
    const venue = await venueName(g.venue_id);
    const opp = await q<{ user_id: string }>(
      "update open_challenge_answers set status = case when status = 'accepted' then 'accepted' else 'declined' end, decided_at = coalesce(decided_at, now()) where challenge_id = $1 and status in ('pending', 'accepted') returning user_id",
      [g.id],
    );
    await notify(
      db,
      g.user_id,
      'Request expired',
      g.was === 'matched'
        ? `No booking was made for ${venue}, ${whenLabel(g)}, so the game is off.`
        : `No team was found for ${venue}, ${whenLabel(g)}.`,
      { type: 'challenge_expired', challengeId: g.id },
    );
    if (g.was === 'matched')
      for (const o of opp)
        await notify(db, o.user_id, 'Game off', `${g.team_name} didn’t book ${venue} for ${whenLabel(g)}, so the game is off.`, {
          type: 'challenge_expired',
          challengeId: g.id,
        });
  }
  return gone.length;
}
