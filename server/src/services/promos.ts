import type { PoolClient } from 'pg';
import { z } from 'zod';

import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { dhakaToday, isDayKey } from '../lib/time';
import { cartPoolLine } from './pool-cart';
import { priceOf } from './bookings';

/**
 * Promo codes. Owners make them in the TurfSides Partner app (a percent or an amount off, for
 * some or all of their turfs, with dates and limits); players type one at checkout. The discount
 * comes off the slots' price, so the owner's earning and TurfSides' fee are on the discounted price.
 *
 * A cart holds one code. Each slot keeps its share of the discount (`bookings.promo_discount`),
 * so the full price comes back when the code is removed or the cart changes.
 */

type PromoRow = {
  id: string;
  /** null: a TurfSides offer (admin-made, TurfSides pays the discount). */
  owner_id: string | null;
  code: string;
  kind: 'percent' | 'amount' | 'price';
  value: number;
  max_discount?: string | null;
  venue_ids: string[] | null;
  starts_on: string | null;
  ends_on: string | null;
  max_uses: number | null;
  per_player: number;
  min_spend: string | null;
  active: boolean;
  created_at: Date;
};
const COLS =
  'id, owner_id, code, kind, value, venue_ids, starts_on::text, ends_on::text, max_uses, per_player, min_spend, active, created_at';
const P_COLS =
  'p.id, p.owner_id, p.code, p.kind, p.value, p.venue_ids, p.starts_on::text, p.ends_on::text, p.max_uses, p.per_player, p.min_spend, p.active, p.created_at';
/** Carts that count as a use: being paid for, or booked. */
const USED = "status in ('held', 'pending', 'confirmed', 'completed')";

const dayKey = z.string().refine(isDayKey, 'Pick a date.');
export const promoInput = z
  .object({
    code: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase())
      .pipe(z.string().regex(/^[A-Z0-9]{3,20}$/, 'Use 3–20 letters and numbers, no spaces.')),
    kind: z.enum(['percent', 'amount']),
    /** percent: 1–90; amount: taka off. */
    value: z.number().positive(),
    venueIds: z
      .array(z.string().regex(/^v_[A-Za-z0-9_]{1,40}$/))
      .max(50)
      .nullable()
      .default(null),
    startsOn: dayKey.nullable().default(null),
    endsOn: dayKey.nullable().default(null),
    maxUses: z.number().int().min(1).max(100_000).nullable().default(null),
    perPlayer: z.number().int().min(1).max(100).default(1),
    /** Taka; the cart must cost at least this before the discount. */
    minSpend: z.number().min(0).max(1_000_000).nullable().default(null),
    active: z.boolean().default(true),
  })
  .superRefine((p, ctx) => {
    if (p.kind === 'percent' && (!Number.isInteger(p.value) || p.value > 90))
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'A percent off is a whole number from 1 to 90.' });
    if (p.kind === 'amount' && p.value > 100_000) ctx.addIssue({ code: 'custom', path: ['value'], message: 'That’s too much off.' });
    if (p.startsOn && p.endsOn && p.endsOn < p.startsOn)
      ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'The end date is before the start date.' });
  });
export const promoPatch = z.object({
  active: z.boolean().optional(),
  endsOn: dayKey.nullable().optional(),
  maxUses: z.number().int().min(1).max(100_000).nullable().optional(),
});

const poisha = (taka: number) => Math.round(taka * 100);

async function stats(ids: string[]) {
  if (!ids.length) return new Map<string, { uses: number; discount: number; sales: number }>();
  const rows = await q<{ promo_id: string; uses: number; discount: string; sales: string }>(
    `select promo_id, count(*)::int uses, coalesce(sum(promo_discount), 0) discount, coalesce(sum(total), 0) sales
       from orders where promo_id = any($1::uuid[]) and status in ('confirmed', 'completed') group by 1`,
    [ids],
  );
  return new Map(rows.map((r) => [r.promo_id, { uses: r.uses, discount: Number(r.discount) / 100, sales: Number(r.sales) / 100 }]));
}

