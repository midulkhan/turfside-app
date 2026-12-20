/**
 * Sign-in and sign-up with an emailed one-time code, no passwords: players, and owners in the
 * owner app (realm 'owner': the owners table, owner sessions, codes kept apart by realm).
 *
 * How a code flow works
 *  1. The app sends an email (sign-in) or name + email + phone (sign-up). We answer with a
 *     **ticket**: 32 random bytes the app keeps in memory. A 6-digit code goes to the inbox.
 *  2. The app sends ticket + code. Both must match: the code alone, or the email + code, opens
 *     nothing. The ticket is what ties the code to the device that asked for it.
 *
 * What the database holds: SHA-256(ticket) and HMAC-SHA256(OTP_SECRET, realm|purpose|ticket|code).
 * A database leak gives neither a usable ticket nor a code.
 *
 * Guessing (NIST SP 800-63B §5.1.3 / OWASP guidance for out-of-band codes):
 *  - 6 digits from the OS CSPRNG, valid 10 minutes, single use, newest code per inbox only
 *  - 5 wrong guesses kill a code; 10 wrong guesses per inbox in 24 h pause codes for that inbox
 *  - 6 codes an hour and 15 a day per inbox, 30 s between sends, and a per-IP cap on top
 *    ⇒ at most 10 guesses a day against one account: a 1-in-100,000 chance per day, and every
 *    attempt needs a fresh email to land in the owner's inbox, so they see it happening.
 *  - comparisons are constant-time; wrong-guess counting is committed even though the request fails.
 *
 * "Is there an account with this email?" is answered plainly (the product wants it), so lookups
 * that find nothing are capped per IP to keep anyone from mass-checking addresses.
 */
import { hit } from '../cache';
import { config, emailDomainCheck, isProd } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { hmac, otpCode, randomToken, safeEqual, sha256 } from '../lib/crypto';
import { codeEmail, emailEnabled, noticeEmail, sendEmail } from '../lib/email';
import { domainAcceptsMail, maskEmail, normalizeEmail } from '../lib/email-address';

import { createSession, publicUser, TABLES, type Realm, type UserRow } from './auth';

export const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5; // per code
const MAX_SENDS_PER_TICKET = 5; // first send + 4 resends
const EMAIL_SENDS_PER_HOUR = 6;
const EMAIL_SENDS_PER_DAY = 15;
const EMAIL_FAILS_PER_DAY = 10;
const MISSES_PER_IP_HOUR = 30; // "no account with this email" answers
const CONFLICTS_PER_IP_HOUR = 30; // "already has an account" answers at sign-up

type Purpose = 'signin' | 'signup' | 'reauth';
type Meta = { ip: string; ua?: string; device?: string };
type SignupPayload = { name: string; email: string; phone: string };
/** A review sign-in ticket: checked against review_logins, no email is sent. */
type ReviewPayload = { review: true };

/** REVIEW_CODE from the host's settings, when it is a proper code; otherwise the one in review_logins. */
const reviewCode = /^\d{6}$/.test(config.REVIEW_CODE ?? '') ? config.REVIEW_CODE! : null;
if (config.REVIEW_CODE && !reviewCode) console.warn('REVIEW_CODE is not 6 digits: ignored.');
/** Store reviewers (Google Play, Apple) sign in to one listed account with a fixed code. */
const reviewCodeHash = (code: string) => sha256(`turfsides-review|${code}`);
async function reviewLogin(canonical: string, realm: Realm) {
  const listed = await one<{ code_hash: string }>('select code_hash from review_logins where realm = $1 and email_canonical = $2', [realm, canonical]);
  return listed && reviewCode ? { code_hash: reviewCodeHash(reviewCode) } : listed;
}

const COLS = (r: Realm) => TABLES[r].cols;
const USERS = (r: Realm) => TABLES[r].users;
/** auth_codes keeps the account in user_id (players) or owner_id (owners). */
const ACCOUNT = (r: Realm) => (r === 'owner' ? 'owner_id' : 'user_id');

