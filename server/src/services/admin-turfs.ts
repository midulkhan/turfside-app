/**
 * Admin: the platform at a glance, turfs (approve, take off, put back) and partners (turf owners).
 * Reads across every owner; every change is written to audit_log by the caller's admin id.
 * Money is integer poisha.
 */
import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';

import { audit, type AdminAuth } from './admin-auth';
import { overview } from './admin-money';
import { invalidateVenue, photoUrl } from './venues';

const actorId = (by: AdminAuth) => (by.sessionId ? by.adminId : null);
const num = (v: unknown) => Number(v ?? 0);

// ── Settings ────────────────────────────────────────────────────────────────

export async function getSettings() {
  const rows = await q<{ key: string; value: unknown }>('select key, value from platform_settings');
  const m = new Map(rows.map((r) => [r.key, r.value]));
  return { turfApproval: m.get('turf_approval') === true };
}

export const settingsInput = z.object({ turfApproval: z.boolean().optional() });
export async function setSettings(by: AdminAuth, input: z.infer<typeof settingsInput>) {
  if (input.turfApproval !== undefined) {
    await q(
      `insert into platform_settings (key, value, updated_at, updated_by) values ('turf_approval', $1, now(), $2)
       on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
      [JSON.stringify(input.turfApproval), actorId(by)],
    );
    await audit(actorId(by), 'admin.settings', 'platform', 'turf_approval', { turfApproval: input.turfApproval });
  }
  return getSettings();
}

// ── Overview ────────────────────────────────────────────────────────────────

/** Today in Dhaka, and the last 7 days. */
export async function stats() {
  const r = await one<Record<string, string>>(
    `with d as (select (now() at time zone 'Asia/Dhaka')::date today)
     select
       (select count(*) from users where deleted_at is null) players,
       (select count(*) from users where deleted_at is null and created_at > now() - interval '7 days') players_new,
       (select count(*) from owners o where deleted_at is null and not exists (select 1 from owner_staff s where s.staff_id = o.id)) partners,
       (select count(*) from owners o where deleted_at is null and created_at > now() - interval '7 days' and not exists (select 1 from owner_staff s where s.staff_id = o.id)) partners_new,
       (select count(*) from venues where status = 'published') turfs_live,
       (select count(*) from venues where status = 'pending' and admin_hold_at is null) turfs_waiting,
       (select count(*) from venues where admin_hold_at is not null and status <> 'suspended') turfs_held,
       (select count(*) from bookings b, d where b.day = d.today and b.status in ('confirmed','checked_in','completed')) bookings_today,
       (select count(*) from bookings where created_at > now() - interval '7 days' and status in ('confirmed','checked_in','completed') and source <> 'walkin') bookings_week,
       (select count(*) from bookings where created_at > now() - interval '7 days' and status in ('confirmed','checked_in','completed') and source = 'walkin') walkins_week,
       (select coalesce(sum(amount), 0) from payments where status = 'completed' and updated_at > now() - interval '7 days') paid_week,
       (select count(*) from payments where status = 'refund_required') refunds_waiting,
       (select coalesce(sum(coalesce(refund_amount, amount)), 0) from payments where status = 'refund_required') refunds_waiting_amount,
       (select count(distinct review_id) from review_reports where resolved_at is null) reports_open`,
  );
  const days = await q<{ day: string; bookings: string; paid: string }>(
    `with days as (select g::date as d from generate_series((now() at time zone 'Asia/Dhaka')::date - 13, (now() at time zone 'Asia/Dhaka')::date, interval '1 day') g)
     select to_char(days.d, 'YYYY-MM-DD') as day,
            (select count(*) from bookings b where b.day = days.d and b.status in ('confirmed','checked_in','completed')) as bookings,
            (select coalesce(sum(p.amount), 0) from payments p where p.status = 'completed' and (p.updated_at at time zone 'Asia/Dhaka')::date = days.d) as paid
       from days order by days.d`,
  );
  return {
    unit: 'poisha' as const,
    players: { total: num(r?.players), newThisWeek: num(r?.players_new) },
    partners: { total: num(r?.partners), newThisWeek: num(r?.partners_new) },
    turfs: { live: num(r?.turfs_live), waiting: num(r?.turfs_waiting), held: num(r?.turfs_held) },
    bookings: { today: num(r?.bookings_today), appThisWeek: num(r?.bookings_week), walkinsThisWeek: num(r?.walkins_week) },
    paidThisWeek: num(r?.paid_week),
    refundsWaiting: { count: num(r?.refunds_waiting), amount: num(r?.refunds_waiting_amount) },
    reportsOpen: num(r?.reports_open),
    days: days.map((d) => ({ day: d.day, bookings: num(d.bookings), paid: num(d.paid) })),
    settings: await getSettings(),
    money: await overview(),
  };
}

// ── Turfs ───────────────────────────────────────────────────────────────────

/** What the admin sees for a turf's state. 'removed' = the owner archived or deleted it. */
const STATE = `case when v.status = 'suspended' then 'removed'
                    when v.admin_hold_at is not null then 'held'
                    when v.status = 'pending' then 'waiting'
                    when v.status = 'published' then 'live'
                    else 'draft' end`;

export const venuesQuery = z.object({
  state: z.enum(['all', 'live', 'waiting', 'held', 'draft', 'removed']).default('all'),
  q: z.string().trim().max(80).optional(),
  ownerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(30),
});

type VenueListRow = {
  id: string;
  name: string;
  area: string;
  city: string;
  state: string;
  short_code: string | null;
  ref_no: number | null;
  rating: string;
  review_count: number;
  booking_paused: boolean;
  owner_id: string | null;
  owner_name: string | null;
  photo: string | null;
  bookings_30d: string;
  created_at: Date;
  first_published_at: Date | null;
  approved_at: Date | null;
  admin_hold_at: Date | null;
  admin_hold_reason: string | null;
  total: string;
};

const venueItem = (r: VenueListRow) => ({
  id: r.id,
  name: r.name,
  area: r.area,
  city: r.city,
  state: r.state as 'live' | 'waiting' | 'held' | 'draft' | 'removed',
  shortCode: r.short_code,
  refNo: r.ref_no,
  rating: Number(r.rating),
  reviewCount: r.review_count,
  bookingPaused: r.booking_paused,
  owner: r.owner_id ? { id: r.owner_id, name: r.owner_name } : null,
  photo: r.photo ? photoUrl(r.photo) : null,
  bookings30d: num(r.bookings_30d),
  createdAt: r.created_at,
  firstPublishedAt: r.first_published_at,
  approvedAt: r.approved_at,
  hold: r.admin_hold_at ? { at: r.admin_hold_at, reason: r.admin_hold_reason } : null,
});

const VENUE_LIST = `
  select v.id, v.name, v.area, v.city, ${STATE} state, v.short_code, v.ref_no, v.rating, v.review_count, v.booking_paused,
         v.owner_id, o.name owner_name, v.created_at, v.first_published_at, v.approved_at, v.admin_hold_at, v.admin_hold_reason,
         (select url from venue_photos ph where ph.venue_id = v.id order by position limit 1) photo,
         (select count(*) from bookings b where b.venue_id = v.id and b.created_at > now() - interval '30 days' and b.status in ('confirmed','checked_in','completed')) bookings_30d,
         count(*) over () total
    from venues v left join owners o on o.id = v.owner_id`;

export async function listVenues(f: z.infer<typeof venuesQuery>) {
  const like = f.q ? `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  const rows = await q<VenueListRow>(
    `${VENUE_LIST}
      where ($1 = 'all' or ${STATE} = $1)
        and ($2::text is null or v.name ilike $2 or v.area ilike $2 or v.id = $3 or v.short_code = upper($3) or v.ref_no::text = $3 or o.name ilike $2 or o.email ilike $2)
        and ($4::uuid is null or v.owner_id = $4)
      order by case when ${STATE} = 'waiting' then 0 else 1 end, v.created_at desc
      limit $5 offset $6`,
    [f.state, like, f.q ?? null, f.ownerId ?? null, f.size, (f.page - 1) * f.size],
  );
  return { items: rows.map(venueItem), total: num(rows[0]?.total), page: f.page, size: f.size };
}

export async function getVenue(id: string) {
  const r = await one<VenueListRow & { address: string; lat: number; lng: number; formats: string[]; sports: string[]; about: string; map_url: string | null; owner_email: string | null; owner_phone: string | null }>(
    `${VENUE_LIST.replace('select v.id,', 'select v.address, v.lat, v.lng, v.formats, v.sports, v.about, v.map_url, o.email owner_email, o.phone owner_phone, v.id,')} where v.id = $1`,
    [id],
  );
  if (!r) throw new ApiError('not_found', 'Turf not found.');
  const photos = await q<{ url: string }>('select url from venue_photos where venue_id = $1 order by position', [id]);
  const b = await one<Record<string, string>>(
    `select count(*) filter (where status in ('confirmed','checked_in','completed')) done,
            count(*) filter (where status = 'cancelled') cancelled,
            count(*) filter (where status in ('confirmed','checked_in') and day >= (now() at time zone 'Asia/Dhaka')::date) upcoming
       from bookings where venue_id = $1`,
    [id],
  );
  const history = await q<{ action: string; at: Date; data: unknown; admin_name: string | null }>(
    `select l.action, l.at, l.data, a.name admin_name from audit_log l left join admins a on a.id = l.actor_id
      where l.entity = 'venue' and l.entity_id = $1 and l.action like 'admin.%' order by l.id desc limit 20`,
    [id],
  );
  return {
    ...venueItem(r),
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    mapUrl: r.map_url,
    formats: r.formats,
    sports: r.sports,
    about: r.about,
    photos: photos.map((p) => photoUrl(p.url)),
    owner: r.owner_id ? { id: r.owner_id, name: r.owner_name, email: r.owner_email, phone: r.owner_phone } : null,
    bookings: { done: num(b?.done), cancelled: num(b?.cancelled), upcoming: num(b?.upcoming) },
    history: history.map((h) => ({ action: h.action, at: h.at, data: h.data, adminName: h.admin_name })),
  };
}

/** Approve a turf: if its owner has published it, it goes live now. */
export async function approveVenue(by: AdminAuth, id: string) {
  const r = await one<{ status: string }>(
    `update venues set approved_at = coalesce(approved_at, now()), status = case when status = 'pending' and admin_hold_at is null then 'published' else status end,
            first_published_at = case when status = 'pending' and admin_hold_at is null then coalesce(first_published_at, now()) else first_published_at end
      where id = $1 and status <> 'suspended' returning status`,
    [id],
  );
  if (!r) throw new ApiError('not_found', 'Turf not found.');
  await audit(actorId(by), 'admin.venue_approve', 'venue', id, {});
  await invalidateVenue(id);
  return getVenue(id);
}

export const holdInput = z.object({ reason: z.string().trim().min(3, 'Say why, in a few words.').max(300) });

/** Take a turf off the app. Bookings already made stay; nobody can book it, and the owner can't publish it. */
export async function holdVenue(by: AdminAuth, id: string, reason: string) {
  const r = await one<{ was: string }>(
    `update venues v set admin_hold_at = now(), admin_hold_reason = $2,
            status = case when v.status = 'published' then 'pending' else v.status end
       from (select status was from venues where id = $1) w
      where v.id = $1 and v.status <> 'suspended' returning w.was`,
    [id, reason],
  );
  if (!r) throw new ApiError('not_found', 'Turf not found.');
  // Remember it was live, so putting it back makes it live again.
  await audit(actorId(by), 'admin.venue_hold', 'venue', id, { reason, wasLive: r.was === 'published' });
  await invalidateVenue(id);
  return getVenue(id);
}

/** Put a held turf back: live again if it was live (or its owner published it meanwhile). */
export async function releaseVenue(by: AdminAuth, id: string) {
  const r = await one<{ id: string }>(
    `update venues set admin_hold_at = null, admin_hold_reason = null,
            status = case when status = 'pending' then 'published' else status end
      where id = $1 and admin_hold_at is not null and status <> 'suspended' returning id`,
    [id],
  );
  if (!r) throw new ApiError('conflict', 'This turf isn’t held.');
  await audit(actorId(by), 'admin.venue_release', 'venue', id, {});
  await invalidateVenue(id);
  return getVenue(id);
}

// ── Partners (turf owners; staff accounts are listed under their owner) ────

export const ownersQuery = z.object({
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(30),
});

type OwnerListRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  created_at: Date;
  turfs: string;
  turfs_live: string;
  staff: string;
  bookings_30d: string;
  blocked_at: Date | null;
  blocked_reason: string | null;
  total: string;
};
const ownerItem = (r: OwnerListRow) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  phone: r.phone,
  createdAt: r.created_at,
  turfs: num(r.turfs),
  turfsLive: num(r.turfs_live),
  staff: num(r.staff),
  bookings30d: num(r.bookings_30d),
  blocked: r.blocked_at ? { at: r.blocked_at, reason: r.blocked_reason ?? '' } : null,
});
const OWNER_LIST = `
  select o.id, o.name, o.email, o.phone, o.created_at, o.blocked_at, o.blocked_reason,
         (select count(*) from venues v where v.owner_id = o.id and v.status <> 'suspended') turfs,
         (select count(*) from venues v where v.owner_id = o.id and v.status = 'published') turfs_live,
         (select count(*) from owner_staff s where s.owner_id = o.id) staff,
         (select count(*) from bookings b join venues v on v.id = b.venue_id where v.owner_id = o.id and b.created_at > now() - interval '30 days' and b.status in ('confirmed','checked_in','completed')) bookings_30d,
         count(*) over () total
    from owners o
   where o.deleted_at is null and not exists (select 1 from owner_staff s where s.staff_id = o.id)`;

