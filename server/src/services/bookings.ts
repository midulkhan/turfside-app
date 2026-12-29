import { randomInt } from 'node:crypto';

import type { PoolClient } from 'pg';

import { config } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { advanceOf, partialQuote } from '../lib/partial';
import { addDays, dhakaToday, instant, isDayKey, listPriceFor, offerOn, onCalendar, priceFor, sessionsFor } from '../lib/time';
import { signPass, signPass2 } from '../lib/tokens';

import { sendCancelEmail } from './booking-emails';
import { onBookingCancelled } from './matches';
import { sameTicket, ticketSlots, ticketStatus, timesOf, walkinDue } from './ticket-groups';
import { getVenueRow, getVenueRowExact, invalidateDay, photoUrl, refreshDays, rules, slotRules, venueSports } from './venues';
import { venueAddons } from './addons';
import { dropCartPoolWithoutTurf, poolForCart, poolsOnOrder } from './pool-cart';
import { promoOf, repriceAfterChange } from './promos';

const BOOKING_COLS = `id, code, user_id, venue_id, day::text, start_min, end_min, status, hold_expires_at, price_lines, total, order_id, note, source,
  pay_mode, paid_online,
  (select name from pitches pi where pi.id = bookings.pitch_id) as pitch_name`;

/** One slot of a booking made of several (same order / payment). */
/** amountPaid: what came through the app; total: the slot's price (the rest is paid at the turf). */
type Slot = { id: string; code: string; day: string; start: number; end: number; status: string; amountPaid: number; total: number };
const VISIBLE = "status in ('confirmed','checked_in','completed','cancelled')";

/**
 * Tickets from slots: everything booked in one payment is one ticket (one QR), gaps and all;
 * cancelled slots of it make a ticket of their own (services/ticket-groups.ts). Returns, for every
 * booking id in these orders, the ticket's slots, and for each order all of its tickets.
 */
async function runsFor(userId: string, rows: { id: string; order_id?: string | null }[]) {
  const orders = [...new Set(rows.map((r) => r.order_id).filter((x): x is string => !!x))];
  const byId = new Map<string, Slot[]>();
  const byOrder = new Map<string, Slot[][]>();
  if (!orders.length) return { byId, byOrder };
  const all = await q<{ id: string; code: string; day: string; start_min: number; end_min: number; status: string; total: number; paid: number; order_id: string }>(
    `select id, code, day::text, start_min, end_min, status, total, coalesce(paid_online, total) paid, order_id from bookings
      where order_id = any($1::uuid[]) and user_id = $2 and ${VISIBLE} order by order_id, day, start_min`,
    [orders, userId],
  );
  for (const x of all) {
    const slot: Slot = {
      id: x.id,
      code: x.code,
      day: x.day,
      start: x.start_min,
      end: x.end_min,
      status: x.status === 'confirmed' && instant(x.day, x.end_min).getTime() < Date.now() ? 'completed' : x.status,
      amountPaid: Number(x.paid),
      total: Number(x.total),
    };
    const runs = byOrder.get(x.order_id) ?? [];
    const run = runs.find((t) => sameTicket(t[0]!, slot));
    if (run) run.push(slot);
    else runs.push([slot]);
    byOrder.set(x.order_id, runs);
  }
  for (const runs of byOrder.values()) for (const run of runs) for (const sl of run) byId.set(sl.id, run);
  return { byId, byOrder };
}

/** The bookings one ticket covers (for check-in): its back-to-back slots, or just itself. */
/** Every booking on the same ticket as this one (any account, walk-ins included). */
export async function ticketBookingIds(bookingId: string) {
  const all = await ticketSlots(bookingId);
  return all.length ? all.map((x) => x.id) : [bookingId];
}

/** A ticket's neighbours: the other tickets bought in the same payment. */
const otherTickets = (runs: Slot[][] | undefined, run: Slot[]) =>
  (runs ?? [])
    .filter((r) => r[0].id !== run[0].id)
    .map((r) => ({ id: r[0].id, code: r[0].code, day: r[0].day, start: r[0].start, end: r.at(-1)!.end, status: r[0].status }));

/** SQL: one row per ticket (its first slot: one per payment, cancelled slots apart), for the lists. */
const TICKET_ROWS = (where: string) => `select * from (
    select ${BOOKING_COLS},
      row_number() over (partition by coalesce(order_id, id), (status = 'cancelled') order by day, start_min) rn
      from bookings where ${where}
  ) b where rn = 1`;

/** Who booked: printed on the entry pass. */
type Holder = { name: string; phone: string };
async function holderOf(userId: string): Promise<Holder> {
  return (await one<Holder>('select name, phone from users where id = $1', [userId])) ?? { name: '', phone: '' };
}
const maskPhone = (p: string) => (p.length >= 7 ? `${p.slice(0, 3)}${'*'.repeat(p.length - 6)}${p.slice(-3)}` : p);
const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

