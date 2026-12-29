import { randomInt } from 'node:crypto';

import type { PoolClient } from 'pg';
import { z } from 'zod';

import { config } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { poolPrice, type PoolLine, type PoolPrices } from '../lib/pool-price';
import { addDays, dayOfWeek, dhakaToday, generateSessions, instant } from '../lib/time';

import { audit, bookingQuery, bookingWhere, cancelBooking, collectPayment, dayKey, getBooking, guestPhone, hhmm, IDEM_KEY, PAY_METHODS, repriceTicket, ticketsById, toMin, venueScope, walkinInput, walkinOn } from './owner-dash';
import { dropUnused } from './media';
import { photo } from './owner';
import { CHECK_IN_EARLY_MS } from './ticket-groups';
import { getOwnedVenueRow, photoUrl } from './venues';

/**
 * The swimming pool at a turf: its settings, its own times, and who's coming.
 *
 * Prices are fixed (no time-based prices), per person:
 *  - the pool alone: `price`;
 *  - with a turf booking the same day: `turf_price`, for up to `turf_limit` people per turf booking
 *    (null = everyone); anyone over that pays `price`;
 *  - a package: turf sessions and N swimmers for one price. The turf is booked in the same step and
 *    the whole price sits on the turf's ticket, so there is one payment and one balance.
 *
 * Many bookings share a time, up to `capacity` people, so there is no exclusion constraint: every
 * write that adds people takes the pool's advisory lock and counts first.
 *
 * Pool bookings live in pool_bookings, never in `bookings`: player routes don't see them. When a turf
 * booking is cancelled its pool goes too (trigger bookings_cancel_pool), whichever app did it.
 * Money in responses is taka; poisha in the database.
 */

const taka = (p: number | string | null | undefined) => Math.round(Number(p ?? 0)) / 100;
const LIVE = "('held','pending','confirmed')";
const live = (a: string) => `${a}.status in ${LIVE} and not (${a}.status in ('held','pending') and ${a}.hold_expires_at < now())`;
const plural = (n: number, w = 'person', many = 'people') => `${n} ${n === 1 ? w : many}`;
const tk = (poisha: number) => `৳${(poisha / 100).toLocaleString('en-US')}`;

type PoolRow = {
  venue_id: string;
  active: boolean;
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
type PackageRow = { id: string; name: string; price: string; people: number; turf_slots: number; active: boolean };

// ── Settings ─────────────────────────────────────────────────────────────────

const money = (what: string) => z.number({ message: `Enter ${what}.` }).int('Use whole taka.').min(1, `Enter ${what}.`).max(100_000, 'At most ৳100,000.');

export const poolInput = z
  .object({
    active: z.boolean().default(true),
    /** Taka per person, the pool alone. */
    price: money('the price per person'),
    /** Taka per person with a turf booking the same day. Null = no lower price. */
    turfPrice: z.number().int('Use whole taka.').min(0).max(100_000).nullable().default(null),
    /** How many people per turf booking get it. Null = everyone. */
    turfLimit: z.number().int().min(1).max(500).nullable().default(null),
    /** People in the pool at one time. */
    capacity: z.number({ message: 'Enter how many people fit.' }).int().min(1, 'Enter how many people fit.').max(500, 'At most 500 people.'),
    opens: hhmm,
    closes: hhmm,
    sessionMinutes: z.number().int().min(15, 'At least 15 minutes.').max(360, 'At most 6 hours.'),
    breakMinutes: z.number().int().min(0).max(240).default(0),
    /** Open weekdays, 0 = Sunday. */
    days: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one day.').default([0, 1, 2, 3, 4, 5, 6]),
    photos: z.array(photo).max(8, 'At most 8 photos.').default([]),
    rules: z.array(z.string().trim().min(1).max(160)).max(12, 'At most 12 rules.').default([]),
    /** The whole list: one with an id is updated, one without is added, one left out is removed. */
    packages: z
      .array(
        z.object({
          id: z.string().uuid().optional(),
          name: z.string().trim().min(2, 'Name the package.').max(40, 'Keep the name under 40 letters.'),
          price: money('the package price'),
          people: z.number().int().min(1, 'At least 1 person.').max(500),
          turfSlots: z.number().int().min(1).max(6).default(1),
          active: z.boolean().default(true),
        }),
      )
      .max(12, 'At most 12 packages.')
      .default([]),
  })
  .refine((x) => x.turfPrice == null || x.turfPrice <= x.price, {
    message: 'The price with a turf booking can’t be more than the normal price.',
    path: ['turfPrice'],
  })
  .refine((x) => x.packages.every((p) => p.people <= x.capacity), { message: 'A package can’t be for more people than fit in the pool.', path: ['packages'] });

const hours = (opens: string, closes: string) => {
  const open = toMin(opens);
  let close = toMin(closes);
  if (close <= open) close += 1440; // past midnight
  return { open, close };
};
const clockKey = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const packageOut = (p: PackageRow) => ({ id: p.id, name: p.name, price: taka(p.price), people: p.people, turfSlots: p.turf_slots, active: p.active });
const poolOut = (p: PoolRow, packages: PackageRow[]) => ({
  active: p.active,
  price: taka(p.price),
  turfPrice: p.turf_price == null ? null : taka(p.turf_price),
  turfLimit: p.turf_limit,
  capacity: p.capacity,
  opens: clockKey(p.open_min),
  closes: clockKey(p.close_min),
  sessionMinutes: p.session_min,
  breakMinutes: p.break_min,
  days: p.weekdays,
  photos: p.photos.map(photoUrl),
  rules: p.rules,
  packages: packages.map(packageOut),
});
export type PoolOut = ReturnType<typeof poolOut>;

const poolRow = (venueId: string) => one<PoolRow>('select * from pools where venue_id = $1', [venueId]);
const packageRows = (venueId: string) =>
  q<PackageRow>('select id, name, price, people, turf_slots, active from pool_packages where venue_id = $1 and removed_at is null order by sort, created_at', [venueId]);

/** The turf's pool, or null when it has none set up. */
export async function getPool(ownerId: string, venueId: string) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  const [p, packages] = await Promise.all([poolRow(v.id), packageRows(v.id)]);
  return { pool: p ? poolOut(p, packages) : null };
}

/** The owner's turfs that have a pool switched on (ids), for the dashboard's schedule. */
export async function poolVenues(ownerId: string) {
  const rows = await q<{ id: string }>(
    "select p.venue_id id from pools p join venues v on v.id = p.venue_id where v.owner_id = $1 and v.status <> 'suspended' and p.active",
    [ownerId],
  );
  return { venueIds: rows.map((r) => r.id) };
}