const secret = () => {
  if (!config.OTP_SECRET) throw new ApiError('not_configured', 'Server secrets are not configured yet.');
  return config.OTP_SECRET;
};
const codeHash = (realm: Realm, purpose: Purpose, ticketHash: string, code: string) => hmac(secret(), `v2|${realm}|${purpose}|${ticketHash}|${code}`);

export function requireEmail(raw: unknown) {
  const e = normalizeEmail(raw);
  if (!e) throw new ApiError('invalid', 'Enter a valid email address.', 'email');
  return e;
}

const byCanonical = (email: string, realm: Realm) =>
  one<UserRow>(
    `select ${COLS(realm)} from ${USERS(realm)} where email_canonical = ts_canonical_email($1) and deleted_at is null order by created_at limit 1`,
    [email],
  );

/** Inbox-level limits, counted in Postgres (works with or without Redis, can't be reset by a cache flush). */
async function inboxLimits(canonical: string, realm: Realm) {
  const r = await one<{ per_hour: number; per_day: number; fails: number; last: Date | null }>(
    `select coalesce(sum(sends) filter (where last_sent_at > now() - interval '1 hour'), 0)::int per_hour,
            coalesce(sum(sends), 0)::int per_day,
            coalesce(sum(fails), 0)::int fails,
            max(last_sent_at) last
       from auth_codes where realm = $2 and email_canonical = $1 and created_at > now() - interval '24 hours'`,
    [canonical, realm],
  );
  return r ?? { per_hour: 0, per_day: 0, fails: 0, last: null };
}

const pausedMessage = 'For your security, sign-in codes for this email are paused after too many wrong attempts. Try again in a few hours.';

async function guardSend(canonical: string, ip: string, realm: Realm) {
  const l = await inboxLimits(canonical, realm);
  if (l.fails >= EMAIL_FAILS_PER_DAY) throw new ApiError('rate_limited', pausedMessage);
  if (l.last && Date.now() - new Date(l.last).getTime() < config.OTP_RESEND_SECONDS * 1000)
    throw new ApiError('rate_limited', 'A code was just sent. Wait a few seconds before asking for another.');
  if (l.per_hour >= EMAIL_SENDS_PER_HOUR || l.per_day >= EMAIL_SENDS_PER_DAY)
    throw new ApiError('rate_limited', 'Too many codes requested for this email. Try again later.');
  if ((await hit(`code:ip:${ip}`, 3600)) > config.OTP_IP_LIMIT) throw new ApiError('rate_limited', 'Too many requests. Try again later.');
}

async function deliver(to: string, name: string | undefined, code: string, purpose: Purpose) {
  if (!emailEnabled()) throw new ApiError('not_configured', 'Email isn’t set up on the server.');
  const mail = codeEmail({
    name,
    code,
    minutes: CODE_TTL_MIN,
    purpose: purpose === 'signup' ? 'signup' : purpose === 'signin' ? 'login' : 'confirm',
  });
  await sendEmail({ to, toName: name, ...mail });
}

/**
 * Sends a code and returns the ticket. Outside production, if the email can't go out, the code is
 * returned as `devCode` so the app can be tested; production never does that.
 */
