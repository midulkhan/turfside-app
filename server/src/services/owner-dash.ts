import { randomInt, randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';
import { z } from 'zod';

import { config } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { addDays, dhakaToday, instant, isDayKey, priceFor, sessionsFor, type PriceBand, type SessionSetRow } from '../lib/time';

import { clock as clockOf, sendCancelEmail, sendMovedEmail, sendWalkinTicket, shortDay } from './booking-emails';
import { ticketBookingIds } from './bookings';
import { blocksOf, blockToAdmit, sameTicket, ticketSlots, timesOf, tooEarly, type TicketSlot } from './ticket-groups';
import { onBookingCancelled } from './matches';
import { dayWindow, getOwnedVenueRow, photoUrl, rules, slotRules, type VenueRow } from './venues';
import { waitingOn } from './waitlist';
import { dropUnused } from './media';
import { checkWalkinLimit } from './partner-terms';

/**
 * Owner dashboard (web, and later the owner mobile app): everything under /v1/owner/* beyond
 * the turf profile itself (services/owner.ts). Every query is scoped to turfs this owner owns.
 * Money in responses is taka; times are minutes after the venue day's Dhaka midnight (like the
 * player API), inputs take "HH:MM".
 *
 * Walk-in bookings go through the same tables, pitch lock and exclusion constraint as app
 * bookings, so the two can never overlap, and the player app sees them as booked instantly.
 */

const ACTIVE = "('held','pending','confirmed','checked_in')";
const PAID = "('confirmed','checked_in','completed')";
const taka = (poisha: number | string | null | undefined) => Math.round(Number(poisha ?? 0)) / 100;
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time like "06:00" or "23:30".');
export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export const dayKey = z.string().refine(isDayKey, 'Use a date like 2026-12-16.');
const MAX_RANGE_DAYS = 400;

export async function audit(c: PoolClient | null, actor: string, action: string, entity: string, id: string, data?: unknown) {
  const sql = 'insert into audit_log(actor_id, action, entity, entity_id, data) values ($1,$2,$3,$4,$5)';
  const args = [actor, action, entity, id, data == null ? null : JSON.stringify(data)];
  if (c) await c.query(sql, args);
  else await q(sql, args);
}

/** The owner's turf ids: one, checked, or all of them. */
export async function venueScope(ownerId: string, venueId?: string) {
  if (venueId) {
    const v = await one<{ id: string }>("select id from venues where id = $1 and owner_id = $2 and status <> 'suspended'", [
      venueId,
      ownerId,
    ]);
    if (!v) throw new ApiError('not_found', 'Turf not found.');
    return [v.id];
  }
  return (await q<{ id: string }>("select id from venues where owner_id = $1 and status <> 'suspended'", [ownerId])).map((r) => r.id);
}

function daysBetween(from: string, to: string) {
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000) + 1;
  if (n < 1) throw new ApiError('invalid', '"to" must be on or after "from".');
  if (n > MAX_RANGE_DAYS) throw new ApiError('invalid', `Pick at most ${MAX_RANGE_DAYS} days.`);
  return n;
}

// ── Bookings ─────────────────────────────────────────────────────────────────────────────

type BookingRow = {
  id: string;
  offer_percent?: number | null;
  offer_discount?: string | null;
  order_addons?: { name: string; price: number; qty: number }[] | null;
  order_promo?: string | null;
  promo_code?: string | null;
  order_total?: string | null;
  order_paid?: string | null;
  code: string;
  venue_id: string;
  venue_name: string;
  day: string;
  start_min: number;
  end_min: number;
  status: string;
  source: string;
  total: string;
  pay_mode: string | null;
  paid_online: string | null;
  created_at: Date;
  confirmed_at: Date | null;
  cancelled_at: Date | null;
  checked_in_at: Date | null;
  order_id: string | null;
  user_id: string | null;
  user_name: string | null;
  user_phone: string | null;
  guest_name: string | null;
  guest_phone: string | null;
  guest_email: string | null;
  note: string | null;
  e_gross?: string | null;
  e_commission?: string | null;
  e_net?: string | null;
  e_rate?: number | null;
  e_payout?: string | null;
  e_paid_at?: Date | null;
  series_id?: string | null;
  series_week?: number | null;
  series_weeks?: number | null;
  no_show_at?: Date | null;
  pay_method?: string | null;
};
const BOOKING_SELECT = `
  select b.id, b.code, b.venue_id, v.name venue_name, b.day::text, b.start_min, b.end_min, b.status, b.source, b.total,
         b.pay_mode, b.paid_online, b.created_at, b.confirmed_at, b.cancelled_at, b.checked_in_at, b.order_id, b.user_id,
         u.name user_name, u.phone user_phone, b.guest_name, b.guest_phone, b.guest_email, b.note,
         es.gross e_gross, es.commission e_commission, es.net e_net, es.rate_bp e_rate, es.payout_id e_payout,
         (select paid_at from payouts p where p.id = es.payout_id) e_paid_at,
         b.offer_percent, b.offer_discount,
         b.no_show_at, od.pay_method,
         od.series_id, od.total order_total, od.paid_amount order_paid, od.addons order_addons, od.promo_discount order_promo,
         (select pc.code from promo_codes pc where pc.id = od.promo_id) promo_code,
         case when od.series_id is not null then
           (select count(distinct y.id)::int from orders y join bookings x on x.order_id = y.id where y.series_id = od.series_id and x.day <= b.day) end series_week,
         case when od.series_id is not null then
           (select count(distinct y.id)::int from orders y join bookings x on x.order_id = y.id where y.series_id = od.series_id) end series_weeks
    from bookings b join venues v on v.id = b.venue_id left join users u on u.id = b.user_id
    left join owner_earnings es on es.booking_id = b.id and es.kind = 'sale'
    left join orders od on od.id = b.order_id`;

function bookingOut(b: BookingRow) {
  const ended = instant(b.day, b.end_min).getTime() < Date.now();
  return {
    id: b.id,
    code: b.code,
    venue: { id: b.venue_id, name: b.venue_name },
    day: b.day,
    start: b.start_min,
    end: b.end_min,
    status: b.status === 'confirmed' && ended ? 'completed' : b.status,
    source: b.source as 'app' | 'link' | 'walkin' | 'web',
    amount: taka(b.total),
    /**
     * How the player paid (taka): 'full' in the app, or 'partial' = the turf's amount per slot in the app and
     * `dueAtVenue` to collect at the turf. Walk-ins: everything at the turf, nothing due here.
     */
    payment: {
      mode: (b.source === 'walkin' ? 'full' : (b.pay_mode ?? 'full')) as 'full' | 'partial',
      paidOnline: b.source === 'walkin' ? 0 : taka(b.paid_online ?? b.total),
      dueAtVenue: b.source === 'walkin' ? 0 : taka(Number(b.total) - Number(b.paid_online ?? b.total)),
    },
    /**
     * Walk-ins: the ticket's price, what the customer has paid at the counter, and what's still
     * due (taka). Null for app bookings (see `payment`).
     */
    /** App bookings: extras bought with it, and the promo code used (taka). */
    addons: (b.order_addons ?? []).map((a) => ({ name: a.name, qty: a.qty, price: taka(a.price * a.qty) })),
    promo: b.promo_code ? { code: b.promo_code, discount: taka(b.order_promo ?? 0) } : null,
    /** An automatic discount (offer) on this slot: the percent and the taka it took off. */
    offer: b.offer_percent ? { percent: b.offer_percent, discount: taka(b.offer_discount ?? 0) } : null,
    /** Set when the owner marked that nobody came (the booking and its money are unchanged). */
    noShowAt: b.no_show_at ? b.no_show_at.toISOString() : null,
    /** Walk-ins: how the customer paid at the counter, if the turf said (null = not said). */
    payMethod: (b.source === 'walkin' ? (b.pay_method ?? null) : null) as PayMethod | null,
    balance:
      b.source === 'walkin' && b.order_total != null
        ? {
            total: taka(b.order_total),
            paid: taka(b.order_paid ?? b.order_total),
            due: taka(Math.max(0, Number(b.order_total) - Number(b.order_paid ?? b.order_total))),
          }
        : null,
    // Walk-ins keep the name, phone and email the turf took, even when they matched a player's
    // account (guest: false = the booking is also in that player's app).
    customer:
      b.source === 'walkin'
        ? {
            name: b.guest_name ?? b.user_name ?? 'Walk-in',
            phone: b.guest_phone ?? (b.user_phone ? `+880${b.user_phone}` : null),
            email: b.guest_email,
            guest: !b.user_id,
          }
        : b.user_id
          ? { name: b.user_name ?? 'Player', phone: b.user_phone ? `+880${b.user_phone}` : null, email: null, guest: false }
          : { name: b.guest_name ?? 'Walk-in', phone: b.guest_phone, email: b.guest_email, guest: true },
    note: b.note,
    /**
     * App bookings: the price, TurfSides' commission and what the owner gets (taka, 2 decimals).
     * status: pending (in the next payout), paid, or refunded (cancelled: nothing to get).
     * Null for walk-ins (paid at the turf) and unpaid bookings.
     */
    earning:
      b.e_net == null
        ? null
        : {
            price: taka(b.e_gross),
            commission: taka(b.e_commission),
            youGet: taka(b.e_net),
            commissionPercent: (b.e_rate ?? 0) / 100,
            status: b.status === 'cancelled' ? ('refunded' as const) : b.e_payout ? ('paid' as const) : ('pending' as const),
            paidAt: b.e_payout ? (b.e_paid_at ?? null) : null,
          },
    orderId: b.order_id,
    /** A regular weekly booking: which week this is, of how many. */
    series: b.series_id ? { id: b.series_id, week: b.series_week ?? 1, weeks: b.series_weeks ?? 1 } : null,
    createdAt: b.created_at,
    confirmedAt: b.confirmed_at,
    cancelledAt: b.cancelled_at,
    checkedInAt: b.checked_in_at,
  };
}
export type OwnerBooking = ReturnType<typeof bookingOut>;

type Sibling = {
  id: string;
  order_id: string;
  day: string;
  start: number;
  end: number;
  status: string;
  total: string;
  paid_online: string | null;
};

/**
 * Adds each booking's whole ticket (every slot paid together is one ticket with one QR):
 *  times   — its time blocks (back-to-back slots merged), what the apps list
 *  slotIds — every slot on it
 * With `whole`, the amount, payment and status are the ticket's too (the grouped list).
 */
async function withTickets(items: OwnerBooking[], whole = false) {
  const orders = [...new Set(items.map((b) => b.orderId).filter((x): x is string => !!x))];
  const sib = orders.length
    ? await q<Sibling>(
        `select id, order_id, day::text, start_min as start, end_min as "end", status, total, paid_online from bookings
          where order_id = any($1::uuid[]) and status in ('confirmed','checked_in','completed','cancelled') order by day, start_min`,
        [orders],
      )
    : [];
  // App money per slot (after commission): a ticket's "you get" is all its slots, not the first.
  const slotIds = sib.map((x) => x.id);
  const sales =
    whole && slotIds.length
      ? await q<{ booking_id: string; gross: string; commission: string; net: string; payout_id: string | null }>(
          "select booking_id, gross, commission, net, payout_id from owner_earnings where booking_id = any($1::uuid[]) and kind = 'sale'",
          [slotIds],
        )
      : [];
  const now = Date.now();
  return items.map((b) => {
    const mine = b.orderId ? sib.filter((x) => x.order_id === b.orderId && sameTicket(x, b)) : [];
    if (mine.length < 2) return { ...b, times: [{ day: b.day, start: b.start, end: b.end }], slotIds: [b.id] };
    const times = timesOf(mine);
    const base = { ...b, day: times[0]!.day, start: times[0]!.start, end: times[0]!.end, times, slotIds: mine.map((x) => x.id) };
    if (!whole) return base;
    const total = mine.reduce((n, x) => n + Number(x.total), 0);
    const online = mine.reduce((n, x) => n + Number(x.paid_online ?? x.total), 0);
    const ahead = mine.some((x) => x.status === 'confirmed' && instant(x.day, x.end).getTime() >= now);
    const status =
      b.status === 'cancelled'
        ? 'cancelled'
        : ahead
          ? 'confirmed'
          : mine.some((x) => x.status === 'checked_in')
            ? 'checked_in'
            : 'completed';
    const own = sales.filter((x) => mine.some((m) => m.id === x.booking_id));
    const earning =
      b.earning && own.length
        ? {
            ...b.earning,
            price: taka(own.reduce((n, x) => n + Number(x.gross), 0)),
            commission: taka(own.reduce((n, x) => n + Number(x.commission), 0)),
            youGet: taka(own.reduce((n, x) => n + Number(x.net), 0)),
            // Paid out once every slot is; until then it's in the next payout.
            status:
              b.earning.status === 'refunded' ? b.earning.status : own.every((x) => x.payout_id) ? ('paid' as const) : ('pending' as const),
          }
        : b.earning;
    return {
      ...base,
      status,
      earning,
      amount: taka(total),
      payment: b.source === 'walkin' ? b.payment : { ...b.payment, paidOnline: taka(online), dueAtVenue: taka(total - online) },
    };
  });
}

