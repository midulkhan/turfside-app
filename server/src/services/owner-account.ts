/**
 * Partner (owner) account deletion, from the Partner app's Profile & security screen.
 *
 * The account's personal data is erased and every session ends. The owners row itself stays as an
 * anonymous record ("Deleted partner"): players' bookings, the earnings ledger and past payouts point
 * at it, and those money records must stay correct for players and for our accounts.
 *
 * Refused while it would hurt someone else:
 *  - players have upcoming paid bookings at the owner's turfs (cancel them, which refunds the
 *    player in full, or wait until they're played),
 *  - a tournament at the owner's turfs hasn't finished yet,
 *  - TurfSides still owes the owner money (wait for the next payout, so it isn't lost).
 *
 * After deletion the owner's turfs are archived (hidden from players, history kept), offers and promo
 * codes stop, upcoming walk-ins are cancelled, staff lose access, and the payout bank details, push
 * tokens, inbox, customer notes and codes are deleted. A staff account deleting itself only leaves
 * the team it was on.
 */
import { one, tx } from '../db';
import { ApiError } from '../errors';
import { deleteObject } from '../lib/storage';
import { dhakaToday } from '../lib/time';

import { invalidateVenue } from './venues';
import { sessionsChanged } from './live-sessions';

const tk = (poisha: number) => `৳${(poisha / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const n = (v: unknown) => Number(v ?? 0);

export async function assertOwnerCanDelete(ownerId: string) {
  const r = await one<{ bookings: number; tournaments: number; owed: string }>(
    `select
       (select count(*)::int from bookings b join venues v on v.id = b.venue_id
         where v.owner_id = $1 and b.source <> 'walkin' and b.status in ('confirmed', 'checked_in') and upper(b.during) > now()) bookings,
       (select count(*)::int from tournaments t join venues v on v.id = t.venue_id
         where v.owner_id = $1 and t.status in ('published', 'closed') and t.ends_on >= $2::date) tournaments,
       (select coalesce(sum(coalesce(collected, gross) - commission), 0) from owner_earnings where owner_id = $1 and payout_id is null) owed`,
    [ownerId, dhakaToday()],
  );
  if (!r) return;
  if (r.bookings > 0)
    throw new ApiError(
      'conflict',
      `Players have ${r.bookings === 1 ? 'an upcoming booking' : `${r.bookings} upcoming bookings`} at your turfs. Cancel ${r.bookings === 1 ? 'it' : 'them'} (the player gets a full refund) or wait until ${r.bookings === 1 ? 'it’s' : 'they’re'} played, then delete your account.`,
    );
  if (r.tournaments > 0)
    throw new ApiError(
      'conflict',
      `You have ${r.tournaments === 1 ? 'a tournament' : `${r.tournaments} tournaments`} that hasn’t finished. Cancel ${r.tournaments === 1 ? 'it' : 'them'} or wait until ${r.tournaments === 1 ? 'it ends' : 'they end'}, then delete your account.`,
    );
  if (n(r.owed) > 0)
    throw new ApiError(
      'conflict',
      `TurfSides still owes you ${tk(n(r.owed))}. It’s paid in your next payout. Delete your account after that, so you don’t lose it.`,
    );
}

export async function deleteOwnerAccount(ownerId: string) {
  const u = await one<{ avatar_key: string | null }>('select avatar_key from owners where id = $1 and deleted_at is null', [ownerId]);
  if (!u) throw new ApiError('unauthorized', 'Please sign in again.');
  await assertOwnerCanDelete(ownerId);

  const venues = await tx(async (c) => {
    const vs = (await c.query<{ id: string }>("select id from venues where owner_id = $1 and status <> 'suspended'", [ownerId])).rows.map((r) => r.id);
    if (vs.length) {
      // Nobody waits for a time at a turf that is going away (and cancelling below must not notify them).
      await c.query('delete from slot_waitlist where venue_id = any($1::text[])', [vs]);
      // The owner's own walk-in records still ahead are cancelled; app bookings were checked above.
      await c.query(
        `update bookings set status = 'cancelled', cancelled_at = now()
          where venue_id = any($1::text[]) and source = 'walkin' and status = 'confirmed' and upper(during) > now()`,
        [vs],
      );
      // Draft tournaments that never went out are cancelled with the turf.
      await c.query("update tournaments set status = 'cancelled', updated_at = now() where venue_id = any($1::text[]) and status = 'draft'", [vs]);
      // Hidden from players; bookings, reviews and the ledger keep pointing at them.
      await c.query("update venues set status = 'suspended', archived_at = coalesce(archived_at, now()) where id = any($1::text[])", [vs]);
    }
    await c.query('update turf_offers set active = false where owner_id = $1', [ownerId]);
    await c.query('update promo_codes set active = false where owner_id = $1', [ownerId]);
    // Staff lose access to this owner's turfs; if this account is someone's staff, it leaves that team.
    await c.query('delete from owner_staff where owner_id = $1 or staff_id = $1', [ownerId]);
    // Personal data the account holds.
    await c.query('delete from owner_payout_accounts where owner_id = $1', [ownerId]);
    await c.query('delete from owner_payout_account_changes where owner_id = $1', [ownerId]);
    await c.query('delete from owner_customer_notes where owner_id = $1', [ownerId]);
    await c.query('delete from owner_push_tokens where owner_id = $1', [ownerId]);
    await c.query('delete from owner_push_state where owner_id = $1', [ownerId]);
    await c.query('delete from owner_inbox where user_id = $1', [ownerId]);
    await c.query('delete from auth_codes where owner_id = $1', [ownerId]);
    await c.query('update owner_sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [ownerId]);
    await c.query(
      `update owners set name = 'Deleted partner', phone = null, email = null, avatar_key = null, password_hash = null,
              notify_enabled = false, two_factor = false, phone_verified_at = null, deleted_at = now(), updated_at = now()
        where id = $1`,
      [ownerId],
    );
    return vs;
  });

  sessionsChanged();
  for (const id of venues) await invalidateVenue(id).catch(() => {});
  // A player account moved over from this one may still show the same photo.
  if (u.avatar_key && !(await one('select 1 from users where avatar_key = $1', [u.avatar_key]))) await deleteObject(u.avatar_key).catch(() => {});
  return { deleted: true };
}