function out(p: PromoRow, s?: { uses: number; discount: number; sales: number }) {
  const today = dhakaToday();
  const state = !p.active
    ? 'off'
    : p.ends_on && p.ends_on < today
      ? 'ended'
      : p.starts_on && p.starts_on > today
        ? 'scheduled'
        : p.max_uses != null && (s?.uses ?? 0) >= p.max_uses
          ? 'used_up'
          : 'live';
  return {
    id: p.id,
    code: p.code,
    kind: p.kind,
    /** percent: 1–90; amount: taka. */
    value: p.kind === 'amount' ? p.value / 100 : p.value,
    venueIds: p.venue_ids,
    startsOn: p.starts_on,
    endsOn: p.ends_on,
    maxUses: p.max_uses,
    perPlayer: p.per_player,
    minSpend: p.min_spend == null ? null : Number(p.min_spend) / 100,
    active: p.active,
    state: state as 'off' | 'ended' | 'scheduled' | 'used_up' | 'live',
    /** Paid bookings that used it, the taka given off, and what those bookings brought in (after the discount). */
    uses: s?.uses ?? 0,
    discountGiven: s?.discount ?? 0,
    sales: s?.sales ?? 0,
    createdAt: p.created_at,
  };
}

// ── Owner side ──────────────────────────────────────────────────────────────────────────

export async function listPromos(ownerId: string) {
  const rows = await q<PromoRow>(`select ${COLS} from promo_codes where owner_id = $1 order by created_at desc`, [ownerId]);
  const s = await stats(rows.map((r) => r.id));
  return { items: rows.map((r) => out(r, s.get(r.id))) };
}

async function checkVenues(ownerId: string, ids: string[] | null) {
  if (!ids) return null;
  const uniq = [...new Set(ids)];
  if (!uniq.length) return null;
  const mine = await q<{ id: string }>('select id from venues where owner_id = $1 and id = any($2::text[])', [ownerId, uniq]);
  if (mine.length !== uniq.length) throw new ApiError('not_found', 'Turf not found.');
  return uniq;
}

export async function createPromo(ownerId: string, p: z.infer<typeof promoInput>) {
  const venues = await checkVenues(ownerId, p.venueIds);
  const n = await one<{ n: number }>('select count(*)::int n from promo_codes where owner_id = $1', [ownerId]);
  if ((n?.n ?? 0) >= 200) throw new ApiError('invalid', 'You can have up to 200 promo codes. Delete old ones first.');
  try {
    const r = (await one<PromoRow>(
      `insert into promo_codes (owner_id, code, kind, value, venue_ids, starts_on, ends_on, max_uses, per_player, min_spend, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning ${COLS}`,
      [
        ownerId,
        p.code,
        p.kind,
        p.kind === 'amount' ? poisha(p.value) : p.value,
        venues,
        p.startsOn,
        p.endsOn,
        p.maxUses,
        p.perPlayer,
        p.minSpend == null ? null : poisha(p.minSpend),
        p.active,
      ],
    ))!;
    return out(r);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', `You already have a code called ${p.code}.`);
    throw e;
  }
}

export async function updatePromo(ownerId: string, id: string, p: z.infer<typeof promoPatch>) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Promo code not found.');
  const r = await one<PromoRow>(
    `update promo_codes set active = coalesce($3, active),
            ends_on = case when $4::boolean then $5::date else ends_on end,
            max_uses = case when $6::boolean then $7::int else max_uses end
      where id = $1 and owner_id = $2 returning ${COLS}`,
    [id, ownerId, p.active ?? null, p.endsOn !== undefined, p.endsOn ?? null, p.maxUses !== undefined, p.maxUses ?? null],
  );
  if (!r) throw new ApiError('not_found', 'Promo code not found.');
  return out(r, (await stats([r.id])).get(r.id));
}

/** A code nobody used is deleted; a used one is switched off (its bookings keep their discount). */
export async function deletePromo(ownerId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Promo code not found.');
  const p = await one<{ id: string }>('select id from promo_codes where id = $1 and owner_id = $2', [id, ownerId]);
  if (!p) throw new ApiError('not_found', 'Promo code not found.');
  const used = await one(`select 1 from orders where promo_id = $1 and ${USED} limit 1`, [id]);
  if (used) {
    await q('update promo_codes set active = false where id = $1', [id]);
    return { deleted: false, switchedOff: true };
  }
  await q('update orders set promo_id = null where promo_id = $1', [id]); // expired carts
  await q('delete from promo_codes where id = $1', [id]);
  return { deleted: true, switchedOff: false };
}

/**
 * Change everything about a code (the dashboard's Edit). Same checks as creating one. Bookings
 * already made keep the discount they got; held carts keep theirs until they're paid or expire.
 * `active` is left as it is (the On/Off switch uses PATCH).
 */