async function issue(o: { realm: Realm; purpose: Purpose; email: string; name?: string; userId?: string; payload?: SignupPayload; ip: string }) {
  const canonical = (await one<{ c: string }>('select ts_canonical_email($1) c', [o.email]))!.c;
  // Reviewers can't read the inbox, so the fixed code also confirms sensitive steps (like Delete account).
  const review = o.purpose === 'signin' || o.purpose === 'reauth' ? await reviewLogin(canonical, o.realm) : null;
  if (review) {
    // Nothing is emailed, so only the per-IP cap applies; wrong guesses still pause the inbox.
    if ((await hit(`code:ip:${o.ip}`, 3600)) > config.OTP_IP_LIMIT) throw new ApiError('rate_limited', 'Too many requests. Try again later.');
  } else await guardSend(canonical, o.ip, o.realm);
  if (Math.random() < 0.02) void pruneAuthCodes().catch(() => {});
  const ticket = randomToken(32);
  const ticketHash = sha256(ticket);
  const code = otpCode();
  // Newest code only: every older open code for this inbox stops working.
  await q('update auth_codes set consumed_at = now() where realm = $2 and email_canonical = $1 and consumed_at is null', [canonical, o.realm]);
  await q(
    `insert into auth_codes (realm, purpose, email_canonical, ${ACCOUNT(o.realm)}, ticket_hash, code_hash, payload, expires_at, ip)
     values ($9, $1, $2, $3, $4, $5, $6, now() + make_interval(mins => $7), $8)`,
    [
      o.purpose,
      canonical,
      o.userId ?? null,
      ticketHash,
      review ? review.code_hash : codeHash(o.realm, o.purpose, ticketHash, code),
      review ? JSON.stringify({ review: true } satisfies ReviewPayload) : o.payload ? JSON.stringify(o.payload) : null,
      CODE_TTL_MIN,
      o.ip,
      o.realm,
    ],
  );
  if (review) return { ticket, sent: true as const, email: maskEmail(o.email), expiresIn: CODE_TTL_MIN * 60, resendIn: config.OTP_RESEND_SECONDS };
  return sendOrFail(ticketHash, o.email, o.name, code, o.purpose, { ticket });
}

async function sendOrFail<T extends object>(
  ticketHash: string,
  to: string,
  name: string | undefined,
  code: string,
  purpose: Purpose,
  extra: T,
) {
  const out = { ...extra, sent: true as const, email: maskEmail(to), expiresIn: CODE_TTL_MIN * 60, resendIn: config.OTP_RESEND_SECONDS };
  try {
    await deliver(to, name, code, purpose);
    return out;
  } catch (e) {
    if (!isProd) return { ...out, devCode: code }; // testing only: nothing went out, show the code
    await q('update auth_codes set consumed_at = now() where ticket_hash = $1', [ticketHash]);
    throw e instanceof ApiError && e.code !== 'not_configured'
      ? e
      : new ApiError('not_configured', 'We couldn’t email your code right now. Try again in a moment.');
  }
}

// ── Sign in ─────────────────────────────────────────────────────────────────
export async function signinStart(rawEmail: unknown, ip: string, realm: Realm = 'player') {
  const email = requireEmail(rawEmail);
  const u = await byCanonical(email, realm);
  if (!u) {
    if ((await hit(`lookup:miss:${ip}`, 3600)) > MISSES_PER_IP_HOUR)
      throw new ApiError('rate_limited', 'Too many requests. Try again later.');
    throw new ApiError(
      'not_found',
      realm === 'owner'
        ? 'We couldn’t find a TurfSides Partner account with this email. Check the spelling, or create an account.'
        : 'We couldn’t find a TurfSides account with this email. Check the spelling, or create a new account.',
      'email',
    );
  }
  if (!u.email) throw new ApiError('not_found', 'We couldn’t find a TurfSides account with this email.', 'email');
  // The code goes to the address on the account, not to whatever spelling was typed.
  return issue({ realm, purpose: 'signin', email: u.email, name: u.name, userId: u.id, ip });
}

// ── Sign up ─────────────────────────────────────────────────────────────────
export async function signupStart(input: { name: string; email: unknown; phone: string }, ip: string, realm: Realm = 'player') {
  const email = requireEmail(input.email);
  const conflict = async (msg: string, field: string) => {
    if ((await hit(`lookup:conflict:${ip}`, 3600)) > CONFLICTS_PER_IP_HOUR)
      throw new ApiError('rate_limited', 'Too many requests. Try again later.');
    throw new ApiError('conflict', msg, field);
  };
  if (await byCanonical(email, realm)) return conflict('An account with this email already exists. Sign in instead.', 'email');
  if (await one(`select 1 from ${USERS(realm)} where phone = $1`, [input.phone]))
    return conflict('This mobile number is already linked to another TurfSides account.', 'phone');
  if (emailDomainCheck && !(await domainAcceptsMail(email.slice(email.lastIndexOf('@') + 1))))
    throw new ApiError('invalid', 'This email address can’t receive mail. Check the part after the @.', 'email');
  return issue({ realm, purpose: 'signup', email, name: input.name, payload: { name: input.name, email, phone: input.phone }, ip });
}

