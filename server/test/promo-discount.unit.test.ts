/** Promo codes take off whole taka, so the cart lines, the total and the bKash amount agree. */
import { describe, expect, it } from 'vitest';

import { promoDiscount } from '../src/services/promos';

describe('promoDiscount', () => {
  it('rounds a percent off to the whole taka', () => {
    expect(promoDiscount(125_000, { kind: 'percent', value: 15 })).toBe(18_800); // ৳187.50 → ৳188
    expect(promoDiscount(120_000, { kind: 'percent', value: 10 })).toBe(12_000);
    expect(promoDiscount(99_900, { kind: 'percent', value: 7 })).toBe(7_000); // ৳69.93 → ৳70
  });
  it('takes an amount off, at most 90% of the cart in whole taka', () => {
    expect(promoDiscount(120_000, { kind: 'amount', value: 20_000 })).toBe(20_000);
    expect(promoDiscount(125_050, { kind: 'amount', value: 500_000 })).toBe(112_500); // 90% = ৳1,125.45 → ৳1,125
  });
  it('is nothing without a code', () => {
    expect(promoDiscount(120_000, null)).toBe(0);
  });
});