/** Sets the pool up, or saves changes. People already booked keep their time and price. */
export async function savePool(ownerId: string, venueId: string, b: z.infer<typeof poolInput>, actorId: string = ownerId) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  const { open, close } = hours(b.opens, b.closes);
  if (!generateSessions({ openMin: open, closeMin: close, lengthMin: b.sessionMinutes, breakMin: b.breakMinutes }).length)
    throw new ApiError('invalid', 'The pool isn’t open long enough for one session. Change the hours or the session length.');
  const before = await poolRow(v.id);
  await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pool:${v.id}`]);
    await c.query(
      `insert into pools (venue_id, active, price, turf_price, turf_limit, capacity, open_min, close_min, session_min, break_min, weekdays, photos, rules)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       on conflict (venue_id) do update set active = excluded.active, price = excluded.price, turf_price = excluded.turf_price, turf_limit = excluded.turf_limit,
         capacity = excluded.capacity, open_min = excluded.open_min, close_min = excluded.close_min, session_min = excluded.session_min,
         break_min = excluded.break_min, weekdays = excluded.weekdays, photos = excluded.photos, rules = excluded.rules, updated_at = now()`,
      [
        v.id,
        b.active,
        b.price * 100,
        b.turfPrice == null ? null : b.turfPrice * 100,
        b.turfPrice == null ? null : b.turfLimit,
        b.capacity,
        open,
        close,
        b.sessionMinutes,
        b.breakMinutes,
        [...new Set(b.days)].sort(),
        b.photos,
        b.rules,
      ],
    );
    const keep = b.packages.flatMap((p) => (p.id ? [p.id] : []));
    await c.query('update pool_packages set removed_at = now() where venue_id = $1 and removed_at is null and not (id = any($2::uuid[]))', [v.id, keep]);
    for (const [i, p] of b.packages.entries()) {
      const args = [v.id, p.name, p.price * 100, p.people, p.turfSlots, p.active, i];
      const done = p.id
        ? await c.query(
            'update pool_packages set name = $2, price = $3, people = $4, turf_slots = $5, active = $6, sort = $7 where venue_id = $1 and id = $8 and removed_at is null',
            [...args, p.id],
          )
        : await c.query('insert into pool_packages (venue_id, name, price, people, turf_slots, active, sort) values ($1,$2,$3,$4,$5,$6,$7)', args);
      if (!done.rowCount) throw new ApiError('conflict', 'One of the packages was removed somewhere else. Reload the page and try again.');
    }
    await audit(c, actorId, before ? 'pool.update' : 'pool.create', 'venue', v.id, { ...b, photos: b.photos.length });
  });
  if (before) await dropUnused(before.photos.filter((u) => !b.photos.includes(u))).catch(() => 0);
  return getPool(ownerId, venueId);
}

// ── Prices ───────────────────────────────────────────────────────────────────

export { poolPrice, type PoolLine, type PoolPrices };
const prices = (p: PoolRow): PoolPrices => ({ price: Number(p.price), turfPrice: p.turf_price == null ? null : Number(p.turf_price), turfLimit: p.turf_limit });

// ── Bookings: reading ───────────────────────────────────────────────────────────

type Row = {
  id: string;
  code: string;
  venue_id: string;
  venue_name: string;
  day: string;
  start_min: number;
  end_min: number;
  people: number;
  kind: 'pool' | 'turf' | 'package';
  turf_people: number;
  order_id: string | null;
  package_id: string | null;
  package_name: string | null;
  package_total: string | null;
  turf_list: string | null;
  price_lines: PoolLine[];
  total: string;
  paid_amount: string | null;
  pay_method: string | null;
  status: string;
  came: number;
  checked_in_at: Date | null;
  source: string;
  user_id: string | null;
  user_name: string | null;
  user_phone: string | null;
  guest_name: string | null;
  guest_phone: string | null;
  note: string | null;
  created_at: Date;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  turf_id: string | null;
  turf_code: string | null;
  turf_source: string | null;
  turf_status: string | null;
  turf_times: { start: number; end: number }[] | null;
  order_total: string | null;
  order_paid: string | null;
  paid_online: string | null;
  e_gross: string | null;
  e_commission: string | null;
  e_net: string | null;
};

const SELECT = `
  select p.id, p.code, p.venue_id, v.name venue_name, p.day::text, p.start_min, p.end_min, p.people, p.kind, p.turf_people, p.order_id,
         p.package_id, p.package_name, p.package_total, p.turf_list, p.price_lines, p.total, p.paid_amount, p.pay_method, p.status, p.came,
         p.checked_in_at, p.source, p.user_id, u.name user_name, u.phone user_phone, p.guest_name, p.guest_phone, p.note, p.created_at,
         p.cancelled_at, p.cancel_reason, t.id turf_id, t.code turf_code, t.source turf_source, t.status turf_status, t.times turf_times,
         o.total order_total, o.paid_amount order_paid, p.paid_online, es.gross e_gross, es.commission e_commission, es.net e_net
    from pool_bookings p join venues v on v.id = p.venue_id
    left join users u on u.id = p.user_id
    left join orders o on o.id = p.order_id
    left join owner_earnings es on es.pool_booking_id = p.id and es.kind = 'sale'
    left join lateral (
      select (array_agg(b.id order by (b.status = 'cancelled'), b.start_min))[1] id,
             (array_agg(b.code order by (b.status = 'cancelled'), b.start_min))[1] code,
             (array_agg(b.status order by (b.status = 'cancelled'), b.start_min))[1] status,
             min(b.source) source,
             json_agg(json_build_object('start', b.start_min, 'end', b.end_min) order by b.start_min) times
        from bookings b where b.order_id = p.order_id and b.day = p.day and b.status in ('confirmed','checked_in','completed','cancelled')
    ) t on t.id is not null`;

function out(r: Row) {
  const ended = instant(r.day, r.end_min).getTime() < Date.now();
  // A package is paid on the turf's ticket; anything else on its own.
  const onTurf = r.kind === 'package' && r.order_total != null && r.turf_source === 'walkin';
  const total = Number(onTurf ? r.order_total : r.total);
  const paid = Number((onTurf ? r.order_paid : r.paid_amount) ?? total);
  return {
    id: r.id,
    code: r.code,
    venue: { id: r.venue_id, name: r.venue_name },
    day: r.day,
    start: r.start_min,
    end: r.end_min,
    people: r.people,
    /** How many have gone in. */
    came: r.came,
    checkedInAt: r.checked_in_at,
    status: (r.status === 'confirmed' && ended ? 'completed' : r.status) as 'held' | 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'expired',
    kind: r.kind,
    /** What it cost, line by line (taka). */
    lines: r.price_lines.map((l) => ({ label: l.label, people: l.people ?? null, each: l.each == null ? null : taka(l.each), amount: taka(l.amount) })),
    /** The price of this booking: for a package, turf and pool together (it's on the turf's ticket). */
    amount: taka(r.kind === 'package' ? (r.order_total ?? r.package_total) : r.total),
    package: r.kind === 'package' ? { id: r.package_id, name: r.package_name ?? 'Package' } : null,
    /** The turf booking it goes with. */
    turf: r.turf_id
      ? { bookingId: r.turf_id, code: r.turf_code!, source: r.turf_source!, status: r.turf_status!, times: r.turf_times ?? [], normalPrice: r.turf_list == null ? null : taka(r.turf_list) }
      : null,
    balance: { total: taka(total), paid: taka(Math.min(paid, total)), due: taka(Math.max(0, total - paid)) },
    payMethod: r.pay_method,
    /** Booked in the app or on the website: what was paid there (taka). 0 = all of it is paid at the turf. */
    paidOnline: taka(r.paid_online),
    /** Online bookings: the price, TurfSides' commission and what the turf gets. Null when the turf added it. */
    earning: r.e_net == null ? null : { price: taka(r.e_gross), commission: taka(r.e_commission), youGet: taka(r.e_net), refunded: r.status === 'cancelled' },
    source: r.source as 'app' | 'web' | 'walkin',
    customer: { name: r.guest_name ?? r.user_name ?? 'Guest', phone: r.guest_phone ?? (r.user_phone ? `+880${r.user_phone}` : null) },
    note: r.note,
    createdAt: r.created_at,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason,
  };
}
export type PoolBooking = ReturnType<typeof out>;

export async function getPoolBooking(ownerId: string, id: string): Promise<PoolBooking> {
  return out(await ownedRow(ownerId, id));
}
async function ownedRow(ownerId: string, id: string) {
  const r = await one<Row>(`${SELECT} where p.id = $1 and v.owner_id = $2 and p.status in ('confirmed','cancelled')`, [id, ownerId]);
  if (!r) throw new ApiError('not_found', 'Pool booking not found.');
  return r;
}

/** The pool on a turf's ticket (its live bookings, or the cancelled ones when the ticket is cancelled). */
export async function poolOnTicket(ownerId: string, orderId: string | null) {
  if (!orderId) return [];
  const rows = await q<Row>(`${SELECT} where p.order_id = $1 and v.owner_id = $2 and p.status in ('confirmed','cancelled') order by p.day, p.start_min`, [orderId, ownerId]);
  const kept = rows.filter((r) => r.status !== 'cancelled');
  return (kept.length ? kept : rows).map(out);
}

const sessionsOn = (p: PoolRow, day: string) =>
  p.weekdays.includes(dayOfWeek(day)) ? generateSessions({ openMin: p.open_min, closeMin: p.close_min, lengthMin: p.session_min, breakMin: p.break_min }) : [];

type ClosureRow = { id: string; from_day: string; to_day: string; start_min: number | null; end_min: number | null; reason: string | null };
const closureOut = (c: ClosureRow) => ({ id: c.id, from: c.from_day, to: c.to_day, start: c.start_min, end: c.end_min, reason: c.reason });
const closuresIn = (venueId: string, from: string, to: string) =>
  q<ClosureRow>(
    'select id, from_day::text, to_day::text, start_min, end_min, reason from pool_closures where venue_id = $1 and from_day <= $3::date and to_day >= $2::date order by from_day, start_min nulls first',
    [venueId, from, to],
  );
const closedAt = (list: ClosureRow[], day: string, s: { start: number; end: number }) =>
  list.find((c) => c.from_day <= day && day <= c.to_day && (c.start_min == null || (c.start_min < s.end && s.start < c.end_min!)));

/**
 * The pool's day: every session with how many are coming and who. Bookings made before the times
 * changed keep theirs: they show as a session of their own (`current: false`) and still count
 * toward the sessions they overlap.
 */
export async function poolDay(ownerId: string, venueId: string, day: string) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  const [p, packages, closures, rows, turfs] = await Promise.all([
    poolRow(v.id),
    packageRows(v.id),
    closuresIn(v.id, day, day),
    q<Row>(`${SELECT} where p.venue_id = $1 and p.day = $2::date and ${live('p')} order by p.start_min, p.created_at`, [v.id, day]),
    // The turf bookings of that day, to add the pool to (each ticket once).
    q<{ id: string; code: string; order_id: string; source: string; name: string | null; phone: string | null; times: { start: number; end: number }[]; used: number }>(
      `select (array_agg(b.id order by b.start_min))[1] id, (array_agg(b.code order by b.start_min))[1] code, b.order_id, min(b.source) source,
              coalesce(max(b.guest_name), max(u.name)) "name", coalesce(max(b.guest_phone), max('+880' || u.phone)) phone,
              json_agg(json_build_object('start', b.start_min, 'end', b.end_min) order by b.start_min) times,
              coalesce((select sum(x.turf_people) from pool_bookings x where x.order_id = b.order_id and x.day = $2::date and ${live('x')}), 0)::int used
         from bookings b left join users u on u.id = b.user_id
        where b.venue_id = $1 and b.day = $2::date and b.status in ('confirmed','checked_in','completed') and b.order_id is not null
        group by b.order_id order by min(b.start_min)`,
      [v.id, day],
    ),
  ]);
  if (!p) throw new ApiError('not_found', 'This turf has no swimming pool set up.');
  const now = Date.now();
  const bookings = rows.map((r) => ({ out: out(r), held: r.status !== 'confirmed' }));
  const shape = (s: { start: number; end: number }, current: boolean) => {
    const over = bookings.filter((b) => b.out.start < s.end && s.start < b.out.end);
    const people = over.reduce((n, b) => n + b.out.people, 0);
    const c = closedAt(closures, day, s);
    return {
      start: s.start,
      end: s.end,
      current,
      past: instant(day, s.end).getTime() <= now,
      started: instant(day, s.start).getTime() <= now,
      people,
      left: Math.max(0, p.capacity - people),
      closed: c ? { id: c.id, reason: c.reason } : null,
      /** Those booked at exactly this time (a held one is still being paid for in the app). */
      bookings: over.filter((b) => !b.held && b.out.start === s.start && b.out.end === s.end).map((b) => b.out),
    };
  };
  const listed = sessionsOn(p, day);
  const other = bookings
    .map((b) => ({ start: b.out.start, end: b.out.end }))
    .filter((s, i, a) => !listed.some((x) => x.start === s.start && x.end === s.end) && a.findIndex((x) => x.start === s.start && x.end === s.end) === i);
  const kept = bookings.filter((b) => !b.held).map((b) => b.out);
  return {
    day,
    pool: poolOut(p, packages),
    sessions: [...listed.map((s) => shape(s, true)), ...other.map((s) => shape(s, false))].sort((a, b) => a.start - b.start || a.end - b.end),
    turfBookings: turfs.map((t) => ({ id: t.id, code: t.code, source: t.source, name: t.name, phone: t.phone, times: t.times, poolPeople: t.used })),
    summary: {
      people: kept.reduce((n, b) => n + b.people, 0),
      came: kept.reduce((n, b) => n + b.came, 0),
      bookings: kept.length,
      /** The pool's own money (packages are counted with the turf). */
      revenue: taka(rows.filter((r) => r.status === 'confirmed').reduce((n, r) => n + Number(r.total), 0)),
    },
  };
}

/** Money and people over some days (confirmed bookings of those days), for the overview and earnings. */
export async function poolTotals(venueIds: string[], from: string, to: string) {
  const r = await one<{ pools: number; bookings: number; people: number; total: string; taken: string }>(
    `select (select count(*)::int from pools where venue_id = any($1::text[])) pools, count(*)::int bookings, coalesce(sum(people), 0)::int people,
            coalesce(sum(total), 0) total, coalesce(sum(coalesce(paid_amount, total)), 0) taken
       from pool_bookings where venue_id = any($1::text[]) and day between $2::date and $3::date and status = 'confirmed'`,
    [venueIds, from, to],
  );
  if (!r?.pools) return null;
  return { bookings: r.bookings, people: r.people, revenue: taka(r.total), taken: taka(r.taken), due: taka(Number(r.total) - Number(r.taken)) };
}

// ── The bookings list with the pool in it ────────────────────────────────────────

export const allBookingsQuery = bookingQuery.extend({
  /** all = turf bookings (each with its pool) and pools booked on their own; turf; pool = every pool booking. */
  place: z.enum(['all', 'turf', 'pool']).default('all'),
});

/**
 * One list, one paging, for turf tickets and pool bookings. A pool that goes with a turf booking is
 * on that turf's item (`pool`), not an item of its own, unless place = pool.
 */
export async function listAllBookings(ownerId: string, f: z.infer<typeof allBookingsQuery>) {
  const venues = await venueScope(ownerId, f.venueId);
  if (!venues.length) return { items: [], total: 0, nextCursor: null };
  const { w, args, arg } = bookingWhere(venues, { ...f, group: 'ticket' });
  const pw = ['p.venue_id = any($1::text[])', "p.status in ('confirmed','cancelled')"];
  if (f.from) pw.push(`p.day >= ${arg(f.from)}::date`);
  if (f.to) pw.push(`p.day <= ${arg(f.to)}::date`);
  const ends = "p.status = 'confirmed' and upper(p.during)";
  if (f.status === 'upcoming') pw.push(`${ends} >= now()`);
  else if (f.status === 'confirmed') pw.push(`${ends} >= now() and p.came = 0`);
  else if (f.status === 'checked_in') pw.push("p.status = 'confirmed' and p.came > 0");
  else if (f.status === 'completed') pw.push(`${ends} < now()`);
  else if (f.status === 'cancelled') pw.push("p.status = 'cancelled'");
  if (f.source === 'walkin' || f.source === 'web') pw.push(`p.source = ${arg(f.source)}`);
  else if (f.source === 'mobile') pw.push("p.source = 'app'");
  else if (f.source === 'app') pw.push("p.source <> 'walkin'");
  if (f.customer) pw.push(`right(regexp_replace(coalesce(p.guest_phone, u.phone, ''), '[^0-9]', '', 'g'), 10) = ${arg(f.customer)}`);
  const like = f.q ? arg(`%${f.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`) : null;
  if (like) pw.push(`(p.code ilike ${like} or p.guest_name ilike ${like} or p.guest_phone ilike ${like} or u.name ilike ${like} or u.phone ilike ${like})`);
  // On its turf's item already; searched for by its own code, it's shown by itself.
  if (f.place === 'all') pw.push(like ? `(p.order_id is null or p.code ilike ${like})` : 'p.order_id is null');
  const all = `select * from (
      select 'turf' place, b.id, b.day, b.start_min, b.created_at from bookings b left join users u on u.id = b.user_id where ${w}
      union all
      select 'pool', p.id, p.day, p.start_min, p.created_at from pool_bookings p left join users u on u.id = p.user_id where ${pw.join(' and ')}
    ) x where ${f.place === 'all' ? 'true' : `x.place = '${f.place}'`}`;
  const order = f.sort === 'day_asc' ? 'day, start_min' : f.sort === 'created_desc' ? 'created_at desc' : 'day desc, start_min desc';
  const upTo = args.length;
  const page$ = `${all} order by ${order}, id offset ${arg(f.cursor)} limit ${arg(f.limit + 1)}`;
  const [keys, count] = await Promise.all([
    q<{ place: 'turf' | 'pool'; id: string }>(page$, args),
    one<{ n: number }>(`select count(*)::int n from (${all}) y`, args.slice(0, upTo)),
  ]);
  const page = keys.slice(0, f.limit);
  const idsOf = (place: string) => page.filter((k) => k.place === place).map((k) => k.id);
  const turfs = await ticketsById(idsOf('turf'));
  const orders = turfs.map((b) => b.orderId).filter((x): x is string => !!x);
  const poolIds = idsOf('pool');
  const rows =
    orders.length || poolIds.length
      ? await q<Row>(`${SELECT} where (p.id = any($1::uuid[]) or p.order_id = any($2::uuid[])) and p.status in ('confirmed','cancelled') order by p.day, p.start_min`, [poolIds, orders])
      : [];
  type PoolItem = { place: 'pool' } & PoolBooking;
  type TurfItem = { place: 'turf'; pool: PoolBooking[] } & (typeof turfs)[number];
  const items = page.flatMap((k): (PoolItem | TurfItem)[] => {
    if (k.place === 'pool') return rows.filter((r) => r.id === k.id).map((r) => ({ place: 'pool' as const, ...out(r) }));
    const b = turfs.find((x) => x.id === k.id);
    if (!b) return [];
    const want = b.status === 'cancelled' ? 'cancelled' : 'confirmed';
    return [{ place: 'turf' as const, ...b, pool: rows.filter((r) => b.orderId && r.order_id === b.orderId && r.status === want).map(out) }];
  });
  return { items, total: count?.n ?? 0, nextCursor: keys.length > f.limit ? f.cursor + f.limit : null };
}

// ── Bookings: adding ───────────────────────────────────────────────────────────

export const poolBookingInput = z
  .object({
    venueId: z.string().max(60),
    day: dayKey,
    /** The pool session's start (minutes), from the day view. */
    start: z.number().int().min(0).max(2880),
    people: z.number().int().min(1, 'At least 1 person.').max(500),
    guestName: z.string().trim().min(2, 'Enter their name.').max(80),
    guestPhone,
    /** They have this turf booking on the same day (its id): the lower price. */
    turfBookingId: z.string().uuid().optional(),
    /** A package: the turf sessions (starts) booked with it, the same day. */
    packageId: z.string().uuid().optional(),
    turfStarts: z.array(z.number().int().min(0).max(2880)).min(1).max(6).optional(),
    /** Total charged in taka, when it isn't the listed price. */
    amount: z.number().min(0).max(1_000_000).optional(),
    /** Taka paid now. Left out = paid in full. */
    paid: z.number().min(0).max(1_000_000).optional(),
    payMethod: z.enum(PAY_METHODS).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((x) => !(x.packageId && x.turfBookingId), { message: 'A package books its own turf time.', path: ['packageId'] })
  .refine((x) => !x.packageId || !!x.turfStarts?.length, { message: 'Pick the turf time for this package.', path: ['turfStarts'] });

async function newCode(c: PoolClient, day: string) {
  for (let i = 0; i < 5; i++) {
    const code = `SP-${day.replaceAll('-', '').slice(2)}-${String(randomInt(0, 10000)).padStart(4, '0')}`;
    if (!(await c.query('select 1 from pool_bookings where code = $1', [code])).rowCount) return code;
  }
  throw new ApiError('internal', 'Could not create a booking code. Try again.');
}

const lock = (c: PoolClient, venueId: string) => c.query('select pg_advisory_xact_lock(hashtext($1))', [`pool:${venueId}`]);

/** Refuses when the pool is closed then or too full. Call with the pool's lock held. */
async function assertRoom(c: PoolClient, p: PoolRow, day: string, s: { start: number; end: number }, people: number, except?: string) {
  const closed = closedAt(
    (
      await c.query<ClosureRow>('select id, from_day::text, to_day::text, start_min, end_min, reason from pool_closures where venue_id = $1 and $2::date between from_day and to_day', [
        p.venue_id,
        day,
      ])
    ).rows,
    day,
    s,
  );
  if (closed) throw new ApiError('slot_taken', 'The pool is closed at that time. Remove the closure first.');
  const n = (
    await c.query<{ n: number }>(
      `select coalesce(sum(x.people), 0)::int n from pool_bookings x
        where x.venue_id = $1 and x.day = $2::date and x.start_min < $4 and x.end_min > $3 and ${live('x')} and x.id is distinct from $5::uuid`,
      [p.venue_id, day, s.start, s.end, except ?? null],
    )
  ).rows[0]!.n;
  const left = p.capacity - n;
  if (people > left) throw new ApiError('slot_taken', left <= 0 ? 'The pool is full at that time. Pick another time.' : `Only ${plural(left, 'place', 'places')} left at that time.`);
}

/** The turf ticket this pool goes with: live, at this turf, on this day. */
async function turfOrder(c: PoolClient, ownerId: string, venueId: string, day: string, bookingId: string) {
  const r = (
    await c.query<{ order_id: string | null }>(
      `select b.order_id from bookings b join venues v on v.id = b.venue_id
        where b.id = $1 and b.venue_id = $2 and v.owner_id = $3
          and exists (select 1 from bookings x where (x.id = b.id or (x.order_id is not null and x.order_id = b.order_id)) and x.day = $4::date and x.status in ('confirmed','checked_in','completed'))`,
      [bookingId, venueId, ownerId, day],
    )
  ).rows[0];
  if (!r?.order_id) throw new ApiError('conflict', 'That turf booking isn’t on this day any more, so the lower price doesn’t apply.');
  return r.order_id;
}
/** How many people on this ticket already have the lower price that day. */
const usedOn = async (c: PoolClient, orderId: string, day: string, except?: string) =>
  (
    await c.query<{ n: number }>(
      `select coalesce(sum(x.turf_people), 0)::int n from pool_bookings x where x.order_id = $1 and x.day = $2::date and ${live('x')} and x.id is distinct from $3::uuid`,
      [orderId, day, except ?? null],
    )
  ).rows[0]!.n;

const inWindow = (day: string) => {
  const today = dhakaToday();
  if (day < addDays(today, -7) || day > addDays(today, config.BOOKING_HORIZON_DAYS)) throw new ApiError('invalid', 'Pick a date within the booking window.');
};

/** People coming to the pool, added by the turf (a phone call or at the counter). */
export async function createPoolBooking(ownerId: string, b: z.infer<typeof poolBookingInput>, actorId: string = ownerId, key?: string): Promise<PoolBooking> {
  if (key && !IDEM_KEY.test(key)) throw new ApiError('invalid', 'Invalid Idempotency-Key header.');
  const v = await getOwnedVenueRow(ownerId, b.venueId);
  inWindow(b.day);
  const id = await tx(async (c) => {
    if (key) {
      // A retry after a lost answer gets the booking it already made.
      await c.query('select pg_advisory_xact_lock(hashtextextended($1, 727))', [`idem:${key}`]);
      const prev = (await c.query<{ user_id: string; route: string; response: { id: string } }>('select user_id, route, response from idempotency_keys where key = $1', [key])).rows[0];
      if (prev && (prev.user_id !== actorId || prev.route !== 'owner-pool')) throw new ApiError('conflict', 'That Idempotency-Key was used for something else.');
      if (prev) return prev.response.id;
    }
    // Always the pitch first (a package books the turf), then the pool.
    if (b.packageId) await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pitch:${v.pitch_id}`]);
    await lock(c, v.id);
    const p = (await c.query<PoolRow>('select * from pools where venue_id = $1', [v.id])).rows[0];
    if (!p) throw new ApiError('not_found', 'This turf has no swimming pool set up.');
    if (!p.active) throw new ApiError('conflict', 'The swimming pool is switched off. Turn it on in Turf settings first.');
    const s = sessionsOn(p, b.day).find((x) => x.start === b.start);
    if (!s) throw new ApiError('invalid', 'The pool has no session at that time any more. Reload and pick again.');
    await assertRoom(c, p, b.day, s, b.people);

    const charge = b.amount == null ? null : Math.round(b.amount * 100);
    const paid = b.paid == null ? null : Math.round(b.paid * 100);
    let orderId: string | null = null;
    let row: { kind: 'pool' | 'turf' | 'package'; total: number; paid: number | null; turfPeople: number; lines: PoolLine[]; pkg?: PackageRow; pkgTotal?: number; turfList?: number };
    if (b.packageId) {
      const pkg = (
        await c.query<PackageRow>('select id, name, price, people, turf_slots, active from pool_packages where id = $1 and venue_id = $2 and removed_at is null and active', [b.packageId, v.id])
      ).rows[0];
      if (!pkg) throw new ApiError('conflict', 'That package isn’t on sale any more. Reload and pick again.');
      const starts = [...new Set(b.turfStarts)];
      if (starts.length !== pkg.turf_slots) throw new ApiError('invalid', `${pkg.name} comes with ${plural(pkg.turf_slots, 'turf session', 'turf sessions')}. Pick ${pkg.turf_slots}.`);
      const price = poolPrice(prices(p), b.people, { pkg: { name: pkg.name, price: Number(pkg.price), people: pkg.people } });
      const total = charge ?? price.total;
      // The turf's own price first (what it goes back to if only the pool is cancelled), then the package's.
      const walkin = walkinInput.parse({
        venueId: v.id,
        day: b.day,
        starts,
        guestName: b.guestName,
        guestPhone: b.guestPhone,
        payMethod: b.payMethod,
        note: b.note,
      });
      const ids = await walkinOn(ownerId, v, walkin, b.day, null, null, actorId, undefined, c);
      const o = (
        await c.query<{ id: string; total: string }>('select o.id, o.total from orders o join bookings x on x.order_id = o.id where x.id = $1', [ids[0]])
      ).rows[0]!;
      orderId = o.id;
      await repriceTicket(c, orderId, ids, total);
      await c.query('update orders set paid_amount = $2 where id = $1', [orderId, paid == null || paid >= total ? null : paid]);
      row = { kind: 'package', total: 0, paid: null, turfPeople: price.turfPeople, lines: price.lines, pkg, pkgTotal: total, turfList: Number(o.total) };
    } else {
      if (b.turfBookingId) orderId = await turfOrder(c, ownerId, v.id, b.day, b.turfBookingId);
      const price = poolPrice(prices(p), b.people, { turf: !!orderId, used: orderId ? await usedOn(c, orderId, b.day) : 0 });
      const total = charge ?? price.total;
      row = { kind: orderId ? 'turf' : 'pool', total, paid: paid == null || paid >= total ? null : paid, turfPeople: price.turfPeople, lines: price.lines };
    }
    const r = (
      await c.query<{ id: string }>(
        `insert into pool_bookings (code, venue_id, day, start_min, end_min, during, people, kind, turf_people, order_id, package_id, package_name, package_total, turf_list,
                                    price_lines, total, paid_amount, pay_method, status, source, guest_name, guest_phone, note, created_by, confirmed_at)
         values ($1,$2,$3,$4,$5,tstzrange($6,$7),$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'confirmed','walkin',$20,$21,$22,$23,now()) returning id`,
        [
          await newCode(c, b.day),
          v.id,
          b.day,
          s.start,
          s.end,
          instant(b.day, s.start),
          instant(b.day, s.end),
          b.people,
          row.kind,
          row.turfPeople,
          orderId,
          row.pkg?.id ?? null,
          row.pkg?.name ?? null,
          row.pkgTotal ?? null,
          row.turfList ?? null,
          JSON.stringify(row.lines),
          row.total,
          row.paid,
          b.payMethod ?? null,
          b.guestName,
          b.guestPhone,
          b.note || null,
          actorId,
        ],
      )
    ).rows[0]!.id;
    await audit(c, actorId, 'pool.booking', 'venue', v.id, { id: r, day: b.day, start: b.start, people: b.people, kind: row.kind, amount: taka(row.pkgTotal ?? row.total) });
    if (key) await c.query('insert into idempotency_keys(key, user_id, route, response) values ($1,$2,$3,$4)', [key, actorId, 'owner-pool', JSON.stringify({ id: r })]);
    return r;
  });
  return getPoolBooking(ownerId, id);
}

