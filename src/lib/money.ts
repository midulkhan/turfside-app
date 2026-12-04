/**
 * Money is always handled as integer poisha (1 taka = 100 poisha), never floats.
 * The client only formats amounts; every payable amount comes from the server.
 */
export type Poisha = number & { readonly __brand?: 'poisha' };

const grouping = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const withPoisha = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "৳1,500", or with the poisha when there are any ("৳1,562.50": what bKash charges). */
export function formatTaka(amount: Poisha): string {
  if (!Number.isSafeInteger(amount)) return '৳—';
  if (amount < 0) return `−${formatTaka(-amount as Poisha)}`; // a discount line
  return amount % 100 ? `৳${withPoisha.format(amount / 100)}` : `৳${grouping.format(amount / 100)}`;
}

export const taka = (t: number): Poisha => Math.round(t * 100);

/**
 * "Starting at": the cheapest thing bookable in the next 7 days (server rule). Turfs that price each
 * session show that session's price and length; same-length turfs show a price per hour.
 */
export type StartingPrice = { per: 'session'; amount: Poisha; minutes: number } | { per: 'hour'; amount: Poisha };

/** Older servers only send `hourlyFrom`: read that as per hour. */
export const startingPriceOf = (v: { startingPrice?: StartingPrice | null; hourlyFrom: Poisha }): StartingPrice =>
  v.startingPrice ?? { per: 'hour', amount: v.hourlyFrom };

/** What the price is for: one hour is "hr", any other session length in minutes. Short: "hr", "90 min", "120 min". Long: "hour", "90-min session". */
export function priceUnit(p: StartingPrice, style: 'short' | 'long' = 'short') {
  if (p.per === 'hour' || p.minutes === 60) return style === 'short' ? 'hr' : 'hour'; // a 1-hour session reads as /hr
  return style === 'short' ? `${p.minutes} min` : `${p.minutes}-min session`;
}