type BookingRow = {
  pitch_name?: string | null;
  /** app / link = paid in the app; walkin = added by the turf (matched to this player's account). */
  source?: string | null;
  note?: string | null;
  order_id?: string | null;
  id: string;
  code: string;
  user_id: string | null;
  venue_id: string;
  day: string;
  start_min: number;
  end_min: number;
  status: string;
  hold_expires_at: Date | null;
  price_lines: { label: string; detail?: string; amount: number }[];
  total: number;
  /** 'partial': the turf's amount per slot paid in the app, the rest at the turf. */
  pay_mode?: 'full' | 'partial' | null;
  /** Paid through TurfSides (null = all of it). */
  paid_online?: number | string | null;
};

const clock = (m: number) => {
  const h = Math.floor(m / 60) % 24;
  return { t: `${h % 12 || 12}:${String(m % 60).padStart(2, '0')}`, ap: h < 12 ? 'AM' : 'PM' };
};
/** "9:00–10:30 AM", "10:30 AM–12:00 PM" (the app's own format). */
const timeRange = (a: number, b: number) => {
  const x = clock(a);
  const y = clock(b);
  return x.ap === y.ap ? `${x.t}–${y.t} ${y.ap}` : `${x.t} ${x.ap}–${y.t} ${y.ap}`;
};
const duration = (m: number) => (m % 60 === 0 ? (m === 60 ? '1 hour' : `${m / 60} hours`) : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

/**
 * Idempotency for holds: the same key from the same user always gets the same hold back. The key is
 * claimed inside the hold's own transaction (advisory lock + row written before commit), so the hold
 * and its key commit together or not at all, on one database connection.
 */
type Idem = { key: string; route: string };
const IDEM_KEY = /^[A-Za-z0-9_-]{8,100}$/;
function checkIdem(prev: { user_id: string | null; route: string } | undefined, userId: string, route: string) {
  if (prev && (prev.user_id !== userId || prev.route !== route)) throw new ApiError('conflict', 'This request key was already used.');
}

async function newCode(c: PoolClient, day: string) {
  for (let i = 0; i < 5; i++) {
    const code = `TS-${day.replaceAll('-', '').slice(2)}-${String(randomInt(0, 10000)).padStart(4, '0')}`;
    const taken = await c.query('select 1 from bookings where code = $1', [code]);
    if (!taken.rowCount) return code;
  }
  throw new ApiError('internal', 'Could not create a booking code. Try again.');
}

type OrderRow = {
  id: string;
  user_id: string;
  venue_id: string;
  status: string;
  hold_expires_at: Date | null;
  price_lines: { label: string; detail?: string; amount: number }[];
  total: number;
};
const ORDER_COLS = 'id, user_id, venue_id, status, hold_expires_at, price_lines, total';

export const MAX_SLOTS_PER_ORDER = 6;

/** Cart / checkout shape. `day`/`start`/`end` describe the first slot (older apps read only those). */
async function holdShape(o: OrderRow) {
  const v = await getVenueRow(o.venue_id);
  const [slots, addons, available] = await Promise.all([
    q<{ id: string; day: string; start_min: number; end_min: number; total: number; list_price: string | null }>(
      "select id, day::text, start_min, end_min, total, list_price from bookings where order_id = $1 and status in ('held','pending','confirmed') order by day, start_min",
      [o.id],
    ),
    one<{ addons: { id: string; name: string; price: number; qty: number }[] }>('select addons from orders where id = $1', [o.id]),
    venueAddons(o.venue_id),
  ]);
  const first = slots[0];
  const pool = await poolForCart(o.venue_id, o.id, slots);
  const poolTotal = pool?.chosen?.amount ?? 0;
  return {
    holdId: o.id,
    expiresAt: o.hold_expires_at ? new Date(o.hold_expires_at).getTime() : Date.now(),
    venue: { id: v.id, name: v.name, area: v.area, city: v.city, photo: v.photos?.[0] ? photoUrl(v.photos[0]) : null, formats: v.formats, sports: venueSports(v) },
    // A slot's own price (before any promo code; the code is its own line).
    slots: slots.map((b) => ({ id: `${v.id}:${b.day}:${b.start_min}`, day: b.day, start: b.start_min, end: b.end_min, price: b.list_price == null ? Number(b.total) : Number(b.list_price) })),
    day: first?.day ?? dhakaToday(),
    start: first?.start_min ?? 0,
    end: first?.end_min ?? 0,
    lines: o.price_lines,
    total: o.total,
    /** Checkout's "Partial payment" option: the turf's amount per slot now, the rest at the turf (off if the owner switched it off). */
    partial: withFee(
      withPool(partialQuote(slots.map((b) => Number(b.total)), advanceOf(v)), poolTotal, advanceOf(v).enabled),
      Number(o.total) - poolTotal - slots.reduce((n, b) => n + Number(b.total), 0),
    ),
    /** The turf's swimming pool: times to add it at, and the one in the cart (services/pool-cart.ts). Null without one. */
    pool,
    cancellationPolicy: v.cancellation_policy,
    /** The promo code on the cart and what it takes off (poisha), or null. */
    promo: await promoOf(o.id),
    /** Extras the turf sells (poisha each), and the ones in the cart. */
    addons: { available, chosen: (addons?.addons ?? []).map((a) => ({ id: a.id, qty: a.qty })) },
  };
}

function parseSlot(slotId: string) {
  const m = /^(v_[A-Za-z0-9_]{1,40}):(\d{4}-\d{2}-\d{2}):(\d{1,4})$/.exec(slotId);
  if (!m || !isDayKey(m[2])) throw new ApiError('invalid', 'Unknown slot.');
  return { venueId: m[1], day: m[2], start: Number(m[3]) };
}

/** Expire a player's open order and its slots (inside a transaction). Returns the days it freed. */
async function closeOpenOrder(c: PoolClient, userId: string) {
  const freed = await c.query<{ venue_id: string; day: string }>(
    `with o as (
       update orders set status = 'expired', hold_expires_at = now()
        where user_id = $1 and status in ('held','pending') returning id
     )
     update bookings b set status = 'expired', hold_expires_at = now()
       from o where b.order_id = o.id and b.status in ('held','pending')
     returning b.venue_id, b.day::text`,
    [userId],
  );
  return freed.rows;
}

/**
 * Put slots in the player's cart. One cart per player, one turf per cart:
 * a new selection replaces the old cart, whose slots are freed for everyone
 * straight away. Sending exactly the slots already in the cart resumes it.
 */
/**
 * `source`: 'web' when the player website made it (the browser sends an Origin header; the phone
 * apps never do), else 'app'.
 */
export async function createHold(userId: string, slotIds: string[], idemKey?: string, source: 'app' | 'web' = 'app') {
  const idem: Idem | null = idemKey ? { key: idemKey, route: 'hold' } : null;
  if (idem && !IDEM_KEY.test(idem.key)) throw new ApiError('invalid', 'Invalid Idempotency-Key header.');
  if (idem) {
    // A retry of a hold that was already made: the same hold, before any check that may now fail
    // (the session started meanwhile, the price changed…).
    const prev = await one<{ user_id: string | null; route: string; response: { holdId?: string } }>('select user_id, route, response from idempotency_keys where key = $1', [idem.key]);
    checkIdem(prev ?? undefined, userId, idem.route);
    if (prev) return replayHold(userId, prev.response);
  }
  const ids = [...new Set(slotIds)];
  if (!ids.length) throw new ApiError('invalid', 'Pick at least one slot.');
  if (ids.length > MAX_SLOTS_PER_ORDER) throw new ApiError('invalid', `You can book up to ${MAX_SLOTS_PER_ORDER} slots at a time.`);
  const parsed = ids.map(parseSlot);
  const venueId = parsed[0].venueId;
  if (parsed.some((p) => p.venueId !== venueId)) throw new ApiError('invalid', 'All slots in one booking must be at the same turf.');

  const today = dhakaToday();
  // From Postgres, not the cache: this sets the price and checks the schedule.
  const v = await getVenueRowExact(venueId);
  if (v.booking_paused) throw new ApiError('slot_taken', v.booking_notice || 'This turf is not taking new bookings right now.');
  const slotRulesV = slotRules(v);
  const picks = parsed
    .map((p) => {
      // Yesterday too: its late sessions (start past midnight) can still be ahead.
      if (p.day < addDays(today, -1) || p.day > addDays(today, config.BOOKING_HORIZON_DAYS)) throw new ApiError('invalid', 'That date can’t be booked.');
      if (instant(p.day, p.start).getTime() <= Date.now()) throw new ApiError('slot_taken', 'That session has already started.');
      const session = sessionsFor(slotRulesV, p.day).find((s) => s.start === p.start);
      if (!session) throw new ApiError('invalid', 'Unknown slot.');
      // Price is computed here, never taken from the app (after any offer the owner runs).
      const r = rules(v);
      const price = priceFor(r, p.day, session);
      const o = offerOn(r, p.day, session);
      const offer = o ? { id: o.id, percent: o.percent, discount: listPriceFor(r, p.day, session) - price } : null;
      return { day: p.day, start: session.start, end: session.end, price, offer, from: instant(p.day, session.start), to: instant(p.day, session.end) };
    })
    .sort((a, b) => a.from.getTime() - b.from.getTime());

  const { lines, total } = priceOf(picks);
  const want = picks.map((p) => `${p.day}:${p.start}`).join(',');

  const result = await tx(async (c) => {
    if (idem) {
      // Two requests with the same new key at once: the second waits here, then replays the first.
      await c.query('select pg_advisory_xact_lock(hashtextextended($1, 727))', [`idem:${idem.key}`]);
      const prev = (await c.query<{ user_id: string | null; route: string; response: { holdId?: string } }>('select user_id, route, response from idempotency_keys where key = $1', [idem.key])).rows[0];
      checkIdem(prev, userId, idem.route);
      if (prev) return { replay: prev.response, order: null, freed: [] as { venue_id: string; day: string }[] };
    }
    // Queue concurrent holds on the same pitch (released at commit). Without this, two players
    // racing for one slot can deadlock inside the exclusion-constraint check instead of one
    // cleanly getting "slot taken". The exclusion constraint remains the real guarantee.
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`pitch:${v.pitch_id}`]);
    // Serialise this player's own cart changes too.
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`cart:${userId}`]);

    // Same slots as the open cart (e.g. back from checkout): resume it.
    const open = (
      await c.query<OrderRow & { slots: string }>(
        `select o.${ORDER_COLS.split(', ').join(', o.')},
                (select string_agg(b.day::text || ':' || b.start_min, ',' order by b.day, b.start_min) from bookings b where b.order_id = o.id) slots
           from orders o where o.user_id = $1 and o.status in ('held','pending') and o.hold_expires_at > now()`,
        [userId],
      )
    ).rows[0];
    if (open && open.venue_id === venueId && open.slots === want) {
      if (idem) await c.query('insert into idempotency_keys(key, user_id, route, response) values ($1,$2,$3,$4)', [idem.key, userId, idem.route, JSON.stringify({ holdId: open.id })]);
      return { replay: null, order: open as OrderRow, freed: [] as { venue_id: string; day: string }[] };
    }

    // Anything else replaces the cart: the old slots are freed right now.
    const freed = await closeOpenOrder(c, userId);
    // Lazily release stale holds on these ranges so they never block a new booking.
    for (const p of picks)
      await c.query("update bookings set status = 'expired' where pitch_id = $1 and status = 'held' and hold_expires_at < now() and during && tstzrange($2, $3)", [v.pitch_id, p.from, p.to]);
    // The owner closed this time (maintenance, tournament, walk-in…): it can't be booked.
    for (const p of picks) {
      const blocked = await c.query('select 1 from venue_blocks where pitch_id = $1 and during && tstzrange($2, $3) limit 1', [v.pitch_id, p.from, p.to]);
      if (blocked.rowCount) throw new ApiError('slot_taken', 'That time is not available any more. Pick another time.');
    }

    const order = (
      await c.query<OrderRow>(
        `insert into orders (user_id, venue_id, status, hold_expires_at, price_lines, total, source)
         values ($1, $2, 'held', now() + make_interval(mins => $3), $4, $5, $6) returning ${ORDER_COLS}`,
        [userId, v.id, config.HOLD_MINUTES, JSON.stringify(lines), total, source],
      )
    ).rows[0];
    try {
      for (const p of picks) {
        const code = await newCode(c, p.day);
        await c.query(
          `insert into bookings (code, user_id, venue_id, pitch_id, day, start_min, end_min, during, status, hold_expires_at, price_lines, total, order_id, list_price,
                                 offer_id, offer_percent, offer_discount, source)
           values ($1,$2,$3,$4,$5,$6,$7,tstzrange($8,$9),'held', $10, $11, $12, $13, $12, $14, $15, $16, $17)`,
          [code, userId, v.id, v.pitch_id, p.day, p.start, p.end, p.from, p.to, order.hold_expires_at,
            JSON.stringify([{ label: 'Turf booking', detail: duration(p.end - p.start), amount: p.price }]), p.price, order.id,
            p.offer?.id ?? null, p.offer?.percent ?? null, p.offer?.discount ?? 0, source],
        );
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      // 23P01 exclusion violation; 40P01 deadlock as a last-resort safety net.
      if (code === '23P01' || code === '40P01')
        throw new ApiError('slot_taken', picks.length > 1 ? 'One of those slots just got taken. Pick again.' : 'Slot just got taken. Pick another time.');
      throw e;
    }
    if (idem) await c.query('insert into idempotency_keys(key, user_id, route, response) values ($1,$2,$3,$4)', [idem.key, userId, idem.route, JSON.stringify({ holdId: order.id })]);
    return { replay: null, order, freed };
  });
  if (result.replay) return replayHold(userId, result.replay);
  if (!result.order) throw new ApiError('internal', 'Could not hold the slot. Try again.');
  const days = new Map<string, string>();
  for (const f of result.freed) days.set(`${f.venue_id}|${f.day}`, f.venue_id);
  for (const p of picks) days.set(`${v.id}|${p.day}`, v.id);
  await refreshDays([...days.keys()].map((k) => ({ venueId: days.get(k)!, day: k.split('|')[1] })));
  return holdShape(result.order);
}

