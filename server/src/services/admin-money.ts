/**
 * Admin money: commission rules (default, per partner, per turf; a percent or a fixed amount per
 * booking), registration fees recorded by hand, and the overview's money and platform totals.
 * Money is integer poisha. Commission itself is charged by the database when a booking is
 * confirmed (migration 068, owner_earnings_track); a rule change applies from now on.
 */
import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';

import { audit, type AdminAuth } from './admin-auth';
import { taka, tellOwner } from './admin-notify';

const actorId = (by: AdminAuth) => (by.sessionId ? by.adminId : null);
const num = (v: unknown) => Number(v ?? 0);
const TODAY = "(now() at time zone 'Asia/Dhaka')::date";

// ── Commission rules ────────────────────────────────────────────────────────

type RuleRow = { id: string; kind: 'percent' | 'amount' | 'inherit'; rate_bp: number; amount: string | null; effective_from: Date; note: string | null };
export type Rule = { kind: 'percent'; percent: number } | { kind: 'amount'; amount: number };
const rule = (r: Pick<RuleRow, 'kind' | 'rate_bp' | 'amount'>): Rule =>
  r.kind === 'amount' ? { kind: 'amount', amount: num(r.amount) } : { kind: 'percent', percent: r.rate_bp / 100 };

/** The latest rule of each scope that is in force now (a turf's or partner's own, unless ended). */
export async function getRules() {
  const def = await one<RuleRow>(
    'select id, kind, rate_bp, amount, effective_from, note from commission_rates where owner_id is null and venue_id is null and effective_from <= now() order by effective_from desc, id desc limit 1',
  );
  const partners = await q<RuleRow & { owner_id: string; name: string }>(
    `select * from (
       select distinct on (c.owner_id) c.id, c.kind, c.rate_bp, c.amount, c.effective_from, c.note, c.owner_id, o.name
         from commission_rates c join owners o on o.id = c.owner_id
        where c.venue_id is null and c.effective_from <= now()
        order by c.owner_id, c.effective_from desc, c.id desc) x
      where x.kind <> 'inherit' order by x.name`,
  );
  const turfs = await q<RuleRow & { venue_id: string; name: string; area: string; owner_id: string; owner: string }>(
    `select * from (
       select distinct on (c.venue_id) c.id, c.kind, c.rate_bp, c.amount, c.effective_from, c.note, c.venue_id, v.name, v.area, o.id owner_id, o.name owner
         from commission_rates c join venues v on v.id = c.venue_id join owners o on o.id = v.owner_id
        where c.effective_from <= now()
        order by c.venue_id, c.effective_from desc, c.id desc) x
      where x.kind <> 'inherit' order by x.name`,
  );
  const history = await q<RuleRow & { owner: string | null; venue: string | null; created_by: string | null }>(
    `select c.id, c.kind, c.rate_bp, c.amount, c.effective_from, c.note, c.created_by, o.name owner, v.name venue
       from commission_rates c left join owners o on o.id = c.owner_id left join venues v on v.id = c.venue_id
      where c.effective_from <= now() -- a preset's scheduled end shows as the rule's "until" instead
      order by c.effective_from desc, c.id desc limit 50`,
  );
  // A rule that is due to end (a preset's first N days): the next scheduled change.
  const future = await q<{ owner_id: string | null; venue_id: string | null; at: Date }>(
    `select distinct on (owner_id, venue_id) owner_id, venue_id, effective_from at from commission_rates
      where effective_from > now() and (owner_id is not null or venue_id is not null)
      order by owner_id, venue_id, effective_from`,
  );
  const ends = new Map(future.map((f) => [f.venue_id ? `v:${f.venue_id}` : `o:${f.owner_id}`, f.at]));
  return {
    unit: 'poisha' as const,
    default: def ? rule(def) : ({ kind: 'percent', percent: 0 } as Rule),
    defaultSince: def?.effective_from ?? null,
    partners: partners.map((p) => ({ id: p.owner_id, name: p.name, rule: rule(p), since: p.effective_from, until: ends.get(`o:${p.owner_id}`) ?? null, note: p.note })),
    turfs: turfs.map((t) => ({ id: t.venue_id, name: t.name, area: t.area, owner: { id: t.owner_id, name: t.owner }, rule: rule(t), since: t.effective_from, until: ends.get(`v:${t.venue_id}`) ?? null, note: t.note })),
    presets: await getPresets(),
    history: history.map((h) => ({
      at: h.effective_from,
      scope: h.venue ? ('turf' as const) : h.owner ? ('partner' as const) : ('default' as const),
      name: h.venue ?? h.owner ?? null,
      rule: h.kind === 'inherit' ? null : rule(h),
      note: h.note,
      by: h.created_by,
    })),
  };
}

