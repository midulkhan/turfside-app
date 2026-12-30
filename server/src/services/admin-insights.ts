/**
 * The admin overview for any dates: how the business did between two Dhaka days, next to the same
 * length of time just before. Read-only. Money is integer poisha.
 *
 * What counts when (the same rules as admin-report and admin-money):
 *   bookings, sales   by when they were confirmed; a later cancellation is counted on its own day
 *   commission        what TurfSides kept: charged on bookings, minus that of cancelled ones
 *   paidInApp         bKash money received and not given back
 *   offerCost         the part of players' discounts TurfSides paid
 *   checkout          carts started → payment opened → paid, by when the cart was started
 *   payments          by when the payment was opened
 *
 * The queries run one after another on purpose: the server has few database connections, and a
 * dashboard must never hold several while players are booking.
 */
import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Pick a real date.');
export const insightsQuery = z
  .object({ from: day.optional(), to: day.optional() })
  .refine((v) => !v.from === !v.to, 'Pick both dates.')
  .refine((v) => !v.from || !v.to || v.from <= v.to, 'The first date must be before the last.')
  .refine((v) => !v.from || !v.to || Date.parse(v.to) - Date.parse(v.from) <= 3660 * 86_400_000, 'Pick at most 10 years.');

const DAY = 86_400_000;
const n = (v: unknown) => Number(v ?? 0);
const DONE = "('confirmed', 'checked_in', 'completed')";
const EVER = "('confirmed', 'checked_in', 'completed', 'cancelled')";
/** Midnight in Dhaka (no daylight saving). */
const start = (d: string) => new Date(`${d}T00:00:00+06:00`);
const keyOf = (t: number) => new Date(t + 6 * 3600_000).toISOString().slice(0, 10);