// ── Re-confirm (before deleting the account or changing the phone number) ───
export async function reauthStart(userId: string, ip: string, realm: Realm = 'player') {
  const u = await one<UserRow>(`select ${COLS(realm)} from ${USERS(realm)} where id = $1 and deleted_at is null`, [userId]);
  if (!u?.email) throw new ApiError('unauthorized', 'Please sign in again.');
  return issue({ realm, purpose: 'reauth', email: u.email, name: u.name, userId: u.id, ip });
}

// ── Resend on the same ticket ───────────────────────────────────────────────
export async function resend(ticket: string, ip: string, userId?: string, realm: Realm = 'player') {
  const ticketHash = sha256(ticket);
  const row = await one<{
    id: string;
    purpose: Purpose;
    email_canonical: string;
    user_id: string | null;
    payload: SignupPayload | ReviewPayload | null;
    sends: number;
  }>(
    `select id, purpose, email_canonical, coalesce(user_id, owner_id) user_id, payload, sends from auth_codes
      where ticket_hash = $1 and realm = $2 and consumed_at is null and created_at > now() - interval '30 minutes'`,
    [ticketHash, realm],
  );
  if (!row || (row.purpose === 'reauth') !== !!userId || (userId && row.user_id !== userId))
    throw new ApiError('invalid', 'This code request has expired. Start again.');
  if (row.payload && 'review' in row.payload)
    return { sent: true as const, email: maskEmail(row.email_canonical), expiresIn: CODE_TTL_MIN * 60, resendIn: config.OTP_RESEND_SECONDS };
  if (row.sends >= MAX_SENDS_PER_TICKET) throw new ApiError('rate_limited', 'Too many codes requested. Start again in a few minutes.');
  await guardSend(row.email_canonical, ip, realm);
  let to: string;
  let name: string | undefined;
  if (row.purpose === 'signup') {
    const p = row.payload as SignupPayload;
    to = p.email;
    name = p.name;
  } else {
    const u = await one<{ email: string | null; name: string }>(`select email, name from ${USERS(realm)} where id = $1 and deleted_at is null`, [
      row.user_id,
    ]);
    if (!u?.email) throw new ApiError('invalid', 'This code request has expired. Start again.');
    to = u.email;
    name = u.name;
  }
  const code = otpCode();
  const r = await q(
    `update auth_codes set code_hash = $2, attempts = 0, sends = sends + 1, last_sent_at = now(), expires_at = now() + make_interval(mins => $3)
      where id = $1 and consumed_at is null returning id`,
    [row.id, codeHash(realm, row.purpose, ticketHash, code), CODE_TTL_MIN],
  );
  if (!r.length) throw new ApiError('invalid', 'This code request has expired. Start again.');
  return sendOrFail(ticketHash, to, name, code, row.purpose, {});
}

// ── Check a code ────────────────────────────────────────────────────────────
type Checked = { purpose: Purpose; user_id: string | null; payload: SignupPayload | ReviewPayload | null; email_canonical: string };

/**
 * Checks ticket + code and uses the code up. Wrong guesses are counted in their own committed
 * transaction (an error thrown inside a transaction would roll the count back).
 */