export const ruleInput = z
  .object({
    scope: z.enum(['default', 'partner', 'turf']),
    /** Partner (owner) id or turf id. */
    id: z.string().max(60).optional(),
    /** 'inherit' removes a partner's or turf's own rule. */
    kind: z.enum(['percent', 'amount', 'inherit']),
    /** 0–50. Two decimals at most (2.15). */
    percent: z.number().min(0).max(50).optional(),
    /** Poisha per booking. */
    amount: z.number().int().min(0).max(10_000_000).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.scope !== 'default' && !v.id) ctx.addIssue({ code: 'custom', path: ['id'], message: 'Choose a partner or turf.' });
    if (v.scope === 'default' && v.kind === 'inherit') ctx.addIssue({ code: 'custom', path: ['kind'], message: 'The default needs a percent or an amount.' });
    if (v.kind === 'percent' && v.percent === undefined) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Type a percent.' });
    if (v.kind === 'amount' && v.amount === undefined) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Type an amount.' });
  });

export async function setRule(by: AdminAuth, r: z.infer<typeof ruleInput>) {
  let owner: string | null = null;
  let venue: string | null = null;
  if (r.scope === 'partner') {
    if (!/^[0-9a-f-]{36}$/i.test(r.id!) || !(await one('select 1 from owners where id = $1 and deleted_at is null', [r.id]))) throw new ApiError('not_found', 'Partner not found.');
    owner = r.id!;
  } else if (r.scope === 'turf') {
    if (!(await one('select 1 from venues where id = $1', [r.id]))) throw new ApiError('not_found', 'Turf not found.');
    venue = r.id!;
  }
  const bp = r.kind === 'percent' ? Math.round(r.percent! * 100) : 0;
  await q(
    'insert into commission_rates (owner_id, venue_id, kind, rate_bp, amount, effective_from, note, created_by) values ($1, $2, $3, $4, $5, now(), $6, $7)',
    [owner, venue, r.kind, bp, r.kind === 'amount' ? r.amount : null, r.note || null, by.sessionId ? `admin:${by.email}` : 'admin'],
  );
  await audit(actorId(by), 'commission.rule', r.scope === 'turf' ? 'venue' : r.scope === 'partner' ? 'owner' : 'platform', venue ?? owner ?? 'default', {
    kind: r.kind,
    percent: r.kind === 'percent' ? r.percent : undefined,
    amount: r.kind === 'amount' ? r.amount : undefined,
    note: r.note,
  });
  // Tell the partner when their own rate (or one turf's) changes. The default rate is announced separately.
  const what = r.kind === 'percent' ? `${r.percent}% of each booking` : r.kind === 'amount' ? `${taka(r.amount!)} per booking` : 'the TurfSides standard rate';
  const t = venue ? await one<{ owner_id: string; name: string }>('select owner_id, name from venues where id = $1', [venue]) : null;
  const to = owner ?? t?.owner_id;
  if (to)
    await tellOwner(to, {
      venueId: venue,
      title: 'Your TurfSides commission changed',
      body: `From now on, TurfSides keeps ${what}${t ? ` for ${t.name}` : ''}. Bookings already made keep their old rate.`,
      rows: [
        ['Applies to', t ? t.name : 'All your turfs'],
        ['New commission', what],
        ...(r.note ? ([['Note', r.note]] as [string, string][]) : []),
      ],
    });
  return getRules();
}