/** The hold a key already made, as it is now (older keys stored the whole answer; it has holdId too). */
async function replayHold(userId: string, stored: { holdId?: string }) {
  const o = stored.holdId ? await one<OrderRow>(`select ${ORDER_COLS} from orders where id = $1 and user_id = $2`, [stored.holdId, userId]) : null;
  return o ? holdShape(o) : (stored as Awaited<ReturnType<typeof holdShape>>);
}

/** One price line per slot ("Sat 7 Nov · 9:00–10:30 AM"), plus the service fee only when there is one. */
export function priceOf(slots: { day: string; start: number; end: number; price: number; offer?: { percent: number } | null }[]) {
  const lines = [
    ...slots.map((p) => ({ label: `${dayLabel(p.day)} · ${timeRange(p.start, p.end)}${p.offer ? ` · ${p.offer.percent}% off` : ''}`, amount: p.price })),
    ...(config.SERVICE_FEE_POISHA > 0 ? [{ label: 'Service fee', amount: config.SERVICE_FEE_POISHA }] : []),
  ];
  return { lines, total: slots.reduce((n, p) => n + p.price, 0) + config.SERVICE_FEE_POISHA };
}

/**
 * Take one slot out of the cart; it is free for everyone straight away (realtime fires
 * from the bookings trigger). Removing the last slot empties the cart.
 * Not allowed while a bKash payment for the cart is in progress.
 */
