/**
 * The admin team's report for one partner or one turf: bookings, orders, sales, cancellations,
 * refunds, commission and payouts for today, yesterday, the last 7 days, this month, the last 30
 * days, the last 365 days and all time. Days and months are Dhaka's. Money is poisha.
 *
 *   bookings   slots booked in the app and as walk-ins (confirmed, by when they were confirmed)
 *   orders     app checkouts (a cart of one or more slots)
 *   sales      what app players paid for those bookings
 *   cancelled  slots cancelled in the period (any source)
 *   refunds    money given back to players in the period; waiting = refunds still to send (now)
 *   commission what TurfSides kept: on bookings, minus that of cancelled ones (owner_earnings)
 *   earned     what the turf earned from app bookings after commission
 *   paidOut    earnings paid to the partner in the period (by payout date)
 */
import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';

export const PERIODS = ['today', 'yesterday', 'days7', 'month', 'days30', 'days365', 'all'] as const;
type Period = (typeof PERIODS)[number];

export const reportQuery = z
  .object({ ownerId: z.string().uuid().optional(), venueId: z.string().max(60).optional() })
  .refine((v) => !!v.ownerId !== !!v.venueId, 'Give ownerId or venueId.');

const n = (v: unknown) => Number(v ?? 0);

/** [from, to) for each period, as instants. */
async function bounds() {
  const r = (await one<{ d0: Date; m0: Date; now: Date }>(
    `select (date_trunc('day', now() at time zone 'Asia/Dhaka')) at time zone 'Asia/Dhaka' d0,
            (date_trunc('month', now() at time zone 'Asia/Dhaka')) at time zone 'Asia/Dhaka' m0, now() now`,
  ))!;
  const day = 86_400_000;
  const far = new Date('2999-01-01T00:00:00Z');
  const now = r.now.getTime();
  const b: Record<Period, [Date, Date]> = {
    today: [r.d0, far],
    yesterday: [new Date(r.d0.getTime() - day), r.d0],
    days7: [new Date(now - 7 * day), far],
    month: [r.m0, far],
    days30: [new Date(now - 30 * day), far],
    days365: [new Date(now - 365 * day), far],
    all: [new Date('2000-01-01T00:00:00Z'), far],
  };
  return b;
}

/** One `sum(expr) filter (where t in period)` column per period, named <prefix>_<period>. */
function cols(prefix: string, expr: string, t: string) {
  return PERIODS.map((p, i) => `coalesce(sum(${expr}) filter (where ${t} >= $${i * 2 + 2} and ${t} < $${i * 2 + 3}), 0) ${prefix}_${p}`).join(',\n');
}

