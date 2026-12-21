/**
 * Partner terms (migration 074): a free start for new partners, and walk-in limits and charges.
 *  - Free start: no commission and no walk-in charge until `freeDays` after their first turf went
 *    live, or `freeOrders` paid app orders, whichever comes first.
 *  - Walk-ins: at most `walkinLimit` walk-in orders a day, week (from Saturday) or month, and
 *    `walkinFee` for each one, taken off the next payout.
 * Defaults are platform-wide; a partner's own value (not null) beats the default.
 */
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';

import { audit, type AdminAuth } from './admin-auth';
import { taka, tellOwner } from './admin-notify';

const actorId = (by: AdminAuth) => (by.sessionId ? by.adminId : null);
type Period = 'day' | 'week' | 'month';
const PERIOD_WORD: Record<Period, string> = { day: 'today', week: 'this week', month: 'this month' };
const PER: Record<Period, string> = { day: 'a day', week: 'a week', month: 'a month' };

const terms = z.object({
  freeDays: z.number().int().min(0).max(3650).nullable(),
  freeOrders: z.number().int().min(0).max(100_000).nullable(),
  walkinLimit: z.number().int().min(0).max(100_000).nullable(),
  walkinPeriod: z.enum(['day', 'week', 'month']).nullable(),
  /** Taka per walk-in order. */
  walkinFee: z.number().min(0).max(100_000).nullable(),
});
export const defaultsInput = terms.extend({ walkinPeriod: z.enum(['day', 'week', 'month']), walkinFee: z.number().min(0).max(100_000) });
/** A partner's own values; null = use the default. */
export const partnerInput = terms.partial();

type Raw = { freeDays: number | null; freeOrders: number | null; walkinLimit: number | null; walkinPeriod: Period | null; walkinFee: number | null };

export async function getDefaults() {
  const r = await one<{ value: Record<string, unknown> }>("select value from platform_settings where key = 'partner_terms'");
  const v = r?.value ?? {};
  return {
    freeDays: (v.freeDays as number | null) ?? null,
    freeOrders: (v.freeOrders as number | null) ?? null,
    walkinLimit: (v.walkinLimit as number | null) ?? null,
    walkinPeriod: ((v.walkinPeriod as Period | null) ?? 'month') as Period,
    walkinFee: Number(v.walkinFee ?? 0) / 100,
  };
}

