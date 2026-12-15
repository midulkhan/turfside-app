import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';
import { dhakaToday } from '../lib/time';
import { dayKey } from './owner-dash';
import { invalidateVenue } from './venues';

/**
 * Offers: automatic discounts (TurfSides Partner app). A percent off every player's price on the
 * owner's chosen turfs, weekdays, times and dates; no code to type. The price function applies the
 * best one (lib/time `priceFor`), so the turf page, the cart, payment and the owner's earnings all
 * agree. Promo codes still work on top. Prices change for new carts only; a booked slot keeps its
 * price.
 */

type Row = {
  id: string;
  name: string;
  percent: number;
  venue_ids: string[] | null;
  weekdays: number[] | null;
  start_min: number | null;
  end_min: number | null;
  starts_on: string | null;
  ends_on: string | null;
  active: boolean;
  created_at: Date;
  bookings?: number;
  given?: string;
};

const COLS = 'o.id, o.name, o.percent, o.venue_ids, o.weekdays, o.start_min, o.end_min, o.starts_on::text, o.ends_on::text, o.active, o.created_at';
const PAID = "('confirmed','checked_in','completed')";

function out(r: Row, today = dhakaToday()) {
  const state = !r.active ? 'off' : r.ends_on && r.ends_on < today ? 'ended' : r.starts_on && r.starts_on > today ? 'scheduled' : 'live';
  return {
    id: r.id,
    name: r.name,
    percent: r.percent,
    venueIds: r.venue_ids,
    weekdays: r.weekdays,
    from: r.start_min,
    to: r.end_min,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    active: r.active,
    state,
    /** Paid bookings that got it, and the taka it took off. */
    bookings: r.bookings ?? 0,
    discountGiven: Math.round(Number(r.given ?? 0)) / 100,
    createdAt: r.created_at.toISOString(),
  };
}

const minutes = z.number().int().min(0).max(2880);
export const offerInput = z
  .object({
    name: z.string().trim().min(2, 'Name the offer, e.g. Weekday mornings.').max(40),
    percent: z.number().int('Use a whole percent.').min(1, 'At least 1% off.').max(90, 'At most 90% off.'),
    venueIds: z.array(z.string().max(60)).max(50).nullish(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).nullish(),
    from: minutes.nullish(),
    to: minutes.nullish(),
    startsOn: dayKey.nullish(),
    endsOn: dayKey.nullish(),
  })
  .superRefine((b, ctx) => {
    if ((b.from == null) !== (b.to == null)) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Give both a start and an end time.' });
    if (b.from != null && b.to != null && b.to <= b.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'The end time must be after the start.' });
    if (b.startsOn && b.endsOn && b.endsOn < b.startsOn) ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'The last day must be on or after the first.' });
    if (b.endsOn && b.endsOn < dhakaToday()) ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'That date has passed.' });
  });
export const offerPatch = z.object({ active: z.boolean().optional(), endsOn: dayKey.nullish() });

async function ownVenues(ownerId: string) {
  return (await q<{ id: string }>('select id from venues where owner_id = $1', [ownerId])).map((r) => r.id);
}
/** New prices on the owner's turf pages and slots straight away. */
async function refresh(ownerId: string) {
  for (const id of await ownVenues(ownerId)) await invalidateVenue(id);
}

export async function listOffers(ownerId: string) {
  const rows = await q<Row>(
    `select ${COLS},
            (select count(distinct coalesce(b.order_id::text, b.id::text))::int from bookings b where b.offer_id = o.id and b.status in ${PAID}) bookings,
            (select coalesce(sum(b.offer_discount), 0) from bookings b where b.offer_id = o.id and b.status in ${PAID}) given
       from turf_offers o where o.owner_id = $1 order by o.active desc, o.created_at desc`,
    [ownerId],
  );
  return { items: rows.map((r) => out(r)) };
}

export async function createOffer(ownerId: string, b: z.infer<typeof offerInput>) {
  const mine = await ownVenues(ownerId);
  const venueIds = b.venueIds?.length ? [...new Set(b.venueIds)] : null;
  if (venueIds?.some((v) => !mine.includes(v))) throw new ApiError('not_found', 'Turf not found.');
  const n = (await one<{ n: number }>('select count(*)::int n from turf_offers where owner_id = $1 and active', [ownerId]))!.n;
  if (n >= 20) throw new ApiError('invalid', 'You can run up to 20 offers. Switch one off first.');
  const weekdays = b.weekdays?.length && b.weekdays.length < 7 ? [...new Set(b.weekdays)].sort() : null;
  const r = await one<Row>(
    `insert into turf_offers as o (owner_id, name, percent, venue_ids, weekdays, start_min, end_min, starts_on, ends_on)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${COLS}`,
    [ownerId, b.name, b.percent, venueIds, weekdays, b.from ?? null, b.to ?? null, b.startsOn ?? null, b.endsOn ?? null],
  );
  await refresh(ownerId);
  return out(r!);
}

export async function updateOffer(ownerId: string, id: string, b: z.infer<typeof offerPatch>) {
  const r = await one<Row>(
    `update turf_offers o set active = coalesce($3, active), ends_on = case when $4::boolean then $5::date else ends_on end
      where id = $1 and owner_id = $2 returning ${COLS}`,
    [id, ownerId, b.active ?? null, b.endsOn !== undefined, b.endsOn ?? null],
  );
  if (!r) throw new ApiError('not_found', 'Offer not found.');
  await refresh(ownerId);
  return out(r);
}

/**
 * Change everything about an offer (the dashboard's Edit). Same checks as creating one. Bookings
 * already made keep the discount they got; prices change at once. `active` is left as it is.
 */
export async function editOffer(ownerId: string, id: string, b: z.infer<typeof offerInput>) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'Offer not found.');
  const mine = await ownVenues(ownerId);
  const venueIds = b.venueIds?.length ? [...new Set(b.venueIds)] : null;
  if (venueIds?.some((v) => !mine.includes(v))) throw new ApiError('not_found', 'Turf not found.');
  const weekdays = b.weekdays?.length && b.weekdays.length < 7 ? [...new Set(b.weekdays)].sort() : null;
  const r = await one<{ id: string }>(
    `update turf_offers set name = $3, percent = $4, venue_ids = $5, weekdays = $6, start_min = $7, end_min = $8,
            starts_on = $9, ends_on = $10
      where id = $1 and owner_id = $2 returning id`,
    [id, ownerId, b.name, b.percent, venueIds, weekdays, b.from ?? null, b.to ?? null, b.startsOn ?? null, b.endsOn ?? null],
  );
  if (!r) throw new ApiError('not_found', 'Offer not found.');
  await refresh(ownerId);
  return (await listOffers(ownerId)).items.find((o) => o.id === id)!;
}

/** Delete an unused offer; one that bookings got is switched off instead (their record stays). */
export async function deleteOffer(ownerId: string, id: string) {
  const used = await one<{ n: number }>('select count(*)::int n from bookings b join turf_offers o on o.id = b.offer_id where o.id = $1 and o.owner_id = $2', [id, ownerId]);
  const r = used!.n
    ? await one<{ id: string }>('update turf_offers set active = false where id = $1 and owner_id = $2 returning id', [id, ownerId])
    : await one<{ id: string }>('delete from turf_offers where id = $1 and owner_id = $2 returning id', [id, ownerId]);
  if (!r) throw new ApiError('not_found', 'Offer not found.');
  await refresh(ownerId);
  return { ok: true, switchedOff: !!used!.n };
}