export async function removeHoldSlot(userId: string, holdId: string, slotId: string) {
  const p = parseSlot(slotId);
  const out = await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`cart:${userId}`]);
    const o = (await c.query<OrderRow>(`select ${ORDER_COLS} from orders where id = $1 and user_id = $2 for update`, [holdId, userId])).rows[0];
    if (!o || o.status === 'expired' || (o.hold_expires_at && new Date(o.hold_expires_at) < new Date()))
      throw new ApiError('hold_expired', 'Your hold expired. Please pick the slot again.');
    if (o.status === 'pending') throw new ApiError('conflict', 'A bKash payment for this cart is in progress. Finish or cancel it first.');
    if (o.status !== 'held') throw new ApiError('conflict', 'This order is already booked.');
    const gone = (
      await c.query<{ venue_id: string; day: string }>(
        // Detached from the cart too, so paying for the cart never charges for (or books) it.
        "update bookings set status = 'expired', hold_expires_at = now(), order_id = null, total = coalesce(list_price, total), promo_discount = 0, platform_discount = 0, addon_amount = 0 where order_id = $1 and status = 'held' and day = $2 and start_min = $3 returning venue_id, day::text",
        [o.id, p.day, p.start],
      )
    ).rows[0];
    if (!gone) throw new ApiError('not_found', 'That slot is not in your cart.');
    const rest = (
      await c.query<{ day: string; start_min: number; end_min: number; total: number }>(
        "select day::text, start_min, end_min, total from bookings where order_id = $1 and status = 'held' order by day, start_min",
        [o.id],
      )
    ).rows;
    if (!rest.length) {
      await c.query("update orders set status = 'expired', hold_expires_at = now() where id = $1", [o.id]);
      return { order: null, freed: gone };
    }
    await dropCartPoolWithoutTurf(c, o.id);
    // New price lines and total, with the cart's promo code taken off again if it still applies.
    await repriceAfterChange(c, o);
    const order = (await c.query<OrderRow>(`select ${ORDER_COLS} from orders where id = $1`, [o.id])).rows[0];
    return { order, freed: gone };
  });
  await invalidateDay(out.freed.venue_id, out.freed.day);
  return out.order ? { released: false, hold: await holdShape(out.order) } : { released: true, hold: null };
}

