import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';
import { venueScope } from './owner-dash';

/**
 * Customers on the TurfSides Partner app: everyone who has booked the owner's turfs (app players
 * and walk-ins), worked out from bookings. One booking = one ticket (all slots paid together).
 * A customer is keyed by the last 10 digits of their phone, so the same person booking in the app
 * and at the counter is one customer.
 */

const KEY = `coalesce(
  nullif(right(regexp_replace(coalesce(case when b.source = 'walkin' then b.guest_phone end, u.phone, b.guest_phone, ''), '[^0-9]', '', 'g'), 10), ''),
  lower(b.guest_email), b.user_id::text, b.id::text)`;

/** One row per ticket, with who booked it. */
const TICKETS = `
  select ${KEY} ckey, coalesce(b.order_id::text, b.id::text) ticket,
         min(case when b.source = 'walkin' then coalesce(b.guest_name, u.name) else coalesce(u.name, b.guest_name) end) cname,
         min(case when b.source = 'walkin' then b.guest_phone else coalesce('+880' || u.phone, b.guest_phone) end) cphone,
         min(b.guest_email) cemail, bool_or(b.user_id is not null) app,
         min(b.day) as day, min(b.start_min) as start_min, max(b.created_at) created_at,
         bool_and(b.status = 'cancelled') cancelled, sum(case when b.status = 'cancelled' then 0 else b.total end) total
    from bookings b left join users u on u.id = b.user_id
   where b.venue_id = any($1::text[]) and b.status in ('confirmed','checked_in','completed','cancelled')
   group by 1, 2`;

const SUMMARY = `
  select t.ckey,
         (array_agg(t.cname order by t.created_at desc))[1] name,
         (array_agg(t.cphone order by t.created_at desc) filter (where t.cphone is not null))[1] phone,
         (array_agg(t.cemail order by t.created_at desc) filter (where t.cemail is not null))[1] email,
         bool_or(t.app) app,
         count(*) filter (where not t.cancelled)::int bookings,
         count(*) filter (where t.cancelled)::int cancelled,
         coalesce(sum(t.total), 0)::bigint spent,
         max(t.day) filter (where not t.cancelled)::text last_day,
         min(t.day) filter (where not t.cancelled)::text first_day,
         mode() within group (order by t.start_min) usual_start,
         n.note, n.tag
    from (${TICKETS}) t
    left join owner_customer_notes n on n.owner_id = $2 and n.customer_key = t.ckey
   group by t.ckey, n.note, n.tag`;

type Row = {
  ckey: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  app: boolean;
  bookings: number;
  cancelled: number;
  spent: string;
  last_day: string | null;
  first_day: string | null;
  usual_start: number | null;
  note: string | null;
  tag: 'regular' | 'vip' | 'blocked' | null;
};

const out = (r: Row) => ({
  key: r.ckey,
  name: r.name ?? 'Customer',
  phone: r.phone,
  email: r.email,
  /** Has a TurfSides account (books in the app). */
  app: r.app,
  bookings: r.bookings,
  cancelled: r.cancelled,
  /** Taka paid for bookings that weren't cancelled. */
  spent: Math.round(Number(r.spent)) / 100,
  firstDay: r.first_day,
  lastDay: r.last_day,
  /** The start time (minutes) they book most. */
  usualStart: r.usual_start,
  note: r.note ?? '',
  tag: r.tag,
});

export const customerQuery = z.object({
  venueId: z.string().regex(/^v_[A-Za-z0-9_]{1,40}$/).optional(),
  q: z.string().trim().max(60).optional(),
  sort: z.enum(['recent', 'bookings', 'spent', 'name']).default('recent'),
  tag: z.enum(['all', 'regular', 'vip', 'blocked']).default('all'),
  cursor: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export async function listCustomers(ownerId: string, f: z.infer<typeof customerQuery>) {
  const venues = await venueScope(ownerId, f.venueId);
  if (!venues.length) return { items: [], total: 0, nextCursor: null };
  const args: unknown[] = [venues, ownerId];
  const where: string[] = ['true'];
  if (f.q) {
    args.push(`%${f.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    const like = `$${args.length}`;
    where.push(`(c.name ilike ${like} or c.phone ilike ${like} or c.email ilike ${like} or c.ckey ilike ${like})`);
  }
  if (f.tag !== 'all') {
    args.push(f.tag);
    where.push(`c.tag = $${args.length}`);
  }
  const order =
    f.sort === 'bookings'
      ? 'c.bookings desc, c.last_day desc nulls last'
      : f.sort === 'spent'
        ? 'c.spent desc, c.last_day desc nulls last'
        : f.sort === 'name'
          ? 'lower(c.name)'
          : 'c.last_day desc nulls last';
  args.push(f.cursor, f.limit + 1);
  const rows = await q<Row & { total: number }>(
    `select c.*, count(*) over ()::int total from (${SUMMARY}) c where ${where.join(' and ')}
      order by ${order}, c.ckey offset $${args.length - 1} limit $${args.length}`,
    args,
  );
  return {
    items: rows.slice(0, f.limit).map(out),
    total: rows[0]?.total ?? 0,
    nextCursor: rows.length > f.limit ? f.cursor + f.limit : null,
  };
}

export async function getCustomer(ownerId: string, key: string) {
  const k = String(key ?? '').trim().toLowerCase().slice(0, 254);
  const venues = await venueScope(ownerId);
  const r = k && venues.length ? await one<Row>(`select c.* from (${SUMMARY}) c where c.ckey = $3`, [venues, ownerId, k]) : null;
  if (!r) throw new ApiError('not_found', 'Customer not found.');
  return out(r);
}

export const customerNoteInput = z.object({
  note: z.string().trim().max(500).default(''),
  tag: z.enum(['regular', 'vip', 'blocked']).nullable().default(null),
});

export async function setCustomerNote(ownerId: string, key: string, input: z.infer<typeof customerNoteInput>) {
  const c = await getCustomer(ownerId, key); // only customers who booked this owner's turfs
  await q(
    `insert into owner_customer_notes (owner_id, customer_key, note, tag) values ($1, $2, $3, $4)
     on conflict (owner_id, customer_key) do update set note = excluded.note, tag = excluded.tag, updated_at = now()`,
    [ownerId, c.key, input.note, input.tag],
  );
  return { ...c, note: input.note, tag: input.tag };
}
