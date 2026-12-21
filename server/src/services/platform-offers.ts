/**
 * TurfSides offers: discounts the admin team makes (batman) for one turf, several, or any turf.
 * Each is a promo code with no owner (promo_codes.owner_id null), a card (title, image) and a share
 * link, https://turfsides.com/o/<CODE>. The player app and website show the cards; opening a link
 * takes the player to the turf (or the turf list) with the code ready, and checkout takes it like
 * any code: PUT /v1/holds/:id/promo { code }. TurfSides pays the discount: the turf earns on the
 * full price (migration 070).
 */
import { z } from 'zod';

import { config } from '../config';
import { one, q } from '../db';
import { ApiError } from '../errors';
import { MAX_UPLOAD_BYTES, newKey, presignPut, publicUrl, storageEnabled, UPLOAD_TYPES, type UploadType } from '../lib/storage';
import { dhakaToday } from '../lib/time';

import { audit, type AdminAuth } from './admin-auth';
import { dropUnused } from './media';

export const offerLink = (code: string) => `${config.SITE_URL.replace(/\/+$/, '')}/o/${code}`;
const USED = "status in ('held', 'pending', 'confirmed', 'completed')";

type Row = {
  id: string;
  code: string;
  kind: 'percent' | 'amount' | 'price';
  value: number;
  max_discount: string | null;
  venue_ids: string[] | null;
  starts_on: string | null;
  ends_on: string | null;
  max_uses: number | null;
  per_player: number;
  min_spend: string | null;
  active: boolean;
  title: string;
  subtitle: string | null;
  image_url: string | null;
  featured: boolean;
  sort: number;
  created_at: Date;
};
const COLS = `p.id, p.code, p.kind, p.value, p.max_discount, p.venue_ids, p.starts_on::text, p.ends_on::text, p.max_uses, p.per_player,
              p.min_spend, p.active, p.title, p.subtitle, p.image_url, p.featured, p.sort, p.created_at`;

const deal = (r: Pick<Row, 'kind' | 'value' | 'max_discount' | 'min_spend'>) => ({
  /** percent: % off (max `maxDiscount`); amount: poisha off; price: each slot costs at most `value` poisha. */
  kind: r.kind,
  value: r.value,
  maxDiscount: r.max_discount == null ? null : Number(r.max_discount),
  minSpend: r.min_spend == null ? null : Number(r.min_spend),
});
const taka = (p: number) => `৳${Math.round(p / 100).toLocaleString('en-IN')}`;
/** One line for the card: "20% off", "৳200 off", "Any slot ৳999". */
export const dealText = (r: Pick<Row, 'kind' | 'value' | 'max_discount'>) =>
  r.kind === 'percent'
    ? `${r.value}% off${r.max_discount ? ` (up to ${taka(Number(r.max_discount))})` : ''}`
    : r.kind === 'amount'
      ? `${taka(r.value)} off`
      : `Slots for ${taka(r.value)}`;

