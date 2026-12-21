import { ApiError } from '../errors';
import { hashPassword, verifyPassword } from '../lib/crypto';
import { deleteObject } from '../lib/storage';
import { one, q, tx } from '../db';

import { TABLES, type Realm } from './auth';
import { sessionsChanged } from './live-sessions';

const U = (r: Realm) => TABLES[r].users;
const S = (r: Realm) => TABLES[r].sessions;

/** Access tokens are short-lived JWTs; sensitive actions also require the session to still be live. */
export async function assertLiveSession(sessionId: string, realm: Realm = 'player') {
  // Follow refresh rotation to the device's current row; that row must not be revoked.
  const end = await one<{ ok: boolean }>(
    `with recursive chain as (select id, replaced_by, revoked_at, expires_at from ${S(realm)} where id = $1
       union all select s.id, s.replaced_by, s.revoked_at, s.expires_at from ${S(realm)} s join chain c on s.id = c.replaced_by)
     select (revoked_at is null and expires_at > now()) ok from chain where replaced_by is null limit 1`,
    [sessionId],
  );
  if (!end?.ok) throw new ApiError('unauthorized', 'Please sign in again.');
}

// ── Settings ────────────────────────────────────────────────────────────────
export async function getSettings(userId: string, realm: Realm = 'player') {
  const u = await one<{ notify_enabled: boolean; two_factor: boolean; email: string | null }>(
    `select notify_enabled, two_factor, email from ${U(realm)} where id = $1 and deleted_at is null`,
    [userId],
  );
  if (!u) throw new ApiError('unauthorized', 'Please sign in again.');
  return { notifications: u.notify_enabled, twoFactor: u.two_factor, hasEmail: !!u.email };
}

export async function updateSettings(
  userId: string,
  patch: { notifications?: boolean; twoFactor?: boolean; password?: string },
  realm: Realm = 'player',
) {
  if (patch.notifications !== undefined)
    await q(`update ${U(realm)} set notify_enabled = $2, updated_at = now() where id = $1 and deleted_at is null`, [userId, patch.notifications]);
  if (patch.twoFactor !== undefined) {
    if (patch.twoFactor) {
      // Codes go by email: there must be an address to send them to.
      const u = await one<{ email: string | null }>(`select email from ${U(realm)} where id = $1 and deleted_at is null`, [userId]);
      if (!u?.email) throw new ApiError('invalid', 'Add an email address to your account first. Sign-in codes are sent there.');
    } else {
      // Switching protection off is a security change: only the account holder may do it, so the
      // password is required (a borrowed unlocked phone isn't enough). Already off: nothing to check.
      const u = await one<{ two_factor: boolean; password_hash: string | null }>(
        `select two_factor, password_hash from ${U(realm)} where id = $1 and deleted_at is null`,
        [userId],
      );
      if (u?.two_factor) {
        if (!patch.password) throw new ApiError('invalid', 'Enter your password to turn off two-step sign-in.');
        if (!(await verifyPassword(patch.password, u.password_hash ?? ''))) throw new ApiError('invalid', 'That password is incorrect.');
      }
    }
    await q(`update ${U(realm)} set two_factor = $2, updated_at = now() where id = $1 and deleted_at is null`, [userId, patch.twoFactor]);
  }
  return getSettings(userId, realm);
}

// ── Signed-in devices ───────────────────────────────────────────────────────
/** Each device keeps exactly one live row (refresh rotation replaces it), so live rows = devices. */
export async function listSessions(userId: string, currentId: string, realm: Realm = 'player') {
  const rows = await q<{ id: string; device: string | null; user_agent: string | null; created_at: Date; replaced_by: string | null }>(
    `select id, device, user_agent, created_at, replaced_by from ${S(realm)}
      where user_id = $1 and revoked_at is null and replaced_by is null and expires_at > now()
      order by created_at desc limit 20`,
    [userId],
  );
  // The caller's token may point at a row that was just rotated: its live successor is "this device".
  const current = await one<{ id: string }>(
    `with recursive chain as (select id, replaced_by from ${S(realm)} where id = $1
       union all select s.id, s.replaced_by from ${S(realm)} s join chain c on s.id = c.replaced_by)
     select id from chain where replaced_by is null limit 1`,
    [currentId],
  );
  return rows.map((r) => ({
    id: r.id,
    device: r.device || deviceFromUa(r.user_agent),
    lastActive: new Date(r.created_at).getTime(),
    current: r.id === (current?.id ?? currentId),
  }));
}

function deviceFromUa(ua: string | null) {
  if (!ua) return 'Unknown device';
  if (/okhttp/i.test(ua) || /Android/i.test(ua)) return 'Android phone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/CFNetwork|Darwin|iPhone/i.test(ua)) return 'iPhone';
  if (/Mozilla/i.test(ua)) return 'Web browser';
  return 'Unknown device';
}

export async function revokeSession(userId: string, id: string, realm: Realm = 'player') {
  const r = await q(`update ${S(realm)} set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null returning id`, [id, userId]);
  if (!r.length) throw new ApiError('not_found', 'That device is already signed out.');
  sessionsChanged();
  return { ok: true };
}

/** Sign out every other device; the caller's own device chain stays signed in. */
export async function revokeOtherSessions(userId: string, currentId: string, realm: Realm = 'player') {
  const keep = (await listSessions(userId, currentId, realm)).find((s) => s.current)?.id ?? currentId;
  const r = await q(`update ${S(realm)} set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null returning id`, [userId, keep]);
  sessionsChanged();
  return { signedOut: r.length };
}

