import { z } from 'zod';

import { config } from '../config';
import { q } from '../db';
import { ApiError } from '../errors';
import { addDays, dayOfWeek, dhakaToday, generateSessions, instant, isDayKey } from '../lib/time';

import { byPopularity } from './suggest';
import { allVenueRows, haversineKm, photoUrl, searchMatch, type VenueRow } from './venues';

/**
 * Swimming pools as players see them: a list of their own (nearest first, with filters), one pool,
 * and its times with the places left. Read only. Published turfs with the pool switched on. No
 * names or other booking details. Money in poisha, like every player route. Places are counted live.
 */

export type Row = {
  venue_id: string;
  price: string;
  turf_price: string | null;
  turf_limit: number | null;
  capacity: number;
  open_min: number;
  close_min: number;
  session_min: number;
  break_min: number;
  weekdays: number[];
  photos: string[];
  rules: string[];
};
export const COLS = 'venue_id, price, turf_price, turf_limit, capacity, open_min, close_min, session_min, break_min, weekdays, photos, rules';
const hhmm = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export const poolListQuery = z.object({
  /** Leave both out when the player hasn't chosen a place: popular turfs first, no distances. */
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  /** Km. Left out = every pool, nearest first. */
  radius: z.coerce.number().int().min(1).max(100).optional(),
  day: z.string().refine(isDayKey, 'Invalid date.').optional(),
  q: z.string().trim().max(60).optional(),
  /** Poisha per person, the pool alone. */
  maxPrice: z.coerce.number().int().min(1).optional(),
  /** true = only pools with places left on `day`. */
  available: z.enum(['true', 'false']).default('false'),
  cursor: z.coerce.number().int().min(0).max(10_000).default(0),
  limit: z.coerce.number().int().min(1).max(30).default(10),
});

export type PoolSlot = { start: number; end: number; left: number; status: 'available' | 'full' | 'closed' | 'past' };

/** Each pool's sessions on a day with the places left (one query for bookings, one for closures). */
/** `except`: a player's own cart, which doesn't count against them. */
export async function slotsFor(list: { p: Row; v: VenueRow }[], day: string, except?: string): Promise<Map<string, PoolSlot[]>> {
  const ids = list.map((x) => x.p.venue_id);
  if (!ids.length) return new Map();
  const [booked, closed] = await Promise.all([
    q<{ venue_id: string; start_min: number; end_min: number; n: number }>(
      `select venue_id, start_min, end_min, sum(people)::int n from pool_bookings
        where venue_id = any($1::text[]) and day = $2::date and status in ('held','pending','confirmed')
          and not (status in ('held','pending') and hold_expires_at < now()) and ($3::uuid is null or order_id is distinct from $3::uuid) group by 1, 2, 3`,
      [ids, day, except ?? null],
    ),
    q<{ venue_id: string; start_min: number | null; end_min: number | null }>(
      'select venue_id, start_min, end_min from pool_closures where venue_id = any($1::text[]) and $2::date between from_day and to_day',
      [ids, day],
    ),
  ]);
  const now = Date.now();
  return new Map(
    list.map(({ p, v }) => {
      const open = p.weekdays.includes(dayOfWeek(day));
      const sessions = open ? generateSessions({ openMin: p.open_min, closeMin: p.close_min, lengthMin: p.session_min, breakMin: p.break_min }) : [];
      return [
        p.venue_id,
        sessions.map((s) => {
          const n = booked.filter((b) => b.venue_id === p.venue_id && b.start_min < s.end && s.start < b.end_min).reduce((t, b) => t + b.n, 0);
          const shut = !!v.booking_paused || closed.some((c) => c.venue_id === p.venue_id && (c.start_min == null || (c.start_min < s.end && s.start < c.end_min!)));
          const left = Math.max(0, p.capacity - n);
          const status = instant(day, s.start).getTime() <= now ? 'past' : shut ? 'closed' : left ? 'available' : 'full';
          return { start: s.start, end: s.end, left: status === 'available' ? left : 0, status } as PoolSlot;
        }),
      ];
    }),
  );
}