export async function editPromo(ownerId: string, id: string, p: z.infer<typeof promoInput>) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Promo code not found.');
  const venues = await checkVenues(ownerId, p.venueIds);
  try {
    const r = await one<PromoRow>(
      `update promo_codes set code = $3, kind = $4, value = $5, venue_ids = $6, starts_on = $7, ends_on = $8,
              max_uses = $9, per_player = $10, min_spend = $11
        where id = $1 and owner_id = $2 returning ${COLS}`,
      [
        id,
        ownerId,
        p.code,
        p.kind,
        p.kind === 'amount' ? poisha(p.value) : p.value,
        venues,
        p.startsOn,
        p.endsOn,
        p.maxUses,
        p.perPlayer,
        p.minSpend == null ? null : poisha(p.minSpend),
      ],
    );
    if (!r) throw new ApiError('not_found', 'Promo code not found.');
    return out(r, (await stats([r.id])).get(r.id));
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', `You already have a code called ${p.code}.`);
    throw e;
  }
}

// ── Player side: the turf's codes, shown on its page ──────────────────────────────────────

/**
 * The codes a player can use at this turf right now: on, started, not ended, not used up, and for
 * this turf (or all the owner's turfs). Shown on the turf page with a copy button. Never cached:
 * codes start, end and run out without the owner saving anything. Whether this player has used
 * theirs up is checked when they apply it.
 */
export async function venuePromos(venueId: string) {
  const today = dhakaToday();
  const rows = await q<PromoRow & { used: number }>(
    `select ${P_COLS}, (select count(*)::int from orders o where o.promo_id = p.id and o.${USED}) used
       from promo_codes p join venues v on v.owner_id = p.owner_id
      where v.id = $1 and v.status = 'published' and p.active
        and (p.venue_ids is null or $1 = any(p.venue_ids))
        and (p.starts_on is null or p.starts_on <= $2::date)
        and (p.ends_on is null or p.ends_on >= $2::date)
      order by p.created_at desc limit 10`,
    [venueId, today],
  );
  return rows
    .filter((p) => p.max_uses == null || p.used < p.max_uses)
    .map((p) => ({
      code: p.code,
      kind: p.kind,
      /** percent: 1–90; amount: poisha off. */
      value: p.value,
      /** Poisha the booking must cost (before the discount); null = any booking. */
      minSpend: p.min_spend == null ? null : Number(p.min_spend),
      endsOn: p.ends_on,
      perPlayer: p.per_player,
    }));
}

// ── Player side: a code on the cart ─────────────────────────────────────────────────────

type CartAddon = { id: string; name: string; price: number; qty: number };

/** Listed price of each slot in the cart, its add-ons, and the sum before any code. */
async function cartParts(c: PoolClient, orderId: string) {
  const slots = (
    await c.query<{ id: string; day: string; start_min: number; end_min: number; base: string; offer_percent: number | null }>(
      `select id, day::text, start_min, end_min, coalesce(list_price, total - addon_amount + promo_discount) base, offer_percent
         from bookings where order_id = $1 and status in ('held', 'pending') order by day, start_min`,
      [orderId],
    )
  ).rows;
  const addons = ((await c.query<{ addons: CartAddon[] }>('select addons from orders where id = $1', [orderId])).rows[0]?.addons ??
    []) as CartAddon[];
  const base = slots.map((x) => Number(x.base));
  const extras = addons.reduce((n, a) => n + a.price * a.qty, 0);
  return { slots, base, addons, extras, subtotal: base.reduce((a, b) => a + b, 0) + extras };
}

/** Split `amount` over `weights` in whole poisha (the last one takes the rounding). */
function split(amount: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  let left = amount;
  return weights.map((w, i) => {
    const part = i === weights.length - 1 ? left : Math.min(left, Math.floor((amount * w) / Math.max(1, sum)));
    left -= part;
    return part;
  });
}

/**
 * Price the cart: each slot's listed price, the add-ons (shared over the slots), and `promo` taken
 * off the lot. Each slot's `total` becomes what it really costs, so payment, partial payment and the
 * owner's earnings all follow; the order gets the lines the player sees.
 */
/**
 * What a code takes off a cart (poisha in, poisha out), to the whole taka like automatic offers: the
 * lines, the total and what bKash charges then all agree (15% of ৳1,250 is ৳188, not ৳187.50).
 */
