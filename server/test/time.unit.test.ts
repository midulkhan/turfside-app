/**
 * Day keys must be real dates, a late session is shown on the calendar day it happens, and an
 * offer window covers a late session however either side writes midnight.
 */
import { describe, expect, it } from 'vitest';

import { instant, isDayKey, offerOn, onCalendar, type Offer } from '../src/lib/time';

describe('isDayKey', () => {
  it('takes real dates only', () => {
    expect(isDayKey('2026-12-04')).toBe(true);
    expect(isDayKey('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '2027-02-29', '2026-12-4', '04-12-2026', '2026-12-04T00:00', '']) {
      expect(isDayKey(bad), bad).toBe(false);
    }
  });
});

describe('onCalendar', () => {
  it('moves a session past midnight to the next calendar day, same instant', () => {
    const late = { day: '2026-12-31', start: 1500, end: 1560, id: 'x' };
    const shown = onCalendar(late);
    expect(shown).toEqual({ day: '2027-01-01', start: 60, end: 120, id: 'x' });
    expect(instant(shown.day, shown.start).getTime()).toBe(instant(late.day, late.start).getTime());
  });
  it('leaves sessions before midnight alone, even ones that end after it', () => {
    const t = { day: '2026-12-04', start: 1380, end: 1470 };
    expect(onCalendar(t)).toBe(t);
  });
});

describe('offerOn with late sessions', () => {
  const offer = (from: number, to: number): Offer => ({ id: 'o', percent: 20, weekdays: null, from, to, startsOn: null, endsOn: null });
  it('a 00:00–02:00 window covers a 1:00 AM session stored as 1500', () => {
    expect(offerOn({ offers: [offer(0, 120)] }, '2026-12-04', { start: 1500 })?.id).toBe('o');
  });
  it('a 23:00–26:00 window covers a 1:00 AM session stored as 60', () => {
    expect(offerOn({ offers: [offer(1380, 1560)] }, '2026-12-04', { start: 60 })?.id).toBe('o');
  });
  it('still skips sessions outside the window', () => {
    expect(offerOn({ offers: [offer(0, 120)] }, '2026-12-04', { start: 1320 })).toBeNull();
    expect(offerOn({ offers: [offer(1380, 1560)] }, '2026-12-04', { start: 600 })).toBeNull();
  });
});