const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Give the cart back. Carts with a bKash payment in progress are left alone. */
export async function releaseHold(userId: string, holdId: string) {
  const rows = await tx(async (c) => {
    const o = (await c.query("update orders set status = 'expired', hold_expires_at = now() where id = $1 and user_id = $2 and status = 'held' returning id", [holdId, userId])).rows[0];
    if (!o) return [];
    return (
      await c.query<{ venue_id: string; day: string }>(
        "update bookings set status = 'expired', hold_expires_at = now() where order_id = $1 and status = 'held' returning venue_id, day::text",
        [holdId],
      )
    ).rows;
  });
  await refreshDays(rows.map((r) => ({ venueId: r.venue_id, day: r.day })));
  return { released: rows.length > 0 };
}

/** The player's cart (at most one order). */
export async function listHolds(userId: string) {
  const rows = await q<OrderRow>(
    `select ${ORDER_COLS} from orders where user_id = $1 and status in ('held','pending') and hold_expires_at > now() order by hold_expires_at`,
    [userId],
  );
  return Promise.all(rows.map(holdShape));
}

/** The order's charges beyond its slots (the service fee) are paid up front, in part payment too. */
/** The pool is paid at the turf when the player pays part now. */
const withPool = (q: ReturnType<typeof partialQuote>, pool: number, enabled: boolean) => (pool > 0 ? { ...q, available: enabled, atTurf: q.atTurf + pool } : q);
const withFee = (q: ReturnType<typeof partialQuote>, fee: number) => (fee > 0 ? { ...q, now: q.now + fee } : q);

