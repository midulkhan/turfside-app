/** Only a clear answer from bKash proves a payment wasn't taken; errors and gaps prove nothing. */
import { describe, expect, it } from 'vitest';

import { isDefinitelyUnpaid } from '../src/lib/bkash';

describe('isDefinitelyUnpaid', () => {
  it('a successful status answer naming another state', () => {
    for (const transactionStatus of ['Initiated', 'Cancelled', 'Failed', 'Expired'])
      expect(isDefinitelyUnpaid({ statusCode: '0000', transactionStatus }), transactionStatus).toBe(true);
  });
  it('never an error answer, a missing state, Completed, or no answer', () => {
    expect(isDefinitelyUnpaid({ statusCode: '2056', statusMessage: 'Invalid Payment State' })).toBe(false);
    expect(isDefinitelyUnpaid({ statusCode: '9999', transactionStatus: 'Initiated' })).toBe(false);
    expect(isDefinitelyUnpaid({ statusCode: '0000' })).toBe(false);
    expect(isDefinitelyUnpaid({ statusCode: '0000', transactionStatus: 'Completed' })).toBe(false);
    expect(isDefinitelyUnpaid({})).toBe(false);
    expect(isDefinitelyUnpaid(null)).toBe(false);
  });
});
