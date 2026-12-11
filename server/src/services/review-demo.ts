/**
 * The store-review demo account (Google Play / Apple reviewers): playreview@turfsides.com, signed in
 * with the fixed code in review_logins (057/058). Runs after migrations on every start:
 *  - makes the owner account if it isn't there,
 *  - gives it one DRAFT turf (players never see it) with photos, hours and prices,
 *  - keeps a few walk-in bookings in the coming days, so Today and Bookings are never empty.
 * Everything goes through the normal owner services, so it is exactly what an owner would make.
 */
import { one } from '../db';
import { addDays, dhakaToday } from '../lib/time';
import { createVenue, venueInput } from './owner';
import { createWalkin, walkinInput } from './owner-dash';

export const REVIEW_EMAIL = 'playreview@turfsides.com';
const PHONE = '1999000001';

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
  photos: [
    'https://images.turfsides.com/venues/1d85c7b4-3c44-4b1b-ab34-3b8f246ebaef/8b1fa25d-ad3f-4580-a5f2-657fd70a573f.webp',
    'https://images.turfsides.com/venues/1d85c7b4-3c44-4b1b-ab34-3b8f246ebaef/a125d3ca-4de3-479a-9753-603cb358c6df.webp',
    'https://images.turfsides.com/venues/1d85c7b4-3c44-4b1b-ab34-3b8f246ebaef/a7fed785-8e39-44cb-8c27-69824d156a4d.webp',
  ],
  status: 'draft',
};

const GUESTS: [string, string][] = [
  ['Rahim Uddin', '01711000001'],
  ['Karim FC', '01811000002'],
  ['Nabil Hasan', '01911000003'],
  ['Office League', '01611000004'],
];

export async function ensureReviewDemo(log: (m: string) => void = () => {}) {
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

  let venue = await one<{ id: string }>("select id from venues where owner_id = $1 and status <> 'suspended' order by created_at limit 1", [owner.id]);
  if (!venue) {
    venue = await createVenue(owner.id, venueInput.parse(TURF));
    log('review demo: draft turf created');
  }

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
