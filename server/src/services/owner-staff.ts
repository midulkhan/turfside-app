import { config } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { hashPassword } from '../lib/crypto';
import { sendEmail } from '../lib/email';
import { brandEmail } from './booking-emails';
import { randomBytes } from 'node:crypto';
import { sessionsChanged } from './live-sessions';

/**
 * Staff on the TurfSides Partner app. A staff member signs in with their own partner account
 * and works for one owner: every owner query runs as that owner (`actingOwner`). Two kinds:
 *  - 'staff': only the routes in STAFF_ROUTES (gate, walk-ins, bookings; no money or settings).
 *  - 'full': everything the owner can do, except OWNER_ONLY (where the money goes, and the team),
 *    so nobody on staff can redirect payouts or give themselves or others more access.
 */
export type StaffAccess = 'staff' | 'full';

/** Method + route pattern staff may use (their own account routes are always open). */
const STAFF_ROUTES = new Set([
  'GET /v1/owner/venues',
  'GET /v1/owner/venues/:id',
  'GET /v1/owner/venues/:id/day',
  'GET /v1/owner/venues/:id/blocks',
  'GET /v1/owner/bookings',
  'GET /v1/owner/bookings/all',
  'GET /v1/owner/bookings/:id',
  'GET /v1/owner/bookings/:id/ticket',
  'POST /v1/owner/bookings',
  'POST /v1/owner/bookings/:id/check-in',
  'POST /v1/owner/bookings/:id/no-show',
  'POST /v1/owner/bookings/:id/collect', // money taken at the gate
  'POST /v1/owner/bookings/:id/ticket/send',
  // The swimming pool, the same way: who's coming, add people, let them in, take money.
  'GET /v1/owner/pools',
  'GET /v1/owner/venues/:id/pool',
  'GET /v1/owner/venues/:id/pool/day',
  'GET /v1/owner/venues/:id/pool/closures',
  'POST /v1/owner/pool-bookings',
  'GET /v1/owner/pool-bookings/:id',
  'POST /v1/owner/pool-bookings/:id/check-in',
  'POST /v1/owner/pool-bookings/:id/collect',
  'GET /v1/owner/notifications',
  'POST /v1/owner/notifications/seen',
  'GET /v1/owner/reviews',
  'GET /v1/owner/role',
  'PUT /v1/owner/push-token',
  'DELETE /v1/owner/push-token',
  'POST /v1/passes/verify',
  'POST /v1/passes/check-in',
  'POST /v1/uploads', // their own profile photo
]);
const OWN_ACCOUNT = /^\/v1\/owner\/(auth|me)(\/|$)/;

/** Never open to staff, whatever their access. */
const OWNER_ONLY = /^\/v1\/owner\/(staff|payout-account)(\/|$)/;

export const staffMayUse = (access: StaffAccess, method: string, route: string) =>
  OWN_ACCOUNT.test(route) || (!OWNER_ONLY.test(route) && (access === 'full' || STAFF_ROUTES.has(`${method} ${route}`)));

/** Who this partner account acts for: itself (`access` null), or the owner it is staff for. */
export async function actingOwner(userId: string): Promise<{ ownerId: string; access: StaffAccess | null }> {
  const s = await one<{ owner_id: string; access: StaffAccess }>('select owner_id, access from owner_staff where staff_id = $1', [userId]);
  return s ? { ownerId: s.owner_id, access: s.access } : { ownerId: userId, access: null };
}

export async function role(userId: string) {
  const r = await one<{ owner_id: string; name: string; access: StaffAccess }>(
    'select s.owner_id, s.access, o.name from owner_staff s join owners o on o.id = s.owner_id where s.staff_id = $1',
    [userId],
  );
  // `role` stays 'staff' with full access too: app versions that don't know `access` show the short list.
  return r ? { role: 'staff' as const, access: r.access, owner: { id: r.owner_id, name: r.name } } : { role: 'owner' as const, owner: null };
}

export async function listStaff(ownerId: string) {
  const rows = await q<{ id: string; name: string; email: string | null; access: StaffAccess; added_at: Date; last_seen: Date | null }>(
    `select o.id, o.name, o.email, s.access, s.added_at,
            (select max(x.created_at) from owner_sessions x where x.user_id = o.id) last_seen
       from owner_staff s join owners o on o.id = s.staff_id
      where s.owner_id = $1 and o.deleted_at is null order by s.added_at`,
    [ownerId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, access: r.access, addedAt: r.added_at, lastSignIn: r.last_seen }));
}

/**
 * Add a staff member by email. Makes them a partner account if they don't have one (they sign
 * in with a code sent to that email; no password). An account that owns turfs, or already works
 * for someone, can't be added.
 */
