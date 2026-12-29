import { randomInt } from 'node:crypto';

import type { PoolClient } from 'pg';
import { z } from 'zod';

import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { poolPrice, type PoolLine } from '../lib/pool-price';
import { instant, isDayKey } from '../lib/time';

import { COLS, slotsFor, type PoolSlot, type Row } from './pools-public';
import { repriceAfterChange } from './promos';
import { getVenueRow, photoUrl } from './venues';

/**
 * The swimming pool in a player's checkout: added to the turf they are booking (same turf, same
 * day), held for as long as the turf slots are, and paid with them in one bKash payment. The ticket
 * keeps one QR code; the pool booking hangs on the order (pool_bookings.order_id).
 *
 *  - Price: the turf's with-a-booking price for up to its limit, the normal price for the rest.
 *    Promo codes and offers are for the turf only.
 *  - Part payment: the turf's amount per slot now, the pool at the turf.
 *  - Its status follows the order's (trigger orders_sync_pool); confirming is in payments.finalize.
 *  - Money is poisha.
 */

const PLACES = "status in ('held','pending','confirmed') and not (status in ('held','pending') and hold_expires_at < now())";
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const clock = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')} ${Math.floor(m / 60) % 24 < 12 ? 'AM' : 'PM'}`;
const range = (a: number, b: number) => {
  const [x, y] = [clock(a), clock(b)];
  return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)}–${y}` : `${x}–${y}`;
};

type CartPool = { id: string; code: string; day: string; start_min: number; end_min: number; people: number; total: string; price_lines: PoolLine[] };
const CART = "select id, code, day::text, start_min, end_min, people, total, price_lines from pool_bookings where order_id = $1 and source <> 'walkin' and status in ('held','pending')";

/** The pool in this cart as a line of the bill, or null. */
export async function cartPoolLine(c: PoolClient, orderId: string) {
  const p = (await c.query<CartPool>(CART, [orderId])).rows[0];
  if (!p) return null;
  return {
    total: Number(p.total),
    line: {
      label: `Swimming pool · ${range(p.start_min, p.end_min)} · ${people(p.people)}`,
      detail: p.price_lines.map((l) => `${l.people} × ৳${(l.each ?? 0) / 100}`).join(' + '),
      amount: Number(p.total),
    },
  };
}

export const cartPoolInput = z.object({
  /** One of the days in the cart. */
  day: z.string().refine(isDayKey, 'Invalid date.'),
  start: z.number().int().min(0).max(2880),
  people: z.number().int().min(1, 'At least 1 person.').max(500),
});

/** Locks the player's open cart. */
async function lockCart(c: PoolClient, userId: string, holdId: string) {
  await c.query('select pg_advisory_xact_lock(hashtext($1))', [`cart:${userId}`]);
  const o = (
    await c.query<{ id: string; user_id: string; venue_id: string; status: string; hold_expires_at: Date; source: string }>(
      'select id, user_id, venue_id, status, hold_expires_at, source from orders where id = $1 and user_id = $2 for update',
      [holdId, userId],
    )
  ).rows[0];
  if (!o || o.status === 'expired' || (o.status === 'held' && new Date(o.hold_expires_at) < new Date()))
    throw new ApiError('hold_expired', 'Your hold expired. Please pick the slot again.');
  if (o.status === 'pending') throw new ApiError('conflict', 'A bKash payment for this cart is in progress. Finish or cancel it first.');
  if (o.status !== 'held') throw new ApiError('conflict', 'This order is already booked.');
  return o;
}
const letGo = (c: PoolClient, orderId: string) =>
  c.query("update pool_bookings set status = 'expired', hold_expires_at = now(), order_id = null where order_id = $1 and source <> 'walkin' and status = 'held'", [orderId]);
const lockPool = (c: PoolClient, venueId: string) => c.query('select pg_advisory_xact_lock(hashtext($1))', [`pool:${venueId}`]);

/** Places taken at a time, not counting this order's own. */
async function placesLeft(c: PoolClient, p: Row, day: string, s: { start: number; end: number }, orderId: string) {
  const r = (
    await c.query<{ n: number; closed: boolean }>(
      `select coalesce((select sum(people) from pool_bookings where venue_id = $1 and day = $2::date and start_min < $4 and end_min > $3 and ${PLACES} and order_id is distinct from $5::uuid), 0)::int n,
              exists (select 1 from pool_closures where venue_id = $1 and $2::date between from_day and to_day and (start_min is null or (start_min < $4 and end_min > $3))) closed`,
      [p.venue_id, day, s.start, s.end, orderId],
    )
  ).rows[0]!;
  return r.closed ? null : Math.max(0, p.capacity - r.n);
}

/** Put the pool in the cart, or change its time or people. The old choice is freed in the same step. */
export async function setCartPool(userId: string, holdId: string, b: z.infer<typeof cartPoolInput>) {
  await tx(async (c) => {
    const o = await lockCart(c, userId, holdId);
    const turf = await c.query("select 1 from bookings where order_id = $1 and status = 'held' and day = $2::date limit 1", [o.id, b.day]);
    if (!turf.rowCount) throw new ApiError('invalid', 'Pick a pool time on the same day as your turf booking.');
    await lockPool(c, o.venue_id);
    const p = (await c.query<Row>(`select ${COLS} from pools where venue_id = $1 and active`, [o.venue_id])).rows[0];
    if (!p) throw new ApiError('conflict', 'The swimming pool isn’t open for booking any more.');
    // Sessions and start times from the same place the player saw them (this cart's own places left out).
    const v = await getVenueRow(o.venue_id);
    const s = (await slotsFor([{ p, v }], b.day, o.id)).get(o.venue_id)!.find((x) => x.start === b.start);
    if (!s) throw new ApiError('invalid', 'The pool has no session at that time. Pick another time.');
    if (s.status === 'past') throw new ApiError('slot_taken', 'That pool time has already started. Pick another time.');
    const left = s.status === 'closed' ? null : await placesLeft(c, p, b.day, s, o.id);
    if (left == null) throw new ApiError('slot_taken', 'The pool is closed at that time. Pick another time.');
    if (b.people > left)
      throw new ApiError('slot_taken', left ? `Only ${left} ${left === 1 ? 'place' : 'places'} left in the pool at that time.` : 'The pool is full at that time. Pick another time.');

    await letGo(c, o.id);
    const price = poolPrice({ price: Number(p.price), turfPrice: p.turf_price == null ? null : Number(p.turf_price), turfLimit: p.turf_limit }, b.people, { turf: true });
    await c.query(
      `insert into pool_bookings (code, venue_id, day, start_min, end_min, during, people, kind, turf_people, order_id, price_lines, total, order_amount, status, hold_expires_at, source, user_id)
       values ($1,$2,$3,$4,$5,tstzrange($6,$7),$8,'turf',$9,$10,$11,$12,$12,'held',$13,$14,$15)`,
      [
        await newPoolCode(c, b.day), o.venue_id, b.day, s.start, s.end, instant(b.day, s.start), instant(b.day, s.end), b.people, price.turfPeople, o.id,
        JSON.stringify(price.lines), price.total, o.hold_expires_at, o.source === 'web' ? 'web' : 'app', userId,
      ],
    );
    await repriceAfterChange(c, o);
  });
}

export async function removeCartPool(userId: string, holdId: string) {
  await tx(async (c) => {
    const o = await lockCart(c, userId, holdId);
    if ((await letGo(c, o.id)).rowCount) await repriceAfterChange(c, o);
  });
}

/** A turf slot left the cart: the pool goes too when no turf time is left on its day. */
export async function dropCartPoolWithoutTurf(c: PoolClient, orderId: string) {
  await c.query(
    `update pool_bookings p set status = 'expired', hold_expires_at = now(), order_id = null
      where p.order_id = $1 and p.source <> 'walkin' and p.status = 'held'
        and not exists (select 1 from bookings b where b.order_id = $1 and b.status = 'held' and b.day = p.day)`,
    [orderId],
  );
}

/**
 * For checkout: the turf's pool, its times on each day in the cart and which one to suggest (the
 * first with room after the game, else the last one before it), and what the player chose. Null
 * when the turf has no pool on sale.
 */
export async function poolForCart(venueId: string, orderId: string, slots: { day: string; start_min: number; end_min: number }[]) {
  const p = await one<Row>(`select ${COLS} from pools where venue_id = $1 and active`, [venueId]);
  const [mine] = await q<CartPool>(CART, [orderId]);
  if (!p && !mine) return null;
  const v = await getVenueRow(venueId);
  const days = p
    ? await Promise.all(
        [...new Set(slots.map((s) => s.day))].map(async (day) => {
          const times = (await slotsFor([{ p, v }], day, orderId)).get(venueId)!;
          const turf = slots.filter((s) => s.day === day);
          const from = Math.min(...turf.map((s) => s.start_min));
          const to = Math.max(...turf.map((s) => s.end_min));
          const free = times.filter((t: PoolSlot) => t.status === 'available');
          const best = free.find((t) => t.start >= to) ?? free.filter((t) => t.end <= from).at(-1) ?? null;
          return { day, suggested: best?.start ?? null, slots: times };
        }),
      )
    : [];
  return {
    price: p ? Number(p.price) : null,
    turfPrice: p?.turf_price == null ? null : Number(p.turf_price),
    turfLimit: p?.turf_limit ?? null,
    capacity: p?.capacity ?? null,
    photo: p?.photos[0] ? photoUrl(p.photos[0]) : null,
    rules: p?.rules ?? [],
    days,
    chosen: mine
      ? { day: mine.day, start: mine.start_min, end: mine.end_min, people: mine.people, amount: Number(mine.total), lines: mine.price_lines }
      : null,
  };
}

// ── Paying ───────────────────────────────────────────────────────────────────

/** What the cart's pool costs (0 without one), when a payment starts; and how it's paid. */
export async function startPoolPayment(c: PoolClient, orderId: string, partial: (poolTotal: number) => boolean) {
  const p = (await c.query<CartPool>(`${CART} for update`, [orderId])).rows[0];
  if (!p) return { total: 0, now: 0 };
  const total = Number(p.total);
  const now = partial(total) ? 0 : total;
  await c.query('update pool_bookings set paid_online = $2, paid_amount = case when $2::bigint >= total then null else $2::bigint end, pay_method = $3 where id = $1', [p.id, now, now ? 'bkash' : null]);
  return { total, now };
}

/**
 * The payment arrived. Is the pool still theirs? Yes while the hold lasted; after that only if there
 * is still room. Locks the pool, so the answer holds until the transaction ends.
 */
export async function poolStillFits(c: PoolClient, orderId: string) {
  const x = (
    await c.query<{ venue_id: string; day: string; start_min: number; end_min: number; people: number; lapsed: boolean }>(
      `select venue_id, day::text, start_min, end_min, people, (status = 'expired' or hold_expires_at < now()) lapsed
         from pool_bookings where order_id = $1 and source <> 'walkin' and status in ('held','pending','expired') for update`,
      [orderId],
    )
  ).rows[0];
  if (!x || !x.lapsed) return true;
  await lockPool(c, x.venue_id);
  const p = (await c.query<Row>(`select ${COLS} from pools where venue_id = $1`, [x.venue_id])).rows[0];
  const left = p ? await placesLeft(c, p, x.day, { start: x.start_min, end: x.end_min }, orderId) : null;
  return left != null && left >= x.people;
}
/** Confirms the order's pool; returns what's left to pay for it at the turf, or null without one. */
export async function confirmPool(c: PoolClient, orderId: string) {
  const r = (
    await c.query<{ due: string }>(
      `update pool_bookings set status = 'confirmed', confirmed_at = now(), hold_expires_at = null
        where order_id = $1 and source <> 'walkin' and status in ('held','pending','expired') returning total - coalesce(paid_online, 0) due`,
      [orderId],
    )
  ).rows[0];
  return r ? Number(r.due) : null;
}

// ── The ticket ───────────────────────────────────────────────────────────────

type TicketPool = {
  id: string; code: string; day: string; start_min: number; end_min: number; people: number; came: number; status: string; source: string;
  total: string; paid_amount: string | null; paid_online: string | null; price_lines: PoolLine[];
};
/** The pool on a player's ticket: the live ones, or on a cancelled ticket the cancelled ones. */
export async function poolsOnOrder(orderId: string | null | undefined, cancelled: boolean) {
  if (!orderId) return [];
  const rows = await q<TicketPool>(
    `select id, code, day::text, start_min, end_min, people, came, status, source, total, paid_amount, paid_online, price_lines
       from pool_bookings where order_id = $1 and status = $2 order by day, start_min`,
    [orderId, cancelled ? 'cancelled' : 'confirmed'],
  );
  return rows.map((r) => {
    const endsAt = instant(r.day, r.end_min).getTime();
    const paid = Number(r.paid_amount ?? r.total);
    return {
      id: r.id,
      code: r.code,
      day: r.day,
      start: r.start_min,
      end: r.end_min,
      people: r.people,
      /** How many have gone in. */
      came: r.came,
      status: (r.status === 'confirmed' && endsAt < Date.now() ? 'completed' : r.status) as 'confirmed' | 'completed' | 'cancelled',
      lines: r.price_lines,
      total: Number(r.total),
      paid: Math.min(paid, Number(r.total)),
      dueAtVenue: Math.max(0, Number(r.total) - paid),
      /** Booked with the turf in the app or on the website (else the turf added it). */
      online: r.source !== 'walkin',
      endsAt,
    };
  });
}

async function newPoolCode(c: PoolClient, day: string) {
  for (let i = 0; i < 5; i++) {
    const code = `SP-${day.replaceAll('-', '').slice(2)}-${String(randomInt(0, 10000)).padStart(4, '0')}`;
    if (!(await c.query('select 1 from pool_bookings where code = $1', [code])).rowCount) return code;
  }
  throw new ApiError('internal', 'Could not create a booking code. Try again.');
}