export function promoDiscount(subtotal: number, promo: { kind: string; value: number; max_discount?: string | number | null } | null, bases: number[] = []) {
  if (!promo) return 0;
  const taka = (p: number) => Math.round(p / 100) * 100;
  const cap = promo.max_discount != null ? Number(promo.max_discount) : Infinity;
  if (promo.kind === 'percent') return Math.min(taka((subtotal * promo.value) / 100), cap);
  // A TurfSides offer price: each slot costs at most `value` (slots already cheaper stay as they are).
  if (promo.kind === 'price') return Math.min(taka(bases.reduce((t, b) => t + Math.max(0, b - promo.value), 0)), cap);
  return Math.min(promo.value, Math.floor((subtotal * 90) / 10_000) * 100);
}

async function reprice(c: PoolClient, orderId: string, promo: PromoRow | null) {
  const { slots, base, addons, extras, subtotal } = await cartParts(c, orderId);
  const addonShare = split(extras, base);
  // An amount off never takes more than 90% (the most a percent code can): a free cart can't go
  // through bKash, and the turf still gets something for the slot.
  const discount = promoDiscount(subtotal, promo, base);
  const platform = !!promo && promo.owner_id == null;
  const off = split(
    discount,
    base.map((b, i) => b + addonShare[i]!),
  );
  for (const [i, x] of slots.entries())
    await c.query(
      'update bookings set list_price = $2::bigint, addon_amount = $3::bigint, promo_discount = $4::bigint, platform_discount = $5::bigint, total = $2::bigint + $3::bigint - $4::bigint where id = $1',
      [x.id, base[i], addonShare[i], off[i], platform ? off[i] : 0],
    );
  const { lines, total } = priceOf(
    slots.map((x, i) => ({
      day: x.day,
      start: x.start_min,
      end: x.end_min,
      price: base[i]!,
      offer: x.offer_percent ? { percent: x.offer_percent } : null,
    })),
  );
  // The swimming pool booked with it: its own price, after the turf's code and extras.
  const pool = await cartPoolLine(c, orderId);
  const fee = lines.filter((l) => l.label === 'Service fee');
  const all = [
    ...lines.filter((l) => l.label !== 'Service fee'),
    ...addons.map((a) => ({ label: a.qty > 1 ? `${a.name} × ${a.qty}` : a.name, amount: a.price * a.qty })),
    ...(promo && discount ? [{ label: platform ? `TurfSides offer ${promo.code}` : `Promo ${promo.code}`, amount: -discount }] : []),
    ...(pool ? [pool.line] : []),
    ...fee,
  ];
  await c.query('update orders set price_lines = $2, total = $3, promo_id = $4, promo_discount = $5 where id = $1', [
    orderId,
    JSON.stringify(all),
    total + extras - discount + (pool?.total ?? 0),
    promo && discount ? promo.id : null,
    discount,
  ]);
}

/** Can this player use this code on this cart? Throws a message they can act on. */
async function usable(c: PoolClient, code: string, order: { id: string; user_id: string; venue_id: string }) {
  const p = (
    await c.query<PromoRow>(
      `select ${P_COLS}, p.max_discount
         from promo_codes p join venues v on v.id = $1
        where p.code = $2 and (p.owner_id = v.owner_id or p.owner_id is null)
        order by (p.owner_id is null) limit 1 for update of p`,
      [order.venue_id, code],
    )
  ).rows[0];
  const nope = p && p.owner_id == null ? 'That offer isn’t for this turf.' : 'That code doesn’t work at this turf.';
  if (!p || !p.active) throw new ApiError('invalid', nope);
  if (p.venue_ids && !p.venue_ids.includes(order.venue_id)) throw new ApiError('invalid', nope);
  const today = dhakaToday();
  if (p.starts_on && p.starts_on > today) throw new ApiError('invalid', 'That code isn’t on yet.');
  if (p.ends_on && p.ends_on < today) throw new ApiError('invalid', 'That code has ended.');
  if (p.max_uses != null) {
    const used = (
      await c.query<{ n: number }>(`select count(*)::int n from orders where promo_id = $1 and id <> $2 and ${USED}`, [p.id, order.id])
    ).rows[0]!.n;
    if (used >= p.max_uses) throw new ApiError('invalid', 'That code has been used up.');
  }
  const mine = (
    await c.query<{ n: number }>(`select count(*)::int n from orders where promo_id = $1 and user_id = $2 and id <> $3 and ${USED}`, [
      p.id,
      order.user_id,
      order.id,
    ])
  ).rows[0]!.n;
  if (mine >= p.per_player)
    throw new ApiError('invalid', p.per_player === 1 ? 'You’ve already used that code.' : `You can use that code ${p.per_player} times.`);
  if (p.min_spend != null) {
    const sum = (await cartParts(c, order.id)).subtotal;
    if (sum < Number(p.min_spend))
      throw new ApiError(
        'invalid',
        `That code is for bookings of ৳${Math.round(Number(p.min_spend) / 100).toLocaleString('en-IN')} or more.`,
      );
  }
  return p;
}