// ── Bookings: changing ──────────────────────────────────────────────────────────

export const poolBookingPatch = z
  .object({
    guestName: z.string().trim().min(2, 'Enter their name.').max(80).optional(),
    guestPhone: guestPhone.optional(),
    note: z.string().trim().max(300).optional(),
    people: z.number().int().min(1, 'At least 1 person.').max(500).optional(),
    /** Total charged in taka (for a package: turf and pool together). */
    amount: z.number().min(0).max(1_000_000).optional(),
    /** Another time: both together. */
    day: dayKey.optional(),
    start: z.number().int().min(0).max(2880).optional(),
    /** Link a turf booking of that day (the lower price), or null to take it off. */
    turfBookingId: z.string().uuid().nullable().optional(),
  })
  .refine((e) => (e.day === undefined) === (e.start === undefined), { message: 'Pick a day and a time.', path: ['start'] })
  .refine((e) => Object.values(e).some((x) => x !== undefined), 'Nothing to change.');

/** Locks one of the owner's pool bookings that can still change. */
async function lockBooking(c: PoolClient, ownerId: string, id: string) {
  const r = (
    await c.query<{
      id: string; venue_id: string; day: string; start_min: number; end_min: number; people: number; kind: Row['kind']; turf_people: number; order_id: string | null;
      package_name: string | null; package_total: string | null; turf_list: string | null; package_id: string | null; price_lines: PoolLine[]; total: string; paid_amount: string | null; status: string; came: number;
    }>(
      `select p.id, p.venue_id, p.day::text, p.start_min, p.end_min, p.people, p.kind, p.turf_people, p.order_id, p.package_name, p.package_total, p.turf_list, p.package_id, p.price_lines,
              p.total, p.paid_amount, p.status, p.came
         from pool_bookings p join venues v on v.id = p.venue_id where p.id = $1 and v.owner_id = $2 and p.status in ('confirmed','cancelled') for update of p`,
      [id, ownerId],
    )
  ).rows[0];
  if (!r) throw new ApiError('not_found', 'Pool booking not found.');
  if (r.status === 'cancelled') throw new ApiError('conflict', 'This pool booking was cancelled.');
  return r;
}
/** What was paid stays paid: more than the new total = paid in full; paid in full and now dearer = the difference is due. */
const paidAfter = (was: { total: string; paid_amount: string | null }, total: number) => {
  const paid = Number(was.paid_amount ?? was.total);
  return paid >= total ? null : paid;
};

