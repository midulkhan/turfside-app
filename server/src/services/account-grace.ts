/**
 * The wait between deleting an account and erasing it (players 30 days, partners 90).
 *  - Deleting: emailed the date everything is erased, and that signing in again keeps it.
 *  - Signing in during the wait restores the account (createSession calls restoreOnSignIn). A
 *    partner's turfs come back as drafts that TurfSides reviews before they go live again.
 *  - 3 days before the date: one reminder email.
 *  - On the date: a last email, then the personal data is erased (purgeUser / purgeOwner).
 * runAccountJobs runs with the minute job (/internal/reconcile) and an hourly timer.
 */
import { one, q } from '../db';

import { PLAYER_GRACE_DAYS, purgeUser } from './account';
import { tellOwner, tellPlayer } from './admin-notify';
import type { Realm } from './auth';
import { OWNER_GRACE_DAYS, purgeOwner } from './owner-account';
import { invalidateVenue } from './venues';

const REMIND_DAYS = 3;
const longDate = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long', year: 'numeric' });
const tell = (realm: Realm, id: string, n: Parameters<typeof tellPlayer>[1]) => (realm === 'owner' ? tellOwner(id, { ...n, inbox: false }) : tellPlayer(id, { ...n, inbox: false }));

/** Right after a delete: when it happens, and how to keep the account. */
export async function announceDelete(realm: Realm, id: string, deleteAfter: Date) {
  const days = realm === 'owner' ? OWNER_GRACE_DAYS : PLAYER_GRACE_DAYS;
  await tell(realm, id, {
    title: 'Your account will be deleted',
    body: `We’ve closed your TurfSides account. Everything in it is deleted for good on ${longDate(deleteAfter)}.`,
    subject: 'Your TurfSides account is closing',
    rows: [
      ['Deleted for good on', longDate(deleteAfter)],
      ['Changed your mind?', `Sign in again within ${days} days and everything comes back.`],
      ...(realm === 'owner' ? ([['Your turfs', 'Off TurfSides now. If you come back, send them to us for review and they go live again.']] as [string, string][]) : []),
    ],
    note: 'Bookings and payments stay in our records without your name, as the law and accounts need.',
    button: null,
  });
}

/**
 * Called on every new sign-in (createSession). An account waiting to be deleted is restored; a
 * partner's turfs closed with it come back as drafts that need TurfSides' review to go live.
 */
export async function restoreOnSignIn(realm: Realm, id: string) {
  const table = realm === 'owner' ? 'owners' : 'users';
  const r = await one<{ id: string }>(
    `update ${table} set delete_after = null, delete_reminded_at = null, notify_enabled = coalesce(notify_before_delete, notify_enabled),
            notify_before_delete = null, updated_at = now()
      where id = $1 and delete_after is not null and deleted_at is null returning id`,
    [id],
  );
  if (!r) return false;
  if (realm === 'owner') {
    const turfs = await q<{ id: string; name: string }>(
      `update venues set status = 'draft', archived_at = null, closed_with_account = false, needs_review = true, approved_at = null
        where owner_id = $1 and closed_with_account and deleted_at is null returning id, name`,
      [id],
    );
    for (const t of turfs) await invalidateVenue(t.id).catch(() => {});
    await tellOwner(id, {
      title: 'Welcome back to TurfSides',
      body: turfs.length
        ? `Your account is restored. ${turfs.length === 1 ? 'Your turf is' : `Your ${turfs.length} turfs are`} back as drafts: publish when ready and TurfSides reviews before ${turfs.length === 1 ? 'it goes' : 'they go'} live.`
        : 'Your account is restored, and won’t be deleted.',
      rows: turfs.length ? [['Turfs back as drafts', turfs.map((t) => t.name).join(', ')]] : undefined,
    });
  } else {
    await tellPlayer(id, { title: 'Welcome back to TurfSides', body: 'You signed in again, so your account is restored and won’t be deleted.' });
  }
  return true;
}

/** Reminders 3 days before, then erase what's due. `now` can be moved ahead on test servers. */
export async function runAccountJobs(now = new Date(), limit = 50) {
  let reminded = 0;
  let erased = 0;
  for (const realm of ['player', 'owner'] as const) {
    const table = realm === 'owner' ? 'owners' : 'users';
    const soon = await q<{ id: string; delete_after: Date }>(
      `update ${table} set delete_reminded_at = now()
        where id in (select id from ${table} where delete_after is not null and deleted_at is null and delete_reminded_at is null
                       and delete_after - make_interval(days => $2) <= $1 and delete_after > $1 limit $3)
        returning id, delete_after`,
      [now, REMIND_DAYS, limit],
    );
    for (const u of soon) {
      reminded++;
      await tell(realm, u.id, {
        title: 'Your account is deleted in 3 days',
        body: `Your TurfSides account is deleted for good on ${longDate(u.delete_after)}. Sign in before then to keep it.`,
        subject: 'Last chance to keep your TurfSides account',
        rows: [['Deleted for good on', longDate(u.delete_after)]],
      });
    }
    const due = await q<{ id: string }>(`select id from ${table} where delete_after is not null and deleted_at is null and delete_after <= $1 order by delete_after limit $2`, [now, limit]);
    for (const u of due) {
      await tell(realm, u.id, {
        title: 'Your TurfSides account is deleted',
        body: 'As you asked, your account and personal details are now deleted for good.',
        note: 'Thanks for using TurfSides. You’re welcome back any time with a new account.',
        button: null,
      });
      if (await (realm === 'owner' ? purgeOwner(u.id) : purgeUser(u.id))) erased++;
    }
  }
  return { reminded, erased };
}
