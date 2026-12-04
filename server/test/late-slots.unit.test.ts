/**
 * Just after midnight, last night's late sessions (stored on yesterday's business day with minutes
 * ≥ 1440) are still ahead: players can see and book them; the ones already played are gone.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildSlots, type VenueRow } from '../src/services/venues';

const v: VenueRow = {
  id: 'v', name: 'T', area: 'A', city: 'Dhaka', address: 'Addr', lat: 23.7, lng: 90.4, formats: ['5-a-side'], floodlit: true,
  amenities: [], rules: [], about: '', cancellation_policy: '', rating: '0', review_count: 0,
  // 6:00 PM to 2:00 AM, one-hour sessions.
  open_min: 1080, close_min: 1560, session_min: 60, break_min: 0, standard_hourly: 150_000, weekday_hourly: {}, special_dates: {},
  photos: null, pitch_id: 'p',
};

afterEach(() => vi.useRealTimers());

describe('late sessions after midnight', () => {
  it('at 00:30 in Dhaka, yesterday’s 1:00 AM session is open and earlier ones are gone', () => {
    // 2026-12-05 00:30 Dhaka = 2026-12-04 18:30 UTC.
    vi.useFakeTimers({ now: Date.parse('2026-12-04T18:30:00Z') });
    const slots = buildSlots(v, '2026-12-04', []);
    expect(slots.map((s) => s.start)).toEqual([1500]);
    expect(slots[0]).toMatchObject({ id: 'v:2026-12-04:1500', status: 'available' });
  });
  it('today still lists only sessions that haven’t started', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-04T15:30:00Z') }); // 21:30 Dhaka
    expect(buildSlots(v, '2026-12-04', []).map((s) => s.start)).toEqual([1320, 1380, 1440, 1500]);
  });
});