export async function updatePoolBooking(ownerId: string, id: string, e: z.infer<typeof poolBookingPatch>, actorId: string = ownerId): Promise<PoolBooking> {
  const before = await ownedRow(ownerId, id);
  await tx(async (c) => {
    await lock(c, before.venue_id);
    const b = await lockBooking(c, ownerId, id);
    const p = (await c.query<PoolRow>('select * from pools where venue_id = $1', [b.venue_id])).rows[0]!;
    const people = e.people ?? b.people;
    const online = before.source !== 'walkin';
    if (online && (e.amount !== undefined || e.turfBookingId !== undefined)) throw new ApiError('conflict', 'This was booked and priced in the app, so its price can’t be changed.');
    if (online && people < b.people) throw new ApiError('conflict', 'This was booked in the app for more people, so it can’t be made smaller. Let in the people who came.');
    if (online && e.day !== undefined && e.day !== b.day) throw new ApiError('conflict', 'This goes with a turf booking, so its pool time has to stay on the same day.');
    if (people < b.came) throw new ApiError('invalid', `${plural(b.came)} already went in.`);
    const moving = e.day !== undefined && (e.day !== b.day || e.start !== b.start_min);
    const day = moving ? e.day! : b.day;
    let slot = { start: b.start_min, end: b.end_min };
    if (moving) {
      if (b.came) throw new ApiError('conflict', 'People already went in, so the time can’t change.');
      inWindow(day);
      const s = sessionsOn(p, day).find((x) => x.start === e.start);
      if (!s) throw new ApiError('invalid', 'The pool has no session at that time. Reload and pick again.');
      slot = s;
    }
    if (moving || people > b.people) await assertRoom(c, p, day, slot, people, id);

    // The turf booking it goes with: the lower price holds only while that ticket has a turf time the same day.
    let orderId = b.order_id;
    if (e.turfBookingId !== undefined) {
      if (b.kind === 'package') throw new ApiError('invalid', 'A package already comes with its turf booking.');
      orderId = e.turfBookingId ? await turfOrder(c, ownerId, b.venue_id, day, e.turfBookingId) : null;
    } else if (moving && orderId && day !== b.day) {
      const same = await c.query("select 1 from bookings where order_id = $1 and day = $2::date and status in ('confirmed','checked_in','completed') limit 1", [orderId, day]);
      if (!same.rowCount) {
        if (b.kind === 'package') throw new ApiError('conflict', 'A package’s pool time has to be on the same day as its turf booking.');
        orderId = null;
      }
    }
    const repriced = people !== b.people || orderId !== b.order_id || day !== b.day;
    let lines = b.price_lines;
    let turfPeople = b.turf_people;
    let total = Number(b.total);
    let pkgTotal = b.package_total == null ? null : Number(b.package_total);
    const charge = e.amount === undefined ? null : Math.round(e.amount * 100);
    if (b.kind === 'package') {
      if (people !== b.people) {
        // Same package, more or fewer extra people: only the difference moves the ticket's price.
        const inc = b.price_lines[0]!;
        const next = poolPrice(prices(p), people, { pkg: { name: inc.label, price: inc.amount, people: inc.people ?? b.people }, used: await usedOn(c, orderId!, day, id) });
        pkgTotal = Math.max(0, pkgTotal! + next.total - b.price_lines.reduce((n, l) => n + l.amount, 0));
        lines = next.lines;
        turfPeople = next.turfPeople;
      }
      if (charge !== null) pkgTotal = charge;
      if (pkgTotal !== Number(b.package_total)) await repriceTicket(c, orderId, await ticketIds(c, orderId!), pkgTotal!);
    } else if (repriced) {
      const next = poolPrice(prices(p), people, { turf: !!orderId, used: orderId ? await usedOn(c, orderId, day, id) : 0 });
      // Someone who booked in the app never owes less than they agreed to; extra people are added on top.
      total = online ? Math.max(Number(b.total), next.total) : next.total;
      lines = next.lines;
      turfPeople = next.turfPeople;
    }
    if (b.kind !== 'package' && charge !== null) total = charge;
    await c.query(
      `update pool_bookings set guest_name = coalesce($2, guest_name), guest_phone = coalesce($3, guest_phone),
              note = case when $4::boolean then nullif($5, '') else note end, people = $6, day = $7::date, start_min = $8, end_min = $9, during = tstzrange($10, $11),
              order_id = $12, kind = $13, turf_people = $14, price_lines = $15, total = $16, paid_amount = $17, package_total = $18
        where id = $1`,
      [
        id,
        e.guestName ?? null,
        e.guestPhone ?? null,
        e.note !== undefined,
        e.note ?? null,
        people,
        day,
        slot.start,
        slot.end,
        instant(day, slot.start),
        instant(day, slot.end),
        orderId,
        b.kind === 'package' ? 'package' : orderId ? 'turf' : 'pool',
        turfPeople,
        JSON.stringify(lines),
        total,
        b.kind === 'package' ? null : paidAfter(b, total),
        pkgTotal,
      ],
    );
    await audit(c, actorId, 'pool.booking_edit', 'pool_booking', id, { before: { people: b.people, day: b.day, start: b.start_min, total: taka(b.total) }, changes: e });
  });
  return getPoolBooking(ownerId, id);
}