async function openCart(c: PoolClient, userId: string, holdId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(holdId)) throw new ApiError('not_found', 'Your hold was not found. Please pick the slot again.');
  await c.query('select pg_advisory_xact_lock(hashtext($1))', [`cart:${userId}`]);
  const o = (
    await c.query<{ id: string; user_id: string; venue_id: string; status: string; hold_expires_at: Date | null }>(
      'select id, user_id, venue_id, status, hold_expires_at from orders where id = $1 and user_id = $2 for update',
      [holdId, userId],
    )
  ).rows[0];
  if (!o || o.status === 'expired' || (o.hold_expires_at && new Date(o.hold_expires_at) < new Date()))
    throw new ApiError('hold_expired', 'Your hold expired. Please pick the slot again.');
  if (o.status === 'pending') throw new ApiError('conflict', 'A bKash payment for this cart is in progress. Finish or cancel it first.');
  if (o.status !== 'held') throw new ApiError('conflict', 'This order is already booked.');
  return o;
}

export const codeInput = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Enter a code.')
    .max(20)
    .transform((s) => s.toUpperCase().replace(/\s+/g, '')),
});

/** Put a code on the player's cart (replacing any other). */
export async function applyPromo(userId: string, holdId: string, code: string) {
  await tx(async (c) => {
    const o = await openCart(c, userId, holdId);
    const p = await usable(c, code, o);
    await reprice(c, o.id, p);
  });
}

export async function removePromo(userId: string, holdId: string) {
  await tx(async (c) => {
    const o = await openCart(c, userId, holdId);
    await reprice(c, o.id, null);
  });
}

/**
 * After the cart changes (a slot out, add-ons picked): price it again, with its promo code if that
 * still applies (it may not: a minimum spend). Runs inside the caller's transaction.
 */
export async function repriceAfterChange(c: PoolClient, order: { id: string; user_id: string; venue_id: string }) {
  const had = (
    await c.query<{ code: string }>('select p.code from orders o join promo_codes p on p.id = o.promo_id where o.id = $1', [order.id])
  ).rows[0];
  let p: PromoRow | null = null;
  if (had) p = await usable(c, had.code, order).catch(() => null);
  await reprice(c, order.id, p);
}

/** Pick the cart's add-ons (replaces the earlier pick); the cart is priced again. */
export async function setCartAddons(userId: string, holdId: string, items: { id: string; qty: number }[]) {
  await tx(async (c) => {
    const o = await openCart(c, userId, holdId);
    const ids = [...new Set(items.map((i) => i.id))];
    const rows = ids.length
      ? (
          await c.query<{ id: string; name: string; price: string }>(
            'select id, name, price from venue_addons where venue_id = $1 and active and id = any($2::uuid[])',
            [o.venue_id, ids],
          )
        ).rows
      : [];
    if (rows.length !== ids.length) throw new ApiError('invalid', 'One of those extras isn’t available any more. Reload and pick again.');
    const picked: CartAddon[] = ids.map((id) => {
      const r = rows.find((x) => x.id === id)!;
      return { id, name: r.name, price: Number(r.price), qty: items.find((i) => i.id === id)!.qty };
    });
    await c.query('update orders set addons = $2 where id = $1', [o.id, JSON.stringify(picked)]);
    await repriceAfterChange(c, o);
  });
}
export const addonsInput = z.object({
  items: z.array(z.object({ id: z.string().uuid(), qty: z.number().int().min(1).max(10) })).max(10),
});

/** For the cart shape: the code on it, if any. */
export async function promoOf(orderId: string) {
  const r = await one<{ code: string; discount: string }>(
    'select p.code, o.promo_discount discount from orders o join promo_codes p on p.id = o.promo_id where o.id = $1 and o.promo_discount > 0',
    [orderId],
  );
  return r ? { code: r.code, discount: Number(r.discount) } : null;
}