export async function addStaff(ownerId: string, input: { name: string; email: string; access: StaffAccess }) {
  const email = input.email.trim();
  const name = input.name.trim();
  const added = await tx(async (c) => {
    const boss = (await c.query<{ name: string; staff: boolean }>(
      'select name, exists (select 1 from owner_staff where staff_id = $1) staff from owners where id = $1',
      [ownerId],
    )).rows[0];
    if (!boss) throw new ApiError('not_found', 'Account not found.');
    if (boss.staff) throw new ApiError('forbidden', 'Only the turf owner can add staff.');
    const n = (await c.query<{ n: number }>('select count(*)::int n from owner_staff where owner_id = $1', [ownerId])).rows[0]!.n;
    if (n >= 20) throw new ApiError('invalid', 'You can have up to 20 staff.');
    let acct = (await c.query<{ id: string; name: string; deleted_at: Date | null }>(
      'select id, name, deleted_at from owners where email_canonical = ts_canonical_email($1)',
      [email],
    )).rows[0];
    if (acct?.deleted_at) throw new ApiError('conflict', 'That email belongs to a closed account. Use another email.');
    if (acct?.id === ownerId) throw new ApiError('invalid', 'That’s your own email.');
    if (acct) {
      const owns = (await c.query('select 1 from venues where owner_id = $1 limit 1', [acct.id])).rowCount;
      if (owns) throw new ApiError('conflict', 'That email has its own turfs on TurfSides Partner, so it can’t be staff.');
      const elsewhere = (await c.query<{ owner_id: string }>('select owner_id from owner_staff where staff_id = $1', [acct.id])).rows[0];
      if (elsewhere?.owner_id === ownerId) throw new ApiError('conflict', 'They’re already on your staff.');
      if (elsewhere) throw new ApiError('conflict', 'That email is already staff at another turf.');
    } else {
      const hash = await hashPassword(randomBytes(24).toString('hex')); // never used: staff sign in by email code
      acct = (await c.query<{ id: string; name: string; deleted_at: null }>(
        'insert into owners (name, email, password_hash) values ($1, $2, $3) returning id, name, deleted_at',
        [name, email, hash],
      )).rows[0]!;
    }
    await c.query('insert into owner_staff (staff_id, owner_id, access) values ($1, $2, $3)', [acct.id, ownerId, input.access]);
    return { id: acct.id, name: acct.name, boss: boss.name };
  });
  await inviteEmail(email, added.name, added.boss, input.access).catch(() => {}); // adding works even if the email doesn't go
  return (await listStaff(ownerId)).find((s) => s.id === added.id)!;
}

/** Full access on or off. Applies from their very next request (access is read each time). */
export async function setStaffAccess(ownerId: string, staffId: string, access: StaffAccess) {
  const r = await one('update owner_staff set access = $3 where staff_id = $1 and owner_id = $2 returning staff_id', [staffId, ownerId, access]);
  if (!r) throw new ApiError('not_found', 'Staff member not found.');
  return (await listStaff(ownerId)).find((s) => s.id === staffId)!;
}

export async function removeStaff(ownerId: string, staffId: string) {
  const r = await one<{ staff_id: string }>('delete from owner_staff where staff_id = $1 and owner_id = $2 returning staff_id', [staffId, ownerId]);
  if (!r) throw new ApiError('not_found', 'Staff member not found.');
  // Signed out everywhere at once, and no more pushes to their phones.
  await q('update owner_sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [staffId]);
  sessionsChanged();
  await q('delete from owner_push_tokens where owner_id = $1', [staffId]);
  return { ok: true };
}

/** Where staff sign in on any phone or computer, and the iPhone app. (Add Google Play once the app is public there.) */
const SIGN_IN = 'https://partner.turfsides.com/login';
const APP_STORE = config.PARTNER_IOS_STORE_URL;

/** Test servers: invites that would have gone out. */
export const staffInvitesForTests: { to: string; subject: string; text: string }[] = [];

async function inviteEmail(to: string, name: string, boss: string, access: StaffAccess) {
  const can =
    access === 'full'
      ? 'manage bookings, prices, turf settings and earnings'
      : 'scan tickets, check players in and add walk-ins';
  const subject = `You’re on the team at ${boss}`;
  const text = `Hi ${name},\n\n${boss} added you as staff on TurfSides Partner. You can ${can}.\n\nSign in with this email (${to}); we’ll send you a 6-digit code, no password needed:\n${SIGN_IN}\n\nOr get the iPhone app:\n${APP_STORE}`;
  if (config.EMAIL_DRY_RUN) return void staffInvitesForTests.push({ to, subject, text });
  const html = brandEmail({
    preheader: `${boss} added you as staff on TurfSides Partner.`,
    title: `Welcome to the team, ${name.trim().split(/\s+/)[0]}`,
    sub: `${boss} added you as staff on TurfSides Partner.`,
    rows: [
      ['Sign in with', to],
      ['You can', can[0]!.toUpperCase() + can.slice(1)],
    ],
    button: { href: SIGN_IN, label: 'Sign in' },
    note: 'Use this email to sign in. We’ll send you a 6-digit code, so there’s no password to remember.',
    footer: `You got this because ${boss} added you on TurfSides Partner.`,
    app: 'owner',
  });
  await sendEmail({ to, toName: name, subject, html, text });
}