const ticketIds = async (c: PoolClient, orderId: string) =>
  (await c.query<{ id: string }>("select id from bookings where order_id = $1 and status <> 'cancelled' order by day, start_min", [orderId])).rows.map((r) => r.id);

/** How many went in: a number, or everyone. Setting it back corrects a slip. */
export async function poolCheckIn(ownerId: string, id: string, came: number | undefined, actorId: string = ownerId): Promise<PoolBooking> {
  await tx(async (c) => {
    const b = await lockBooking(c, ownerId, id);
    const n = came ?? b.people;
    if (n > b.people) throw new ApiError('invalid', `This booking is for ${plural(b.people)}. Add the others first.`);
    if (n > b.came && instant(b.day, b.start_min).getTime() - Date.now() > CHECK_IN_EARLY_MS)
      throw new ApiError('conflict', 'It’s too early. You can let them in from an hour before their time.');
    await c.query('update pool_bookings set came = $2, checked_in_at = case when $2 = 0 then null else coalesce(checked_in_at, now()) end where id = $1', [id, n]);
    await audit(c, actorId, 'pool.check_in', 'pool_booking', id, { came: n, was: b.came });
  });
  return getPoolBooking(ownerId, id);
}

/** Money taken at the counter. A package is paid on the turf's ticket. `due`: what the screen said was due. */
export async function poolCollect(ownerId: string, id: string, amount?: number, opts: { due?: number; actorId?: string; key?: string } = {}): Promise<PoolBooking> {
  const row = await ownedRow(ownerId, id);
  if (row.kind === 'package' && row.turf_id) {
    await collectPayment(ownerId, row.turf_id, amount, opts);
    return getPoolBooking(ownerId, id);
  }
  if (opts.key && !IDEM_KEY.test(opts.key)) throw new ApiError('invalid', 'Invalid Idempotency-Key header.');
  const actor = opts.actorId ?? ownerId;
  await tx(async (c) => {
    if (opts.key) {
      await c.query('select pg_advisory_xact_lock(hashtextextended($1, 727))', [`idem:${opts.key}`]);
      const route = `owner-pool-collect:${id}`;
      const prev = (await c.query<{ user_id: string; route: string }>('select user_id, route from idempotency_keys where key = $1', [opts.key])).rows[0];
      if (prev && (prev.user_id !== actor || prev.route !== route)) throw new ApiError('conflict', 'That Idempotency-Key was used for something else.');
      if (prev) return;
      await c.query('insert into idempotency_keys(key, user_id, route, response) values ($1,$2,$3,$4)', [opts.key, actor, route, JSON.stringify({ id })]);
    }
    const b = await lockBooking(c, ownerId, id);
    const total = Number(b.total);
    const paid = Number(b.paid_amount ?? total);
    const due = Math.max(0, total - paid);
    if (!due) throw new ApiError('conflict', 'Nothing is due on this booking.');
    if (opts.due != null && Math.round(opts.due * 100) !== due) throw new ApiError('conflict', `This booking’s balance changed: ${tk(due)} is due now. Check it and try again.`);
    const add = amount == null ? due : Math.round(amount * 100);
    await c.query('update pool_bookings set paid_amount = $2 where id = $1', [id, paid + add >= total ? null : paid + add]);
    await audit(c, actor, 'pool.collect', 'pool_booking', id, { amount: add, dueBefore: due });
  });
  return getPoolBooking(ownerId, id);
}

