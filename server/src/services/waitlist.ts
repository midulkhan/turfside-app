import { z } from 'zod';

import { one, q } from '../db';
import { ApiError } from '../errors';
import { dhakaToday, instant, isDayKey } from '../lib/time';

/**
 * Waitlist for booked sessions (player app). The player asks to hear when a session frees up;
 * a database trigger (migration 045) tells everyone waiting when it does, and takes them off.
 */

export const waitInput = z.object({
  day: z.string().refine(isDayKey, 'Pick a date.'),
  start: z.number().int().min(0).max(2880),
});

const MAX_PER_PLAYER = 10;

export async function joinWaitlist(userId: string, venueId: string, w: z.infer<typeof waitInput>) {
  const v = await one<{ id: string; pitch_id: string }>(
    "select v.id, p.id pitch_id from venues v join pitches p on p.venue_id = v.id where v.id = $1 and v.status = 'published' order by p.id limit 1",
    [venueId],
  );
  if (!v) throw new ApiError('not_found', 'Turf not found.');
  if (w.day < dhakaToday() || instant(w.day, w.start).getTime() < Date.now()) throw new ApiError('invalid', 'That time has passed.');
  const taken = await one(
    `select 1 from bookings where pitch_id = $1 and day = $2 and start_min = $3
       and status in ('held', 'pending', 'confirmed', 'checked_in') and not (status in ('held', 'pending') and hold_expires_at < now()) limit 1`,
    [v.pitch_id, w.day, w.start],
  );
  if (!taken) throw new ApiError('invalid', 'That time is free. Book it now.');
  const n = await one<{ n: number }>("select count(*)::int n from slot_waitlist where user_id = $1 and day >= (now() at time zone 'Asia/Dhaka')::date", [userId]);
  if ((n?.n ?? 0) >= MAX_PER_PLAYER) throw new ApiError('invalid', `You can wait for up to ${MAX_PER_PLAYER} times at once.`);
  await q(
    'insert into slot_waitlist (user_id, venue_id, day, start_min) values ($1, $2, $3, $4) on conflict do nothing',
    [userId, venueId, w.day, w.start],
  );
  return myWaitlist(userId, venueId);
}

export async function leaveWaitlist(userId: string, venueId: string, w: z.infer<typeof waitInput>) {
  await q('delete from slot_waitlist where user_id = $1 and venue_id = $2 and day = $3 and start_min = $4', [userId, venueId, w.day, w.start]);
  return myWaitlist(userId, venueId);
}

/** The times this player is waiting for (at one turf, or everywhere), from today on. */
export async function myWaitlist(userId: string, venueId?: string) {
  const rows = await q<{ venue_id: string; day: string; start_min: number }>(
    `select venue_id, day::text, start_min from slot_waitlist
      where user_id = $1 and ($2::text is null or venue_id = $2) and day >= (now() at time zone 'Asia/Dhaka')::date
      order by day, start_min`,
    [userId, venueId ?? null],
  );
  return { items: rows.map((r) => ({ venueId: r.venue_id, day: r.day, start: r.start_min })) };
}

/** For the partner day sheet: how many players wait on each start time that day. */
export async function waitingOn(venueId: string, day: string) {
  const rows = await q<{ start_min: number; n: number }>(
    'select start_min, count(*)::int n from slot_waitlist where venue_id = $1 and day = $2 group by 1',
    [venueId, day],
  );
  return new Map(rows.map((r) => [r.start_min, r.n]));
}