/**
 * SQL: a booking's customer key (bookings b, users u): the last 10 digits of their phone, so the
 * same person in the app and at the counter is one customer; else their email, account or booking.
 */
export const CUSTOMER_KEY = `coalesce(
  nullif(right(regexp_replace(coalesce(case when b.source = 'walkin' then b.guest_phone end, u.phone, b.guest_phone, ''), '[^0-9]', '', 'g'), 10), ''),
  lower(b.guest_email), b.user_id::text, b.id::text)`;

export const bookingQuery = z.object({
  venueId: z.string().max(60).optional(),
  from: dayKey.optional(),
  to: dayKey.optional(),
  status: z.enum(['all', 'upcoming', 'confirmed', 'checked_in', 'completed', 'cancelled']).default('all'),
  /** 'app' = every online booking (phone apps and website); 'mobile' = phone apps only; 'web' = website only. */
  source: z.enum(['all', 'app', 'mobile', 'web', 'walkin']).default('all'),
  q: z.string().trim().max(60).optional(),
  /** One customer's bookings: their key from /v1/owner/customers. */
  customer: z.string().trim().max(300).optional(),
  sort: z.enum(['day_asc', 'day_desc', 'created_desc']).default('day_desc'),
  cursor: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  /** ticket = one item per ticket (all slots paid together), with its times; left out = one per slot. */
  group: z.enum(['slot', 'ticket']).default('slot'),
});