export const poolCancelInput = z.object({
  reason: z.string().trim().max(200).default(''),
  /** A package: cancel its turf too, or keep the turf at its own price. */
  turf: z.enum(['cancel', 'keep']).optional(),
});

export async function cancelPoolBooking(ownerId: string, id: string, b: z.infer<typeof poolCancelInput>, actorId: string = ownerId): Promise<PoolBooking> {
  const row = await ownedRow(ownerId, id);
  if (row.status === 'cancelled') throw new ApiError('conflict', 'Already cancelled.');
  if (instant(row.day, row.end_min).getTime() < Date.now()) throw new ApiError('conflict', 'This time is over, so it can’t be cancelled.');
  if (row.came) throw new ApiError('conflict', 'People already went in, so it can’t be cancelled.');
  if (Number(row.paid_online ?? 0) > 0)
    throw new ApiError('conflict', 'The pool was paid online together with the turf. Move it to another time, or cancel the turf booking to refund both.');
  const withTurf = row.kind === 'package' && row.turf_id && row.turf_status === 'confirmed';
  if (withTurf && !b.turf) throw new ApiError('invalid', 'Say what happens to the turf booking in this package.');
  if (withTurf && b.turf === 'cancel') await cancelBooking(ownerId, row.turf_id!, b.reason, actorId); // its pool goes with it
  await tx(async (c) => {
    const x = (await c.query<{ status: string; came: number }>('select status, came from pool_bookings where id = $1 for update', [id])).rows[0]!;
    if (x.status === 'cancelled') return;
    if (x.came) throw new ApiError('conflict', 'People already went in, so it can’t be cancelled.');
    if (withTurf && b.turf === 'keep' && row.turf_list != null) await repriceTicket(c, row.order_id, await ticketIds(c, row.order_id!), Number(row.turf_list));
    await c.query("update pool_bookings set status = 'cancelled', cancelled_at = now(), cancel_reason = $2 where id = $1", [id, b.reason || null]);
    await audit(c, actorId, 'pool.cancel', 'pool_booking', id, { reason: b.reason, turf: b.turf ?? null });
  });
  return getPoolBooking(ownerId, id);
}