async function check(ticket: string, code: string, purpose: Purpose, realm: Realm): Promise<Checked> {
  const ticketHash = sha256(ticket);
  const expired = new ApiError('invalid', 'That code has expired. Request a new one.');
  const out = await tx(async (c) => {
    const row = (
      await c.query<Checked & { id: string; code_hash: string; attempts: number; expires_at: Date; consumed_at: Date | null }>(
        `select id, purpose, coalesce(user_id, owner_id) user_id, payload, email_canonical, code_hash, attempts, expires_at, consumed_at
           from auth_codes where ticket_hash = $1 and realm = $2 for update`,
        [ticketHash, realm],
      )
    ).rows[0];
    if (!row || row.purpose !== purpose || row.consumed_at || new Date(row.expires_at) < new Date()) return { error: expired };
    if (row.attempts >= MAX_ATTEMPTS) return { error: new ApiError('rate_limited', 'Too many wrong codes. Request a new one.') };
    const fails = await c.query<{ n: number }>(
      "select coalesce(sum(fails), 0)::int n from auth_codes where realm = $2 and email_canonical = $1 and created_at > now() - interval '24 hours'",
      [row.email_canonical, realm],
    );
    if (fails.rows[0].n >= EMAIL_FAILS_PER_DAY) return { error: new ApiError('rate_limited', pausedMessage) };
    const expected = row.payload && 'review' in row.payload ? reviewCodeHash(code) : codeHash(realm, purpose, ticketHash, code);
    if (!safeEqual(row.code_hash, expected)) {
      const n = row.attempts + 1;
      // The last allowed guess also ends the code, so it can't be tried again.
      await c.query(
        'update auth_codes set attempts = $2::int, fails = fails + 1, consumed_at = case when $2::int >= $3::int then now() else null end where id = $1',
        [row.id, n, MAX_ATTEMPTS],
      );
      const left = MAX_ATTEMPTS - n;
      return {
        error:
          left > 0
            ? new ApiError('invalid', `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, 'code')
            : new ApiError('rate_limited', 'Too many wrong codes. Request a new one.'),
      };
    }
    await c.query('update auth_codes set consumed_at = now() where id = $1', [row.id]);
    return { row };
  });
  if ('error' in out) throw out.error;
  return out.row;
}

export async function signinVerify(ticket: string, code: string, meta: Meta, realm: Realm = 'player') {
  const r = await check(ticket, code, 'signin', realm);
  const u = await one<UserRow>(`select ${COLS(realm)} from ${USERS(realm)} where id = $1 and deleted_at is null and email_canonical = $2`, [
    r.user_id,
    r.email_canonical,
  ]);
  if (!u) throw new ApiError('invalid', 'That code has expired. Request a new one.');
  return createSession(u, meta, realm);
}

export async function signupVerify(ticket: string, code: string, meta: Meta, realm: Realm = 'player') {
  const r = await check(ticket, code, 'signup', realm);
  const p = r.payload;
  if (!p || 'review' in p) throw new ApiError('invalid', 'Start sign-up again.');
  try {
    // The email is now proven. The phone is contact details (bookings, squads), not a sign-in.
    const u = await one<UserRow>(
      realm === 'owner'
        ? `insert into owners (name, phone, email, password_hash) values ($1, $2, $3, null) returning ${COLS(realm)}`
        : `insert into users (name, phone, email, password_hash, roles) values ($1, $2, $3, null, '{player}') returning ${COLS(realm)}`,
      [p.name, p.phone, p.email],
    );
    return createSession(u!, meta, realm);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') {
      const onEmail = /email/.test((e as { constraint?: string }).constraint ?? '');
      throw new ApiError(
        'conflict',
        onEmail
          ? 'An account with this email already exists. Sign in instead.'
          : 'This mobile number is already linked to another TurfSides account.',
        onEmail ? 'email' : 'phone',
      );
    }
    throw e;
  }
}

/** For sensitive actions: the code must be a re-confirm code issued to this same signed-in account. */
export async function reauthVerify(userId: string, ticket: string, code: string, realm: Realm = 'player') {
  const r = await check(ticket, code, 'reauth', realm);
  if (r.user_id !== userId) throw new ApiError('invalid', 'That code has expired. Request a new one.');
}

/** Change the contact number after an emailed code (the number is not a sign-in, so no SMS step). */
export async function changePhone(userId: string, phone: string, ticket: string, code: string, realm: Realm = 'player') {
  const current = await one<{ phone: string | null }>(`select phone from ${USERS(realm)} where id = $1 and deleted_at is null`, [userId]);
  if (!current) throw new ApiError('unauthorized', 'Please sign in again.');
  if (current.phone === phone) throw new ApiError('invalid', 'That is already your number.', 'phone');
  if (await one(`select 1 from ${USERS(realm)} where phone = $1 and id <> $2`, [phone, userId]))
    throw new ApiError('conflict', 'This mobile number is already linked to another TurfSides account.', 'phone');
  await reauthVerify(userId, ticket, code, realm);
  try {
    const u = await one<UserRow>(
      `update ${USERS(realm)} set phone = $2, phone_verified_at = null, updated_at = now() where id = $1 and deleted_at is null returning ${COLS(realm)}`,
      [userId, phone],
    );
    if (!u) throw new ApiError('unauthorized', 'Please sign in again.');
    await q("insert into audit_log(action, entity, entity_id, data) values ('user.phone_changed', $2, $1, '{}')", [userId, realm === 'owner' ? 'owner' : 'user']);
    if (u.email && emailEnabled())
      void sendEmail({
        to: u.email,
        toName: u.name,
        ...noticeEmail({
          name: u.name,
          subject: 'Your TurfSides mobile number was changed',
          body: `The mobile number on your TurfSides account is now ending in ${phone.slice(-3)}.`,
        }),
      }).catch(() => {});
    return publicUser(u);
  } catch (e) {
    if ((e as { code?: string }).code === '23505')
      throw new ApiError('conflict', 'This mobile number is already linked to another TurfSides account.', 'phone');
    throw e;
  }
}

/**
 * Player app "Edit profile": name and mobile number saved together, no code. The number is only how
 * turfs and squads reach the player (sign-in is by email), so it doesn't need proving; it must still
 * be a number no other account uses. The account's email hears about a number change, as a safety net.
 */
export async function updateDetails(userId: string, input: { name: string; phone?: string }) {
  const current = await one<{ phone: string | null }>(`select phone from ${USERS('player')} where id = $1 and deleted_at is null`, [userId]);
  if (!current) throw new ApiError('unauthorized', 'Please sign in again.');
  const phone = input.phone && input.phone !== current.phone ? input.phone : null;
  if (phone && (await one(`select 1 from ${USERS('player')} where phone = $1 and id <> $2`, [phone, userId])))
    throw new ApiError('conflict', 'This mobile number is already linked to another TurfSides account.', 'phone');
  try {
    const u = await one<UserRow>(
      `update ${USERS('player')} set name = $2, phone = coalesce($3, phone),
              phone_verified_at = case when $3::text is null then phone_verified_at else null end, updated_at = now()
        where id = $1 and deleted_at is null returning ${COLS('player')}`,
      [userId, input.name, phone],
    );
    if (!u) throw new ApiError('unauthorized', 'Please sign in again.');
    if (phone) {
      await q("insert into audit_log(action, entity, entity_id, data) values ('user.phone_changed', 'user', $1, '{}')", [userId]);
      if (u.email && emailEnabled())
        void sendEmail({
          to: u.email,
          toName: u.name,
          ...noticeEmail({
            name: u.name,
            subject: 'Your TurfSides mobile number was changed',
            body: `The mobile number on your TurfSides account is now ending in ${phone.slice(-3)}. If this wasn't you, sign out of other devices under Profile → Security and contact support.`,
          }),
        }).catch(() => {});
    }
    return publicUser(u);
  } catch (e) {
    if ((e as { code?: string }).code === '23505')
      throw new ApiError('conflict', 'This mobile number is already linked to another TurfSides account.', 'phone');
    throw e;
  }
}

/** Old codes are only evidence for the limits above (24 h); keep two days, then drop. */
export async function pruneAuthCodes() {
  await q("delete from auth_codes where created_at < now() - interval '2 days'");
}