/** SQL for the turf bookings a filter matches (bookings b, users u), and its arguments. */
export function bookingWhere(venues: string[], f: z.infer<typeof bookingQuery>) {
  const where: string[] = ['b.venue_id = any($1::text[])', `b.status in ('confirmed','checked_in','completed','cancelled')`];
  const args: unknown[] = [venues];
  const arg = (v: unknown) => {
    args.push(v);
    return `$${args.length}`;
  };
  if (f.from) where.push(`b.day >= ${arg(f.from)}::date`);
  if (f.to) where.push(`b.day <= ${arg(f.to)}::date`);
  // "completed" = played: checked in, or confirmed and already over.
  const endTs = 'upper(b.during)';
  if (f.status === 'upcoming') where.push(`b.status in ('confirmed','checked_in') and ${endTs} >= now()`);
  else if (f.status === 'confirmed') where.push(`b.status = 'confirmed' and ${endTs} >= now()`);
  else if (f.status === 'completed')
    where.push(`(b.status = 'completed' or (b.status in ('confirmed','checked_in') and ${endTs} < now()))`);
  else if (f.status !== 'all') where.push(`b.status = ${arg(f.status)}`);
  if (f.customer) where.push(`${CUSTOMER_KEY} = ${arg(f.customer)}`);
  if (f.source === 'walkin') where.push(`b.source = 'walkin'`);
  else if (f.source === 'app') where.push(`b.source <> 'walkin'`);
  else if (f.source === 'mobile') where.push(`b.source not in ('walkin', 'web')`);
  else if (f.source === 'web') where.push(`b.source = 'web'`);
  if (f.q) {
    const like = arg(`%${f.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    where.push(
      `(b.code ilike ${like} or u.name ilike ${like} or u.phone ilike ${like} or b.guest_name ilike ${like} or b.guest_phone ilike ${like} or b.guest_email ilike ${like})`,
    );
  }
  let w = where.join(' and ');
  // Grouped: keep each ticket's first matching slot (the rest of the ticket is added after).
  if (f.group === 'ticket')
    w = `b.id in (select id from (select b.id, row_number() over (partition by coalesce(b.order_id, b.id), (b.status = 'cancelled') order by b.day, b.start_min) rn
                    from bookings b left join users u on u.id = b.user_id where ${w}) t where rn = 1)`;
  return { w, args, arg };
}

/** These bookings as whole tickets, in no particular order (the list with the pool, services/pools.ts). */
export async function ticketsById(ids: string[]) {
  return ids.length ? withTickets((await q<BookingRow>(`${BOOKING_SELECT} where b.id = any($1::uuid[])`, [ids])).map(bookingOut), true) : [];
}

export async function listBookings(ownerId: string, f: z.infer<typeof bookingQuery>) {
  const venues = await venueScope(ownerId, f.venueId);
  if (!venues.length) return { items: [], total: 0, nextCursor: null };
  const { w, args, arg } = bookingWhere(venues, f);
  const order =
    f.sort === 'day_asc' ? 'b.day, b.start_min' : f.sort === 'created_desc' ? 'b.created_at desc' : 'b.day desc, b.start_min desc';
  const [rows, count] = await Promise.all([
    q<BookingRow>(`${BOOKING_SELECT} where ${w} order by ${order}, b.id offset ${arg(f.cursor)} limit ${arg(f.limit + 1)}`, args),
    one<{ n: number }>(
      `select count(*)::int n from bookings b left join users u on u.id = b.user_id where ${w}`,
      args.slice(0, args.length - 2),
    ),
  ]);
  return {
    items: await withTickets(rows.slice(0, f.limit).map(bookingOut), f.group === 'ticket'),
    total: count?.n ?? 0,
    nextCursor: rows.length > f.limit ? f.cursor + f.limit : null,
  };
}

/** One booking. whole = as its ticket (all slots paid together); false = just this slot. */
export async function getBooking(ownerId: string, id: string, whole = true) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Booking not found.');
  const b = await one<BookingRow>(`${BOOKING_SELECT} where b.id = $1 and v.owner_id = $2`, [id, ownerId]);
  if (!b || !['confirmed', 'checked_in', 'completed', 'cancelled'].includes(b.status))
    throw new ApiError('not_found', 'Booking not found.');
  return (await withTickets([bookingOut(b)], whole))[0]!;
}

/**
 * What cancelling this ticket now would give back to the player (taka), exactly as cancelBooking
 * marks it: what they paid in the app for the times not yet over, at most the payment. Null when
 * nothing was paid in the app (walk-ins, or nothing left to refund).
 */
export async function refundIfCancelled(ownerId: string, id: string) {
  const ids = await ticketBookingIds(id);
  const r = await one<{ back: string; paid: string | null; all: boolean; pool: string }>(
    `select coalesce(sum(coalesce(b.paid_online, b.total)) filter (where b.status = 'confirmed' and upper(b.during) > now()), 0) back,
            (select max(p.amount) from payments p where p.booking_id = any($1::uuid[]) and p.status = 'completed') paid,
            -- every time still on the ticket would be cancelled: the whole payment goes back (fee too)
            bool_and(b.status = 'cancelled' or (b.status = 'confirmed' and upper(b.during) > now()))
              and not exists (select 1 from pool_bookings p where p.order_id = any(array_agg(b.order_id)) and p.source <> 'walkin' and p.status = 'confirmed'
                               and (p.came > 0 or upper(p.during) <= now())) "all",
            -- The swimming pool paid with it that would be cancelled too (no turf time left on its day).
            coalesce((select sum(p.paid_online) from pool_bookings p where p.order_id = any(array_agg(b.order_id)) and p.source <> 'walkin' and p.status = 'confirmed'
                        and p.came = 0 and upper(p.during) > now()
                        and not exists (select 1 from bookings x where x.order_id = p.order_id and x.day = p.day and x.status not in ('cancelled', 'expired')
                                          and not (x.status = 'confirmed' and upper(x.during) > now()))), 0) pool
       from bookings b join venues v on v.id = b.venue_id where v.owner_id = $2 and b.id = any($1::uuid[])`,
    [ids, ownerId],
  );
  if (!r?.paid) return null;
  const amount = r.all ? Number(r.paid) : Math.min(Number(r.back) + Number(r.pool), Number(r.paid));
  return { amount: taka(amount), whole: amount >= Number(r.paid) };
}

// ── Day sheet: the day as it really is ───────────────────────────────────────────────────
//
// Each booking appears ONCE, at the time it was booked, with the amount it was booked for — even if
// the owner has since changed the sessions (a 4:40–6:40 booking stays 4:40–6:40). The current
// sessions fill the rest of the day: a session that any booking overlaps can't be sold, so it is not
// listed separately. Counts and revenue use the same rules as the overview (bookings of this day,
// confirmed / checked in / completed, by amount charged).

const SHEET_STATUSES = "('held','pending','confirmed','checked_in','completed')";

export async function daySheet(ownerId: string, venueId: string, day: string) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  const from = instant(day, 0);
  const to = instant(day, Math.max(dayWindow(v, day).to, 1440) + 60);
  const [bookings, blocks] = await Promise.all([
    q<BookingRow & { s: Date; e: Date }>(
      `${BOOKING_SELECT.replace('select b.id,', 'select lower(b.during) s, upper(b.during) e, b.id,')}
        where b.pitch_id = $1 and b.during && tstzrange($2, $3) and b.status in ${SHEET_STATUSES}
          and not (b.status in ('held','pending') and b.hold_expires_at < now())
        order by lower(b.during)`,
      [v.pitch_id, from, to],
    ),
    q<{ id: string; s: Date; e: Date; reason: string | null; kind: string; tournament_id: string | null; hold_name: string | null; hold_phone: string | null }>(
      'select id, lower(during) s, upper(during) e, reason, kind, tournament_id, hold_name, hold_phone from venue_blocks where pitch_id = $1 and during && tstzrange($2, $3) order by lower(during)',
      [v.pitch_id, from, to],
    ),
  ]);
  const base = from.getTime();
  const rel = (d: Date) => Math.round((d.getTime() - base) / 60_000);
  const now = Date.now();
  const prices = rules(v);

  type Row = {
    kind: 'booking' | 'session';
    start: number;
    end: number;
    /** Booking rows: the amount booked for. Session rows: today's price for that session. */
    price: number;
    status: 'available' | 'held' | 'booked' | 'checked_in' | 'blocked';
    past: boolean;
    booking: ReturnType<typeof bookingOut> | null;
    /** holdName/holdPhone: who a 'reserved' slot is kept for. */
    block: { id: string; reason: string | null; kind: string; tournamentId: string | null; holdName: string | null; holdPhone: string | null } | null;
    /** Set when this booking belongs to another day's sheet (a late session running past midnight). */
    bookedFor: string | null;
    /** Booking rows: today's sessions it overlaps without matching them (they can't be sold). */
    covers: { start: number; end: number }[];
    /** Booking rows: players waiting to hear if it frees up. */
    waiting: number;
  };
  const waiting = await waitingOn(v.id, day);
  const rows: Row[] = [];

  for (const b of bookings) {
    const held = b.status === 'held' || b.status === 'pending';
    rows.push({
      kind: 'booking',
      start: rel(b.s),
      end: rel(b.e),
      price: taka(b.total),
      status: held ? 'held' : b.status === 'checked_in' ? 'checked_in' : 'booked',
      past: b.e.getTime() < now,
      // Who is paying stays private until they've paid.
      booking: held ? null : bookingOut(b),
      block: null,
      bookedFor: b.day === day ? null : b.day,
      covers: [],
      waiting: b.day === day ? (waiting.get(b.start_min) ?? 0) : 0,
    });
  }
  let scheduled = 0;
  for (const s of sessionsFor(slotRules(v), day)) {
    scheduled++;
    const a = instant(day, s.start).getTime();
    const e = instant(day, s.end).getTime();
    const hits = bookings.flatMap((x, i) => (x.s.getTime() < e && x.e.getTime() > a ? [i] : []));
    if (hits.length) {
      // Taken: the booking row shows it. Say so when the times differ (sessions changed after booking).
      for (const i of hits) if (rows[i]!.start !== s.start || rows[i]!.end !== s.end) rows[i]!.covers.push({ start: s.start, end: s.end });
      continue;
    }
    const bl = blocks.find((x) => x.s.getTime() < e && x.e.getTime() > a);
    rows.push({
      kind: 'session',
      start: s.start,
      end: s.end,
      price: taka(priceFor(prices, day, s)),
      status: bl ? 'blocked' : 'available',
      past: e < now,
      booking: null,
      block: bl
        ? { id: bl.id, reason: bl.reason, kind: bl.kind, tournamentId: bl.tournament_id, holdName: bl.hold_name, holdPhone: bl.hold_phone }
        : null,
      bookedFor: null,
      covers: [],
      waiting: 0,
    });
  }
  rows.sort((x, y) => x.start - y.start || (x.kind === 'booking' ? -1 : 1));

  // Same rule as the overview chart: this day's bookings that are confirmed, checked in or completed.
  const paid = bookings.filter((b) => b.day === day && ['confirmed', 'checked_in', 'completed'].includes(b.status));
  return {
    venue: { id: v.id, name: v.name, status: v.status },
    day,
    sessions: rows,
    summary: {
      /** Sessions in today's schedule. */
      total: scheduled,
      /** Bookings for this day (each counted once, however long it is). */
      booked: paid.length,
      bookedHours: Math.round((paid.reduce((n, b) => n + (b.end_min - b.start_min), 0) / 60) * 10) / 10,
      /** Players paying right now (held for a few minutes). */
      held: rows.filter((r) => r.status === 'held').length,
      /** Sessions you closed (reserved ones included). */
      blocked: rows.filter((r) => r.kind === 'session' && r.status === 'blocked').length,
      /** Of those, sessions kept for someone who phoned. */
      reserved: rows.filter((r) => r.kind === 'session' && r.status === 'blocked' && r.block?.kind === 'reserved').length,
      /** Sessions players can still book. */
      available: rows.filter((r) => r.kind === 'session' && r.status === 'available' && !r.past).length,
      /** Amount booked for this day (the turf's price; the TurfSides service fee is not included). */
      revenue: taka(paid.reduce((n, b) => n + Number(b.total), 0)),
    },
  };
}

// ── Walk-in / phone bookings ─────────────────────────────────────────────────────────────

/** A Bangladesh mobile number in any usual form → "+8801XXXXXXXXX". */
export const guestPhone = z
  .string({ message: 'Enter the customer’s phone number.' })
  .max(30)
  .transform((v) => {
    let d = v.replace(/\D/g, '');
    if (d.startsWith('880')) d = d.slice(3);
    if (d.startsWith('0')) d = d.slice(1);
    return d;
  })
  .refine((d) => /^1[3-9]\d{8}$/.test(d), 'Enter a valid Bangladesh mobile number, like 01712345678.')
  .transform((d) => `+880${d}`);
const guestEmail = z.string({ message: 'Enter the customer’s email.' }).trim().toLowerCase().max(254).email('Enter a valid email address.');
export const PAY_METHODS = ['cash', 'bkash', 'nagad', 'card', 'bank'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export const walkinInput = z.object({
  venueId: z.string().max(60),
  day: dayKey,
  /** Session starts (minutes) from the day sheet; back-to-back or not, up to 8. */
  starts: z.array(z.number().int().min(0).max(2880)).min(1).max(8),
  /**
   * Sessions on other dates too. Everything picked is one booking: one ticket, one QR code, one email,
   * made all together or not at all (like a player's booking over several dates). Not with repeatWeeks.
   */
  moreDays: z
    .array(z.object({ day: dayKey, starts: z.array(z.number().int().min(0).max(2880)).min(1).max(8) }))
    .max(29, 'Book up to 30 dates at a time.')
    .optional(),
  guestName: z.string().trim().min(2).max(80),
  guestPhone,
  /**
   * Optional (since Dec 2026): with it the ticket is emailed, and a TurfSides account with that
   * email gets the booking. Left out or '' = no email; the owner can still share the ticket link.
   */
  guestEmail: z.preprocess((x) => (typeof x === 'string' && !x.trim() ? undefined : x), guestEmail.optional()),
  /** How the customer paid at the counter. Left out = not said. */
  payMethod: z.enum(PAY_METHODS).optional(),
  /** Total actually charged, in taka (discounts); left out = the listed prices. */
  amount: z.number().min(0).max(1_000_000).optional(),
  note: z.string().trim().max(300).optional(),
  /** A regular booking: the same times every week for this many weeks (this week included). */
  repeatWeeks: z.number().int().min(1).max(26).optional(),
  /**
   * Taka the customer paid now (an advance); the rest is due at the turf. Left out = paid in full.
   * A weekly booking: this is for the first week; later weeks follow `laterWeeks`.
   */
  paid: z.number().min(0).max(1_000_000).optional(),
  /**
   * A weekly booking: 'paid' = the customer paid for every later week now; 'due' = each later week is
   * paid at the turf that week. Left out (older apps): paid unless `paid` was given.
   */
  laterWeeks: z.enum(['paid', 'due']).optional(),
  /** Book a slot that was reserved for this customer: that reservation is removed in the same step. */
  releaseBlockId: z.string().uuid().optional(),
});

/**
 * The TurfSides player this walk-in is for, if they have an account: matched by email only. Sign-up
 * proves the email with a code; a player's phone isn't verified, so matching on it could hand a
 * walk-in (and its QR pass) to whoever typed that number (the same rule as claimWalkins). Null = a
 * guest; they still get the ticket by email, and it joins their account if they sign up with it.
 */
async function playerFor(c: PoolClient | null, _phone: string | null, email: string | null) {
  if (!email) return null;
  const sql = 'select id from users where deleted_at is null and email_canonical = ts_canonical_email($1) limit 1';
  const args = [email.toLowerCase()];
  const r = c ? (await c.query<{ id: string }>(sql, args)).rows[0] : await one<{ id: string }>(sql, args);
  return r?.id ?? null;
}

async function newCode(c: PoolClient, day: string) {
  for (let i = 0; i < 5; i++) {
    const code = `TS-${day.replaceAll('-', '').slice(2)}-${String(randomInt(0, 10000)).padStart(4, '0')}`;
    if (!(await c.query('select 1 from bookings where code = $1', [code])).rowCount) return code;
  }
  throw new ApiError('internal', 'Could not create a booking code. Try again.');
}

/** `actorId`: who added it (the owner, or a staff member working for them). */
/**
 * A walk-in this Idempotency-Key already made: the first week's ticket and its weekly series. A weekly
 * booking also keeps what was asked (`body`) until every week has been tried (`done`), so a retry after
 * a lost answer or a crash part-way finishes the missing weeks instead of stopping at the first.
 */
type Skipped = { day: string; reason: string }[];
type WalkinKey = { bookingId?: string; seriesId?: string | null; body?: z.infer<typeof walkinInput>; done?: boolean; skipped?: Skipped };
class AlreadyMade extends Error {
  constructor(readonly stored: WalkinKey) {
    super('already made');
  }
}
export const IDEM_KEY = /^[A-Za-z0-9_-]{8,100}$/;
type KeyRow = { user_id: string | null; route: string; response: WalkinKey };
function sameCaller(prev: KeyRow | undefined, actorId: string) {
  if (prev && (prev.user_id !== actorId || prev.route !== 'owner-walkin')) throw new ApiError('conflict', 'This request key was already used.');
}
type WalkinResult = {
  bookings: Awaited<ReturnType<typeof getBooking>>[];
  series?: { id: string; weeks: number; skipped: Skipped };
};
async function replayWalkin(ownerId: string, stored: WalkinKey, actorId: string, key: string): Promise<WalkinResult> {
  // Keys saved before Dec 2026 hold the whole answer.
  if (!stored.bookingId) return stored as unknown as WalkinResult;
  let skipped = stored.skipped ?? [];
  if (stored.seriesId && stored.body && !stored.done) {
    // The weekly series was cut short: try the weeks that aren't there yet.
    const v = await getOwnedVenueRow(ownerId, stored.body.venueId);
    skipped = await laterWeeks(ownerId, v, stored.body, stored.seriesId, actorId, key);
  }
  const weeks = stored.seriesId ? Number((await one<{ n: string }>('select count(*) n from orders where series_id = $1', [stored.seriesId]))?.n ?? 1) : 0;
  return { bookings: [await getBooking(ownerId, stored.bookingId)], ...(stored.seriesId ? { series: { id: stored.seriesId, weeks, skipped } } : {}) };
}

/** Whether weeks 2..n of a weekly walk-in are already paid (else all due at the turf). */
const laterPaid = (b: z.infer<typeof walkinInput>) => (b.laterWeeks ? b.laterWeeks === 'paid' : b.paid == null);

/**
 * Weeks 2..n of a weekly walk-in: each its own booking; a week that's taken or closed is skipped and
 * reported. A week the series already has is left as it is, so running this again only fills gaps.
 * With a key, the outcome is saved on it once every week has been tried.
 */
async function laterWeeks(
  ownerId: string,
  v: Awaited<ReturnType<typeof getOwnedVenueRow>>,
  b: z.infer<typeof walkinInput>,
  seriesId: string,
  actorId: string,
  key?: string,
) {
  const skipped: Skipped = [];
  for (let k = 1; k < (b.repeatWeeks ?? 1); k++) {
    const day = addDays(b.day, 7 * k);
    try {
      await walkinOn(ownerId, v, b, day, seriesId, laterPaid(b) ? null : 0, actorId);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      skipped.push({ day, reason: e.message });
    }
  }
  if (key)
    await q(`update idempotency_keys set response = response || $2::jsonb where key = $1`, [key, JSON.stringify({ done: true, skipped })]);
  return skipped;
}

/**
 * `key`: the app's Idempotency-Key. It is saved in the first week's own transaction, so a retry after
 * a lost answer gets the walk-in that was made, never a second one.
 */
export async function createWalkin(ownerId: string, b: z.infer<typeof walkinInput>, actorId: string = ownerId, key?: string): Promise<WalkinResult> {
  if (key && !IDEM_KEY.test(key)) throw new ApiError('invalid', 'Invalid Idempotency-Key header.');
  if (key) {
    const prev = await one<KeyRow>('select user_id, route, response from idempotency_keys where key = $1', [key]);
    sameCaller(prev ?? undefined, actorId);
    if (prev) return replayWalkin(ownerId, prev.response, actorId, key);
  }
  const v = await getOwnedVenueRow(ownerId, b.venueId);
  const today = dhakaToday();
  const days = [b.day, ...(b.moreDays ?? []).map((d) => d.day)];
  if (days.some((d) => d < addDays(today, -7) || d > addDays(today, config.BOOKING_HORIZON_DAYS)))
    throw new ApiError('invalid', 'Pick a date within the booking window.');
  if (new Set(days).size < days.length) throw new ApiError('invalid', 'Each date can be in the booking once.');
  const weeks = b.repeatWeeks ?? 1;
  if (weeks > 1 && days.length > 1) throw new ApiError('invalid', 'A weekly booking repeats one date. Pick one date, or book without repeating.');
  const seriesId = weeks > 1 ? randomUUID() : null;
  // The first week must work (errors go back to the owner as they are).
  let ids: string[];
  try {
    ids = await walkinOn(ownerId, v, b, b.day, seriesId, b.paid == null ? null : Math.round(b.paid * 100), actorId, key);
  } catch (e) {
    if (e instanceof AlreadyMade) return replayWalkin(ownerId, e.stored, actorId, key!); // the same key, at the same moment
    throw e;
  }
  const skipped = seriesId ? await laterWeeks(ownerId, v, b, seriesId, actorId, key) : [];
  // The customer's ticket email (with the PDF): in the background, so the owner isn't kept waiting.
  // A weekly booking emails the first week now; the rest are in the app and on the reminder.
  void sendWalkinTicket(ids);
  // All the slots are one ticket (one QR, one link): returned once, with every time on it.
  return {
    bookings: [await getBooking(ownerId, ids[0]!)],
    ...(seriesId ? { series: { id: seriesId, weeks: weeks - skipped.length, skipped } } : {}),
  };
}

/** One walk-in (one order, one ticket) on `day` (and any `moreDays`), at the session starts the owner picked. */
export async function walkinOn(
  ownerId: string,
  v: Awaited<ReturnType<typeof getOwnedVenueRow>>,
  b: z.infer<typeof walkinInput>,
  day: string,
  seriesId: string | null,
  /** Poisha paid so far; null = paid in full. */
  paid: number | null = null,
  /** Who added it (the owner, or their staff member). */
  actorId: string = ownerId,
  /** Idempotency-Key to save with this week (the first week only). */
  key?: string,
  /** Already inside a transaction (a turf + pool package): book in it, all or nothing. */
  client?: PoolClient,
) {
  const prices = rules(v);
  const picks = [{ day, starts: b.starts }, ...(b.moreDays ?? [])]
    .flatMap((d) => {
      const sessions = sessionsFor(slotRules(v), d.day);
      return [...new Set(d.starts)].map((start) => {
        const s = sessions.find((x) => x.start === start);
        if (!s) throw new ApiError('invalid', 'One of those sessions does not exist any more. Reload and pick again.');
        return { ...s, day: d.day, price: priceFor(prices, d.day, s), from: instant(d.day, s.start), to: instant(d.day, s.end) };
      });
    })
    .sort((x, y) => x.from.getTime() - y.from.getTime());
  // With several dates, an error says which one.
  const on = (p: { day: string }) => (b.moreDays?.length ? `${shortDay(p.day)}: ` : '');
  const listed = picks.reduce((n, p) => n + p.price, 0);
  const charged = b.amount == null ? listed : Math.round(b.amount * 100);
  // Spread a discount over the slots (last slot takes the rounding).
  const shares = picks.map((p) => (listed ? Math.floor((p.price * charged) / listed) : Math.floor(charged / picks.length)));
  shares[shares.length - 1]! += charged - shares.reduce((n, x) => n + x, 0);

  const run = async (c: PoolClient) => {
    if (key) {
      await c.query('select pg_advisory_xact_lock(hashtextextended($1, 727))', [`idem:${key}`]);
      const prev = (await c.query<KeyRow>('select user_id, route, response from idempotency_keys where key = $1', [key])).rows[0];
      sameCaller(prev, actorId);
      if (prev) throw new AlreadyMade(prev.response);
    }
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pitch:${v.pitch_id}`]);
    if (seriesId && !key) {
      // A later week this series already has (a retry finishing the series): keep it.
      const have = await c.query<{ id: string }>(
        `select b.id from bookings b join orders o on o.id = b.order_id where o.series_id = $1 and b.day = $2 order by b.start_min`,
        [seriesId, day],
      );
      if (have.rowCount) return have.rows.map((r) => r.id);
    }
    await checkWalkinLimit(c, ownerId, v.id); // the turf's or partner's walk-in limit (set by TurfSides)
    // The slot was reserved for this customer: the reservation gives way to the booking (only a reservation, never a closure).
    if (b.releaseBlockId)
      await c.query("delete from venue_blocks where id = $1 and pitch_id = $2 and kind = 'reserved' and tournament_id is null", [
        b.releaseBlockId,
        v.pitch_id,
      ]);
    const player = await playerFor(c, b.guestPhone, b.guestEmail ?? null);
    // One order for everything picked: one ticket, one QR code and one link for all the times.
    const order = (
      await c.query<{ id: string }>(
        `insert into orders (user_id, venue_id, status, price_lines, total, confirmed_at, source, created_by, series_id, paid_amount, pay_method)
         values ($1, $2, 'confirmed', $3, $4, now(), 'walkin', $5, $6, $7, $8) returning id`,
        [
          player,
          v.id,
          JSON.stringify([{ label: 'Walk-in booking', amount: charged }]),
          charged,
          actorId,
          seriesId,
          paid == null || paid >= charged ? null : paid,
          b.payMethod ?? null,
        ],
      )
    ).rows[0]!.id;
    const out: string[] = [];
    for (const [i, p] of picks.entries()) {
      await c.query(
        "update bookings set status = 'expired' where pitch_id = $1 and status = 'held' and hold_expires_at < now() and during && tstzrange($2, $3)",
        [v.pitch_id, p.from, p.to],
      );
      const blocked = await c.query('select 1 from venue_blocks where pitch_id = $1 and during && tstzrange($2, $3) limit 1', [
        v.pitch_id,
        p.from,
        p.to,
      ]);
      if (blocked.rowCount) throw new ApiError('slot_taken', `${on(p)}That time is closed. Remove the closure first.`);
      const code = await newCode(c, p.day);
      try {
        const r = await c.query<{ id: string }>(
          `insert into bookings (code, user_id, venue_id, pitch_id, day, start_min, end_min, during, status, source, price_lines, total,
                                 confirmed_at, guest_name, guest_phone, note, created_by, guest_email, order_id)
           values ($1, $16, $2, $3, $4, $5, $6, tstzrange($7, $8), 'confirmed', 'walkin', $9, $10, now(), $11, $12, $13, $14, $15, $17) returning id`,
          [
            code,
            v.id,
            v.pitch_id,
            p.day,
            p.start,
            p.end,
            p.from,
            p.to,
            JSON.stringify([{ label: 'Walk-in booking', amount: shares[i] }]),
            shares[i],
            b.guestName,
            b.guestPhone,
            b.note || null,
            actorId,
            b.guestEmail ?? null,
            player,
            order,
          ],
        );
        out.push(r.rows[0]!.id);
      } catch (e) {
        if ((e as { code?: string }).code === '23P01')
          throw new ApiError('slot_taken', `${on(p)}Someone just booked that time. Pick another session.`);
        throw e;
      }
    }
    await audit(c, actorId, 'booking.walkin', 'venue', v.id, {
      day: day,
      starts: picks.filter((p) => p.day === day).map((p) => p.start),
      ...(b.moreDays?.length ? { moreDays: b.moreDays } : {}),
      amount: charged / 100,
      player: !!player,
    });
    if (key) await c.query('insert into idempotency_keys(key, user_id, route, response) values ($1,$2,$3,$4)', [key, actorId, 'owner-walkin', JSON.stringify(seriesId ? { bookingId: out[0], seriesId, body: b, done: false } : { bookingId: out[0], seriesId })]);
    return out;
  };
  return client ? run(client) : tx(run);
}