const card = (p: Row, v: VenueRow, distanceKm: number | null) => ({
  venueId: v.id,
  name: v.name,
  area: v.area,
  city: v.city,
  address: v.address,
  lat: v.lat,
  lng: v.lng,
  distanceKm,
  rating: Number(v.rating),
  reviewCount: v.review_count,
  /** The pool's own cover, or the turf's until it has one. */
  photo: p.photos[0] ? photoUrl(p.photos[0]) : v.photos?.[0] ? photoUrl(v.photos[0]) : null,
  price: Number(p.price),
  /** Per person with a turf booking the same day, for up to `turfLimit` people (null = everyone). */
  turfPrice: p.turf_price == null ? null : Number(p.turf_price),
  turfLimit: p.turf_limit,
  capacity: p.capacity,
  opens: hhmm(p.open_min),
  closes: hhmm(p.close_min),
  sessionMinutes: p.session_min,
  days: p.weekdays,
  bookingPaused: !!v.booking_paused,
});

export async function listPools(f: z.infer<typeof poolListQuery>) {
  const day = inHorizon(f.day ?? dhakaToday());
  const located = f.lat != null && f.lng != null;
  const [venues, pools] = await Promise.all([allVenueRows(), q<Row>(`select ${COLS} from pools where active`)]);
  const byId = new Map(venues.map((v) => [v.id, v]));
  let list = pools
    .flatMap((p) => {
      const v = byId.get(p.venue_id);
      if (!v || (f.maxPrice && Number(p.price) > f.maxPrice)) return [];
      const m = f.q ? searchMatch(v, f.q.toLowerCase()) : { hit: true, exact: false };
      return m.hit ? [{ p, v, exact: m.exact, d: located ? haversineKm(f.lat!, f.lng!, v.lat, v.lng) : null }] : [];
    })
    .filter((x) => x.d == null || !f.radius || x.d <= f.radius)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || (a.d ?? 0) - (b.d ?? 0) || byPopularity(a.v, b.v));
  // Filtering by free places needs everyone's times; otherwise only the page's.
  let slots = f.available === 'true' ? await slotsFor(list, day) : null;
  if (slots) list = list.filter((x) => slots!.get(x.v.id)!.some((s) => s.status === 'available'));
  const page = list.slice(f.cursor, f.cursor + f.limit);
  slots ??= await slotsFor(page, day);
  return {
    day,
    total: list.length,
    nextCursor: f.cursor + f.limit < list.length ? f.cursor + f.limit : null,
    items: page.map(({ p, v, d }) => {
      const free = slots!.get(v.id)!.filter((s) => s.status === 'available');
      return { ...card(p, v, d == null ? null : Math.round(d * 10) / 10), freeSessions: free.length, nextFree: free[0] ?? null };
    }),
  };
}

const inHorizon = (day: string) => {
  const today = dhakaToday();
  if (day < today || day > addDays(today, config.BOOKING_HORIZON_DAYS)) throw new ApiError('invalid', 'Pick a date within the booking window.');
  return day;
};
async function find(venueId: string) {
  const v = (await allVenueRows()).find((x) => x.id === venueId);
  const p = v && (await q<Row>(`select ${COLS} from pools where venue_id = $1 and active`, [venueId]))[0];
  if (!v || !p) throw new ApiError('not_found', 'This turf has no swimming pool.');
  return { p, v };
}

/** One pool's page. */
export async function publicPool(venueId: string) {
  const { p, v } = await find(venueId);
  return { ...card(p, v, null), photos: p.photos.map(photoUrl), rules: p.rules };
}
/** Its times on a day, with the places left. */
export async function publicPoolSlots(venueId: string, day: string) {
  const x = await find(venueId);
  return { venueId, day: inHorizon(day), capacity: x.p.capacity, price: Number(x.p.price), slots: (await slotsFor([x], day)).get(venueId)! };
}