// ── Registration fees ───────────────────────────────────────────────────────

export const feesQuery = z.object({
  q: z.string().trim().max(80).optional(),
  ownerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(30),
});

type FeeRow = {
  id: string;
  owner_id: string | null;
  owner: string | null;
  payer: string;
  amount: string;
  paid_on: string;
  method: string;
  reference: string | null;
  note: string | null;
  created_at: Date;
  by_name: string | null;
  voided_at: Date | null;
  void_reason: string | null;
  total: string;
};
const feeItem = (f: FeeRow) => ({
  id: f.id,
  partner: f.owner_id ? { id: f.owner_id, name: f.owner ?? 'Partner' } : null,
  payer: f.payer,
  amount: num(f.amount),
  paidOn: f.paid_on,
  method: f.method,
  reference: f.reference,
  note: f.note,
  createdAt: f.created_at,
  by: f.by_name,
  voided: f.voided_at ? { at: f.voided_at, reason: f.void_reason ?? '' } : null,
});
const FEE_LIST = `
  select f.id, f.owner_id, o.name owner, f.payer, f.amount, f.paid_on::text, f.method, f.reference, f.note, f.created_at, a.name by_name,
         f.voided_at, f.void_reason, count(*) over () total
    from registration_fees f left join owners o on o.id = f.owner_id left join admins a on a.id = f.created_by`;