// ── Edit a walk-in ────────────────────────────────────────────────────────────────────────
// Only bookings the owner added (source = 'walkin'). App bookings were paid by a player through
// the app and can't be changed here — they can only be cancelled (with a refund).

export const walkinEditInput = z
  .object({
    guestName: z.string().trim().min(2).max(80).optional(),
    guestPhone: guestPhone.optional(),
    guestEmail: guestEmail.optional(),
    note: z.string().trim().max(300).optional(),
    /** Amount charged, in taka. */
    amount: z.number().min(0).max(1_000_000).optional(),
    /** Move to another session: the session's start (minutes) on `day`. */
    day: dayKey.optional(),
    start: z.number().int().min(0).max(2880).optional(),
  })
  .strict()
  .refine((x) => (x.day === undefined) === (x.start === undefined), { message: 'Send both day and start to move a booking.' });

export async function updateWalkin(ownerId: string, id: string, e: z.infer<typeof walkinEditInput>, actorId: string = ownerId) {
  const b = await getBooking(ownerId, id, false);
  if (b.source !== 'walkin') throw new ApiError('forbidden', 'Only bookings you added can be edited. App bookings can only be cancelled.');
  if (b.status === 'cancelled') throw new ApiError('conflict', 'This booking was cancelled.');
  const moving = e.day !== undefined && (e.day !== b.day || e.start !== b.start);
  if (moving && b.status === 'checked_in') throw new ApiError('conflict', 'This booking is checked in, so its time can’t change.');

  // A ticket can hold several slots (one QR). The amount is the whole ticket's; a ticket with more
  // than one time can't be moved as one piece here (cancel it and add a new walk-in instead).
  const ticket = await ticketBookingIds(id);
  if (moving && ticket.length > 1)
    throw new ApiError('invalid', 'This ticket has more than one time, so it can’t be moved. Cancel it and add a new walk-in.');
  const v = await getOwnedVenueRow(ownerId, b.venue.id);
  // A new phone or email: the booking follows whichever TurfSides account they now belong to.
  const contactChanged =
    (e.guestPhone !== undefined && e.guestPhone !== b.customer.phone) || (e.guestEmail !== undefined && e.guestEmail !== b.customer.email);
  let slot: { start: number; end: number; from: Date; to: Date } | null = null;
  if (moving) {
    const today = dhakaToday();
    if (e.day! < addDays(today, -7) || e.day! > addDays(today, config.BOOKING_HORIZON_DAYS))
      throw new ApiError('invalid', 'Pick a date within the booking window.');
    const s = sessionsFor(slotRules(v), e.day!).find((x) => x.start === e.start);
    if (!s) throw new ApiError('invalid', 'That session does not exist on that day. Reload and pick again.');
    slot = { start: s.start, end: s.end, from: instant(e.day!, s.start), to: instant(e.day!, s.end) };
  }

  await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pitch:${v.pitch_id}`]);
    if (slot) {
      await c.query(
        "update bookings set status = 'expired' where pitch_id = $1 and status = 'held' and hold_expires_at < now() and during && tstzrange($2, $3)",
        [v.pitch_id, slot.from, slot.to],
      );
      const blocked = await c.query('select 1 from venue_blocks where pitch_id = $1 and during && tstzrange($2, $3) limit 1', [
        v.pitch_id,
        slot.from,
        slot.to,
      ]);
      if (blocked.rowCount) throw new ApiError('slot_taken', 'That time is closed. Remove the closure first.');
    }
    const amount = e.amount === undefined ? null : Math.round(e.amount * 100);
    try {
      const r = await c.query(
        `update bookings b set
            guest_name  = coalesce($3, guest_name),
            guest_phone = case when $4::boolean then nullif($5, '') else guest_phone end,
            guest_email = case when $13::boolean then $14 else guest_email end,
            user_id     = case when $15::boolean then $16::uuid else b.user_id end,
            note        = case when $6::boolean then nullif($7, '') else note end,
            day         = coalesce($8::date, day),
            start_min   = coalesce($9::int, start_min),
            end_min     = coalesce($10::int, end_min),
            during      = case when $11::timestamptz is null then during else tstzrange($11, $12) end
          from venues v
         where v.id = b.venue_id and v.owner_id = $2 and b.id = $1 and b.source = 'walkin' and b.status <> 'cancelled'`,
        [
          id,
          ownerId,
          e.guestName ?? null,
          e.guestPhone !== undefined,
          e.guestPhone ?? null,
          e.note !== undefined,
          e.note ?? null,
          slot ? e.day : null,
          slot?.start ?? null,
          slot?.end ?? null,
          slot?.from ?? null,
          slot?.to ?? null,
          e.guestEmail !== undefined,
          e.guestEmail ?? null,
          contactChanged,
          contactChanged ? await playerFor(c, e.guestPhone ?? b.customer.phone, e.guestEmail ?? b.customer.email) : null,
        ],
      );
      if (!r.rowCount) throw new ApiError('conflict', 'This booking can no longer be edited.');
      // Contact details are the ticket's: every slot on it follows.
      if (ticket.length > 1 && (e.guestName !== undefined || e.guestPhone !== undefined || e.guestEmail !== undefined || e.note !== undefined))
        await c.query(
          `update bookings o set guest_name = b.guest_name, guest_phone = b.guest_phone, guest_email = b.guest_email, user_id = b.user_id, note = b.note
             from bookings b where b.id = $1 and o.id = any($2::uuid[]) and o.id <> $1 and o.status <> 'cancelled'`,
          [id, ticket],
        );
      if (contactChanged && b.orderId)
        await c.query("update orders set user_id = (select user_id from bookings where id = $1) where id = $2 and source = 'walkin'", [id, b.orderId]);
      if (amount !== null) await repriceTicket(c, b.orderId, ticket, amount);
    } catch (err) {
      if ((err as { code?: string }).code === '23P01')
        throw new ApiError('slot_taken', 'That time is already booked. Pick another session.');
      throw err;
    }
    await audit(c, actorId, 'booking.walkin_edit', 'booking', id, {
      before: { name: b.customer.name, day: b.day, start: b.start, amount: b.amount },
      changes: e,
    });
  });
  return getBooking(ownerId, id);
}

// ── Move a booking to another time ─────────────────────────────────────────────────────────
// Any booking: walk-ins (as updateWalkin) and bookings paid online in the app or on the website.
// The price stays what was paid; the player is told (inbox and email). Not for a ticket with more
// than one time, a checked-in booking, or one with a squad/game players have joined.

export const moveInput = z.object({ day: dayKey, start: z.number().int().min(0).max(2880) }).strict();

export async function moveBooking(ownerId: string, id: string, m: z.infer<typeof moveInput>, actorId: string = ownerId) {
  const b = await getBooking(ownerId, id, false);
  if (b.day === m.day && b.start === m.start) return getBooking(ownerId, id);
  if (b.source === 'walkin') {
    const out = await updateWalkin(ownerId, id, m, actorId);
    await sendMovedEmail(id, { day: b.day, start: b.start, end: b.end });
    return out;
  }
  if (b.status === 'checked_in') throw new ApiError('conflict', 'This booking is checked in, so its time can’t change.');
  if (b.status !== 'confirmed') throw new ApiError('conflict', 'Only upcoming bookings can be moved.');
  const ticket = await ticketBookingIds(id);
  if (ticket.length > 1)
    throw new ApiError('invalid', 'This ticket has more than one time, so it can’t be moved. Ask the player to cancel and book again.');
  const squad = await one('select 1 from player_requests where booking_id = $1 and status <> $2 limit 1', [id, 'cancelled']);
  if (squad) throw new ApiError('conflict', 'Players have joined a game on this booking, so its time can’t change.');

  const v = await getOwnedVenueRow(ownerId, b.venue.id);
  const today = dhakaToday();
  if (m.day < today || m.day > addDays(today, config.BOOKING_HORIZON_DAYS)) throw new ApiError('invalid', 'Pick a date within the booking window.');
  const s = sessionsFor(slotRules(v), m.day).find((x) => x.start === m.start);
  if (!s) throw new ApiError('invalid', 'That session does not exist on that day. Reload and pick again.');
  const from = instant(m.day, s.start);
  const to = instant(m.day, s.end);
  if (from.getTime() <= Date.now()) throw new ApiError('invalid', 'That time has already started. Pick a later session.');
  if (instant(b.day, b.end).getTime() <= Date.now()) throw new ApiError('conflict', 'This booking is already over.');

  await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pitch:${v.pitch_id}`]);
    await c.query(
      "update bookings set status = 'expired' where pitch_id = $1 and status = 'held' and hold_expires_at < now() and during && tstzrange($2, $3)",
      [v.pitch_id, from, to],
    );
    const blocked = await c.query('select 1 from venue_blocks where pitch_id = $1 and during && tstzrange($2, $3) limit 1', [v.pitch_id, from, to]);
    if (blocked.rowCount) throw new ApiError('slot_taken', 'That time is closed or reserved. Open it first.');
    try {
      const r = await c.query<{ user_id: string | null }>(
        `update bookings b set day = $3::date, start_min = $4, end_min = $5, during = tstzrange($6, $7)
           from venues v
          where v.id = b.venue_id and v.owner_id = $2 and b.id = $1 and b.status = 'confirmed' and upper(b.during) > now()
          returning b.user_id`,
        [id, ownerId, m.day, s.start, s.end, from, to],
      );
      if (!r.rowCount) throw new ApiError('conflict', 'This booking can no longer be moved.');
      const user = r.rows[0]!.user_id;
      if (user)
        await c.query("insert into notifications (user_id, kind, title, body) values ($1, 'booking', 'Booking time changed', $2)", [
          user,
          `${b.venue.name} moved your booking ${b.code} to ${shortDay(m.day)}, ${clockOf(s.start)}–${clockOf(s.end)}. Your ticket stays the same.`,
        ]);
    } catch (err) {
      if ((err as { code?: string }).code === '23P01') throw new ApiError('slot_taken', 'That time is already booked. Pick another session.');
      throw err;
    }
    await audit(c, actorId, 'booking.move', 'booking', id, { before: { day: b.day, start: b.start, end: b.end }, after: { day: m.day, start: s.start, end: s.end } });
  });
  await sendMovedEmail(id, { day: b.day, start: b.start, end: b.end });
  return getBooking(ownerId, id);
}

