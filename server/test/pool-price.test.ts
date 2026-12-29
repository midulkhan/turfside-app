/** Pool prices: alone, with a turf booking up to the partner's limit, and packages. Poisha. */
import { describe, expect, it } from 'vitest';

import { poolPrice } from '../src/services/pools';

const P = { price: 20_000, turfPrice: 10_000, turfLimit: 14 };
const total = (...a: Parameters<typeof poolPrice>) => poolPrice(...a).total / 100;

describe('pool prices', () => {
  it('the pool alone is the normal price', () => {
    expect(total(P, 6)).toBe(1200);
    expect(poolPrice(P, 6)).toMatchObject({ turfPeople: 0, lines: [{ people: 6, each: 20_000, amount: 120_000 }] });
  });
  it('with a turf booking: the lower price up to the limit, then the normal one', () => {
    expect(total(P, 8, { turf: true })).toBe(800);
    expect(total(P, 14, { turf: true })).toBe(1400);
    expect(total(P, 16, { turf: true })).toBe(1400 + 400);
    // 10 already came at the lower price on the same turf booking.
    expect(poolPrice(P, 6, { turf: true, used: 10 })).toMatchObject({ total: (4 * 100 + 2 * 200) * 100, turfPeople: 4 });
    expect(total(P, 3, { turf: true, used: 20 })).toBe(600);
  });
  it('no limit = everyone; no lower price = the normal price', () => {
    expect(total({ ...P, turfLimit: null }, 40, { turf: true })).toBe(4000);
    expect(total({ price: 20_000, turfPrice: null, turfLimit: null }, 3, { turf: true })).toBe(600);
    expect(total({ ...P, turfPrice: 0 }, 5, { turf: true })).toBe(0); // free with a turf booking
  });
  it('a package covers its people; the rest follow the limit, which counts everyone', () => {
    const pkg = { name: 'Turf + pool', price: 350_000, people: 10 };
    expect(total(P, 10, { pkg })).toBe(3500);
    expect(total(P, 7, { pkg })).toBe(3500); // fewer people, the same package
    expect(total(P, 12, { pkg })).toBe(3700);
    expect(total(P, 16, { pkg })).toBe(3500 + 4 * 100 + 2 * 200);
    expect(poolPrice(P, 16, { pkg }).turfPeople).toBe(14);
  });
});
