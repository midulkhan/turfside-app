import { z } from 'zod';

import { cacheDel } from '../cache';
import { one } from '../db';
import { ApiError } from '../errors';
import { reviewsCacheKey } from './reviews';

/**
 * The turf's public reply to a review, from the TurfSides Partner app. Shown under the review in
 * the player app. One per review; sending an empty reply removes it. Owners only (not staff).
 */
export const replyInput = z.object({ text: z.string().trim().max(1000, 'Keep the reply under 1000 characters.').default('') });

export async function replyToReview(ownerId: string, reviewId: string, text: string) {
  if (!/^[0-9a-f-]{36}$/i.test(reviewId)) throw new ApiError('not_found', 'Review not found.');
  const r = await one<{ id: string; venue_id: string; owner_reply: string | null; owner_reply_at: Date | null }>(
    `update reviews r set owner_reply = nullif($3, ''), owner_reply_at = case when $3 = '' then null else now() end
       from venues v where v.id = r.venue_id and r.id = $1 and v.owner_id = $2
     returning r.id, r.venue_id, r.owner_reply, r.owner_reply_at`,
    [reviewId, ownerId, text],
  );
  if (!r) throw new ApiError('not_found', 'Review not found.');
  await cacheDel(reviewsCacheKey(r.venue_id));
  return { id: r.id, reply: r.owner_reply ? { text: r.owner_reply, at: r.owner_reply_at } : null };
}