/**
 * A new amount for a whole walk-in ticket (poisha): spread over its slots like a discount (last
 * slot takes the rounding), and the order's total with it, so the balance, the gate and the daily
 * summary agree. What was paid stays paid: more than the new amount = paid in full; a ticket that
 * was paid in full and now costs more owes the difference.
 */
export async function repriceTicket(c: PoolClient, orderId: string | null, ids: string[], amount: number) {
  const slots = (
    await c.query<{ id: string; total: string }>(
      "select id, total from bookings where id = any($1::uuid[]) and status <> 'cancelled' order by day, start_min",
      [ids],
    )
  ).rows;
  if (!slots.length) return;
  const was = slots.reduce((n, x) => n + Number(x.total), 0);
  const shares = slots.map((x) => (was ? Math.floor((Number(x.total) * amount) / was) : Math.floor(amount / slots.length)));
  shares[shares.length - 1]! += amount - shares.reduce((n, x) => n + x, 0);
  for (const [i, x] of slots.entries())
    await c.query(
      "update bookings set total = $2, price_lines = jsonb_build_array(jsonb_build_object('label', 'Walk-in booking', 'amount', $2::bigint)) where id = $1",
      [x.id, shares[i]],
    );
  if (!orderId) return;
  await c.query(
    `update orders set
        paid_amount = case
          when coalesce(paid_amount, total) >= $2 then null
          else coalesce(paid_amount, total) end,
        total = $2,
        price_lines = jsonb_build_array(jsonb_build_object('label', 'Walk-in booking', 'amount', $2::bigint))
      where id = $1 and source = 'walkin'`,
    [orderId, amount],
  );
}

// ── Cancel / check in ────────────────────────────────────────────────────────────────────

export async function cancelBooking(
  ownerId: string,
  id: string,
  reason: string,
  actorId: string = ownerId,
  /** `before`: something else to change in the same transaction, first (keeping the pool). */
  opts: { email?: boolean; before?: (c: PoolClient) => Promise<void> } = {},
) {
  const b = await getBooking(ownerId, id);
  if (b.status !== 'confirmed')
    throw new ApiError('conflict', b.status === 'cancelled' ? 'Already cancelled.' : 'Only upcoming bookings can be cancelled.');
  // A booking is one ticket: its slots are cancelled together, like a player cancel. Slots that are
  // already over (played, just not checked in) stay as they are.
  const ids = await ticketBookingIds(id);
  const res = await tx(async (c) => {
    await opts.before?.(c);
    const done = await c.query<{ id: string; user_id: string | null; venue_id: string; day: string; paid: string }>(
      `update bookings b set status = 'cancelled', cancelled_at = now()
         from venues v where v.id = b.venue_id and v.owner_id = $2 and b.id = any($1::uuid[]) and b.status = 'confirmed'
          and upper(b.during) > now()
       returning b.id, b.user_id, b.venue_id, b.day::text, coalesce(b.paid_online, b.total) paid`,
      [ids, ownerId],
    );
    if (!done.rowCount) throw new ApiError('conflict', 'This booking can no longer be cancelled.');
    // A walk-in cancelled part-way (some times already played): the order now costs only the times
    // that stay, and what the customer paid counts toward those (paid them all = nothing due).
    if (b.source === 'walkin' && b.orderId) {
      const left = await c.query("select 1 from bookings where order_id = $1 and status <> 'cancelled' limit 1", [b.orderId]);
      if (left.rowCount) {
        const dropped = done.rows.reduce((n, r) => n + Number(r.paid), 0);
        await c.query(
          `update orders set total = greatest(0, total - $2::bigint),
                  paid_amount = case when coalesce(paid_amount, total) >= greatest(0, total - $2::bigint) then null else paid_amount end
            where id = $1`,
          [b.orderId, dropped],
        );
      }
    }
    // Paid in the app: the player gets back what they paid for the cancelled times (payments marks it;
    // finance pays it out). Times already played aren't refunded: the turf still earns those.
    // Nothing of the ticket is left (no time played): everything paid goes back, service fee included.
    // The swimming pool paid with it was cancelled by the database just now, unless people already swam.
    const pool = (
      await c.query<{ back: string; kept: number }>(
        `select coalesce(sum(paid_online) filter (where status = 'cancelled' and cancelled_at = now()), 0) back, count(*) filter (where status = 'confirmed')::int kept
           from pool_bookings where order_id = $1 and source <> 'walkin'`,
        [b.orderId],
      )
    ).rows[0]!;
    const nothingLeft = !pool.kept && !(await c.query("select 1 from bookings where id = any($1::uuid[]) and status <> 'cancelled' limit 1", [ids])).rowCount;
    const back = done.rows.reduce((n, r) => n + Number(r.paid), 0) + Number(pool.back);
    const pay = (
      await c.query<{ amount: string; refund_amount: string }>(
        `update payments set status = 'refund_required', refund_amount = case when $3 then amount else least(amount, $2::bigint) end, updated_at = now()
          where booking_id = any($1::uuid[]) and status = 'completed' returning amount, refund_amount`,
        [ids, back, nothingLeft],
      )
    ).rows[0];
    const whole = !pay || Number(pay.refund_amount) >= Number(pay.amount);
    const user = done.rows.find((r) => r.user_id)?.user_id;
    if (user)
      await c.query("insert into notifications (user_id, kind, title, body) values ($1, 'booking', 'Booking cancelled by the turf', $2)", [
        user,
        `${b.venue.name} cancelled your booking ${b.code}${reason ? `: ${reason}` : '.'}${
          b.source === 'walkin' || !pay ? '' : whole ? ' A full refund is on its way.' : ` A refund of ৳${(Number(pay.refund_amount) / 100).toLocaleString('en-US')} for the cancelled time is on its way.`
        }`,
      ]);
    for (const r of done.rows) await audit(c, actorId, 'booking.owner_cancel', 'booking', r.id, { reason });
    return { rows: done.rows, refund: pay && b.source !== 'walkin' ? Number(pay.refund_amount) / 100 : 0 };
  });
  if (!b.customer.guest) for (const r of res.rows) await onBookingCancelled(r.id);
  // The person who booked hears about it by email too (player or walk-in customer with an email).
  if (opts.email !== false) await sendCancelEmail(res.rows.map((r) => r.id), { by: 'turf', reason, refund: res.refund });
  const out = await getBooking(ownerId, id);
  return opts.email === false ? Object.assign(out, { cancelledIds: res.rows.map((r) => r.id), refund: res.refund }) : out;
}

/**
 * Cancel the weeks of a regular booking that haven't happened yet (from today on). Weeks already
 * played or checked in stay. Returns how many weeks were cancelled.
 */
export async function cancelSeries(ownerId: string, seriesId: string, reason: string, actorId: string = ownerId) {
  const weeks = await q<{ id: string }>(
    `select distinct on (y.id) x.id from orders y join bookings x on x.order_id = y.id join venues v on v.id = x.venue_id
      where y.series_id = $1 and v.owner_id = $2 and x.status = 'confirmed' and x.day >= $3::date
      order by y.id, x.day, x.start_min`,
    [seriesId, ownerId, dhakaToday()],
  );
  const owned = await one('select 1 from orders y join venues v on v.id = y.venue_id where y.series_id = $1 and v.owner_id = $2 limit 1', [
    seriesId,
    ownerId,
  ]);
  if (!owned) throw new ApiError('not_found', 'Booking not found.');
  let cancelled = 0;
  const ids: string[] = [];
  let refund = 0;
  for (const w of weeks) {
    // A week that started already (earlier today) can't be cancelled; leave it.
    await cancelBooking(ownerId, w.id, reason, actorId, { email: false }).then(
      (r) => {
        cancelled++;
        const x = r as { cancelledIds?: string[]; refund?: number };
        ids.push(...(x.cancelledIds ?? []));
        refund += x.refund ?? 0;
      },
      (e) => {
        if (!(e instanceof ApiError)) throw e;
      },
    );
  }
  // One email for the whole series, listing every cancelled week.
  if (ids.length) await sendCancelEmail(ids, { by: 'turf', reason, refund });
  return { cancelled };
}

export async function checkIn(ownerId: string, id: string, actorId: string = ownerId) {
  const b = await getBooking(ownerId, id);
  if (b.status === 'checked_in') throw new ApiError('conflict', 'Already checked in.');
  if (b.status !== 'confirmed' && b.status !== 'completed') throw new ApiError('conflict', 'This booking is cancelled.');
  // One time block at a time, like the gate: this slot's block if it's still to come, else the
  // ticket's current block; a booking that's over checks in this slot's block (late entry).
  const slots = await ticketSlots(id);
  const mine = blocksOf(slots.filter((s) => s.status !== 'cancelled')).find((x) => x.some((s) => s.id === id)) ?? [];
  const open = (x: TicketSlot[]) => x.filter((s) => s.status === 'confirmed').map((s) => s.id);
  const mineLive = mine.length && instant(mine.at(-1)!.day, mine.at(-1)!.end).getTime() > Date.now();
  const admit = blockToAdmit(slots);
  const ids = mineLive && open(mine).length ? open(mine) : admit.state === 'ok' ? admit.ids : open(mine);
  if (!ids.length) throw new ApiError('conflict', 'Already checked in.');
  // Not before an hour ahead of that time (a later day's pass can't be used today).
  const early = tooEarly(slots.filter((s) => ids.includes(s.id)));
  if (early) throw new ApiError('conflict', early.message);
  await tx(async (c) => {
    await c.query(
      `update bookings b set status = 'checked_in', checked_in_at = now() from venues v
        where v.id = b.venue_id and v.owner_id = $2 and b.id = any($1::uuid[]) and b.status = 'confirmed'`,
      [ids, ownerId],
    );
    await audit(c, actorId, 'booking.check_in', 'booking', id);
  });
  return getBooking(ownerId, id);
}

/**
 * Mark that nobody came (or undo it): every slot of that ticket that isn't checked in or cancelled.
 * Only once the booking has started. Nothing else changes: the booking stays paid, in revenue and
 * in payouts (an app booking can't be refunded after kick-off); this is the turf's record.
 */
export async function markNoShow(ownerId: string, id: string, noShow: boolean, actorId: string = ownerId) {
  const b = await getBooking(ownerId, id);
  if (b.status === 'cancelled') throw new ApiError('conflict', 'This booking is cancelled.');
  if (b.status === 'checked_in') throw new ApiError('conflict', 'This player was checked in.');
  if (instant(b.day, b.start).getTime() > Date.now()) throw new ApiError('conflict', 'You can mark a no-show once the booking has started.');
  await tx(async (c) => {
    await c.query(
      `update bookings b set no_show_at = ${noShow ? 'coalesce(b.no_show_at, now())' : 'null'} from venues v
        where v.id = b.venue_id and v.owner_id = $2 and b.status = 'confirmed'
          and (b.id = $1 or (b.order_id is not null and b.order_id = (select order_id from bookings where id = $1)))`,
      [id, ownerId],
    );
    await audit(c, actorId, noShow ? 'booking.no_show' : 'booking.no_show_undo', 'booking', id);
  });
  return getBooking(ownerId, id);
}