// ── Password ────────────────────────────────────────────────────────────────
export async function changePassword(userId: string, currentId: string, current: string, next: string, realm: Realm = 'player') {
  const u = await one<{ password_hash: string | null }>(`select password_hash from ${U(realm)} where id = $1 and deleted_at is null`, [userId]);
  if (!u || !(await verifyPassword(current, u.password_hash ?? ''))) throw new ApiError('invalid', 'Your current password is incorrect.');
  if (current === next) throw new ApiError('invalid', 'Choose a new password that’s different from the current one.');
  await q(`update ${U(realm)} set password_hash = $2, updated_at = now() where id = $1`, [userId, await hashPassword(next)]);
  // A changed password signs out every other device (this one stays signed in).
  const { signedOut } = await revokeOtherSessions(userId, currentId, realm);
  return { ok: true, signedOut };
}

// ── Delete account ──────────────────────────────────────────────────────────
/**
 * Permanently deletes the account: personal data is erased and every session ends.
 * The user row stays as an anonymous record because past bookings and payments (which the
 * turf and our accounting need) point at it. Refused while a game is still ahead.
 */
/**
 * Player accounts only. Owner accounts are closed through support (they own turfs and bookings).
 * The caller has already confirmed it's really the account holder (an emailed code).
 */
export async function assertCanDelete(userId: string) {
  // By the session's real end (a late session booked for yesterday can still be ahead tonight).
  const upcoming = await one<{ n: number }>(
    "select count(*)::int n from bookings where user_id = $1 and status in ('confirmed','checked_in') and upper(during) > now()",
    [userId],
  );
  if (upcoming && upcoming.n > 0)
    throw new ApiError('conflict', `You have ${upcoming.n === 1 ? 'an upcoming booking' : `${upcoming.n} upcoming bookings`}. Cancel ${upcoming.n === 1 ? 'it' : 'them'} or wait until ${upcoming.n === 1 ? 'it’s' : 'they’re'} played, then delete your account.`);
  // A confirmed spot in someone else's upcoming squad: the host counts on you.
  const squads = await one<{ n: number }>(
    `select count(*)::int n from player_request_members m join player_requests r on r.id = m.request_id join bookings b on b.id = r.booking_id
      where m.user_id = $1 and m.status = 'paid' and r.status <> 'cancelled' and upper(b.during) > now()`,
    [userId],
  );
  if (squads && squads.n > 0)
    throw new ApiError('conflict', `You’re in ${squads.n === 1 ? 'an upcoming squad' : `${squads.n} upcoming squads`}. Leave ${squads.n === 1 ? 'it' : 'them'} or wait until the game is played, then delete your account.`);
}

/** Days a deleted player account waits before it's erased; signing in again restores it. */
export const PLAYER_GRACE_DAYS = 30;

/**
 * Delete: signed out everywhere, no news, cart freed and squad requests withdrawn now. Everything
 * else waits PLAYER_GRACE_DAYS (signing in again restores it), then purgeUser erases it.
 */
export async function deleteAccount(userId: string) {
  const u = await one<{ id: string }>('select id from users where id = $1 and deleted_at is null and delete_after is null', [userId]);
  if (!u) throw new ApiError('unauthorized', 'Please sign in again.');
  await assertCanDelete(userId);
  const r = await tx(async (c) => {
    // Free anything in the cart straight away.
    await c.query(
      `with o as (update orders set status = 'expired', hold_expires_at = now() where user_id = $1 and status in ('held','pending') returning id)
       update bookings b set status = 'expired', hold_expires_at = now() from o where b.order_id = o.id and b.status in ('held','pending')`,
      [userId],
    );
    // Requests to join squads that weren't confirmed yet are withdrawn (their spots go back).
    await c.query("update player_request_members set status = 'withdrawn' where user_id = $1 and status in ('pending', 'accepted')", [userId]);
    await c.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [userId]);
    return (
      await c.query<{ delete_after: Date }>(
        `update users set delete_after = now() + make_interval(days => $2), delete_reminded_at = null,
                notify_before_delete = notify_enabled, notify_enabled = false, updated_at = now()
          where id = $1 returning delete_after`,
        [userId, PLAYER_GRACE_DAYS],
      )
    ).rows[0]!;
  });
  sessionsChanged();
  return { deleted: true, deleteAfter: r.delete_after };
}

/** Erase a player for good (the grace period is over): personal data gone, the record stays anonymous. */
export async function purgeUser(userId: string) {
  const u = await one<{ avatar_key: string | null }>('select avatar_key from users where id = $1 and deleted_at is null', [userId]);
  if (!u) return false;
  await tx(async (c) => {
    await c.query('delete from saved_venues where user_id = $1', [userId]);
    await c.query('delete from user_places where user_id = $1', [userId]);
    await c.query('delete from notifications where user_id = $1', [userId]);
    await c.query('delete from push_tokens where user_id = $1', [userId]);
    await c.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [userId]);
    await c.query(
      `update users set name = 'Deleted user', phone = null, email = null, avatar_key = null,
              password_hash = null, notify_enabled = false, deleted_at = now(), delete_after = null, updated_at = now()
        where id = $1`,
      [userId],
    );
  });
  sessionsChanged();
  // An owner account moved over from this one may still show the same photo.
  if (u.avatar_key && !(await one('select 1 from owners where avatar_key = $1', [u.avatar_key]))) await deleteObject(u.avatar_key).catch(() => {});
  return true;
}