async function numbers(a: Date, b: Date) {
  const bk = await one<Record<string, string>>(
    `select count(*) total, count(*) filter (where source = 'app') app, count(*) filter (where source = 'web') web,
            count(*) filter (where source = 'link') link, count(*) filter (where source = 'walkin') walkin,
            coalesce(sum(total) filter (where source <> 'walkin'), 0) sales, coalesce(sum(total) filter (where source = 'walkin'), 0) walkin_sales,
            coalesce(sum(platform_discount) filter (where status <> 'cancelled'), 0) offers,
            count(*) filter (where no_show_at is not null) no_shows,
            count(distinct coalesce(order_id, id)) filter (where source <> 'walkin') orders
       from bookings where confirmed_at >= $1 and confirmed_at < $2 and status in ${EVER}`,
    [a, b],
  );
  const pool = await one<Record<string, string>>(
    `select count(*) total, coalesce(sum(people), 0) people, coalesce(sum(total) filter (where source <> 'walkin'), 0) sales
       from pool_bookings where confirmed_at >= $1 and confirmed_at < $2 and status in ('confirmed', 'cancelled')`,
    [a, b],
  );
  const earn = await one<Record<string, string>>(
    'select coalesce(sum(commission), 0) commission, coalesce(sum(net), 0) net from owner_earnings where occurred_at >= $1 and occurred_at < $2',
    [a, b],
  );
  const pay = await one<Record<string, string>>(
    `select (select coalesce(sum(amount), 0) from payments where status = 'completed' and updated_at >= $1 and updated_at < $2) received,
            count(*) opened, count(*) filter (where status in ('completed', 'refund_required', 'refunded')) paid,
            count(*) filter (where status = 'failed') failed, count(*) filter (where status = 'cancelled') stopped,
            count(*) filter (where status in ('initiated', 'pending')) waiting
       from payments where created_at >= $1 and created_at < $2`,
    [a, b],
  );
  const carts = await one<Record<string, string>>(
    `select count(*) started, count(*) filter (where exists (select 1 from payments p where p.order_id = o.id)) opened,
            count(*) filter (where o.confirmed_at is not null) paid
       from orders o where o.source <> 'walkin' and o.created_at >= $1 and o.created_at < $2`,
    [a, b],
  );
  const rest = await one<Record<string, string>>(
    `select (select count(*) from bookings where status = 'cancelled' and cancelled_at >= $1 and cancelled_at < $2) cancelled,
            (select count(*) from payments where status = 'refunded' and refunded_at >= $1 and refunded_at < $2) refunds,
            (select coalesce(sum(coalesce(refund_amount, amount)), 0) from payments where status = 'refunded' and refunded_at >= $1 and refunded_at < $2) refunded,
            (select coalesce(sum(amount), 0) from registration_fees where voided_at is null and paid_on >= $3::date and paid_on <= $4::date) fees,
            (select count(*) from payouts where status = 'paid' and paid_at >= $1 and paid_at < $2) payouts,
            (select coalesce(sum(amount), 0) from payouts where status = 'paid' and paid_at >= $1 and paid_at < $2) paid_out,
            (select count(*) from users where deleted_at is null and created_at >= $1 and created_at < $2) players,
            (select count(*) from owners o where deleted_at is null and created_at >= $1 and created_at < $2 and not exists (select 1 from owner_staff s where s.staff_id = o.id)) partners,
            (select count(*) from venues where deleted_at is null and created_at >= $1 and created_at < $2) turfs,
            (select count(*) from player_requests where created_at >= $1 and created_at < $2) squads,
            (select count(*) from reviews where hidden_at is null and created_at >= $1 and created_at < $2) reviews,
            (select round(avg(rating), 1) from reviews where hidden_at is null and created_at >= $1 and created_at < $2) rating`,
    [a, b, keyOf(a.getTime()), keyOf(b.getTime() - 1)],
  );
  // Players who booked, and how many of them had booked before these dates.
  const who = await one<Record<string, string>>(
    `with x as (select distinct user_id from bookings where confirmed_at >= $1 and confirmed_at < $2 and status in ${EVER} and source <> 'walkin' and user_id is not null)
     select count(*) booked, count(*) filter (where exists (select 1 from bookings p where p.user_id = x.user_id and p.confirmed_at < $1 and p.status in ${EVER} and p.source <> 'walkin')) returning_ from x`,
    [a, b],
  );
  const orders = n(bk?.orders);
  const sales = n(bk?.sales) + n(pool?.sales);
  const closed = n(pay?.paid) + n(pay?.failed) + n(pay?.stopped);
  return {
    money: {
      sales,
      commission: n(earn?.commission),
      partnersEarned: n(earn?.net),
      paidInApp: n(pay?.received),
      registrationFees: n(rest?.fees),
      offerCost: n(bk?.offers),
      refunds: n(rest?.refunded),
      paidToPartners: n(rest?.paid_out),
      walkinSales: n(bk?.walkin_sales),
      averageOrder: orders ? Math.round(sales / orders) : null,
    },
    bookings: {
      total: n(bk?.total),
      bySource: { app: n(bk?.app), web: n(bk?.web), link: n(bk?.link), walkin: n(bk?.walkin) },
      cancelled: n(rest?.cancelled),
      noShows: n(bk?.no_shows),
      pool: { bookings: n(pool?.total), people: n(pool?.people) },
    },
    checkout: { started: n(carts?.started), opened: n(carts?.opened), paid: n(carts?.paid) },
    payments: {
      opened: n(pay?.opened), paid: n(pay?.paid), failed: n(pay?.failed), stopped: n(pay?.stopped), waiting: n(pay?.waiting),
      /** Of the payments that ended, how many were paid (0–100). */
      successRate: closed ? Math.round((n(pay?.paid) / closed) * 1000) / 10 : null,
      refunds: n(rest?.refunds), payouts: n(rest?.payouts),
    },
    players: { joined: n(rest?.players), booked: n(who?.booked), returning: n(who?.returning_), firstTime: n(who?.booked) - n(who?.returning_) },
    growth: { partners: n(rest?.partners), turfs: n(rest?.turfs), squads: n(rest?.squads), reviews: n(rest?.reviews), rating: rest?.rating == null ? null : n(rest.rating) },
  };
}
type Numbers = Awaited<ReturnType<typeof numbers>>;