// ── Closures (blocks) ────────────────────────────────────────────────────────────────────

export const blockInput = z.object({
  venueId: z.string().max(60),
  from: dayKey,
  /** Last day (inclusive); left out = one day. */
  to: dayKey.optional(),
  /** Left out = the whole day (opening to closing). Times before opening are after midnight. */
  start: hhmm.optional(),
  end: hhmm.optional(),
  /** 'reserved': kept for someone who phoned (holdName, holdPhone); book it as a walk-in or release it. */
  kind: z.enum(['closed', 'maintenance', 'event', 'private', 'reserved']).default('closed'),
  reason: z.string().trim().max(200).optional(),
  holdName: z.string().trim().min(2).max(80).optional(),
  holdPhone: z.preprocess((x) => (typeof x === 'string' && !x.trim() ? undefined : x), guestPhone.optional()),
}).refine((x) => x.kind !== 'reserved' || !!x.holdName, { message: 'Add who the slot is for.', path: ['holdName'] });

/** [start, end) minutes for a closure on a venue day. */
function closureMinutes(v: VenueRow, day: string, start?: string, end?: string) {
  // The whole day: every session of that weekday, even ones running past the usual hours.
  if (!start || !end) {
    const w = dayWindow(v, day);
    return { s: w.from, e: w.to };
  }
  let s = toMin(start);
  if (s < v.open_min % 1440 && v.close_min > 1440) s += 1440;
  let e = toMin(end);
  while (e <= s) e += 1440;
  return { s, e };
}

/** Rejects closures that would hit live bookings; returns the conflicts' codes. */
async function assertFree(c: PoolClient, pitchId: string, ranges: { from: Date; to: Date }[]) {
  const hits: string[] = [];
  for (const r of ranges) {
    const x = await c.query<{ code: string }>(
      `select code from bookings where pitch_id = $1 and during && tstzrange($2, $3) and status in ${ACTIVE}
         and not (status in ('held','pending') and hold_expires_at < now()) limit 5`,
      [pitchId, r.from, r.to],
    );
    hits.push(...x.rows.map((y) => y.code));
  }
  if (hits.length)
    throw new ApiError(
      'conflict',
      `There are bookings in that time (${[...new Set(hits)].slice(0, 5).join(', ')}). Cancel or move them first.`,
    );
}

