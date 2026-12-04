import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';

/**
 * Add-ons: extras a turf sells with a booking (bibs, a match ball, water, a referee). Owners set
 * them per turf in the TurfSides Partner app; players pick them at checkout (see promos.ts,
 * `setCartAddons`). Prices in taka here, poisha in the database.
 */

type Row = { id: string; venue_id: string; name: string; price: string; active: boolean; sort: number };
const out = (r: Row) => ({ id: r.id, venueId: r.venue_id, name: r.name, price: Number(r.price) / 100, active: r.active, sort: r.sort });

export const addonInput = z.object({
  name: z.string().trim().min(2, 'Name the extra, e.g. Bibs.').max(60),
  price: z.number().positive('Enter a price.').max(100_000),
  active: z.boolean().default(true),
});
export const addonPatch = addonInput.partial().extend({ sort: z.number().int().min(0).max(1000).optional() });

async function ownedVenue(ownerId: string, venueId: string) {
  const v = await one<{ id: string }>('select id from venues where id = $1 and owner_id = $2', [venueId, ownerId]);
  if (!v) throw new ApiError('not_found', 'Turf not found.');
}

export async function listAddons(ownerId: string, venueId: string) {
  await ownedVenue(ownerId, venueId);
  const rows = await q<Row>('select * from venue_addons where venue_id = $1 order by sort, created_at', [venueId]);
  return { items: rows.map(out) };
}

export async function createAddon(ownerId: string, venueId: string, a: z.infer<typeof addonInput>) {
  await ownedVenue(ownerId, venueId);
  const n = await one<{ n: number }>('select count(*)::int n from venue_addons where venue_id = $1', [venueId]);
  if ((n?.n ?? 0) >= 20) throw new ApiError('invalid', 'A turf can have up to 20 extras.');
  const r = (await one<Row>(
    'insert into venue_addons (venue_id, name, price, active, sort) values ($1, $2, $3, $4, $5) returning *',
    [venueId, a.name, Math.round(a.price * 100), a.active, n?.n ?? 0],
  ))!;
  return out(r);
}

export async function updateAddon(ownerId: string, id: string, a: z.infer<typeof addonPatch>) {
  const r = await one<Row>(
    `update venue_addons x set name = coalesce($3, x.name), price = coalesce($4, x.price), active = coalesce($5, x.active), sort = coalesce($6, x.sort)
       from venues v where v.id = x.venue_id and v.owner_id = $2 and x.id = $1 returning x.*`,
    [id, ownerId, a.name ?? null, a.price == null ? null : Math.round(a.price * 100), a.active ?? null, a.sort ?? null],
  );
  if (!r) throw new ApiError('not_found', 'Extra not found.');
  return out(r);
}

/** Removed from sale (carts and bookings keep the name and price they were bought at). */
export async function deleteAddon(ownerId: string, id: string) {
  const r = await one('delete from venue_addons x using venues v where v.id = x.venue_id and v.owner_id = $2 and x.id = $1 returning x.id', [id, ownerId]);
  if (!r) throw new ApiError('not_found', 'Extra not found.');
  return { ok: true };
}

/** For checkout: what this turf sells. */
export async function venueAddons(venueId: string) {
  const rows = await q<Row>('select * from venue_addons where venue_id = $1 and active order by sort, created_at', [venueId]);
  return rows.map((r) => ({ id: r.id, name: r.name, price: Number(r.price) }));
}