type Turf = { id: string; name: string; area: string; photo: string | null };
async function turfsOf(ids: string[]) {
  if (!ids.length) return new Map<string, Turf>();
  const rows = await q<Turf>(
    `select v.id, v.name, v.area, (select url from venue_photos p where p.venue_id = v.id order by position limit 1) photo
       from venues v where v.id = any($1::text[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

// ── Admin ──

export const listQuery = z.object({ state: z.enum(['all', 'live', 'ended', 'off']).default('all') });

export async function adminList(f: z.infer<typeof listQuery>) {
  const today = dhakaToday();
  const rows = await q<Row & { used: number; discount: string; sales: string }>(
    `select ${COLS},
            (select count(*)::int from orders o where o.promo_id = p.id and o.${USED}) used,
            (select coalesce(sum(b.platform_discount), 0) from bookings b join orders o on o.id = b.order_id
              where o.promo_id = p.id and b.status in ('confirmed', 'checked_in', 'completed')) discount,
            (select coalesce(sum(b.total), 0) from bookings b join orders o on o.id = b.order_id
              where o.promo_id = p.id and b.status in ('confirmed', 'checked_in', 'completed')) sales
       from promo_codes p where p.owner_id is null
      order by p.active desc, p.sort, p.created_at desc`,
  );
  const turfs = await turfsOf([...new Set(rows.flatMap((r) => r.venue_ids ?? []))]);
  const items = rows.map((r) => adminItem(r, turfs, today));
  return { items: f.state === 'all' ? items : items.filter((i) => i.state === f.state) };
}

function adminItem(r: Row & { used?: number; discount?: string; sales?: string }, turfs: Map<string, Turf>, today: string) {
  const ended = (r.ends_on != null && r.ends_on < today) || (r.max_uses != null && (r.used ?? 0) >= r.max_uses);
  return {
    id: r.id,
    code: r.code,
    link: offerLink(r.code),
    title: r.title,
    subtitle: r.subtitle,
    imageUrl: r.image_url,
    deal: deal(r),
    dealText: dealText(r),
    turfs: r.venue_ids ? r.venue_ids.map((id) => turfs.get(id) ?? { id, name: 'Removed turf', area: '', photo: null }) : null,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    maxUses: r.max_uses,
    perPlayer: r.per_player,
    featured: r.featured,
    sort: r.sort,
    active: r.active,
    state: !r.active ? ('off' as const) : ended ? ('ended' as const) : r.starts_on && r.starts_on > today ? ('soon' as const) : ('live' as const),
    used: r.used ?? 0,
    /** What TurfSides paid for it so far, and what players paid (confirmed bookings). */
    cost: Number(r.discount ?? 0),
    sales: Number(r.sales ?? 0),
    createdAt: r.created_at,
  };
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.');
const imageUrl = z
  .string()
  .trim()
  .max(500)
  .refine((u) => /^https:\/\/[^\s]+$/.test(u) || (!!config.R2_PUBLIC_URL && u.startsWith(config.R2_PUBLIC_URL)), 'The image must be an https:// link.');

export const offerInput = z
  .object({
    code: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase().replace(/\s+/g, ''))
      .pipe(z.string().regex(/^[A-Z0-9]{3,20}$/, 'Use 3–20 letters and numbers.')),
    title: z.string().trim().min(2).max(80),
    subtitle: z.string().trim().max(160).optional(),
    imageUrl: imageUrl.optional(),
    kind: z.enum(['percent', 'amount', 'price']),
    /** percent: 1–90; amount and price: poisha. */
    value: z.number().int().positive(),
    maxDiscount: z.number().int().positive().max(10_000_000).optional(),
    /** One turf, several, or left out for any turf. */
    venueIds: z.array(z.string().max(60)).min(1).max(200).optional(),
    startsOn: day.optional(),
    endsOn: day.optional(),
    maxUses: z.number().int().positive().max(1_000_000).optional(),
    perPlayer: z.number().int().min(1).max(100).default(1),
    minSpend: z.number().int().min(0).max(100_000_000).optional(),
    featured: z.boolean().default(true),
    sort: z.number().int().min(-1000).max(1000).default(0),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'percent' && v.value > 90) ctx.addIssue({ code: 'custom', path: ['value'], message: 'At most 90% off.' });
    if (v.kind !== 'percent' && v.value < 1000) ctx.addIssue({ code: 'custom', path: ['value'], message: 'At least ৳10.' });
    if (v.kind !== 'percent' && v.value > 10_000_000) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Too large.' });
    if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'Ends before it starts.' });
  });

async function checkTurfs(ids: string[] | undefined) {
  if (!ids) return null;
  const uniq = [...new Set(ids)];
  const found = await q<{ id: string }>('select id from venues where id = any($1::text[])', [uniq]);
  if (found.length !== uniq.length) throw new ApiError('invalid', 'One of the turfs was not found.', 'venueIds');
  return uniq;
}

const actor = (by: AdminAuth) => (by.sessionId ? by.adminId : null);

export async function createOffer(by: AdminAuth, o: z.infer<typeof offerInput>) {
  const venues = await checkTurfs(o.venueIds);
  if (await one('select 1 from promo_codes where owner_id is null and code = $1', [o.code])) throw new ApiError('conflict', 'An offer with that code already exists.', 'code');
  const r = await one<{ id: string }>(
    `insert into promo_codes (owner_id, code, kind, value, max_discount, venue_ids, starts_on, ends_on, max_uses, per_player, min_spend,
                              active, title, subtitle, image_url, featured, sort, created_by)
     values (null, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning id`,
    [o.code, o.kind, o.value, o.kind === 'percent' ? (o.maxDiscount ?? null) : null, venues, o.startsOn ?? null, o.endsOn ?? null, o.maxUses ?? null,
     o.perPlayer, o.minSpend ?? null, o.active, o.title, o.subtitle || null, o.imageUrl || null, o.featured, o.sort, actor(by)],
  );
  await audit(actor(by), 'offer.create', 'offer', r!.id, { code: o.code, kind: o.kind, value: o.value, turfs: venues?.length ?? 'all' });
  return getOffer(r!.id);
}

export async function updateOffer(by: AdminAuth, id: string, o: z.infer<typeof offerInput>) {
  const venues = await checkTurfs(o.venueIds);
  const cur = await one<{ code: string; image_url: string | null }>('select code, image_url from promo_codes where id = $1 and owner_id is null', [id]);
  if (!cur) throw new ApiError('not_found', 'Offer not found.');
  if (cur.code !== o.code && (await one('select 1 from promo_codes where owner_id is null and code = $1', [o.code])))
    throw new ApiError('conflict', 'An offer with that code already exists.', 'code');
  await q(
    `update promo_codes set code = $2, kind = $3, value = $4, max_discount = $5, venue_ids = $6, starts_on = $7, ends_on = $8, max_uses = $9,
            per_player = $10, min_spend = $11, active = $12, title = $13, subtitle = $14, image_url = $15, featured = $16, sort = $17
      where id = $1 and owner_id is null`,
    [id, o.code, o.kind, o.value, o.kind === 'percent' ? (o.maxDiscount ?? null) : null, venues, o.startsOn ?? null, o.endsOn ?? null,
     o.maxUses ?? null, o.perPlayer, o.minSpend ?? null, o.active, o.title, o.subtitle || null, o.imageUrl || null, o.featured, o.sort],
  );
  await audit(actor(by), 'offer.update', 'offer', id, { code: o.code, kind: o.kind, value: o.value, active: o.active });
  if (cur.image_url && cur.image_url !== (o.imageUrl || null)) await dropUnused([cur.image_url]).catch(() => 0);
  return getOffer(id);
}

export async function setActive(by: AdminAuth, id: string, active: boolean) {
  const r = await one('update promo_codes set active = $2 where id = $1 and owner_id is null returning id', [id, active]);
  if (!r) throw new ApiError('not_found', 'Offer not found.');
  await audit(actor(by), active ? 'offer.on' : 'offer.off', 'offer', id);
  return getOffer(id);
}

export async function getOffer(id: string) {
  const r = await one<Row>(`select ${COLS} from promo_codes p where p.id = $1 and p.owner_id is null`, [id]);
  if (!r) throw new ApiError('not_found', 'Offer not found.');
  return adminItem(r, await turfsOf(r.venue_ids ?? []), dhakaToday());
}

/** A card image: the admin site uploads it straight to storage. */
export const uploadInput = z.object({
  contentType: z.enum(Object.keys(UPLOAD_TYPES) as [UploadType, ...UploadType[]]),
  size: z.number().int().min(1).max(MAX_UPLOAD_BYTES, 'Images must be under 5 MB.'),
});
export async function presignImage(u: z.infer<typeof uploadInput>) {
  if (!storageEnabled()) throw new ApiError('not_configured', 'Image upload isn’t set up on this server. Paste an image link instead.');
  const key = newKey('offers', u.contentType);
  return { key, ...(await presignPut(key, u.contentType, u.size)), publicUrl: publicUrl(key) };
}

// ── Players (app and website) ──

const LIVE = `p.owner_id is null and p.active
  and (p.starts_on is null or p.starts_on <= $1::date) and (p.ends_on is null or p.ends_on >= $1::date)
  and (p.max_uses is null or (select count(*) from orders o where o.promo_id = p.id and o.${USED}) < p.max_uses)`;

function publicItem(r: Row, turfs: Map<string, Turf>) {
  return {
    code: r.code,
    link: offerLink(r.code),
    title: r.title,
    subtitle: r.subtitle,
    imageUrl: r.image_url,
    deal: deal(r),
    dealText: dealText(r),
    /** null: any turf. One turf: open it straight away. */
    turfs: r.venue_ids ? r.venue_ids.map((id) => turfs.get(id)).filter((t): t is Turf => !!t) : null,
    endsOn: r.ends_on,
    perPlayer: r.per_player,
  };
}

/** The cards to show (featured, live, on published turfs). */
export async function featured() {
  const rows = await q<Row>(`select ${COLS} from promo_codes p where ${LIVE} and p.featured order by p.sort, p.created_at desc limit 20`, [dhakaToday()]);
  const turfs = await turfsOf([...new Set(rows.flatMap((r) => r.venue_ids ?? []))]);
  const published = new Set((await q<{ id: string }>("select id from venues where id = any($1::text[]) and status = 'published'", [[...turfs.keys()]])).map((x) => x.id));
  for (const id of turfs.keys()) if (!published.has(id)) turfs.delete(id);
  return { items: rows.map((r) => publicItem(r, turfs)).filter((i) => i.turfs === null || i.turfs.length > 0) };
}

/** One offer, for its link (live or not, so an ended link can say so). */
export async function byCode(code: string) {
  const c = code.toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(c)) throw new ApiError('not_found', 'Offer not found.');
  const r = await one<Row>(`select ${COLS} from promo_codes p where p.owner_id is null and p.code = $1`, [c]);
  if (!r) throw new ApiError('not_found', 'Offer not found.');
  const live = !!(await one(`select 1 from promo_codes p where p.id = $2 and ${LIVE}`, [dhakaToday(), r.id]));
  const turfs = await turfsOf(r.venue_ids ?? []);
  const published = await q<{ id: string }>("select id from venues where id = any($1::text[]) and status = 'published'", [[...turfs.keys()]]);
  const ok = new Set(published.map((x) => x.id));
  for (const id of turfs.keys()) if (!ok.has(id)) turfs.delete(id);
  return { ...publicItem(r, turfs), live };
}
