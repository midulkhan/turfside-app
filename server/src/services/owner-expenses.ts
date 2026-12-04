import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';
import { dayKey, venueScope } from './owner-dash';

/**
 * Expenses and the daily summary (TurfSides Partner app).
 *  - Owners (and staff, adding only) note what the turf spends: electricity, staff, repairs…
 *  - The summary puts a day (or a range) on one card: bookings, what came in, what's still due,
 *    what was spent, and what's left.
 * Amounts in taka here, poisha in the database.
 */

export const EXPENSE_CATEGORIES = ['electricity', 'staff', 'maintenance', 'rent', 'equipment', 'refreshments', 'other'] as const;
const MAX_RANGE = 92;

const taka = (p: number | string | null | undefined) => Math.round(Number(p ?? 0)) / 100;
const poisha = (t: number) => Math.round(t * 100);

type Row = {
  id: string;
  venue_id: string | null;
  venue_name: string | null;
  day: string;
  category: string;
  amount: string;
  note: string | null;
  created_by_name: string | null;
  created_at: Date;
};
const out = (r: Row) => ({
  id: r.id,
  venueId: r.venue_id,
  venueName: r.venue_name,
  day: r.day,
  category: r.category,
  amount: taka(r.amount),
  note: r.note,
  addedBy: r.created_by_name,
  createdAt: r.created_at.toISOString(),
});

export const expenseInput = z.object({
  venueId: z.string().max(60).nullish(),
  day: dayKey,
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().positive('Enter an amount.').max(10_000_000),
  note: z.string().trim().max(200).nullish(),
});
export const rangeQuery = z.object({ venueId: z.string().max(60).optional(), from: dayKey, to: dayKey.optional() });

function span(from: string, to: string) {
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000) + 1;
  if (n < 1) throw new ApiError('invalid', '"to" must be on or after "from".');
  if (n > MAX_RANGE) throw new ApiError('invalid', `Pick at most ${MAX_RANGE} days.`);
  return n;
}

const SELECT = `
  select e.id, e.venue_id, v.name venue_name, e.day::text, e.category, e.amount, e.note, o.name created_by_name, e.created_at
    from owner_expenses e left join venues v on v.id = e.venue_id left join owners o on o.id = e.created_by`;

/** Expenses in scope: one turf's (plus the ones for every turf), or all of them. */
const SCOPE = '(e.owner_id = $1 and ($4::text is null or e.venue_id is null or e.venue_id = $4))';

export async function listExpenses(ownerId: string, f: z.infer<typeof rangeQuery>) {
  const to = f.to ?? f.from;
  span(f.from, to);
  if (f.venueId) await venueScope(ownerId, f.venueId);
  const rows = await q<Row>(`${SELECT} where ${SCOPE} and e.day between $2::date and $3::date order by e.day desc, e.created_at desc limit 500`, [
    ownerId,
    f.from,
    to,
    f.venueId ?? null,
  ]);
  return { items: rows.map(out), total: taka(rows.reduce((n, r) => n + Number(r.amount), 0)) };
}

export async function addExpense(ownerId: string, actorId: string, body: z.infer<typeof expenseInput>) {
  if (body.venueId) await venueScope(ownerId, body.venueId);
  const r = await one<{ id: string }>(
    `insert into owner_expenses (owner_id, venue_id, day, category, amount, note, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [ownerId, body.venueId ?? null, body.day, body.category, poisha(body.amount), body.note || null, actorId],
  );
  return out((await one<Row>(`${SELECT} where e.id = $1`, [r!.id]))!);
}

export async function deleteExpense(ownerId: string, id: string) {
  const r = await one<{ id: string }>('delete from owner_expenses where id = $1 and owner_id = $2 returning id', [id, ownerId]);
  if (!r) throw new ApiError('not_found', 'Expense not found.');
  return { ok: true };
}

const PAID = "('confirmed','checked_in','completed')";

/**
 * One day (or a range) on one card.
 *  - App bookings: the price, the TurfSides fee and what the owner gets (the fee is always on the
 *    full price; part-paid bookings still owe the rest at the turf, shown as `dueAtTurf`).
 *  - Walk-ins: the price, what was taken at the counter, and what's still owed.
 *  - Income = what the owner gets from app bookings + walk-in money taken; net = income − expenses.
 */
export async function dailySummary(ownerId: string, f: z.infer<typeof rangeQuery>) {
  const to = f.to ?? f.from;
  span(f.from, to);
  const venues = await venueScope(ownerId, f.venueId);
  const args = [venues, f.from, to];

  const [app, walkin, counts, perDay, spent, byCat] = await Promise.all([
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
    q<{ day: string; amount: string }>(
      `select e.day::text as day, sum(e.amount) amount from owner_expenses e
        where ${SCOPE} and e.day between $2::date and $3::date group by 1`,
      [ownerId, f.from, to, f.venueId ?? null],
    ),
    q<{ category: string; amount: string }>(
      `select e.category, sum(e.amount) amount from owner_expenses e
        where ${SCOPE} and e.day between $2::date and $3::date group by 1 order by 2 desc`,
      [ownerId, f.from, to, f.venueId ?? null],
    ),
  ]);

  const spentOn = new Map(spent.map((r) => [r.day, Number(r.amount)]));
  const expenses = spent.reduce((n, r) => n + Number(r.amount), 0);
  const income = Number(app!.net) + Number(walkin!.taken);
  return {
    from: f.from,
    to,
    bookings: { app: counts!.app, walkin: counts!.walkin, hours: counts!.minutes / 60, checkedIn: counts!.checked_in, cancelled: counts!.cancelled },
    app: { price: taka(app!.gross), fee: taka(app!.fee), youGet: taka(app!.net), dueAtTurf: taka(app!.due) },
    walkin: { price: taka(walkin!.total), taken: taka(walkin!.taken), due: taka(Number(walkin!.total) - Number(walkin!.taken)) },
    income: taka(income),
    expenses: taka(expenses),
    net: taka(income - expenses),
    byCategory: byCat.map((r) => ({ category: r.category, amount: taka(r.amount) })),
    days: perDay.map((d) => {
      const inc = Number(d.app_net) + Number(d.walkin_taken);
      const exp = spentOn.get(d.day) ?? 0;
      return { day: d.day, income: taka(inc), expenses: taka(exp), net: taka(inc - exp) };
    }),
  };
}