export async function getHold(userId: string, holdId: string) {
  const o = await one<OrderRow>(`select ${ORDER_COLS} from orders where id = $1 and user_id = $2`, [holdId, userId]);
  if (!o) throw new ApiError('not_found', 'Your hold was not found. Please pick the slot again.');
  if (o.status === 'expired' || (o.status === 'held' && o.hold_expires_at && new Date(o.hold_expires_at) < new Date()))
    throw new ApiError('hold_expired', 'Your hold expired. Please pick the slot again.');
  if (o.status !== 'held' && o.status !== 'pending') throw new ApiError('conflict', 'This slot is already booked.');
  return holdShape(o);
}

/** A paid app order's service fee in poisha: its total beyond the slots on it. */
async function serviceFeeOf(orderId: string) {
  const r = await one<{ fee: string }>(
    `select greatest(0, o.total - coalesce((select sum(total) from bookings where order_id = o.id and status <> 'expired'), 0)
                          - coalesce((select sum(order_amount) from pool_bookings where order_id = o.id and status <> 'expired'), 0)) fee
       from orders o where o.id = $1 and o.status = 'confirmed'`,
    [orderId],
  );
  return Number(r?.fee ?? 0);
}

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export async function bookingShape(b: BookingRow, holder?: Holder, run: Slot[] = [], others: ReturnType<typeof otherTickets> = []) {
  // A ticket of several slots shows as one. Its times are blocks of back-to-back slots; start/end
  // are the first block (older apps show those), `times` has them all.
  const merged = run.length > 1;
  const times = merged ? timesOf(run) : [{ day: b.day, start: b.start_min, end: b.end_min }];
  const start = times[0]!.start;
  const end = times[0]!.end;
  const lastTime = times.at(-1)!;
  // The swimming pool on this ticket. Booked together in the app, its money is part of the ticket's.
  const pools = await poolsOnOrder(b.order_id, b.status === 'cancelled');
  const online = pools.filter((x) => x.online);
  const turfTotal = merged ? run.reduce((t, x) => t + x.total, 0) : Number(b.total);
  const total = turfTotal + online.reduce((t, x) => t + x.total, 0);
  // Walk-ins never go through the app: what the turf took so far (an advance leaves the rest due).
  const paid =
    (b.source === 'walkin' ? Math.max(0, turfTotal - (await walkinDue(b.order_id, b.source))) : merged ? run.reduce((t, x) => t + x.amountPaid, 0) : Number(b.paid_online ?? b.total)) +
    online.reduce((t, x) => t + x.paid, 0);
  // The TurfSides service fee paid with an app booking: the order's charges beyond its slots.
  const fee = b.source === 'walkin' || !b.order_id ? 0 : await serviceFeeOf(b.order_id);
  const v = await getVenueRow(b.venue_id).catch(() => null);
  const turfEndAt = instant(lastTime.day, lastTime.end).getTime();
  // The same QR lets them into the pool, so it lasts until the pool time is over too.
  const swimming = pools.some((x) => x.status === 'confirmed');
  const endAt = Math.max(turfEndAt, ...pools.map((x) => x.endsAt));
  const status = merged ? ticketStatus(run) : b.status === 'confirmed' && turfEndAt < Date.now() ? 'completed' : b.status;
  return {
    id: b.id,
    code: b.code,
    venue: v
      ? { id: v.id, name: v.name, area: v.area, city: v.city, photo: v.photos?.[0] ? photoUrl(v.photos[0]) : null, formats: v.formats, sports: venueSports(v), latitude: v.lat, longitude: v.lng }
      : { id: b.venue_id, name: 'Turf', area: '', city: '', photo: null, formats: [], latitude: 0, longitude: 0 },
    day: times[0]!.day,
    start,
    end,
    /** Every time on this ticket, in order (one entry per block of back-to-back slots). */
    times,
    /** Paid toward the turf's price (the service fee is not included; see `totalPaid`). */
    amountPaid: paid,
    /** The TurfSides service fee paid with this booking (0 when there is none). */
    serviceFee: fee,
    /** Everything the player paid for this ticket: the turf's share and the service fee, as on the receipt. */
    totalPaid: paid + fee,
    /** The ticket's full price; `dueAtVenue` is what's left to pay at the turf (partial payment). */
    total,
    dueAtVenue: Math.max(0, total - paid),
    payMode: (b.pay_mode ?? 'full') as 'full' | 'partial',
    // Walk-ins were booked (and paid, if at all) at the turf: the app shows "via the turf".
    method: (b.source === 'walkin' ? 'the turf' : 'bKash') as 'bKash',
    status,
    /** How many booked slots this ticket covers (all slots booked together are one ticket). */
    slotCount: merged ? run.length : 1,
    /** The swimming pool on this ticket (empty without one): same QR code. Its money is in the totals above when `online`. */
    pool: pools.map(({ endsAt: _endsAt, ...x }) => x),
    /** Other tickets from the same payment (only its cancelled slots, now: everything else is on this one). */
    otherTickets: others,
    /** The customer's note to the turf, added at checkout. A walk-in's note is the turf's own: never shown. */
    note: b.source === 'walkin' ? null : (b.note ?? null),
    // Signed entry pass carrying the ticket itself (docs/pass-qr.md), valid until 6 hours after
    // the session ends. Without the holder (not expected) it falls back to the id-only v1 pass.
    passToken:
      status === 'confirmed' || status === 'checked_in' || swimming
        ? holder
          ? signPass2({
              code: b.code,
              venue: v?.name ?? 'Turf',
              area: v?.area ?? '',
              pitch: b.pitch_name ?? 'Main pitch',
              format: v?.formats?.[0] ?? '',
              // On the calendar: a 1:00 AM session after a Friday is dated Saturday.
              date: onCalendar(times[0]!).day,
              from: hhmm(start),
              to: hhmm(end),
              ...(times.length > 1 ? { slots: times.map(onCalendar).map((t) => ({ date: t.day, from: hhmm(t.start), to: hhmm(t.end) })) } : {}),
              name: holder.name,
              phone: maskPhone(holder.phone),
              paid: (paid + fee) / 100, // exact taka (৳1,562.50 stays 1562.5), like the public ticket
              via: b.source === 'walkin' ? 'At the turf' : 'bKash',
              exp: Math.floor(endAt / 1000) + 6 * 3600,
            })
          : signPass(b.id, Math.floor(endAt / 1000) + 6 * 3600)
        : '',
  };
}

