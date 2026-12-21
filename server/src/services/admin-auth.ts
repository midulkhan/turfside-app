/**
 * TurfSides admin (company back office): admin people, roles, sign-in and sessions.
 *
 * Sign-in is an emailed one-time code bound to a ticket, like players and owners
 * (services/passwordless.ts), with stricter rules because an admin can see and change everything:
 *  - the answer never says whether an email belongs to an admin (a decoy request is stored instead);
 *  - codes last 10 minutes, 5 wrong guesses end a code, 10 wrong guesses a day pause the inbox;
 *  - 5 codes an hour per inbox, and a per-IP cap;
 *  - access tokens last 15 minutes; refresh tokens 14 days, rotated on every use, and a reused one
 *    ends every session of that admin;
 *  - every request re-checks the session and the admin (disable someone and they're out at once).
 *
 * Roles: owner (everything, including the team), finance (money), support (people, turfs, bookings,
 * reviews, squads). Every change an admin makes goes to audit_log with their id.
 */
import { hit } from '../cache';
import { config, isProd } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { codeEmail, emailEnabled, noticeEmail, sendEmail } from '../lib/email';
import { maskEmail, normalizeEmail } from '../lib/email-address';
import { hmac, otpCode, randomToken, safeEqual, sha256 } from '../lib/crypto';
import { signAccess, verifyAccess } from '../lib/tokens';