export async function report(f: z.infer<typeof reportQuery>) {
  if (f.venueId && !(await one('select 1 from venues where id = $1', [f.venueId]))) throw new ApiError('not_found', 'Turf not found.');
  if (f.ownerId && !(await one('select 1 from owners where id = $1', [f.ownerId]))) throw new ApiError('not_found', 'Partner not found.');
  const b = await bounds();
  // $1 = the turf or partner; then from/to pairs for each period.
  const args: unknown[] = [f.venueId ?? f.ownerId, ...PERIODS.flatMap((p) => b[p])];
  const where = f.venueId ? 'x.venue_id = $1' : 'x.venue_id in (select id from venues where owner_id = $1)';

  const bk = (await one<Record<string, string>>(
    `select ${cols('bookings', '1', 'x.confirmed_at')},
            ${cols('app', "case when x.source <> 'walkin' then 1 else 0 end", 'x.confirmed_at')},
            ${cols('walkin', "case when x.source = 'walkin' then 1 else 0 end", 'x.confirmed_at')},
            ${cols('sales', "case when x.source <> 'walkin' then x.total else 0 end", 'x.confirmed_at')}
       from bookings x
      where ${where} and x.confirmed_at is not null and x.status in ('confirmed', 'checked_in', 'completed', 'cancelled')`,
    args,
  ))!;
  const orders = (await one<Record<string, string>>(
    `select ${cols('orders', '1', 'o.at')}
       from (select coalesce(x.order_id::text, x.id::text) k, min(x.confirmed_at) at
               from bookings x
              where ${where} and x.source <> 'walkin' and x.confirmed_at is not null
                and x.status in ('confirmed', 'checked_in', 'completed', 'cancelled')
              group by 1) o`,
    args,
  ))!;
  const cancelled = (await one<Record<string, string>>(
    `select ${cols('cancelled', '1', 'x.cancelled_at')} from bookings x where ${where} and x.status = 'cancelled' and x.cancelled_at is not null`,
    args,
  ))!;
  const refunds = (await one<Record<string, string>>(
    `select ${cols('refundn', '1', 'p.refunded_at')}, ${cols('refunds', 'coalesce(p.refund_amount, p.amount)', 'p.refunded_at')}
       from payments p join bookings x on x.id = p.booking_id
      where ${where} and p.status = 'refunded' and p.refunded_at is not null`,
    args,
  ))!;
  const earn = (await one<Record<string, string>>(
    `select ${cols('commission', 'x.commission', 'x.occurred_at')}, ${cols('earned', 'x.net', 'x.occurred_at')}
       from owner_earnings x where ${where}`,
    args,
  ))!;
  const paid = (await one<Record<string, string>>(
    `select ${cols('paid', 'coalesce(x.collected, x.gross) - x.commission', 'p.paid_at')}
       from owner_earnings x join payouts p on p.id = x.payout_id
      where ${where} and p.status = 'paid'`,
    args,
  ))!;
  const waiting = await one<{ n: string; amount: string }>(
    `select count(*) n, coalesce(sum(coalesce(p.refund_amount, p.amount)), 0) amount
       from payments p join bookings x on x.id = p.booking_id
      where ${where} and p.status = 'refund_required'`,
    [args[0]],
  );
  const owed = await one<{ amount: string }>(
    `select coalesce(sum(coalesce(x.collected, x.gross) - x.commission), 0) amount from owner_earnings x where ${where} and x.payout_id is null`,
    [args[0]],
  );

  const periods = Object.fromEntries(
    PERIODS.map((p) => [
      p,
      {
        bookings: n(bk[`bookings_${p}`]),
        appBookings: n(bk[`app_${p}`]),
        walkins: n(bk[`walkin_${p}`]),
        orders: n(orders[`orders_${p}`]),
        sales: n(bk[`sales_${p}`]),
        cancelled: n(cancelled[`cancelled_${p}`]),
        refunds: { count: n(refunds[`refundn_${p}`]), amount: n(refunds[`refunds_${p}`]) },
        commission: n(earn[`commission_${p}`]),
        earned: n(earn[`earned_${p}`]),
        paidOut: n(paid[`paid_${p}`]),
      },
    ]),
  );
  return {
    unit: 'poisha' as const,
    periods,
    refundsWaiting: { count: n(waiting?.n), amount: n(waiting?.amount) },
    /** Earned and not paid out yet (all of it, not only before tonight's cutoff). */
    owedNow: n(owed?.amount),
  };
}

// Used by the payouts list: each partner's turfs.
export async function turfsByOwner(ownerIds: string[]) {
  if (!ownerIds.length) return new Map<string, { id: string; name: string; status: string }[]>();
  const rows = await q<{ owner_id: string; id: string; name: string; status: string }>(
    'select owner_id, id, name, status from venues where owner_id = any($1::uuid[]) order by name',
    [ownerIds],
  );
  const m = new Map<string, { id: string; name: string; status: string }[]>();
  for (const r of rows) m.set(r.owner_id, [...(m.get(r.owner_id) ?? []), { id: r.id, name: r.name, status: r.status }]);
  return m;
}