export async function listBookings(userId: string) {
  const rows = await q<BookingRow>(
    `${TICKET_ROWS(`user_id = $1 and ${VISIBLE}`)} order by day desc, start_min desc limit 200`,
    [userId],
  );
  const holder = await holderOf(userId);
  const runs = await runsFor(userId, rows);
  return Promise.all(rows.map((r) => shapeTicket(r, holder, runs)));
}

/**
 * One page of bookings. open = a game still ahead (confirmed or checked in, today or later),
 * soonest first; closed = everything else, latest first; all = open then closed.
 * A cancelled booking whose time is still ahead stays in open (with status 'cancelled'), so the
 * player sees it was cancelled instead of it vanishing; once its time has passed it is closed.
 * The first page of all/open also carries `next`: the very next game, shown on top (never a cancelled one).
 */
export async function pageBookings(userId: string, filter: 'all' | 'open' | 'closed', cursor: number, limit: number) {
  const holder = await holderOf(userId);
  // Open = a ticket with a time still to play (or being played): its last slot hasn't ended. A game
  // that ended earlier today is closed, and a ticket part-way through stays open.
  const OPEN = "status in ('confirmed','checked_in','cancelled') and ends > now()";
  const NEXT = "status in ('confirmed','checked_in') and ends > now()";
  const where = filter === 'open' ? OPEN : filter === 'closed' ? `not (${OPEN})` : 'true';
  // One item per ticket: back-to-back slots bought together are one ticket (its first slot leads).
  const tickets = `select * from (
      select ${BOOKING_COLS},
        row_number() over (partition by coalesce(order_id, id), (status = 'cancelled') order by day, start_min) rn,
        greatest(max(upper(during)) over (partition by coalesce(order_id, id), (status = 'cancelled')),
                 -- A pool time after the game keeps the ticket open.
                 case when status <> 'cancelled' then (select max(upper(p.during)) from pool_bookings p where p.order_id = bookings.order_id and p.status = 'confirmed') end) ends
        from bookings where user_id = $1 and ${VISIBLE}
    ) b where rn = 1`;
  const rows = await q<BookingRow>(
    `select * from (${tickets}) t where ${where}
      order by (${OPEN}) desc,
               case when ${OPEN} then day end asc, case when ${OPEN} then start_min end asc,
               day desc, start_min desc, id
      offset $2 limit $3`,
    [userId, cursor, limit + 1],
  );
  const page = rows.slice(0, limit);
  const next =
    cursor === 0 && filter !== 'closed'
      ? await one<BookingRow>(`select * from (${tickets}) t where ${NEXT} order by day, start_min, id limit 1`, [userId])
      : null;
  const runs = await runsFor(userId, next ? [...page, next] : page);
  return {
    items: await Promise.all(page.map((r) => shapeTicket(r, holder, runs))),
    next: next ? await shapeTicket(next, holder, runs) : null,
    nextCursor: rows.length > limit ? cursor + limit : null,
  };
}