export async function listOwners(f: z.infer<typeof ownersQuery>) {
  const like = f.q ? `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  // Phones are stored as 1XXXXXXXXX: drop a typed 0 or 880 in front.
  const digits = /^[\d\s+()-]{6,}$/.test(f.q ?? '') ? f.q!.replace(/\D/g, '').replace(/^(880|0)/, '') : '';
  const rows = await q<OwnerListRow>(
    `${OWNER_LIST} and ($1::text is null or o.name ilike $1 or o.email ilike $1 or ($2::text is not null and o.phone like $2))
      order by o.created_at desc limit $3 offset $4`,
    [like, digits ? `%${digits}%` : null, f.size, (f.page - 1) * f.size],
  );
  return { items: rows.map(ownerItem), total: num(rows[0]?.total), page: f.page, size: f.size };
}

export async function getOwner(id: string) {
  const r = await one<OwnerListRow>(`${OWNER_LIST} and o.id = $1`, [id]);
  if (!r) throw new ApiError('not_found', 'Partner not found.');
  const staff = await q<{ id: string; name: string; email: string | null; added_at: Date }>(
    'select o.id, o.name, o.email, s.added_at from owner_staff s join owners o on o.id = s.staff_id where s.owner_id = $1 order by s.added_at',
    [id],
  );
  const turfs = await listVenues({ state: 'all', ownerId: id, page: 1, size: 100 });
  return {
    ...ownerItem(r),
    staffMembers: staff.map((s) => ({ id: s.id, name: s.name, email: s.email, addedAt: s.added_at })),
    turfList: turfs.items,
  };
}
