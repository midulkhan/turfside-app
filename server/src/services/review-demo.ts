/**
 * The store-review demo accounts (Google Play / Apple reviewers): playreview@turfsides.com, signed in
 * with the fixed code in review_logins (057/058 partner app, 059 player app). Runs after migrations on every start:
 *  - makes the player account if it isn't there (player app review),
 *  - makes the owner account if it isn't there,
 *  - gives it one DRAFT turf (players never see it) with photos, hours and prices,
 *  - keeps a few walk-in bookings in the coming days, so Today and Bookings are never empty,
 *  - gives it one staff member (a demo account nobody signs in to), so Team isn't empty.
 *  - takes any turf of its that is live off players' lists (it may only have drafts, see assertMayPublish).
 * Everything goes through the normal owner services, so it is exactly what an owner would make.
 */
import { one, q } from '../db';
import { addDays, dhakaToday } from '../lib/time';
import { createVenue, venueInput } from './owner';
import { createWalkin, walkinInput } from './owner-dash';
import { invalidateVenue } from './venues';

export const REVIEW_EMAIL = 'playreview@turfsides.com';
const PHONE = '1999000001'; // owner account
const PLAYER_PHONE = '1999000002'; // player account
const STAFF = { name: 'Sadia Akter (demo staff)', email: 'review-staff@turfsides.com' };

const TURF = {
  name: 'Demo Turf (review)',
  area: 'Gulshan',
  city: 'Dhaka',
  address: 'Road 90, Gulshan 2, Dhaka 1212',
  lat: 23.7925,
  lng: 90.4148,
  formats: ['5-a-side', '6-a-side'],
  floodlit: true,
  amenities: ['Floodlights', 'Changing room', 'Parking', 'Drinking water'],
  rules: ['Arrive 15 minutes early', 'Turf boots or flat trainers only'],
  about: 'A demo turf for the store review. It is a draft, so players never see it.',
  schedule: { opens: '06:00', closes: '23:00', sessionMinutes: 60, breakMinutes: 0 },
  pricing: { hourly: 2000, byWeekday: { fri: 2500, sat: 2500 } },
  photos: ['/static/seed/venue-floodlit.webp', '/static/seed/venue-arena.webp', '/static/seed/venue-evening.webp'],
  status: 'draft',
};

const GUESTS: [string, string][] = [
  ['Rahim Uddin', '01711000001'],
  ['Karim FC', '01811000002'],
  ['Nabil Hasan', '01911000003'],
  ['Office League', '01611000004'],
];

/** The player app's review account: a plain player with no bookings of its own. */
async function ensureReviewPlayer(log: (m: string) => void) {
  const listed = await one<{ ok: boolean }>(
    "select true ok from review_logins where realm = 'player' and email_canonical = ts_canonical_email($1)",
    [REVIEW_EMAIL],
  );
  if (!listed) return;
  if (await one('select 1 from users where email_canonical = ts_canonical_email($1) and deleted_at is null', [REVIEW_EMAIL])) return;
  const made = await one<{ id: string }>(
    `insert into users (name, phone, email, password_hash, roles) values ('Play Review', $2, $1, null, '{player}')
     on conflict do nothing returning id`,
    [REVIEW_EMAIL, PLAYER_PHONE],
  );
  log(made ? 'review demo: player account created' : 'review demo: could not create the player (phone or email taken)');
}

/**
 * One staff member on the review owner's team. Made directly (not via addStaff) so no invite email
 * goes out; the account has no password and no review code, so nobody can sign in to it.
 */
async function ensureReviewStaff(ownerId: string, log: (m: string) => void) {
  if (await one('select 1 from owner_staff where owner_id = $1', [ownerId])) return;
  let staff = await one<{ id: string }>('select id from owners where email_canonical = ts_canonical_email($1) and deleted_at is null', [STAFF.email]);
  staff ??= await one<{ id: string }>(
    'insert into owners (name, email, password_hash) values ($1, $2, null) on conflict do nothing returning id',
    [STAFF.name, STAFF.email],
  );
  if (!staff) return log('review demo: could not create the staff account');
  const linked = await one(
    `insert into owner_staff (staff_id, owner_id) select $1, $2
      where not exists (select 1 from venues where owner_id = $1) on conflict (staff_id) do nothing returning staff_id`,
    [staff.id, ownerId],
  );
  if (linked) log('review demo: staff member added');
}

export async function ensureReviewDemo(log: (m: string) => void = () => {}) {
  await ensureReviewPlayer(log);
  const listed = await one<{ ok: boolean }>(
    "select true ok from review_logins where realm = 'owner' and email_canonical = ts_canonical_email($1)",
    [REVIEW_EMAIL],
  );
  if (!listed) return;

  let owner = await one<{ id: string }>('select id from owners where email_canonical = ts_canonical_email($1) and deleted_at is null', [REVIEW_EMAIL]);
  if (!owner) {
    owner = await one<{ id: string }>(
      `insert into owners (name, phone, email, password_hash) values ('Play Review', $2, $1, null)
       on conflict do nothing returning id`,
      [REVIEW_EMAIL, PHONE],
    );
    if (!owner) return log('review demo: could not create the owner (phone or email taken)');
    log('review demo: owner account created');
  }

  const hidden = await q<{ id: string }>("update venues set status = 'draft' where owner_id = $1 and status = 'published' returning id", [owner.id]);
  for (const h of hidden) await invalidateVenue(h.id);
  if (hidden.length) log(`review demo: ${hidden.length} live turf(s) set back to draft`);

  let venue = await one<{ id: string }>("select id from venues where owner_id = $1 and status <> 'suspended' order by created_at limit 1", [owner.id]);
  if (!venue) {
    venue = await createVenue(owner.id, venueInput.parse(TURF));
    log('review demo: draft turf created');
  }

  await ensureReviewStaff(owner.id, log);

  // Walk-ins today and the next two days, unless some are already there.
  const today = dhakaToday();
  const upcoming = await one<{ n: number }>(
    "select count(*)::int n from bookings where venue_id = $1 and source = 'walkin' and status <> 'cancelled' and day >= $2::date",
    [venue.id, today],
  );
  if ((upcoming?.n ?? 0) >= 3) return;
  const plan: [number, number[]][] = [
    [0, [1140]], // today 19:00
    [0, [1260]], // today 21:00
    [1, [1080, 1140]], // tomorrow 18:00–20:00
    [2, [1200]], // in two days 20:00
  ];
  for (const [i, [d, starts]] of plan.entries()) {
    const [name, phone] = GUESTS[i % GUESTS.length]!;
    try {
      await createWalkin(
        owner.id,
        walkinInput.parse({ venueId: venue.id, day: addDays(today, d), starts, guestName: name, guestPhone: phone, guestEmail: REVIEW_EMAIL }),
      );
    } catch {
      // A slot already taken or in the past: skip it.
    }
  }
  log('review demo: walk-ins added');
}
