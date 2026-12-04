/**
 * A weekday's own sessions can run past the turf's usual hours. The window used for what's booked,
 * the owner's day sheet and whole-day closures goes by that day's sessions, so a late booking shows
 * as booked and a whole-day closure covers it.
 */
import { describe, expect, it } from 'vitest';

import { dayWindow, type VenueRow } from '../src/services/venues';

const FRI = '2026-12-04'; // dow 5
const TUE = '2026-12-01';
const base: VenueRow = {
  id: 'v', name: 'T', area: 'A', city: 'Dhaka', address: 'Addr', lat: 23.7, lng: 90.4, formats: ['5-a-side'], floodlit: false,
  amenities: [], rules: [], about: '', cancellation_policy: '', rating: '0', review_count: 0,
  open_min: 360, close_min: 1320, session_min: 90, break_min: 0, standard_hourly: 150_000, weekday_hourly: {}, special_dates: {},
  photos: null, pitch_id: 'p',
};

describe('dayWindow', () => {
  it('is the usual hours on a normal day', () => {
    expect(dayWindow(base, TUE)).toEqual({ from: 360, to: 1320 });
  });
  it('runs to the last session of a weekday that plays past midnight', () => {
    const v: VenueRow = {
      ...base,
      slot_mode: 'custom',
      slot_sets: [
        { id: 'a', name: 'Every day', live: true, days: null, slots: [{ start: 360, end: 1320 }] },
        { id: 'f', name: 'Friday late', live: true, days: [5], slots: [{ start: 1080, end: 1260 }, { start: 1350, end: 1440 }, { start: 1440, end: 1560 }] },
      ],
    };
    expect(dayWindow(v, FRI)).toEqual({ from: 360, to: 1560 });
    expect(dayWindow(v, TUE)).toEqual({ from: 360, to: 1320 });
  });
});