export const ADMIN_ROLES = ['owner', 'finance', 'support'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const SENDS_PER_HOUR = 5;
const FAILS_PER_DAY = 10;
const IP_CODES_PER_HOUR = 20;
const SESSION_DAYS = 14;

type Meta = { ip: string; ua?: string };
type AdminRow = {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  disabled_at: Date | null;
  last_seen_at: Date | null;
  created_at: Date;
};
const COLS = 'id, name, email, role, disabled_at, last_seen_at, created_at';

export const publicAdmin = (a: AdminRow) => ({
  id: a.id,
  name: a.name,
  email: a.email,
  role: a.role,
  disabled: !!a.disabled_at,
  lastSeenAt: a.last_seen_at,
  createdAt: a.created_at,
});

const secret = () => {
  if (!config.OTP_SECRET) throw new ApiError('not_configured', 'Server secrets are not configured yet.');
  return config.OTP_SECRET;
};
const codeHash = (ticketHash: string, code: string) => hmac(secret(), `admin|v1|${ticketHash}|${code}`);
const canonicalOf = async (email: string) => (await one<{ c: string }>('select ts_canonical_email($1) c', [email]))!.c;

/** Everyone who may be told "the admin sign-in exists": the answer is the same for any email. */
function requireEmail(raw: unknown) {
  const e = normalizeEmail(raw);
  if (!e) throw new ApiError('invalid', 'Enter a valid email address.', 'email');
  return e;
}

/** First admins: emails in ADMIN_OWNER_EMAILS become owners the first time they ask for a code. */
async function bootstrapOwner(email: string, canonical: string) {
  const listed = config.ADMIN_OWNER_EMAILS.split(',')
    .map((s) => normalizeEmail(s.trim()))
    .filter((s): s is string => !!s);
  if (!listed.length) return;
  const canon = await Promise.all(listed.map(canonicalOf));
  if (!canon.includes(canonical)) return;
  const name = email.split('@')[0].replace(/[._+-]+/g, ' ').trim().slice(0, 80) || 'Admin';
  const row = await one<{ id: string }>(
    `insert into admins (name, email, role) values ($1, $2, 'owner') on conflict (email_canonical) do nothing returning id`,
    [name.length >= 2 ? name : 'Admin', email],
  );
  if (row) await audit(null, 'admin.bootstrap', 'admin', row.id, { role: 'owner' });
}

export async function audit(actorId: string | null, action: string, entity: string, entityId: string | null, data: unknown = {}) {
  await q('insert into audit_log(actor_id, action, entity, entity_id, data) values ($1, $2, $3, $4, $5)', [
    actorId,
    action,
    entity,
    entityId,
    JSON.stringify(data ?? {}),
  ]);
}

// ── Sign in ─────────────────────────────────────────────────────────────────

/** Always answers with a ticket, whether or not the email is an admin's. */
export async function signinStart(rawEmail: unknown, ip: string) {
  const email = requireEmail(rawEmail);
  const canonical = await canonicalOf(email);
  if ((await hit(`admin:code:ip:${ip}`, 3600)) > Math.max(IP_CODES_PER_HOUR, config.OTP_IP_LIMIT))
    throw new ApiError('rate_limited', 'Too many requests. Try again later.');
  const l = await one<{ per_hour: number; fails: number; last: Date | null }>(
    `select count(*) filter (where created_at > now() - interval '1 hour')::int per_hour,
            coalesce(sum(fails), 0)::int fails, max(created_at) last
       from admin_codes where email_canonical = $1 and created_at > now() - interval '24 hours'`,
    [canonical],
  );
  if (l && l.fails >= FAILS_PER_DAY) throw new ApiError('rate_limited', 'Sign-in codes for this email are paused after too many wrong attempts. Try again tomorrow.');
  if (l?.last && Date.now() - new Date(l.last).getTime() < config.OTP_RESEND_SECONDS * 1000)
    throw new ApiError('rate_limited', 'A code was just sent. Wait a few seconds before asking for another.');
  if (l && l.per_hour >= Math.max(SENDS_PER_HOUR, config.OTP_PHONE_LIMIT)) /* raised only on test servers */ throw new ApiError('rate_limited', 'Too many codes requested for this email. Try again later.');

  await bootstrapOwner(email, canonical);
  const admin = await one<AdminRow>(`select ${COLS} from admins where email_canonical = $1 and disabled_at is null`, [canonical]);

  const ticket = randomToken(32);
  const ticketHash = sha256(ticket);
  const code = otpCode();
  await q('update admin_codes set consumed_at = now() where email_canonical = $1 and consumed_at is null', [canonical]);
  await q(
    `insert into admin_codes (email_canonical, admin_id, ticket_hash, code_hash, expires_at, ip)
     values ($1, $2, $3, $4, now() + make_interval(mins => $5), $6)`,
    // Not an admin: store a hash nobody can match, so the request looks and behaves the same.
    [canonical, admin?.id ?? null, ticketHash, admin ? codeHash(ticketHash, code) : sha256(randomToken(32)), CODE_TTL_MIN, ip],
  );
  if (Math.random() < 0.05) void q("delete from admin_codes where created_at < now() - interval '2 days'").catch(() => {});

  const out = { ticket, sent: true as const, email: maskEmail(email), expiresIn: CODE_TTL_MIN * 60 };
  if (!admin) return out;
  try {
    if (!emailEnabled()) throw new ApiError('not_configured', 'Email isn’t set up on the server.');
    await sendEmail({ to: admin.email, toName: admin.name, ...codeEmail({ name: admin.name, code, minutes: CODE_TTL_MIN, purpose: 'login' }) });
    return out;
  } catch (e) {
    // Test servers only (EMAIL_DRY_RUN): nothing went out, show the code. Never anywhere else, even outside
    // production: an admin code on screen would let anyone who types an admin's email in.
    if (!isProd && config.EMAIL_DRY_RUN) return { ...out, devCode: code };
    await q('update admin_codes set consumed_at = now() where ticket_hash = $1', [ticketHash]);
    throw e instanceof ApiError && e.code !== 'not_configured' ? e : new ApiError('not_configured', 'We couldn’t email your code right now. Try again in a moment.');
  }
}

export async function signinVerify(ticket: string, code: string, meta: Meta) {
  const ticketHash = sha256(ticket);
  const expired = new ApiError('invalid', 'That code has expired. Request a new one.');
  const out = await tx(async (c) => {
    const row = (
      await c.query<{ id: string; admin_id: string | null; email_canonical: string; code_hash: string; attempts: number; expires_at: Date; consumed_at: Date | null }>(
        'select id, admin_id, email_canonical, code_hash, attempts, expires_at, consumed_at from admin_codes where ticket_hash = $1 for update',
        [ticketHash],
      )
    ).rows[0];
    if (!row || row.consumed_at || new Date(row.expires_at) < new Date()) return { error: expired };
    const fails = await c.query<{ n: number }>(
      "select coalesce(sum(fails), 0)::int n from admin_codes where email_canonical = $1 and created_at > now() - interval '24 hours'",
      [row.email_canonical],
    );
    if (fails.rows[0].n >= FAILS_PER_DAY) return { error: new ApiError('rate_limited', 'Sign-in codes for this email are paused after too many wrong attempts. Try again tomorrow.') };
    if (!row.admin_id || !safeEqual(row.code_hash, codeHash(ticketHash, code))) {
      const n = row.attempts + 1;
      await c.query(
        'update admin_codes set attempts = $2::int, fails = fails + 1, consumed_at = case when $2::int >= $3::int then now() else null end where id = $1',
        [row.id, n, MAX_ATTEMPTS],
      );
      const left = MAX_ATTEMPTS - n;
      return {
        error: left > 0 ? new ApiError('invalid', `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, 'code') : new ApiError('rate_limited', 'Too many wrong codes. Request a new one.'),
      };
    }
    await c.query('update admin_codes set consumed_at = now() where id = $1', [row.id]);
    return { adminId: row.admin_id };
  });
  if ('error' in out) throw out.error;
  const a = await one<AdminRow>(`select ${COLS} from admins where id = $1 and disabled_at is null`, [out.adminId]);
  if (!a) throw expired;
  await audit(a.id, 'admin.signin', 'admin', a.id, { ip: meta.ip });
  return createSession(a, meta);
}

async function createSession(a: AdminRow, meta: Meta) {
  const refreshToken = randomToken(32);
  const s = await one<{ id: string }>(
    `insert into admin_sessions (admin_id, refresh_hash, expires_at, user_agent, ip) values ($1, $2, now() + make_interval(days => $3), $4, $5) returning id`,
    [a.id, sha256(refreshToken), SESSION_DAYS, meta.ua?.slice(0, 300) ?? null, meta.ip],
  );
  return { admin: publicAdmin(a), accessToken: await signAccess(a.id, [a.role], s!.id, 'admin'), refreshToken };
}

/** New tokens for a refresh token, which is used up. A used-up one coming back ends every session. */
export async function refresh(token: string, meta: Meta) {
  const out = await tx(async (c) => {
    const s = (
      await c.query<{ id: string; admin_id: string; expires_at: Date; revoked_at: Date | null; replaced_by: string | null }>(
        'select id, admin_id, expires_at, revoked_at, replaced_by from admin_sessions where refresh_hash = $1 for update',
        [sha256(token)],
      )
    ).rows[0];
    if (!s) return null;
    if (s.revoked_at) {
      // A rotated token used again (stolen, or replayed): sign this admin out everywhere.
      if (s.replaced_by) {
        await c.query('update admin_sessions set revoked_at = now() where admin_id = $1 and revoked_at is null', [s.admin_id]);
        await c.query("insert into audit_log(actor_id, action, entity, entity_id, data) values ($1, 'admin.refresh_reuse', 'admin', $2, '{}')", [s.admin_id, s.admin_id]);
      }
      return null;
    }
    if (new Date(s.expires_at) < new Date()) return null;
    const a = (await c.query<AdminRow>(`select ${COLS} from admins where id = $1 and disabled_at is null`, [s.admin_id])).rows[0];
    if (!a) return null;
    const refreshToken = randomToken(32);
    const n = (
      await c.query<{ id: string }>(
        `insert into admin_sessions (admin_id, refresh_hash, expires_at, user_agent, ip) values ($1, $2, $3, $4, $5) returning id`,
        [a.id, sha256(refreshToken), s.expires_at, meta.ua?.slice(0, 300) ?? null, meta.ip],
      )
    ).rows[0];
    await c.query('update admin_sessions set revoked_at = now(), replaced_by = $2 where id = $1', [s.id, n.id]);
    return { a, sessionId: n.id, refreshToken };
  });
  if (!out) throw new ApiError('unauthorized', 'Please sign in again.');
  return { admin: publicAdmin(out.a), accessToken: await signAccess(out.a.id, [out.a.role], out.sessionId, 'admin'), refreshToken: out.refreshToken };
}

export async function logout(sessionId: string) {
  await q('update admin_sessions set revoked_at = now() where id = $1 and revoked_at is null', [sessionId]);
}

export type AdminAuth = { adminId: string; name: string; email: string; role: AdminRole; sessionId: string | null };

/** A Bearer access token → the admin, checked against the live session and account every time. */
export async function authenticate(token: string): Promise<AdminAuth> {
  const t = await verifyAccess(token, 'admin');
  const a = await one<AdminRow>(
    `select a.id, a.name, a.email, a.role, a.disabled_at, a.last_seen_at, a.created_at
       from admin_sessions s join admins a on a.id = s.admin_id
      where s.id = $1 and s.admin_id = $2 and s.revoked_at is null and s.expires_at > now() and a.disabled_at is null`,
    [t.sessionId, t.userId],
  );
  if (!a) throw new ApiError('unauthorized', 'Please sign in again.');
  if (!a.last_seen_at || Date.now() - new Date(a.last_seen_at).getTime() > 5 * 60_000)
    void q('update admins set last_seen_at = now() where id = $1', [a.id]).catch(() => {});
  return { adminId: a.id, name: a.name, email: a.email, role: a.role, sessionId: t.sessionId };
}

export async function me(adminId: string) {
  const a = await one<AdminRow>(`select ${COLS} from admins where id = $1`, [adminId]);
  if (!a) throw new ApiError('unauthorized', 'Please sign in again.');
  return publicAdmin(a);
}

// ── Team (owners only) ──────────────────────────────────────────────────────

export async function listTeam() {
  return (await q<AdminRow>(`select ${COLS} from admins order by disabled_at nulls first, created_at`)).map(publicAdmin);
}

export async function addAdmin(by: AdminAuth, input: { name: string; email: string; role: AdminRole }) {
  const email = requireEmail(input.email);
  try {
    const a = await one<AdminRow>(
      `insert into admins (name, email, role, invited_by) values ($1, $2, $3, $4) returning ${COLS}`,
      [input.name, email, input.role, by.sessionId ? by.adminId : null],
    );
    await audit(by.sessionId ? by.adminId : null, 'admin.add', 'admin', a!.id, { role: input.role });
    if (emailEnabled())
      void sendEmail({
        to: email,
        toName: input.name,
        ...noticeEmail({
          name: input.name,
          subject: 'You’ve been added to TurfSides admin',
          body: `${by.name} added you to the TurfSides admin team (${input.role}). Sign in with this email; we’ll send you a code.`,
        }),
      }).catch(() => {});
    return publicAdmin(a!);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', 'This email is already on the admin team.', 'email');
    throw e;
  }
}

/** Change someone's role or name, or turn them off/on. You can't do it to yourself, and one owner must stay. */
export async function updateAdmin(by: AdminAuth, id: string, input: { name?: string; role?: AdminRole; disabled?: boolean }) {
  if (by.sessionId && id === by.adminId && (input.role !== undefined || input.disabled !== undefined))
    throw new ApiError('forbidden', 'You can’t change your own role or turn off your own access.');
  return tx(async (c) => {
    const cur = (await c.query<AdminRow>(`select ${COLS} from admins where id = $1 for update`, [id])).rows[0];
    if (!cur) throw new ApiError('not_found', 'Not found.');
    const losesOwner = cur.role === 'owner' && !cur.disabled_at && ((input.role && input.role !== 'owner') || input.disabled === true);
    if (losesOwner) {
      const n = (await c.query<{ n: number }>("select count(*)::int n from admins where role = 'owner' and disabled_at is null and id <> $1", [id])).rows[0].n;
      if (n < 1) throw new ApiError('conflict', 'At least one active owner must stay on the team.');
    }
    const a = (
      await c.query<AdminRow>(
        `update admins set name = coalesce($2, name), role = coalesce($3, role),
                disabled_at = case when $4::boolean is null then disabled_at when $4 then coalesce(disabled_at, now()) else null end,
                updated_at = now()
          where id = $1 returning ${COLS}`,
        [id, input.name ?? null, input.role ?? null, input.disabled ?? null],
      )
    ).rows[0];
    // A new role or turned off: end their sessions so the change applies at once.
    if (input.disabled === true || (input.role && input.role !== cur.role))
      await c.query('update admin_sessions set revoked_at = now() where admin_id = $1 and revoked_at is null', [id]);
    await c.query('insert into audit_log(actor_id, action, entity, entity_id, data) values ($1, $2, $3, $4, $5)', [
      by.sessionId ? by.adminId : null,
      'admin.update',
      'admin',
      id,
      JSON.stringify({ from: { role: cur.role, disabled: !!cur.disabled_at }, to: input }),
    ]);
    return publicAdmin(a);
  });
}

/** The admin activity log: newest first, paged by id. */
export async function auditLog(input: { before?: number; limit: number; adminId?: string }) {
  const rows = await q<{ id: string; actor_id: string | null; actor_name: string | null; action: string; entity: string; entity_id: string | null; data: unknown; at: Date }>(
    `select l.id::text, l.actor_id, a.name actor_name, l.action, l.entity, l.entity_id, l.data, l.at
       from audit_log l left join admins a on a.id = l.actor_id
      where (l.action like 'admin.%' or l.actor_id in (select id from admins))
        and ($1::bigint is null or l.id < $1) and ($2::uuid is null or l.actor_id = $2)
      order by l.id desc limit $3`,
    [input.before ?? null, input.adminId ?? null, input.limit],
  );
  return {
    items: rows.map((r) => ({ id: Number(r.id), adminId: r.actor_id, adminName: r.actor_name, action: r.action, entity: r.entity, entityId: r.entity_id, data: r.data, at: r.at })),
    next: rows.length === input.limit ? Number(rows[rows.length - 1].id) : null,
  };
}