/**
 * The turf booking is being cancelled but its swimmers are still coming: the pool becomes a booking
 * of its own at the normal price. What they paid for it (for a package: on the turf's ticket)
 * counts toward that. Runs in the turf's cancel, before it, or the pool would go with the turf.
 */
async function keepPool(c: PoolClient, orderId: string | null, actorId: string) {
  if (!orderId) return;
  const list = (
    await c.query<{ id: string; people: number; kind: string; total: string; paid_amount: string | null; price: string; order_total: string; order_paid: string | null }>(
      `select x.id, x.people, x.kind, x.total, x.paid_amount, p.price, o.total order_total, o.paid_amount order_paid
         from pool_bookings x join pools p on p.venue_id = x.venue_id join orders o on o.id = x.order_id
        where x.order_id = $1 and ${live('x')} and upper(x.during) > now() for update of x`,
      [orderId],
    )
  ).rows;
  for (const x of list) {
    const total = x.people * Number(x.price);
    const paid = x.kind === 'package' ? Number(x.order_paid ?? x.order_total) : Number(x.paid_amount ?? x.total);
    await c.query(
      `update pool_bookings set order_id = null, kind = 'pool', turf_people = 0, package_id = null, package_name = null, package_total = null, turf_list = null,
              price_lines = $2, total = $3, paid_amount = $4 where id = $1`,
      [x.id, JSON.stringify([{ label: 'Swimming pool', people: x.people, each: Number(x.price), amount: total }]), total, paid >= total ? null : paid],
    );
    await audit(c, actorId, 'pool.kept', 'pool_booking', x.id, { total: taka(total) });
  }
}