export async function createBlocks(ownerId: string, b: z.infer<typeof blockInput>, tournamentId?: string, client?: PoolClient) {
  const v = await getOwnedVenueRow(ownerId, b.venueId);
  const last = b.to ?? b.from;
  const n = daysBetween(b.from, last);
  if (n > 92) throw new ApiError('invalid', 'Close at most 92 days at a time.');
  const ranges = Array.from({ length: n }, (_, i) => addDays(b.from, i)).map((d) => {
    const { s, e } = closureMinutes(v, d, b.start, b.end);
    return { from: instant(d, s), to: instant(d, e) };
  });
  const run = async (c: PoolClient) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pitch:${v.pitch_id}`]);
    await assertFree(c, v.pitch_id, ranges);
    for (const r of ranges)
      await c.query(
        `insert into venue_blocks (pitch_id, during, reason, kind, created_by, tournament_id, hold_name, hold_phone)
         values ($1, tstzrange($2, $3), $4, $5, $6, $7, $8, $9)`,
        [
          v.pitch_id,
          r.from,
          r.to,
          b.reason || null,
          tournamentId ? 'tournament' : b.kind,
          ownerId,
          tournamentId ?? null,
          b.kind === 'reserved' ? b.holdName : null,
          b.kind === 'reserved' ? (b.holdPhone ?? null) : null,
        ],
      );
    await audit(c, ownerId, 'block.create', 'venue', v.id, { from: b.from, to: last, start: b.start ?? null, end: b.end ?? null, kind: b.kind, tournamentId });
  };
  if (client) await run(client);
  else await tx(run);
  return { ok: true, count: ranges.length };
}

export async function listBlocks(ownerId: string, venueId: string, from: string, to: string) {
  const v = await getOwnedVenueRow(ownerId, venueId);
  daysBetween(from, to);
  const rows = await q<{
    id: string;
    s: Date;
    e: Date;
    reason: string | null;
    kind: string;
    tournament_id: string | null;
    created_at: Date;
    hold_name: string | null;
    hold_phone: string | null;
  }>(
    `select id, lower(during) s, upper(during) e, reason, kind, tournament_id, created_at, hold_name, hold_phone from venue_blocks
      where pitch_id = $1 and during && tstzrange($2, $3) order by lower(during)`,
    [v.pitch_id, instant(from, 0), instant(addDays(to, 1), 0)],
  );
  return rows.map((r) => {
    // Back to venue-day minutes (a block after midnight belongs to the day it started on the venue's clock).
    const dayStart = Date.parse(`${new Date(r.s.getTime() + 6 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`) - 6 * 3600_000;
    let day = new Date(dayStart + 6 * 3600_000).toISOString().slice(0, 10);
    let start = Math.round((r.s.getTime() - dayStart) / 60_000);
    if (start < v.open_min % 1440 && v.close_min > 1440 && start + 1440 < v.close_min) {
      day = addDays(day, -1);
      start += 1440;
    }
    return {
      id: r.id,
      day,
      start,
      end: start + Math.round((r.e.getTime() - r.s.getTime()) / 60_000),
      reason: r.reason,
      kind: r.kind,
      tournamentId: r.tournament_id,
      createdAt: r.created_at,
      holdName: r.hold_name,
      holdPhone: r.hold_phone,
    };
  });
}

export async function deleteBlock(ownerId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Closure not found.');
  const r = await one<{ id: string }>(
    `delete from venue_blocks k using pitches p, venues v
      where k.id = $1 and p.id = k.pitch_id and v.id = p.venue_id and v.owner_id = $2 returning k.id`,
    [id, ownerId],
  );
  if (!r) throw new ApiError('not_found', 'Closure not found.');
  await audit(null, ownerId, 'block.delete', 'venue_block', id);
  return { ok: true };
}

// ── Stats (overview) ─────────────────────────────────────────────────────────────────────

/** One booking = one ticket: the slots of an order count once (a 3-hour booking is 1 booking). */
const TICKET = 'coalesce(order_id::text, id::text)';
const lastOfMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
/** How many calendar months from..to covers, when it is exactly whole months; else 0. */
function wholeMonths(from: string, to: string) {
  if (!from.endsWith('-01') || to !== lastOfMonth(to)) return 0;
  const [fy, fm] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  const k = (ty - fy) * 12 + (tm - fm) + 1;
  return k > 0 ? k : 0;
}
/** The 1st of the month `k` months from the month of `first` (a 1st). */
function shiftMonths(first: string, k: number) {
  const [y, m] = first.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 10);
}

export const statsQuery = z.object({ venueId: z.string().max(60).optional(), from: dayKey, to: dayKey });

export async function stats(ownerId: string, f: z.infer<typeof statsQuery>) {
  const venues = await venueScope(ownerId, f.venueId);
  const n = daysBetween(f.from, f.to);
  // The period before: the same number of whole months when the range is whole calendar months
  // (so "December" compares with November), otherwise the same number of days.
  const prevTo = addDays(f.from, -1);
  const months = wholeMonths(f.from, f.to);
  const prevFrom = months ? shiftMonths(f.from, -months) : addDays(f.from, -n);
  const prevN = daysBetween(prevFrom, prevTo);
  const monthly = n > 62;
  const bucket = monthly ? "to_char(day, 'YYYY-MM')" : 'day::text';

  type Tot = {
    revenue: string;
    app_revenue: string;
    walkin_revenue: string;
    bookings: number;
    minutes: number;
    cancelled: number;
    players: number;
    walkins: number;
  };
  const totals = (a: string, b: string) =>
    one<Tot>(
      `select coalesce(sum(total) filter (where status in ${PAID}), 0) revenue,
              coalesce(sum(total) filter (where status in ${PAID} and source <> 'walkin'), 0) app_revenue,
              coalesce(sum(total) filter (where status in ${PAID} and source = 'walkin'), 0) walkin_revenue,
              count(distinct ${TICKET}) filter (where status in ${PAID})::int bookings,
              coalesce(sum(end_min - start_min) filter (where status in ${PAID}), 0)::int minutes,
              count(distinct ${TICKET}) filter (where status = 'cancelled')::int cancelled,
              count(distinct user_id) filter (where status in ${PAID})::int players,
              count(distinct ${TICKET}) filter (where status in ${PAID} and source = 'walkin')::int walkins
         from bookings where venue_id = any($1::text[]) and day between $2::date and $3::date`,
      [venues, a, b],
    );

  const [cur, prev, series, byHour, byWeekday, perVenue, ratings, schedules] = await Promise.all([
    totals(f.from, f.to),
    totals(prevFrom, prevTo),
    q<{ k: string; revenue: string; walkin: string; bookings: number }>(
      `select ${bucket} k, coalesce(sum(total), 0) revenue, coalesce(sum(total) filter (where source = 'walkin'), 0) walkin, count(distinct ${TICKET})::int bookings
         from bookings where venue_id = any($1::text[]) and day between $2::date and $3::date and status in ${PAID}
        group by 1 order by 1`,
      [venues, f.from, f.to],
    ),
    q<{ h: number; n: number }>(
      `select ((start_min / 60) % 24)::int h, count(distinct ${TICKET})::int n from bookings
        where venue_id = any($1::text[]) and day between $2::date and $3::date and status in ${PAID} group by 1 order by 1`,
      [venues, f.from, f.to],
    ),
    q<{ d: number; n: number; revenue: string }>(
      `select extract(dow from day)::int d, count(distinct ${TICKET})::int n, coalesce(sum(total), 0) revenue from bookings
        where venue_id = any($1::text[]) and day between $2::date and $3::date and status in ${PAID} group by 1 order by 1`,
      [venues, f.from, f.to],
    ),
    q<{ id: string; name: string; revenue: string; bookings: number }>(
      `select v.id, v.name, coalesce(sum(b.total) filter (where b.status in ${PAID}), 0) revenue, count(distinct coalesce(b.order_id::text, b.id::text)) filter (where b.status in ${PAID})::int bookings
         from venues v left join bookings b on b.venue_id = v.id and b.day between $2::date and $3::date
        where v.id = any($1::text[]) group by v.id, v.name order by 3 desc`,
      [venues, f.from, f.to],
    ),
    one<{ rating: string | null; reviews: number }>(
      `select round(avg(rating)::numeric, 1)::text rating, count(*)::int reviews from reviews where venue_id = any($1::text[]) and hidden_at is null`,
      [venues],
    ),
    q<{
      open_min: number;
      close_min: number;
      session_min: number;
      break_min: number;
      slot_mode: string;
      custom_slots: { start: number; end: number }[] | null;
      slot_sets: SessionSetRow[] | null;
      bands: PriceBand[] | null;
      price_per: string | null;
    }>(
      `select s.open_min, s.close_min, s.session_min, s.break_min, s.slot_mode, s.custom_slots, s.slot_sets, p.bands, p.price_per
         from venue_schedule s join venue_pricing p on p.venue_id = s.venue_id where s.venue_id = any($1::text[])`,
      [venues],
    ),
  ]);

  // Fill the series so the chart has every day/month, with zero where nothing happened.
  const keys: string[] = [];
  if (monthly) {
    for (let d = f.from.slice(0, 7); d <= f.to.slice(0, 7);) {
      keys.push(d);
      const [y, m] = d.split('-').map(Number) as [number, number];
      d = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    }
  } else for (let i = 0; i < n; i++) keys.push(addDays(f.from, i));
  const byKey = new Map(series.map((s) => [s.k, s]));

  // Occupancy: booked minutes ÷ minutes on sale in the period, counted day by day (session sets can
  // differ by weekday). Uses today's schedule for every day, including past ones.
  const capacity = (a: string, days: number) =>
    schedules.reduce((m, s) => {
      const r = {
        openMin: s.open_min,
        closeMin: s.close_min,
        lengthMin: s.session_min,
        breakMin: s.break_min,
        mode: s.slot_mode,
        custom: s.custom_slots,
        sets: s.slot_sets,
        bands: s.bands,
        per: s.price_per,
      };
      let t = 0;
      for (let i = 0; i < days; i++) t += sessionsFor(r, addDays(a, i)).reduce((u, x) => u + (x.end - x.start), 0);
      return m + t;
    }, 0);
  const capCur = capacity(f.from, n);
  const capPrev = capacity(prevFrom, prevN);
  const shape = (t: Tot | null, cap: number) => ({
    revenue: taka(t?.revenue),
    appRevenue: taka(t?.app_revenue),
    walkinRevenue: taka(t?.walkin_revenue),
    bookings: t?.bookings ?? 0,
    hours: Math.round(((t?.minutes ?? 0) / 60) * 10) / 10,
    cancelled: t?.cancelled ?? 0,
    players: t?.players ?? 0,
    walkins: t?.walkins ?? 0,
    occupancy: cap ? Math.min(100, Math.round(((t?.minutes ?? 0) / cap) * 1000) / 10) : 0,
  });
  return {
    range: { from: f.from, to: f.to, days: n, bucket: monthly ? ('month' as const) : ('day' as const) },
    current: shape(cur, capCur),
    previous: { from: prevFrom, to: prevTo, ...shape(prev, capPrev) },
    series: keys.map((k) => ({
      key: k,
      revenue: taka(byKey.get(k)?.revenue),
      walkinRevenue: taka(byKey.get(k)?.walkin),
      bookings: byKey.get(k)?.bookings ?? 0,
    })),
    byHour: Array.from({ length: 24 }, (_, h) => ({ hour: h, bookings: byHour.find((x) => x.h === h)?.n ?? 0 })),
    byWeekday: Array.from({ length: 7 }, (_, d) => ({
      day: d,
      bookings: byWeekday.find((x) => x.d === d)?.n ?? 0,
      revenue: taka(byWeekday.find((x) => x.d === d)?.revenue),
    })),
    venues: perVenue.map((v) => ({ id: v.id, name: v.name, revenue: taka(v.revenue), bookings: v.bookings })),
    rating: ratings?.rating ? Number(ratings.rating) : null,
    reviews: ratings?.reviews ?? 0,
  };
}

/** Days with bookings in a month (for the calendar's dots), plus each day's revenue. */
export async function calendar(ownerId: string, venueId: string | undefined, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError('invalid', 'Use a month like 2026-12.');
  const venues = await venueScope(ownerId, venueId);
  const rows = await q<{ dk: string; bookings: number; revenue: string }>(
    `select d::date::text as dk,
            (select count(distinct ${TICKET})::int from bookings b where b.venue_id = any($1::text[]) and b.day = d::date and b.status in ${PAID}) bookings,
            (select coalesce(sum(total), 0) from bookings b where b.venue_id = any($1::text[]) and b.day = d::date and b.status in ${PAID}) revenue
       from generate_series($2::date, ($2::date + interval '1 month' - interval '1 day'), interval '1 day') d`,
    [venues, `${month}-01`],
  );
  return rows.map((r) => ({ day: r.dk, bookings: r.bookings, revenue: taka(r.revenue) }));
}

// ── Reviews ──────────────────────────────────────────────────────────────────────────────

export async function listReviews(ownerId: string, venueId: string | undefined, cursor: number) {
  const venues = await venueScope(ownerId, venueId);
  const rows = await q<{
    id: string;
    venue_id: string;
    venue_name: string;
    author_name: string;
    rating: number;
    body: string;
    created_at: Date;
    owner_reply: string | null;
    owner_reply_at: Date | null;
  }>(
    `select r.id, r.venue_id, v.name venue_name, r.author_name, r.rating, r.body, r.created_at, r.owner_reply, r.owner_reply_at
       from reviews r join venues v on v.id = r.venue_id where r.venue_id = any($1::text[]) and r.hidden_at is null
      order by r.created_at desc offset $2 limit 31`,
    [venues, cursor],
  );
  const dist = await q<{ rating: number; n: number }>(
    'select rating, count(*)::int n from reviews where venue_id = any($1::text[]) and hidden_at is null group by 1',
    [venues],
  );
  return {
    items: rows.slice(0, 30).map((r) => ({
      id: r.id,
      venue: { id: r.venue_id, name: r.venue_name },
      author: r.author_name,
      rating: r.rating,
      body: r.body,
      createdAt: r.created_at,
      reply: r.owner_reply ? { text: r.owner_reply, at: r.owner_reply_at } : null,
    })),
    distribution: [5, 4, 3, 2, 1].map((s) => ({ rating: s, count: dist.find((d) => d.rating === s)?.n ?? 0 })),
    nextCursor: rows.length > 30 ? cursor + 30 : null,
  };
}

// ── Tournaments ──────────────────────────────────────────────────────────────────────────

export const tournamentInput = z
  .object({
    venueId: z.string().max(60),
    title: z.string().trim().min(3).max(100),
    sport: z.enum(['football', 'cricket']).default('football'),
    format: z.string().trim().min(2).max(40).default('5-a-side'),
    description: z.string().trim().max(3000).default(''),
    terms: z.string().trim().max(5000).default(''),
    prizes: z.string().trim().max(1000).default(''),
    entryFee: z.number().int().min(0).max(1_000_000).default(0),
    maxTeams: z.number().int().min(2).max(128).default(8),
    teamSize: z.number().int().min(1).max(30).default(7),
    startsOn: dayKey,
    endsOn: dayKey,
    startTime: hhmm,
    endTime: hhmm,
    registrationCloses: dayKey.nullable().optional(),
    contactPhone: z.string().trim().max(20).optional(),
    coverUrl: z.string().url().max(500).nullable().optional(),
    /** Close the turf for bookings during the tournament hours (published tournaments only). */
    blockTurf: z.boolean().default(true),
    status: z.enum(['draft', 'published', 'closed', 'completed', 'cancelled']).default('draft'),
  })
  .refine((t) => t.endsOn >= t.startsOn, { message: 'The last day must be on or after the first day.', path: ['endsOn'] })
  .refine((t) => !t.registrationCloses || t.registrationCloses <= t.endsOn, {
    message: 'Registration must close before the tournament ends.',
    path: ['registrationCloses'],
  });
export type TournamentInput = z.infer<typeof tournamentInput>;

type TRow = {
  id: string;
  venue_id: string;
  venue_name: string;
  title: string;
  sport: string;
  format: string;
  description: string;
  terms: string;
  prizes: string;
  entry_fee: string;
  max_teams: number;
  team_size: number;
  starts_on: string;
  ends_on: string;
  start_min: number;
  end_min: number;
  registration_closes: string | null;
  contact_phone: string | null;
  cover_url: string | null;
  block_turf: boolean;
  status: string;
  created_at: Date;
  updated_at: Date;
  teams: number;
  paid_teams: number;
};
const T_SELECT = `select t.id, t.venue_id, v.name venue_name, t.title, t.sport, t.format, t.description, t.terms, t.prizes, t.entry_fee, t.max_teams,
    t.team_size, t.starts_on::text, t.ends_on::text, t.start_min, t.end_min, t.registration_closes::text, t.contact_phone, t.cover_url, t.block_turf,
    t.status, t.created_at, t.updated_at,
    (select count(*)::int from tournament_teams x where x.tournament_id = t.id) teams,
    (select count(*)::int from tournament_teams x where x.tournament_id = t.id and x.paid) paid_teams
  from tournaments t join venues v on v.id = t.venue_id`;
const fromMin = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const tOut = (t: TRow) => ({
  id: t.id,
  venue: { id: t.venue_id, name: t.venue_name },
  title: t.title,
  sport: t.sport,
  format: t.format,
  description: t.description,
  terms: t.terms,
  prizes: t.prizes,
  entryFee: taka(t.entry_fee),
  maxTeams: t.max_teams,
  teamSize: t.team_size,
  startsOn: t.starts_on,
  endsOn: t.ends_on,
  startTime: fromMin(t.start_min),
  endTime: fromMin(t.end_min),
  registrationCloses: t.registration_closes,
  contactPhone: t.contact_phone,
  coverUrl: t.cover_url ? photoUrl(t.cover_url) : null,
  blockTurf: t.block_turf,
  status: t.status,
  teams: t.teams,
  paidTeams: t.paid_teams,
  collected: taka(Number(t.entry_fee) * t.paid_teams),
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});

export async function listTournaments(ownerId: string, venueId?: string) {
  const venues = await venueScope(ownerId, venueId);
  return (
    await q<TRow>(`${T_SELECT} where t.venue_id = any($1::text[]) order by t.starts_on desc, t.created_at desc limit 200`, [venues])
  ).map(tOut);
}

async function getT(ownerId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Tournament not found.');
  const t = await one<TRow>(`${T_SELECT} where t.id = $1 and v.owner_id = $2`, [id, ownerId]);
  if (!t) throw new ApiError('not_found', 'Tournament not found.');
  return t;
}

export async function getTournament(ownerId: string, id: string) {
  const t = await getT(ownerId, id);
  const teams = await q<{
    id: string;
    name: string;
    captain_name: string;
    captain_phone: string;
    players: number;
    paid: boolean;
    note: string | null;
    created_at: Date;
  }>(
    'select id, name, captain_name, captain_phone, players, paid, note, created_at from tournament_teams where tournament_id = $1 order by created_at',
    [id],
  );
  return {
    ...tOut(t),
    teamList: teams.map((x) => ({
      id: x.id,
      name: x.name,
      captainName: x.captain_name,
      captainPhone: x.captain_phone,
      players: x.players,
      paid: x.paid,
      note: x.note,
      createdAt: x.created_at,
    })),
  };
}

function tMinutes(v: VenueRow, t: TournamentInput) {
  let s = toMin(t.startTime);
  if (s < v.open_min % 1440 && v.close_min > 1440) s += 1440;
  let e = toMin(t.endTime);
  while (e <= s) e += 1440;
  if (s > 1439) {
    // stored start must be on the day itself
    s -= 1440;
    e -= 1440;
  }
  if (e - s > 1440) throw new ApiError('invalid', 'endTime: A tournament day can be at most 24 hours.');
  return { s, e };
}

/** Published (or closed for entries) tournaments that close the turf keep their blocks in step. */
async function syncBlocks(c: PoolClient, ownerId: string, id: string, v: VenueRow, t: TournamentInput) {
  await c.query('delete from venue_blocks where tournament_id = $1', [id]);
  if (!t.blockTurf || !['published', 'closed'].includes(t.status)) return;
  const { s, e } = tMinutes(v, t);
  await createBlocks(
    ownerId,
    { venueId: v.id, from: t.startsOn, to: t.endsOn, start: fromMin(s), end: fromMin(e), kind: 'event', reason: `Tournament: ${t.title}` },
    id,
    c,
  );
}

export async function saveTournament(ownerId: string, t: TournamentInput, id?: string) {
  const v = await getOwnedVenueRow(ownerId, t.venueId);
  daysBetween(t.startsOn, t.endsOn);
  const { s, e } = tMinutes(v, t);
  const vals = [
    v.id,
    t.title,
    t.sport,
    t.format,
    t.description,
    t.terms,
    t.prizes,
    t.entryFee * 100,
    t.maxTeams,
    t.teamSize,
    t.startsOn,
    t.endsOn,
    s,
    e,
    t.registrationCloses ?? null,
    t.contactPhone || null,
    t.coverUrl ?? null,
    t.blockTurf,
    t.status,
  ];
  const prevCover = id ? ((await one<{ cover_url: string | null }>('select cover_url from tournaments where id = $1', [id]))?.cover_url ?? null) : null;
  const tid = await tx(async (c) => {
    let tid = id;
    if (tid) {
      await getT(ownerId, tid);
      await c.query(
        `update tournaments set venue_id=$1, title=$2, sport=$3, format=$4, description=$5, terms=$6, prizes=$7, entry_fee=$8, max_teams=$9, team_size=$10,
                starts_on=$11, ends_on=$12, start_min=$13, end_min=$14, registration_closes=$15, contact_phone=$16, cover_url=$17, block_turf=$18, status=$19,
                updated_at=now() where id = $20`,
        [...vals, tid],
      );
    } else {
      const count = (
        await c.query<{ n: number }>(
          "select count(*)::int n from tournaments where venue_id = $1 and status in ('draft','published','closed')",
          [v.id],
        )
      ).rows[0]!.n;
      if (count >= 50) throw new ApiError('conflict', 'This turf already has 50 open tournaments.');
      tid = (
        await c.query<{ id: string }>(
          `insert into tournaments (venue_id, title, sport, format, description, terms, prizes, entry_fee, max_teams, team_size, starts_on, ends_on,
                                    start_min, end_min, registration_closes, contact_phone, cover_url, block_turf, status)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
          vals,
        )
      ).rows[0]!.id;
    }
    await syncBlocks(c, ownerId, tid, v, t);
    await audit(c, ownerId, id ? 'tournament.update' : 'tournament.create', 'tournament', tid, { status: t.status });
    return tid;
  });
  // A cover photo swapped for another: the old file goes if nothing else shows it.
  if (prevCover && prevCover !== (t.coverUrl ?? null)) await dropUnused([prevCover]).catch(() => 0);
  return getTournament(ownerId, tid);
}