export async function insights(f: z.infer<typeof insightsQuery>, money: boolean) {
  const now = Date.now();
  const today = keyOf(now);
  let from = f.from;
  const to = f.to ?? today;
  const allTime = !from;
  if (!from) {
    const first = await one<{ d: Date | null }>('select least((select min(created_at) from users), (select min(created_at) from bookings)) d');
    from = first?.d ? keyOf(new Date(first.d).getTime()) : today;
  }
  if (from > today) throw new ApiError('invalid', 'The first date can’t be in the future.', 'from');
  const a = start(from);
  const b = new Date(start(to).getTime() + DAY);
  // Today isn't over: compare with the earlier dates up to the same time of day, not to their end.
  const span = b.getTime() - a.getTime();
  const until = new Date(Math.min(b.getTime(), now));

  const current = await numbers(a, b);
  const previous = allTime ? null : await numbers(new Date(a.getTime() - span), new Date(until.getTime() - span));

  // A bar per day; per month once there would be too many.
  const step = span / DAY > 92 ? 'month' : 'day';
  const series = await q<Record<string, string>>(
    `with d as (select g::date d from generate_series(date_trunc('${step}', $3::date::timestamp), $4::date::timestamp, interval '1 ${step}') g),
          at as (select date_trunc('${step}', confirmed_at at time zone 'Asia/Dhaka')::date d, count(*) n, sum(total) filter (where source <> 'walkin') s
                   from bookings where confirmed_at >= $1 and confirmed_at < $2 and status in ${EVER} group by 1),
          pl as (select date_trunc('${step}', confirmed_at at time zone 'Asia/Dhaka')::date d, sum(total) filter (where source <> 'walkin') s
                   from pool_bookings where confirmed_at >= $1 and confirmed_at < $2 and status in ('confirmed', 'cancelled') group by 1),
          ca as (select date_trunc('${step}', cancelled_at at time zone 'Asia/Dhaka')::date d, count(*) n from bookings where status = 'cancelled' and cancelled_at >= $1 and cancelled_at < $2 group by 1),
          co as (select date_trunc('${step}', occurred_at at time zone 'Asia/Dhaka')::date d, sum(commission) s from owner_earnings where occurred_at >= $1 and occurred_at < $2 group by 1),
          us as (select date_trunc('${step}', created_at at time zone 'Asia/Dhaka')::date d, count(*) n from users where deleted_at is null and created_at >= $1 and created_at < $2 group by 1)
     select to_char(d.d, 'YYYY-MM-DD') as day, coalesce(at.n, 0) bookings, coalesce(at.s, 0) + coalesce(pl.s, 0) sales, coalesce(ca.n, 0) cancelled, coalesce(co.s, 0) commission, coalesce(us.n, 0) players
       from d left join at using (d) left join pl using (d) left join ca using (d) left join co using (d) left join us using (d) order by d.d`,
    [a, b, from, to > today ? today : to],
  );
  const top = await q<Record<string, string>>(
    `select v.id, v.name, v.area, count(*) bookings, count(*) filter (where b.source = 'walkin') walkins, coalesce(sum(b.total) filter (where b.source <> 'walkin'), 0) sales,
            coalesce((select sum(e.commission) from owner_earnings e where e.venue_id = v.id and e.occurred_at >= $1 and e.occurred_at < $2), 0) commission
       from bookings b join venues v on v.id = b.venue_id
      where b.confirmed_at >= $1 and b.confirmed_at < $2 and b.status in ${EVER}
      group by v.id order by count(*) desc, sum(b.total) desc limit 8`,
    [a, b],
  );
  const areas = await q<Record<string, string>>(
    `select v.area, v.city, count(*) bookings from bookings b join venues v on v.id = b.venue_id
      where b.confirmed_at >= $1 and b.confirmed_at < $2 and b.status in ${EVER} group by 1, 2 order by count(*) desc, v.area limit 6`,
    [a, b],
  );
  // When people play. A session after midnight (start past 24:00) belongs to the next day.
  const hours = await q<{ dow: number; hour: number; n: string }>(
    `select extract(dow from day + (start_min / 1440))::int dow, ((start_min / 60) % 24)::int as hour, count(*) n from bookings
      where confirmed_at >= $1 and confirmed_at < $2 and status in ${DONE} group by 1, 2`,
    [a, b],
  );
  // Turfs on the app that nobody booked in these dates: the ones to call.
  const quiet = await q<{ id: string; name: string; area: string; last: Date | null; total: string }>(
    `select v.id, v.name, v.area, (select max(b.confirmed_at) from bookings b where b.venue_id = v.id and b.status in ${EVER}) as last, count(*) over () total
       from venues v where v.status = 'published'
        and not exists (select 1 from bookings b where b.venue_id = v.id and b.confirmed_at >= $1 and b.confirmed_at < $2 and b.status in ${EVER})
      order by last nulls first, v.name limit 5`,
    [a, b],
  );

  const show = (x: Numbers) => (money ? x : { ...x, money: null });
  return {
    unit: 'poisha' as const,
    from,
    to,
    allTime,
    current: show(current),
    /** The same length of time just before (up to the same time of day). null for all time. */
    previous: previous && show(previous),
    step,
    series: series.map((s) => ({
      day: s.day!, bookings: n(s.bookings), cancelled: n(s.cancelled), players: n(s.players),
      sales: money ? n(s.sales) : null, commission: money ? n(s.commission) : null,
    })),
    topTurfs: top.map((t) => ({
      id: t.id!, name: t.name!, area: t.area!, bookings: n(t.bookings), walkins: n(t.walkins),
      sales: money ? n(t.sales) : null, commission: money ? n(t.commission) : null,
    })),
    areas: areas.map((x) => ({ area: x.area!, city: x.city!, bookings: n(x.bookings) })),
    /** dow: 0 = Sunday. */
    hours: hours.map((h) => ({ dow: h.dow, hour: h.hour, bookings: n(h.n) })),
    quietTurfs: { total: n(quiet[0]?.total), items: quiet.map((t) => ({ id: t.id, name: t.name, area: t.area, lastBookingAt: t.last })) },
  };
}
