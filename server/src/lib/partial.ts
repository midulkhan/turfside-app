/**
 * Partial payment at checkout: a fixed amount per slot in the app (the turf's own, 500 tk unless
 * the owner changed it), the rest at the turf. Owners can also switch it off. Amounts are poisha.
 * Commission is still on the full price (see migration 032).
 */
export const PARTIAL_PER_SLOT = 50_000;

export type PayMode = 'full' | 'partial';
/** A turf's part-payment setting (venues.advance_enabled / advance_per_slot). */
export type Advance = { enabled: boolean; perSlot: number };
export const DEFAULT_ADVANCE: Advance = { enabled: true, perSlot: PARTIAL_PER_SLOT };

/** What a slot of `total` costs now: all of it, or the per-slot amount (never more than its price). */
export const payNow = (total: number, mode: PayMode, perSlot = PARTIAL_PER_SLOT) => (mode === 'partial' ? Math.min(total, perSlot) : total);

/** For checkout: whether partial is offered and makes a difference, and what it means for these slot prices. */
export function partialQuote(slotTotals: number[], a: Advance = DEFAULT_ADVANCE) {
  const total = slotTotals.reduce((t, x) => t + x, 0);
  const now = slotTotals.reduce((t, x) => t + payNow(x, 'partial', a.perSlot), 0);
  return { available: a.enabled && now < total, perSlot: a.perSlot, now, atTurf: total - now };
}

/** The setting from a venue row (older rows / caches without the columns get the default). */
export const advanceOf = (v: { advance_enabled?: boolean | null; advance_per_slot?: number | string | null }): Advance => ({
  enabled: v.advance_enabled ?? true,
  perSlot: v.advance_per_slot == null ? PARTIAL_PER_SLOT : Number(v.advance_per_slot),
});
