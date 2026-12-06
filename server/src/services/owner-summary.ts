import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';
import { dayKey, venueScope } from './owner-dash';

/**
 * The daily summary (TurfSides Partner app): a day (or a range) on one card — bookings, what came
 * in and what's still due. Amounts in taka here, poisha in the database.
 */

const MAX_RANGE = 92;

const taka = (p: number | string | null | undefined) => Math.round(Number(p ?? 0)) / 100;

export const rangeQuery = z.object({ venueId: z.string().max(60).optional(), from: dayKey, to: dayKey.optional() });

function span(from: string, to: string) {
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000) + 1;
  if (n < 1) throw new ApiError('invalid', '"to" must be on or after "from".');
  if (n > MAX_RANGE) throw new ApiError('invalid', `Pick at most ${MAX_RANGE} days.`);
  return n;
}

const PAID = "('confirmed','checked_in','completed')";

/**
 * One day (or a range) on one card.
 *  - App bookings: the price, the TurfSides fee and what the owner gets (the fee is always on the
 *    full price; part-paid bookings still owe the rest at the turf, shown as `dueAtTurf`).
 *  - Walk-ins: the price, what was taken at the counter, and what's still owed.
 *  - Income = what the owner gets from app bookings + walk-in money taken.
 */
export async function dailySummary(ownerId: string, f: z.infer<typeof rangeQuery>) {
  const to = f.to ?? f.from;
  span(f.from, to);
  const venues = await venueScope(ownerId, f.venueId);
  const args = [venues, f.from, to];

  const [app, walkin, counts, perDay] = await Promise.all([
    one<{ gross: string; fee: string; net: string; due: string }>(
      `select coalesce(sum(b.total), 0) gross, coalesce(sum(es.commission), 0) fee, coalesce(sum(es.net), 0) net,
              coalesce(sum(b.total - coalesce(b.paid_online, b.total)) filter (where b.status <> 'checked_in' and b.status <> 'completed'), 0) due
         from bookings b left join owner_earnings es on es.booking_id = b.id and es.kind = 'sale'
        where b.venue_id = any($1::text[]) and b.day between $2::date and $3::date and b.status in ${PAID} and b.source <> 'walkin'`,
      args,
    ),
    // Walk-ins are priced per order (a ticket can hold several slots); paid_amount null = paid in full.
    one<{ total: string; taken: string }>(
      `select coalesce(sum(o.total), 0) total, coalesce(sum(coalesce(o.paid_amount, o.total)), 0) taken
         from orders o
        where o.id in (select distinct b.order_id from bookings b
                        where b.venue_id = any($1::text[]) and b.day between $2::date and $3::date and b.status in ${PAID} and b.source = 'walkin')`,
      args,
    ),
    one<{ app: number; walkin: number; minutes: number; checked_in: number; cancelled: number }>(
      `select count(distinct coalesce(order_id::text, id::text)) filter (where status in ${PAID} and source <> 'walkin')::int app,
              count(distinct coalesce(order_id::text, id::text)) filter (where status in ${PAID} and source = 'walkin')::int walkin,
              coalesce(sum(end_min - start_min) filter (where status in ${PAID}), 0)::int minutes,
              count(*) filter (where status in ('checked_in','completed'))::int checked_in,
              count(distinct coalesce(order_id::text, id::text)) filter (where status = 'cancelled')::int cancelled
         from bookings where venue_id = any($1::text[]) and day between $2::date and $3::date`,
      args,
    ),
    q<{ day: string; app_net: string; walkin_taken: string }>(
      `with d as (select generate_series($2::date, $3::date, interval '1 day')::date as day)
       select d.day::text as day,
              (select coalesce(sum(es.net), 0) from bookings b join owner_earnings es on es.booking_id = b.id and es.kind = 'sale'
                where b.venue_id = any($1::text[]) and b.day = d.day and b.status in ${PAID} and b.source <> 'walkin') app_net,
              (select coalesce(sum(coalesce(o.paid_amount, o.total)), 0) from orders o
                where o.id in (select distinct b.order_id from bookings b where b.venue_id = any($1::text[]) and b.day = d.day
                                and b.status in ${PAID} and b.source = 'walkin')) walkin_taken
         from d order by d.day`,
      args,
    ),
  ]);

  const income = Number(app!.net) + Number(walkin!.taken);
  return {
    from: f.from,
    to,
    bookings: { app: counts!.app, walkin: counts!.walkin, hours: counts!.minutes / 60, checkedIn: counts!.checked_in, cancelled: counts!.cancelled },
    app: { price: taka(app!.gross), fee: taka(app!.fee), youGet: taka(app!.net), dueAtTurf: taka(app!.due) },
    walkin: { price: taka(walkin!.total), taken: taka(walkin!.taken), due: taka(Number(walkin!.total) - Number(walkin!.taken)) },
    income: taka(income),
    days: perDay.map((d) => ({ day: d.day, income: taka(Number(d.app_net) + Number(d.walkin_taken)) })),
  };
}
