/**
 * Partner terms (migration 074): a free start for new partners, and walk-in limits and charges.
 *  - Free start: no commission and no walk-in charge until `freeDays` after their first turf went
 *    live, or `freeOrders` paid app orders, whichever comes first.
 *  - Walk-ins: at most `walkinLimit` walk-in orders a day, week (from Saturday) or month, and
 *    `walkinFee` for each one, taken off the next payout.
 * Defaults are platform-wide; a partner's own value (not null) beats the default, and a turf's own
 * value (migration 076) beats its partner's. Presets: the terms new partners get at sign-up and new
 * turfs get when they're added (written as their own values, so they show and can be changed).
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

async function walkinsUsed(scope: { ownerId: string } | { venueId: string }, period: Period, c?: PoolClient) {
  const where = 'venueId' in scope ? 'o.venue_id = $1' : 'v.owner_id = $1 and v.walkin_limit is null'; // a turf with its own limit counts apart
  const sql = `select count(*)::int n from orders o join venues v on v.id = o.venue_id
                where ${where} and o.source = 'walkin' and o.status <> 'cancelled' and o.created_at >= ${PERIOD_START[period]}
                  and exists (select 1 from bookings b where b.order_id = o.id and b.status <> 'cancelled')`; // a cancelled walk-in frees its place
  const arg = 'venueId' in scope ? scope.venueId : scope.ownerId;
  return c ? (await c.query<{ n: number }>(sql, [arg])).rows[0]!.n : (await one<{ n: number }>(sql, [arg]))!.n;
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
      walkinsUsed: await walkinsUsed({ ownerId }, t.walkinPeriod),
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
      body: 'TurfSides updated your terms. Here’s what applies from now on.',
      subject: 'Your TurfSides terms changed',
      rows: describe(after.applies),
    });
  return after;
}

/**
 * Inside a walk-in's transaction, before its order is made: refuse it over the limit. A turf with
 * its own limit counts its own walk-ins; otherwise the partner's limit covers their other turfs.
 * The lock makes two walk-ins at the same moment count one after the other.
 */
export async function checkWalkinLimit(c: PoolClient, ownerId: string, venueId: string) {
  const t = (
    await c.query<{ walkin_limit: number | null; walkin_period: Period; own_walkin: boolean }>('select walkin_limit, walkin_period, own_walkin from venue_terms($1)', [venueId])
  ).rows[0];
  if (!t || t.walkin_limit == null) return;
  await c.query('select pg_advisory_xact_lock(hashtext($1))', [t.own_walkin ? `walkins:v:${venueId}` : `walkins:${ownerId}`]);
  const used = await walkinsUsed(t.own_walkin ? { venueId } : { ownerId }, t.walkin_period, c);
  if (used >= t.walkin_limit)
    throw new ApiError(
      'conflict',
      t.walkin_limit === 0
        ? `Walk-in bookings are turned off for ${t.own_walkin ? 'this turf' : 'your account'}. Contact TurfSides to turn them on.`
        : `You’ve used all ${t.walkin_limit} walk-in bookings ${PERIOD_WORD[t.walkin_period]}${t.own_walkin ? ' at this turf' : ''}. Contact TurfSides for a higher limit.`,
    );
}

/** For the partner's own app: their terms and where they stand. */
export async function forOwner(ownerId: string) {
  const p = await getPartner(ownerId);
  return { ...p.applies, ...p.status, summary: describe(p.applies) };
}

/* ── Per turf (migration 076): a turf's own terms beat its partner's. ── */

type OwnRow = { free_days: number | null; free_orders: number | null; walkin_limit: number | null; walkin_period: Period | null; walkin_fee: string | null };
const ownOf = (o: OwnRow): Raw => ({
  freeDays: o.free_days,
  freeOrders: o.free_orders,
  walkinLimit: o.walkin_limit,
  walkinPeriod: o.walkin_period,
  walkinFee: o.walkin_fee == null ? null : Number(o.walkin_fee) / 100,
});
const hasOwn = (r: Raw) => Object.values(r).some((v) => v != null);

/** A turf's terms: its own values, what its partner has, what applies, and where it stands. */
export async function getTurf(venueId: string) {
  const v = await one<OwnRow & { owner_id: string | null; name: string }>(
    'select owner_id, name, free_days, free_orders, walkin_limit, walkin_period, walkin_fee from venues where id = $1',
    [venueId],
  );
  if (!v) throw new ApiError('not_found', 'Turf not found.');
  const own = ownOf(v);
  const partner = v.owner_id ? (await getPartner(v.owner_id)).applies : { ...(await getDefaults()) };
  const t = await one<{ free_days: number | null; free_orders: number | null; walkin_limit: number | null; walkin_period: Period; walkin_fee: string; live_since: Date | null; own_free: boolean; own_walkin: boolean; free: boolean }>(
    'select t.*, venue_free($1, now()) free from venue_terms($1) t',
    [venueId],
  );
  const applies = {
    freeDays: t!.free_days,
    freeOrders: t!.free_orders,
    walkinLimit: t!.walkin_limit,
    walkinPeriod: t!.walkin_period,
    walkinFee: Number(t!.walkin_fee) / 100,
  };
  const orders = await one<{ n: number }>(
    `select count(distinct coalesce(b.order_id::text, b.id::text))::int n from owner_earnings e join bookings b on b.id = e.booking_id
      where e.venue_id = $1 and e.kind = 'sale' and not e.walkin`,
    [venueId],
  );
  return {
    own,
    partner,
    applies,
    status: {
      liveSince: t!.live_since,
      free: t!.free,
      ownFree: t!.own_free,
      ownWalkin: t!.own_walkin,
      freeEnds: applies.freeDays != null && t!.live_since ? new Date(t!.live_since.getTime() + applies.freeDays * 86400_000) : null,
      paidOrders: orders!.n,
      walkinsUsed: v.owner_id ? await walkinsUsed(t!.own_walkin ? { venueId } : { ownerId: v.owner_id }, applies.walkinPeriod) : 0,
    },
  };
}