export async function setDefaults(by: AdminAuth, d: z.infer<typeof defaultsInput>) {
  const value = { ...d, walkinFee: Math.round(d.walkinFee * 100) };
  await q(
    `insert into platform_settings (key, value, updated_at, updated_by) values ('partner_terms', $1, now(), $2)
     on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [JSON.stringify(value), actorId(by)],
  );
  await audit(actorId(by), 'admin.partner_terms', 'platform', 'partner_terms', value);
  return getDefaults();
}

/** Start of the current day / week (Saturday) / month, Dhaka time, as an instant. */
const PERIOD_START: Record<Period, string> = {
  day: `(date_trunc('day', now() at time zone 'Asia/Dhaka')) at time zone 'Asia/Dhaka'`,
  week: `((now() at time zone 'Asia/Dhaka')::date - ((extract(dow from now() at time zone 'Asia/Dhaka')::int + 1) % 7))::timestamp at time zone 'Asia/Dhaka'`,
  month: `(date_trunc('month', now() at time zone 'Asia/Dhaka')) at time zone 'Asia/Dhaka'`,
};

async function walkinsUsed(ownerId: string, period: Period, c?: PoolClient) {
  const sql = `select count(*)::int n from orders o join venues v on v.id = o.venue_id
                where v.owner_id = $1 and o.source = 'walkin' and o.status <> 'cancelled' and o.created_at >= ${PERIOD_START[period]}
                  and exists (select 1 from bookings b where b.order_id = o.id and b.status <> 'cancelled')`; // a cancelled walk-in frees its place
  return c ? (await c.query<{ n: number }>(sql, [ownerId])).rows[0]!.n : (await one<{ n: number }>(sql, [ownerId]))!.n;
}

/** A partner's terms: their own values, the defaults, what applies, and where they stand. */
export async function getPartner(ownerId: string) {
  const o = await one<{ free_days: number | null; free_orders: number | null; walkin_limit: number | null; walkin_period: Period | null; walkin_fee: string | null; live_since: Date | null }>(
    'select free_days, free_orders, walkin_limit, walkin_period, walkin_fee, live_since from owners where id = $1',
    [ownerId],
  );
  if (!o) throw new ApiError('not_found', 'Partner not found.');
  const own: Raw = {
    freeDays: o.free_days,
    freeOrders: o.free_orders,
    walkinLimit: o.walkin_limit,
    walkinPeriod: o.walkin_period,
    walkinFee: o.walkin_fee == null ? null : Number(o.walkin_fee) / 100,
  };
  const d = await getDefaults();
  const t = {
    freeDays: own.freeDays ?? d.freeDays,
    freeOrders: own.freeOrders ?? d.freeOrders,
    walkinLimit: own.walkinLimit ?? d.walkinLimit,
    walkinPeriod: own.walkinPeriod ?? d.walkinPeriod,
    walkinFee: own.walkinFee ?? d.walkinFee,
  };
  const s = await one<{ free: boolean; orders: number }>(
    `select partner_free($1, now()) free,
            (select count(distinct coalesce(b.order_id::text, b.id::text))::int from owner_earnings e join bookings b on b.id = e.booking_id
              where e.owner_id = $1 and e.kind = 'sale' and not e.walkin) orders`,
    [ownerId],
  );
  const freeEnds = t.freeDays != null && o.live_since ? new Date(o.live_since.getTime() + t.freeDays * 86400_000) : null;
  return {
    own,
    defaults: d,
    applies: t,
    status: {
      liveSince: o.live_since,
      free: s!.free,
      /** The day the free start ends by date (it may end sooner on orders). */
      freeEnds,
      paidOrders: s!.orders,
      walkinsUsed: await walkinsUsed(ownerId, t.walkinPeriod),
    },
  };
}

const describe = (t: Awaited<ReturnType<typeof getPartner>>['applies']) => {
  const rows: [string, string][] = [];
  const free = [t.freeDays ? `${t.freeDays} days` : null, t.freeOrders ? `${t.freeOrders} orders` : null].filter(Boolean);
  rows.push(['Free start', free.length && t.freeDays !== 0 && t.freeOrders !== 0 ? `No commission for ${free.join(' or ')}, whichever comes first` : 'None']);
  rows.push(['Walk-in limit', t.walkinLimit == null ? 'No limit' : `${t.walkinLimit} walk-in orders ${PER[t.walkinPeriod]}`]);
  rows.push(['Walk-in charge', t.walkinFee ? `${taka(Math.round(t.walkinFee * 100))} per walk-in order, taken from your payout` : 'Free']);
  return rows;
};

export async function setPartner(by: AdminAuth, ownerId: string, p: z.infer<typeof partnerInput>) {
  const before = await getPartner(ownerId);
  const set: string[] = [];
  const vals: unknown[] = [ownerId];
  const col = (c: string, v: unknown) => {
    vals.push(v);
    set.push(`${c} = $${vals.length}`);
  };
  if (p.freeDays !== undefined) col('free_days', p.freeDays);
  if (p.freeOrders !== undefined) col('free_orders', p.freeOrders);
  if (p.walkinLimit !== undefined) col('walkin_limit', p.walkinLimit);
  if (p.walkinPeriod !== undefined) col('walkin_period', p.walkinPeriod);
  if (p.walkinFee !== undefined) col('walkin_fee', p.walkinFee == null ? null : Math.round(p.walkinFee * 100));
  if (!set.length) return before;
  await q(`update owners set ${set.join(', ')} where id = $1`, vals);
  const after = await getPartner(ownerId);
  await audit(actorId(by), 'admin.partner_terms', 'owner', ownerId, p);
  if (JSON.stringify(before.applies) !== JSON.stringify(after.applies))
    await tellOwner(ownerId, {
      title: 'Your TurfSides terms changed',
      body: describe(after.applies)
        .map(([l, v]) => `${l}: ${v}.`)
        .join(' '),
      subject: 'Your TurfSides terms changed',
      rows: describe(after.applies),
    });
  return after;
}

/**
 * Inside a walk-in's transaction, before its order is made: refuse it over the partner's limit.
 * The lock makes two walk-ins at the same moment count one after the other.
 */
export async function checkWalkinLimit(c: PoolClient, ownerId: string) {
  await c.query('select pg_advisory_xact_lock(hashtext($1))', [`walkins:${ownerId}`]);
  const t = (await c.query<{ walkin_limit: number | null; walkin_period: Period }>('select walkin_limit, walkin_period from partner_terms($1)', [ownerId])).rows[0];
  if (!t || t.walkin_limit == null) return;
  const used = await walkinsUsed(ownerId, t.walkin_period, c);
  if (used >= t.walkin_limit)
    throw new ApiError(
      'conflict',
      t.walkin_limit === 0
        ? 'Walk-in bookings are turned off for your account. Contact TurfSides to turn them on.'
        : `You’ve used all ${t.walkin_limit} walk-in bookings ${PERIOD_WORD[t.walkin_period]}. Contact TurfSides for a higher limit.`,
    );
}

/** For the partner's own app: their terms and where they stand. */
export async function forOwner(ownerId: string) {
  const p = await getPartner(ownerId);
  return { ...p.applies, ...p.status, summary: describe(p.applies) };
}