/** Cancel a turf booking; its pool goes too, or is kept at the normal price. */
export async function cancelTurf(ownerId: string, id: string, b: { reason: string; pool: 'cancel' | 'keep' }, actorId: string = ownerId) {
  if (b.pool !== 'keep') return cancelBooking(ownerId, id, b.reason, actorId);
  const { orderId } = await getBooking(ownerId, id);
  if (orderId && (await one("select 1 from pool_bookings where order_id = $1 and source <> 'walkin' and status = 'confirmed' limit 1", [orderId])))
    throw new ApiError('conflict', 'The pool was booked in the app together with the turf, so both are cancelled and refunded together.');
  return cancelBooking(ownerId, id, b.reason, actorId, { before: (c) => keepPool(c, orderId, actorId) });
}

// ── Closed times ─────────────────────────────────────────────────────────────

export const poolClosureInput = z.object({
  from: dayKey,
  /** Last day (inclusive); left out = one day. */
  to: dayKey.optional(),
  /** Left out = the whole day. */
  start: hhmm.optional(),
  end: hhmm.optional(),
  reason: z.string().trim().max(200).optional(),
}).refine((x) => !x.start === !x.end, { message: 'Pick both times, or close the whole day.', path: ['end'] });

export async function listPoolClosures(ownerId: string, venueId: string, from: string, to: string) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  return (await closuresIn(v.id, from, to)).map(closureOut);
}

export async function createPoolClosure(ownerId: string, venueId: string, b: z.infer<typeof poolClosureInput>, actorId: string = ownerId) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  const to = b.to ?? b.from;
  if (to < b.from) throw new ApiError('invalid', 'The last day has to be on or after the first.');
  if (to > addDays(b.from, 92)) throw new ApiError('invalid', 'Close at most 92 days at a time.');
  return tx(async (c) => {
    await lock(c, v.id);
    const p = (await c.query<PoolRow>('select * from pools where venue_id = $1', [v.id])).rows[0];
    if (!p) throw new ApiError('not_found', 'This turf has no swimming pool set up.');
    let s: number | null = null;
    let e: number | null = null;
    if (b.start && b.end) {
      s = toMin(b.start);
      if (s < p.open_min && p.close_min > 1440) s += 1440; // after midnight
      e = toMin(b.end);
      if (e <= s) e += 1440;
    }
    const hits = (
      await c.query<{ day: string; n: number }>(
        `select x.day::text, sum(x.people)::int n from pool_bookings x where x.venue_id = $1 and x.day between $2::date and $3::date and ${live('x')}
            and ($4::int is null or (x.start_min < $5 and x.end_min > $4)) group by 1 order by 1`,
        [v.id, b.from, to, s, e],
      )
    ).rows;
    if (hits.length) throw new ApiError('conflict', `${plural(hits.reduce((n, h) => n + h.n, 0))} already booked the pool in that time. Cancel or move them first.`);
    const r = (
      await c.query<ClosureRow>(
        `insert into pool_closures (venue_id, from_day, to_day, start_min, end_min, reason, created_by) values ($1,$2,$3,$4,$5,$6,$7)
         returning id, from_day::text, to_day::text, start_min, end_min, reason`,
        [v.id, b.from, to, s, e, b.reason || null, ownerId],
      )
    ).rows[0]!;
    await audit(c, actorId, 'pool.close', 'venue', v.id, closureOut(r));
    return closureOut(r);
  });
}

export async function deletePoolClosure(ownerId: string, id: string, actorId: string = ownerId) {
  const r = await one<{ id: string }>('delete from pool_closures x using venues v where x.id = $1 and v.id = x.venue_id and v.owner_id = $2 returning x.id', [id, ownerId]);
  if (!r) throw new ApiError('not_found', 'Closure not found.');
  await audit(null, actorId, 'pool.open', 'pool_closure', id);
  return { ok: true };
}