export async function listFees(f: z.infer<typeof feesQuery>) {
  const like = f.q ? `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  const rows = await q<FeeRow>(
    `${FEE_LIST} where ($1::text is null or f.payer ilike $1 or o.name ilike $1 or f.reference ilike $1) and ($2::uuid is null or f.owner_id = $2)
      order by f.paid_on desc, f.created_at desc limit $3 offset $4`,
    [like, f.ownerId ?? null, f.size, (f.page - 1) * f.size],
  );
  const sum = await one<{ today: string; month: string; all: string; n: string }>(
    `select coalesce(sum(amount) filter (where paid_on = ${TODAY}), 0) as today,
            coalesce(sum(amount) filter (where date_trunc('month', paid_on) = date_trunc('month', ${TODAY})), 0) as month,
            coalesce(sum(amount), 0) as "all", count(*) as n
       from registration_fees where voided_at is null`,
  );
  return {
    items: rows.map(feeItem),
    total: num(rows[0]?.total),
    page: f.page,
    size: f.size,
    totals: { today: num(sum?.today), month: num(sum?.month), allTime: num(sum?.all), count: num(sum?.n) },
  };
}

export const feeInput = z.object({
  ownerId: z.string().uuid().optional(),
  /** Who paid: the partner's name, or a business not on TurfSides yet. */
  payer: z.string().trim().min(2).max(120),
  amount: z.number().int().positive().max(100_000_000),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.'),
  method: z.enum(['cash', 'bkash', 'nagad', 'rocket', 'bank', 'other']),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(300).optional(),
});

export async function addFee(by: AdminAuth, f: z.infer<typeof feeInput>) {
  if (f.ownerId && !(await one('select 1 from owners where id = $1', [f.ownerId]))) throw new ApiError('not_found', 'Partner not found.');
  const today = (await one<{ d: string }>(`select ${TODAY}::text d`))!.d;
  if (f.paidOn > today) throw new ApiError('invalid', 'The date can’t be in the future.', 'paidOn');
  const r = await one<{ id: string }>(
    'insert into registration_fees (owner_id, payer, amount, paid_on, method, reference, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id',
    [f.ownerId ?? null, f.payer, f.amount, f.paidOn, f.method, f.reference || null, f.note || null, actorId(by)],
  );
  await audit(actorId(by), 'fee.add', 'fee', r!.id, { amount: f.amount, payer: f.payer, ownerId: f.ownerId });
  await tellOwner(f.ownerId, {
    title: 'Registration fee received',
    body: `TurfSides received your registration fee of ${taka(f.amount)}. Thank you.`,
    subject: `Receipt: registration fee ${taka(f.amount)}`,
    rows: [
      ['Amount', taka(f.amount)],
      ['Paid on', f.paidOn],
      ['Method', { cash: 'Cash', bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', bank: 'Bank', other: 'Other' }[f.method]],
      ...(f.reference ? ([['Reference', f.reference]] as [string, string][]) : []),
    ],
  });
  return feeItem((await one<FeeRow>(`${FEE_LIST} where f.id = $1`, [r!.id]))!);
}

export async function voidFee(by: AdminAuth, id: string, reason: string) {
  const r = await one('update registration_fees set voided_at = now(), void_reason = $2 where id = $1 and voided_at is null returning id', [id, reason]);
  if (!r) throw new ApiError('conflict', 'This fee is already removed or doesn’t exist.');
  await audit(actorId(by), 'fee.void', 'fee', id, { reason });
  const fee = await one<{ owner_id: string | null; amount: number }>('select owner_id, amount from registration_fees where id = $1', [id]);
  await tellOwner(fee?.owner_id, {
    title: 'Registration fee entry removed',
    body: `TurfSides removed a registration fee entry of ${taka(Number(fee?.amount ?? 0))}. Reason: ${reason}`,
    rows: [['Reason', reason]],
  });
  return feeItem((await one<FeeRow>(`${FEE_LIST} where f.id = $1`, [id]))!);
}

// ── Overview: money and platform totals ─────────────────────────────────────

/**
 * Today and this month are Dhaka calendar days. Commission is what TurfSides kept: charged on
 * bookings, minus that of cancelled ones. Paid in app = bKash payments received, less refunds due
 * or sent.
 */
export async function overview() {
  const r = await one<Record<string, string>>(
    `with d as (select ${TODAY} as today, date_trunc('month', ${TODAY})::date as month)
     select
       (select coalesce(sum(e.commission), 0) from owner_earnings e, d where (e.occurred_at at time zone 'Asia/Dhaka')::date = d.today) comm_today,
       (select coalesce(sum(e.commission), 0) from owner_earnings e, d where (e.occurred_at at time zone 'Asia/Dhaka')::date >= d.month) comm_month,
       (select coalesce(sum(e.commission), 0) from owner_earnings e) comm_all,
       (select coalesce(sum(p.amount), 0) from payments p, d where p.status = 'completed' and (p.updated_at at time zone 'Asia/Dhaka')::date = d.today) paid_today,
       (select coalesce(sum(p.amount), 0) from payments p, d where p.status = 'completed' and (p.updated_at at time zone 'Asia/Dhaka')::date >= d.month) paid_month,
       (select coalesce(sum(p.amount), 0) from payments p where p.status = 'completed') paid_all,
       (select coalesce(sum(amount), 0) from registration_fees, d where voided_at is null and paid_on = d.today) fees_today,
       (select coalesce(sum(amount), 0) from registration_fees, d where voided_at is null and paid_on >= d.month) fees_month,
       (select coalesce(sum(amount), 0) from registration_fees where voided_at is null) fees_all,
       (select coalesce(sum(amount), 0) from payouts, d where status = 'paid' and (paid_at at time zone 'Asia/Dhaka')::date >= d.month) payouts_month,
       (select coalesce(sum(amount), 0) from payouts where status = 'paid') payouts_all,
       (select count(*) from venues where status = 'published') turfs_live,
       (select count(*) from venues where status = 'suspended' and deleted_at is null) turfs_removed,
       (select count(*) from venues where status not in ('published', 'suspended')) turfs_unpublished,
       (select count(*) from venues) turfs_all,
       (select count(*) from reviews where hidden_at is null) reviews,
       (select count(*) from reviews where hidden_at is not null) reviews_removed,
       (select count(*) from player_requests) squads,
       (select count(*) from player_requests r join bookings b on b.id = r.booking_id
         where r.status in ('open', 'paused') and upper(b.during) > now() and b.status in ('confirmed', 'checked_in')) squads_open,
       (select count(distinct review_id) from review_reports) reports_all,
       (select count(*) from bookings where status in ('confirmed', 'checked_in', 'completed')) bookings_all,
       (select count(*) from bookings where status = 'cancelled') bookings_cancelled,
       (select count(*) from users where blocked_at is not null and deleted_at is null) players_blocked`,
  );
  const n = (k: string) => num(r?.[k]);
  return {
    commission: { today: n('comm_today'), month: n('comm_month'), allTime: n('comm_all') },
    paidInApp: { today: n('paid_today'), month: n('paid_month'), allTime: n('paid_all') },
    registrationFees: { today: n('fees_today'), month: n('fees_month'), allTime: n('fees_all') },
    paidToPartners: { month: n('payouts_month'), allTime: n('payouts_all') },
    totals: {
      turfs: { all: n('turfs_all'), live: n('turfs_live'), unpublished: n('turfs_unpublished'), removed: n('turfs_removed') },
      reviews: { visible: n('reviews'), removed: n('reviews_removed'), reportedEver: n('reports_all') },
      squads: { all: n('squads'), lookingNow: n('squads_open') },
      bookings: { done: n('bookings_all'), cancelled: n('bookings_cancelled') },
      playersBlocked: n('players_blocked'),
    },
  };
}


/* ── Presets: the rule each new partner / new turf gets automatically (migration 075). ── */

type PresetRow = { kind: 'percent' | 'amount'; bp: number; amount: number | null; days: number | null };
export type Preset = Rule & { days: number | null };
const presetOut = (p: PresetRow | null | undefined): Preset | null =>
  !p ? null : { ...(p.kind === 'amount' ? { kind: 'amount' as const, amount: Number(p.amount ?? 0) } : { kind: 'percent' as const, percent: p.bp / 100 }), days: p.days ?? null };

export async function getPresets(): Promise<{ partner: Preset | null; turf: Preset | null }> {
  const r = await one<{ v: { partner?: PresetRow | null; turf?: PresetRow | null } }>("select value v from platform_settings where key = 'commission_new'");
  return { partner: presetOut(r?.v.partner), turf: presetOut(r?.v.turf) };
}

const presetIn = z
  .object({
    kind: z.enum(['percent', 'amount']),
    percent: z.number().min(0).max(50).optional(),
    amount: z.number().int().min(0).max(10_000_000).optional(),
    /** Only for the first N days, then the next level applies. Empty: for good. */
    days: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'percent' && v.percent === undefined) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Type a percent.' });
    if (v.kind === 'amount' && v.amount === undefined) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Type an amount.' });
  });
export const presetsInput = z.object({ partner: presetIn.nullable(), turf: presetIn.nullable() });

const presetRow = (p: z.infer<typeof presetIn> | null): PresetRow | null =>
  !p ? null : { kind: p.kind, bp: p.kind === 'percent' ? Math.round(p.percent! * 100) : 0, amount: p.kind === 'amount' ? p.amount! : null, days: p.days ?? null };

export async function setPresets(by: AdminAuth, v: z.infer<typeof presetsInput>) {
  const value = { partner: presetRow(v.partner), turf: presetRow(v.turf) };
  await q(
    `insert into platform_settings (key, value, updated_by) values ('commission_new', $1::jsonb, $2)
       on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [JSON.stringify(value), actorId(by)],
  );
  await audit(actorId(by), 'commission.presets', 'platform', 'commission_new', value);
  return getRules();
}