export async function getBooking(userId: string, id: string) {
  if (!isUuid(id)) throw new ApiError('not_found', 'Booking not found.');
  const b = await one<BookingRow>(
    `select ${BOOKING_COLS} from bookings where id = $1 and user_id = $2`,
    [id, userId],
  );
  if (!b || b.status === 'held' || b.status === 'pending' || b.status === 'expired') throw new ApiError('not_found', 'Booking not found.');
  // Any slot of a ticket opens the ticket itself (its first slot leads).
  const runs = await runsFor(userId, [b]);
  const lead = runs.byId.get(b.id)?.[0];
  const row = lead && lead.id !== b.id ? ((await one<BookingRow>(`select ${BOOKING_COLS} from bookings where id = $1 and user_id = $2`, [lead.id, userId])) ?? b) : b;
  // A squad on any slot of the ticket (older posts may sit on a later slot).
  const slotIds = (runs.byId.get(b.id) ?? []).map((x) => x.id);
  const m = await one<{ id: string }>("select id from player_requests where booking_id = any($1::uuid[]) and status <> 'cancelled' order by created_at limit 1", [
    [row.id, ...slotIds],
  ]);
  return { ...(await shapeTicket(row, await holderOf(userId), runs)), matchId: m?.id ?? null };
}

function shapeTicket(r: BookingRow, holder: Holder, runs: Awaited<ReturnType<typeof runsFor>>) {
  const run = runs.byId.get(r.id) ?? [];
  return bookingShape(r, holder, run, run.length ? otherTickets(runs.byOrder.get(r.order_id ?? ''), run) : []);
}

/** Player cancellation: allowed until 6 h before kick-off; the payment is flagged for refund. */
/** Players can cancel up to 6 hours before kick-off; what they paid in the app is refunded. */
export const CANCEL_BEFORE_MS = 6 * 3600_000;

export async function cancelBooking(userId: string, id: string) {
  if (!isUuid(id)) throw new ApiError('not_found', 'Booking not found.');
  const res = await tx(async (c) => {
    const b = (await c.query<BookingRow>('select id, venue_id, day::text, start_min, status, order_id, source from bookings where id = $1 and user_id = $2 for update', [id, userId])).rows[0];
    if (!b || b.status !== 'confirmed') throw new ApiError('not_found', 'Booking not found.');
    if (b.source === 'walkin') throw new ApiError('forbidden', 'The turf booked this for you. Contact the turf to change or cancel it.');
    // A ticket of back-to-back slots is cancelled as a whole.
    const run = (await runsFor(userId, [b])).byId.get(b.id) ?? [];
    const ids = run.length ? run.filter((x) => x.status === 'confirmed').map((x) => x.id) : [id];
    const first = run[0] ?? { day: b.day, start: b.start_min };
    // A pool time before the game counts: whichever starts first.
    const swim = (await c.query<{ at: Date | null }>("select min(lower(during)) at from pool_bookings where order_id = $1 and source <> 'walkin' and status = 'confirmed'", [b.order_id])).rows[0]?.at;
    const starts = Math.min(instant(first.day, first.start).getTime(), swim ? new Date(swim).getTime() : Infinity);
    if (starts - Date.now() < CANCEL_BEFORE_MS) throw new ApiError('forbidden', 'Bookings can be cancelled up to 6 hours before kick-off.');
    await c.query("update bookings set status = 'cancelled', cancelled_at = now() where id = any($1::uuid[]) and status = 'confirmed'", [ids]);
    const refunded = await c.query<{ refund_amount: string }>(
      "update payments set status = 'refund_required', refund_amount = amount, updated_at = now() where booking_id = any($1::uuid[]) and status = 'completed' returning refund_amount",
      [ids],
    );
    for (const x of ids) await c.query("insert into audit_log(actor_id, action, entity, entity_id) values ($1, 'booking.cancel', 'booking', $2)", [userId, x]);
    return { ...b, ids, refund: refunded.rows.reduce((n, r) => n + Number(r.refund_amount), 0) / 100 };
  });
  await invalidateDay(res.venue_id, res.day);
  await sendCancelEmail(res.ids, { by: 'player', refund: res.refund });
  // A squad can sit on any slot of the ticket: every one of them is off.
  for (const x of new Set([id, ...res.ids])) await onBookingCancelled(x);
  return { ok: true };
}

/**
 * Walk-ins a turf booked with this player's email before they had an account (or before it matched)
 * become theirs, so they show in the app. Email only: sign-up proves the email with a code; the
 * phone isn't verified, so it never hands over someone else's ticket.
 */
export async function claimWalkins(userId: string) {
  await q(
    `with mine as (
       update bookings b set user_id = $1
        where b.source = 'walkin' and b.user_id is null and b.guest_email is not null
          and ts_canonical_email(b.guest_email) = (select email_canonical from users where id = $1 and deleted_at is null)
       returning b.order_id)
     update orders set user_id = $1 where id in (select order_id from mine) and user_id is null`,
    [userId],
  );
}