export async function deleteTournament(ownerId: string, id: string) {
  const t = await getT(ownerId, id);
  if (t.paid_teams > 0) throw new ApiError('conflict', 'Teams have paid for this tournament. Cancel it instead, and refund them.');
  await tx(async (c) => {
    await c.query('delete from tournaments where id = $1', [id]); // its blocks and teams go with it
    await audit(c, ownerId, 'tournament.delete', 'tournament', id, { title: t.title });
  });
  await dropUnused([t.cover_url]).catch(() => 0);
  return { ok: true };
}

export const teamInput = z.object({
  name: z.string().trim().min(2).max(60),
  captainName: z.string().trim().min(2).max(80),
  captainPhone: z.string().trim().min(6).max(20),
  players: z.number().int().min(0).max(40).default(0),
  paid: z.boolean().default(false),
  note: z.string().trim().max(300).optional(),
});

export async function saveTeam(ownerId: string, tournamentId: string, b: z.infer<typeof teamInput>, teamId?: string) {
  const t = await getT(ownerId, tournamentId);
  await tx(async (c) => {
    if (teamId) {
      const r = await c.query(
        'update tournament_teams set name=$3, captain_name=$4, captain_phone=$5, players=$6, paid=$7, note=$8 where id = $1 and tournament_id = $2',
        [teamId, tournamentId, b.name, b.captainName, b.captainPhone, b.players, b.paid, b.note || null],
      );
      if (!r.rowCount) throw new ApiError('not_found', 'Team not found.');
    } else {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`tournament:${tournamentId}`]);
      const n = (await c.query<{ n: number }>('select count(*)::int n from tournament_teams where tournament_id = $1', [tournamentId]))
        .rows[0]!.n;
      if (n >= t.max_teams) throw new ApiError('conflict', `The tournament is full (${t.max_teams} teams).`);
      await c.query(
        'insert into tournament_teams (tournament_id, name, captain_name, captain_phone, players, paid, note) values ($1,$2,$3,$4,$5,$6,$7)',
        [tournamentId, b.name, b.captainName, b.captainPhone, b.players, b.paid, b.note || null],
      );
    }
    await audit(c, ownerId, teamId ? 'tournament.team_update' : 'tournament.team_add', 'tournament', tournamentId, {
      team: b.name,
      paid: b.paid,
    });
  });
  return getTournament(ownerId, tournamentId);
}

export async function deleteTeam(ownerId: string, tournamentId: string, teamId: string) {
  await getT(ownerId, tournamentId);
  if (!/^[0-9a-f-]{36}$/i.test(teamId)) throw new ApiError('not_found', 'Team not found.');
  const r = await one('delete from tournament_teams where id = $1 and tournament_id = $2 returning id', [teamId, tournamentId]);
  if (!r) throw new ApiError('not_found', 'Team not found.');
  await audit(null, ownerId, 'tournament.team_delete', 'tournament', tournamentId, { teamId });
  return getTournament(ownerId, tournamentId);
}

/** Public (players): upcoming published tournaments at a turf. */
export async function publicTournaments(venueId: string) {
  const rows = await q<TRow>(
    `${T_SELECT} where t.venue_id = $1 and v.status = 'published' and t.status in ('published','closed') and t.ends_on >= $2::date order by t.starts_on limit 20`,
    [venueId, dhakaToday()],
  );
  return rows.map((t) => {
    const o = tOut(t);
    return {
      id: o.id,
      title: o.title,
      sport: o.sport,
      format: o.format,
      description: o.description,
      terms: o.terms,
      prizes: o.prizes,
      entryFee: Number(t.entry_fee), // poisha, like the rest of the player API
      maxTeams: o.maxTeams,
      teamSize: o.teamSize,
      teams: o.teams,
      startsOn: o.startsOn,
      endsOn: o.endsOn,
      start: t.start_min,
      end: t.end_min,
      registrationCloses: o.registrationCloses,
      registrationOpen: t.status === 'published' && o.teams < o.maxTeams && (!o.registrationCloses || o.registrationCloses >= dhakaToday()),
      contactPhone: o.contactPhone,
      coverUrl: o.coverUrl,
    };
  });
}

// ── Notifications (owner inbox) ──────────────────────────────────────────────────────────

/** `viewerId`: who is reading (the owner, or one of their staff); each has their own "seen". */
export async function notifications(ownerId: string, limit = 40, viewerId = ownerId) {
  const venues = await venueScope(ownerId);
  const seen = (await one<{ seen_at: Date }>('select seen_at from owner_inbox where user_id = $1', [viewerId]))?.seen_at ?? new Date(0);
  const rows = await q<{
    id: string;
    kind: string;
    at: Date;
    venue_id: string;
    venue_name: string;
    title: string;
    body: string;
    ref: string | null;
  }>(
    `select * from (
       select 'b:' || b.id id, 'booking' kind, b.confirmed_at at, b.venue_id, v.name venue_name,
              'New booking' title,
              coalesce(u.name, b.guest_name, 'A player') || ' booked ' || to_char(b.day, 'Dy DD Mon') || ' · ' ||
                lpad(((b.start_min / 60) % 24)::text, 2, '0') || ':' || lpad((b.start_min % 60)::text, 2, '0') ||
                coalesce(' +' || nullif(o.n - 1, 0) || ' more', '') ||
                coalesce(' + swimming pool, ' || sp.people || case when sp.people = 1 then ' person' else ' people' end, '') ||
                ' (৳' || to_char((coalesce(o.total, b.total) + coalesce(sp.total, 0)) / 100.0, 'FM999,999,990') || ')' body, b.id::text ref
         from bookings b join venues v on v.id = b.venue_id left join users u on u.id = b.user_id
         -- One item per booking: its first slot, with the count and amount of all its slots.
         left join lateral (select count(*)::int n, sum(x.total) total, (array_agg(x.id order by x.day, x.start_min))[1] first
                              from bookings x where x.order_id = b.order_id) o on b.order_id is not null
         left join lateral (select sum(p.people)::int people, sum(p.order_amount) total from pool_bookings p
                              where p.order_id = b.order_id and p.source <> 'walkin' and p.status in ('confirmed', 'cancelled')) sp on true
        where b.venue_id = any($1::text[]) and b.confirmed_at is not null and b.source <> 'walkin' and b.confirmed_at > now() - interval '30 days'
          and (b.order_id is null or b.id = o.first)
       union all
       select 'c:' || b.id, 'cancel', b.cancelled_at, b.venue_id, v.name, 'Booking cancelled',
              coalesce(u.name, b.guest_name, 'A player') || ' · ' || b.code || ' on ' || to_char(b.day, 'Dy DD Mon'), b.id::text
         from bookings b join venues v on v.id = b.venue_id left join users u on u.id = b.user_id
        where b.venue_id = any($1::text[]) and b.status = 'cancelled' and b.cancelled_at > now() - interval '30 days'
          -- One item per cancelled booking (its first cancelled slot).
          and (b.order_id is null or b.id = (select x.id from bookings x where x.order_id = b.order_id and x.status = 'cancelled' order by x.day, x.start_min limit 1))
       union all
       select 'r:' || r.id, 'review', r.created_at, r.venue_id, v.name, 'New ' || r.rating || '★ review',
              r.author_name || coalesce(': ' || nullif(left(r.body, 120), ''), ''), r.id::text
         from reviews r join venues v on v.id = r.venue_id
        where r.venue_id = any($1::text[]) and r.hidden_at is null and r.created_at > now() - interval '30 days'
       union all
       select 't:' || x.id, 'tournament', x.created_at, t.venue_id, v.name, 'Team registered',
              x.name || ' joined ' || t.title, t.id::text
         from tournament_teams x join tournaments t on t.id = x.tournament_id join venues v on v.id = t.venue_id
        where t.venue_id = any($1::text[]) and x.created_at > now() - interval '30 days'
       union all
       -- From TurfSides: turf approved, paused, edited, deleted; payout sent; fee received.
       select 'n:' || n.id, 'turfsides', n.created_at, coalesce(n.venue_id, ''), coalesce(v.name, 'TurfSides'), n.title, n.body, null
         from owner_notices n left join venues v on v.id = n.venue_id
        where n.owner_id = $3 and n.created_at > now() - interval '30 days'
     ) n order by at desc limit $2`,
    [venues, limit, ownerId],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      at: r.at,
      venue: { id: r.venue_id, name: r.venue_name },
      title: r.title,
      body: r.body,
      ref: r.ref,
      unread: r.at > seen,
    })),
    unread: rows.filter((r) => r.at > seen).length,
    seenAt: seen,
  };
}

/** Marks the feed read for whoever is signed in (owner or staff), not for everyone on the account. */
export async function markNotificationsSeen(viewerId: string) {
  await q('insert into owner_inbox (user_id, seen_at) values ($1, now()) on conflict (user_id) do update set seen_at = now()', [viewerId]);
  return { ok: true };
}

// ── Walk-in balance: money collected at the counter ─────────────────────────────────────

export const collectInput = z.object({
  /** Taka the customer just paid; left out = everything that's due. */
  amount: z.number().positive().max(1_000_000).optional(),
  /**
   * Taka the app showed as due when the owner tapped. When sent, the money is recorded only if
   * that's still what's due, so a retry after a lost response can't count the same cash twice.
   */
  due: z.number().min(0).max(1_000_000).optional(),
});

type CollectKey = { user_id: string | null; route: string; response: { bookingId: string; amount?: number | null; due?: number | null } };
/** A key is one collection: the same caller, booking and amounts. Keys from before Dec 2026 hold no amounts. */
function sameCollect(prev: CollectKey, actor: string, id: string, amount?: number, due?: number) {
  const r = prev.response;
  const differs = 'amount' in r && ((r.amount ?? null) !== (amount ?? null) || (r.due ?? null) !== (due ?? null));
  if (prev.user_id !== actor || prev.route !== `owner-collect:${id}` || differs) throw new ApiError('conflict', 'This request key was already used.');
}

/** Record money the customer paid at the turf for a walk-in (an advance, then the rest). */
export async function collectPayment(ownerId: string, id: string, amount?: number, opts: { due?: number; actorId?: string; key?: string } = {}) {
  const actor = opts.actorId ?? ownerId;
  // A retry of a tap whose answer was lost (Idempotency-Key): the receipt it made, not a second payment.
  if (opts.key && !IDEM_KEY.test(opts.key)) throw new ApiError('invalid', 'Invalid Idempotency-Key header.');
  if (opts.key) {
    const prev = await one<CollectKey>('select user_id, route, response from idempotency_keys where key = $1', [opts.key]);
    if (prev) {
      sameCollect(prev, actor, id, amount, opts.due);
      return getBooking(ownerId, id);
    }
  }
  const b = await getBooking(ownerId, id);
  if (b.source !== 'walkin' || !b.orderId) throw new ApiError('invalid', 'Only bookings you added are paid at the counter.');
  if (b.status === 'cancelled') throw new ApiError('invalid', 'This booking was cancelled.');
  const add = amount == null ? null : Math.round(amount * 100);
  const due = opts.due == null ? null : Math.round(opts.due * 100);
  const r = await tx(async (c) => {
    if (opts.key) {
      await c.query('select pg_advisory_xact_lock(hashtextextended($1, 727))', [`idem:${opts.key}`]);
      const prev = (await c.query<CollectKey>('select user_id, route, response from idempotency_keys where key = $1', [opts.key])).rows[0];
      if (prev) {
        sameCollect(prev, actor, id, amount, opts.due);
        return { replay: true };
      }
      await c.query('insert into idempotency_keys(key, user_id, route, response) values ($1,$2,$3,$4)', [
        opts.key,
        actor,
        `owner-collect:${id}`,
        JSON.stringify({ bookingId: id, amount: amount ?? null, due: opts.due ?? null }),
      ]);
    }
    const o = (
      await c.query<{ id: string; due: string }>(
        `select o.id, greatest(0, o.total - coalesce(o.paid_amount, o.total)) due from orders o join venues v on v.id = o.venue_id
          where o.id = $1 and v.owner_id = $2 for update of o`,
        [b.orderId, ownerId],
      )
    ).rows[0];
    if (!o || Number(o.due) === 0) throw new ApiError('conflict', 'Nothing is due on this booking.');
    if (due != null && Number(o.due) !== due)
      throw new ApiError('conflict', `This booking’s balance changed: ৳${(Number(o.due) / 100).toLocaleString('en-US')} is due now. Check it and try again.`);
    await c.query(
      `update orders o set paid_amount = case
          when $2::bigint is null or coalesce(o.paid_amount, o.total) + $2 >= o.total then null
          else coalesce(o.paid_amount, o.total) + $2 end
        where o.id = $1`,
      [b.orderId, add],
    );
    // Who took the money (the owner or a staff member), and how much.
    await audit(c, actor, 'booking.collect', 'booking', id, { amount: add ?? Number(o.due), dueBefore: Number(o.due) });
    return o;
  });
  if (!r) throw new ApiError('conflict', 'Nothing is due on this booking.');
  return getBooking(ownerId, id);
}