export async function setTurf(by: AdminAuth, venueId: string, p: z.infer<typeof partnerInput>) {
  const before = await getTurf(venueId);
  const set: string[] = [];
  const vals: unknown[] = [venueId];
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
  await q(`update venues set ${set.join(', ')} where id = $1`, vals);
  const after = await getTurf(venueId);
  await audit(actorId(by), 'admin.turf_terms', 'venue', venueId, p);
  const v = await one<{ owner_id: string | null; name: string }>('select owner_id, name from venues where id = $1', [venueId]);
  if (v?.owner_id && JSON.stringify(before.applies) !== JSON.stringify(after.applies))
    await tellOwner(v.owner_id, {
      venueId,
      title: `Your terms at ${v.name} changed`,
      body: `TurfSides updated your terms at ${v.name}. Here’s what applies there from now on.`,
      subject: `Your TurfSides terms at ${v.name} changed`,
      rows: describe(after.applies),
    });
  return after;
}

/* ── Presets: the terms each new partner / new turf gets (migration 076). ── */

const presetIn = terms.partial().nullable();
export const presetsInput = z.object({ partner: presetIn, turf: presetIn });
type Preset = Raw | null;
const presetOut = (v: Record<string, unknown> | null | undefined): Preset => {
  if (!v || typeof v !== 'object') return null;
  const r: Raw = {
    freeDays: (v.freeDays as number | null) ?? null,
    freeOrders: (v.freeOrders as number | null) ?? null,
    walkinLimit: (v.walkinLimit as number | null) ?? null,
    walkinPeriod: (v.walkinPeriod as Period | null) ?? null,
    walkinFee: v.walkinFee == null ? null : Number(v.walkinFee) / 100,
  };
  return hasOwn(r) ? r : null;
};
const presetRow = (p: z.infer<typeof presetIn> | undefined) => {
  if (!p) return null;
  const r = {
    freeDays: p.freeDays ?? null,
    freeOrders: p.freeOrders ?? null,
    walkinLimit: p.walkinLimit ?? null,
    walkinPeriod: p.walkinPeriod ?? null,
    walkinFee: p.walkinFee == null ? null : Math.round(p.walkinFee * 100),
  };
  return Object.values(r).some((v) => v != null) ? r : null;
};

export async function getPresets(): Promise<{ partner: Preset; turf: Preset }> {
  const r = await one<{ v: { partner?: Record<string, unknown> | null; turf?: Record<string, unknown> | null } }>("select value v from platform_settings where key = 'partner_terms_new'");
  return { partner: presetOut(r?.v.partner), turf: presetOut(r?.v.turf) };
}

export async function setPresets(by: AdminAuth, v: z.infer<typeof presetsInput>) {
  const value = { partner: presetRow(v.partner), turf: presetRow(v.turf) };
  await q(
    `insert into platform_settings (key, value, updated_at, updated_by) values ('partner_terms_new', $1, now(), $2)
     on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [JSON.stringify(value), actorId(by)],
  );
  await audit(actorId(by), 'admin.partner_terms_presets', 'platform', 'partner_terms_new', value);
  return overview();
}

/** The Partner terms page: everyone's defaults, the presets, and every partner and turf with their own terms. */
export async function overview() {
  const own = 'free_days is not null or free_orders is not null or walkin_limit is not null or walkin_period is not null or walkin_fee is not null';
  const partners = await q<OwnRow & { id: string; name: string }>(
    `select id, name, free_days, free_orders, walkin_limit, walkin_period, walkin_fee from owners where deleted_at is null and (${own}) order by name limit 500`,
  );
  const turfs = await q<OwnRow & { id: string; name: string; area: string; owner_id: string | null; owner: string | null }>(
    `select v.id, v.name, v.area, o.id owner_id, o.name owner, v.free_days, v.free_orders, v.walkin_limit, v.walkin_period, v.walkin_fee
       from venues v left join owners o on o.id = v.owner_id
      where v.deleted_at is null and (${own.replace(/(\w+) is/g, 'v.$1 is')}) order by v.name limit 500`,
  );
  return {
    defaults: await getDefaults(),
    presets: await getPresets(),
    partners: partners.map((p) => ({ id: p.id, name: p.name, own: ownOf(p) })),
    turfs: turfs.map((t) => ({ id: t.id, name: t.name, area: t.area, owner: t.owner_id ? { id: t.owner_id, name: t.owner! } : null, own: ownOf(t) })),
  };
}
