/**
 * Admin: players, blocking players and partners, bookings, refunds and reported reviews.
 * Reads across every turf; every change is written to audit_log by the caller's admin id.
 * Money is integer poisha.
 */
import { z } from 'zod';

import { cacheDel } from '../cache';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import { bkashEnabled, isSimulated, refundPayment } from '../lib/bkash';

import { audit, type AdminAuth } from './admin-auth';
import { taka, tellOwner, tellPlayer } from './admin-notify';
import { sessionsChanged } from './live-sessions';
import { recordOps } from './ops-log';
import { reviewsCacheKey } from './reviews';
import { invalidateVenue } from './venues';

const actorId = (by: AdminAuth) => (by.sessionId ? by.adminId : null);
const num = (v: unknown) => Number(v ?? 0);
const likeOf = (s?: string) => (s ? `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null);
/** Phones are stored as 1XXXXXXXXX: a typed 0 or 880 in front is dropped. Only when it looks like a phone. */
const phoneOf = (s?: string) => (/^[\d\s+()-]{6,}$/.test(s ?? '') ? s!.replace(/\D/g, '').replace(/^(880|0)/, '') : '');
const page = { page: z.coerce.number().int().min(1).max(1000).default(1), size: z.coerce.number().int().min(1).max(100).default(30) };
export const reasonInput = z.object({ reason: z.string().trim().min(3).max(300) });

// ── Players ─────────────────────────────────────────────────────────────────

export const playersQuery = z.object({ q: z.string().trim().max(80).optional(), state: z.enum(['all', 'blocked']).default('all'), ...page });

type PlayerRow = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  created_at: Date;
  blocked_at: Date | null;
  blocked_reason: string | null;
  delete_after: Date | null;
  bookings: string;
  spent: string;
  last_booking: Date | null;
  total: string;
};
const playerItem = (r: PlayerRow) => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  email: r.email,
  createdAt: r.created_at,
  blocked: r.blocked_at ? { at: r.blocked_at, reason: r.blocked_reason ?? '' } : null,
  /** They deleted their account: erased on this date unless they sign in again. */
  deleteAfter: r.delete_after,
  bookings: num(r.bookings),
  spent: num(r.spent),
  lastBookingAt: r.last_booking,
});
const PLAYER_LIST = `
  select u.id, u.name, u.phone, u.email, u.created_at, u.blocked_at, u.blocked_reason, u.delete_after,
         (select count(*) from bookings b where b.user_id = u.id and b.status in ('confirmed','checked_in','completed')) bookings,
         (select coalesce(sum(p.amount), 0) from payments p where p.user_id = u.id and p.status = 'completed') spent,
         (select max(b.created_at) from bookings b where b.user_id = u.id) last_booking,
         count(*) over () total
    from users u
   where u.deleted_at is null`;

export async function listPlayers(f: z.infer<typeof playersQuery>) {
  const digits = phoneOf(f.q);
  const rows = await q<PlayerRow>(
    `${PLAYER_LIST} and ($1::text is null or u.name ilike $1 or u.email ilike $1 or ($2::text is not null and u.phone like $2))
       and ($3 = 'all' or u.blocked_at is not null)
     order by u.created_at desc limit $4 offset $5`,
    [likeOf(f.q), digits ? `%${digits}%` : null, f.state, f.size, (f.page - 1) * f.size],
  );
  return { items: rows.map(playerItem), total: num(rows[0]?.total), page: f.page, size: f.size };
}

export async function getPlayer(id: string) {
  const r = await one<PlayerRow>(`${PLAYER_LIST} and u.id = $1`, [id]);
  if (!r) throw new ApiError('not_found', 'Player not found.');
  const [bookings, reviews, reported] = await Promise.all([
    listBookings({ userId: id, status: 'all', page: 1, size: 20 }),
    q<{ id: string; venue_id: string; venue: string; rating: number; body: string; created_at: Date; hidden_at: Date | null }>(
      `select r.id, r.venue_id, v.name venue, r.rating, r.body, r.created_at, r.hidden_at
         from reviews r join venues v on v.id = r.venue_id where r.user_id = $1 order by r.created_at desc limit 20`,
      [id],
    ),
    one<{ n: string }>('select count(*) n from review_reports p join reviews r on r.id = p.review_id where r.user_id = $1', [id]),
  ]);
  return {
    ...playerItem(r),
    bookingList: bookings.items,
    reviews: reviews.map((x) => ({
      id: x.id,
      venueId: x.venue_id,
      venue: x.venue,
      rating: x.rating,
      body: x.body,
      createdAt: x.created_at,
      removed: !!x.hidden_at,
    })),
    reviewsReported: num(reported?.n),
    history: await historyOf('player', id),
  };
}

// ── Blocking (players and partners) ─────────────────────────────────────────

const ACCOUNT = { player: { table: 'users', sessions: 'sessions', label: 'player' }, owner: { table: 'owners', sessions: 'owner_sessions', label: 'partner' } } as const;
export type AccountKind = keyof typeof ACCOUNT;

/** Blocked: can't sign in, and every device is signed out now. Bookings and history stay. */
export async function block(by: AdminAuth, kind: AccountKind, id: string, reason: string) {
  const a = ACCOUNT[kind];
  const done = await tx(async (c) => {
    const r = await c.query(
      `update ${a.table} set blocked_at = coalesce(blocked_at, now()), blocked_reason = $2, updated_at = now() where id = $1 and deleted_at is null returning id`,
      [id, reason],
    );
    if (!r.rowCount) return false;
    await c.query(`update ${a.sessions} set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    return true;
  });
  if (!done) throw new ApiError('not_found', `This ${a.label} is no longer on TurfSides.`);
  sessionsChanged();
  await audit(actorId(by), `${kind}.block`, kind, id, { reason });
  // Signed out everywhere, so email only.
  const n = {
    inbox: false,
    title: 'Your TurfSides account is blocked',
    body: `TurfSides blocked your account, so you can’t sign in for now. Reason: ${reason}`,
    rows: [['Reason', reason]] as [string, string][],
    note: 'If you think this is a mistake, reply to this email.',
    button: null,
  };
  if (kind === 'owner') await tellOwner(id, n);
  else await tellPlayer(id, n);
  return { ok: true };
}

export async function unblock(by: AdminAuth, kind: AccountKind, id: string) {
  const a = ACCOUNT[kind];
  const r = await one(`update ${a.table} set blocked_at = null, blocked_reason = null, updated_at = now() where id = $1 and deleted_at is null returning id`, [id]);
  if (!r) throw new ApiError('not_found', `This ${a.label} is no longer on TurfSides.`);
  await audit(actorId(by), `${kind}.unblock`, kind, id);
  const n = { title: 'Your TurfSides account is open again', body: 'TurfSides unblocked your account. You can sign in again.' };
  if (kind === 'owner') await tellOwner(id, n);
  else await tellPlayer(id, n);
  return { ok: true };
}

async function historyOf(entity: string, id: string) {
  const rows = await q<{ at: Date; action: string; data: Record<string, unknown> | null; who: string | null }>(
    `select l.at, l.action, l.data, a.name who from audit_log l left join admins a on a.id = l.actor_id
      where l.entity = $1 and l.entity_id = $2 and (l.action like 'player.%' or l.action like 'owner.%' or l.action like 'booking.%' or l.action like 'payment.%')
      order by l.at desc limit 30`,
    [entity, id],
  );
  return rows.map((r) => ({ at: r.at, action: r.action, by: r.who, reason: typeof r.data?.reason === 'string' ? r.data.reason : null }));
}

// ── Bookings ────────────────────────────────────────────────────────────────

export const bookingsQuery = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(['all', 'upcoming', 'played', 'cancelled', 'unpaid']).default('all'),
  source: z.enum(['app', 'web', 'link', 'walkin']).optional(),
  venueId: z.string().max(40).optional(),
  userId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ...page,
});

type BookingRow = {
  id: string;
  code: string;
  status: string;
  source: string;
  day: string;
  start_min: number;
  end_min: number;
  total: string;
  paid_online: string | null;
  created_at: Date;
  cancelled_at: Date | null;
  venue_id: string;
  venue: string;
  pitch: string | null;
  user_id: string | null;
  player: string | null;
  player_phone: string | null;
  guest_name: string | null;
  guest_phone: string | null;
  pay_status: string | null;
  total_rows: string;
};
const bookingItem = (r: BookingRow) => ({
  id: r.id,
  code: r.code,
  status: r.status,
  source: r.source,
  day: r.day,
  startMin: r.start_min,
  endMin: r.end_min,
  total: num(r.total),
  paidOnline: r.paid_online == null ? null : num(r.paid_online),
  createdAt: r.created_at,
  cancelledAt: r.cancelled_at,
  venue: { id: r.venue_id, name: r.venue, pitch: r.pitch },
  customer: r.user_id
    ? { kind: 'player' as const, id: r.user_id, name: r.player ?? 'Player', phone: r.player_phone }
    : { kind: 'guest' as const, id: null, name: r.guest_name ?? 'Walk-in', phone: r.guest_phone },
  payment: r.pay_status,
});
const BOOKING_LIST = `
  select b.id, b.code, b.status, b.source, b.day::text, b.start_min, b.end_min, b.total, b.paid_online, b.created_at, b.cancelled_at,
         v.id venue_id, v.name venue, pt.name pitch, b.user_id, u.name player, u.phone player_phone, b.guest_name, b.guest_phone,
         (select p.status from payments p where p.booking_id = b.id and p.kind = 'booking' order by p.created_at desc limit 1) pay_status,
         count(*) over () total_rows
    from bookings b
    join venues v on v.id = b.venue_id
    left join pitches pt on pt.id = b.pitch_id
    left join users u on u.id = b.user_id`;

export async function listBookings(f: z.infer<typeof bookingsQuery>) {
  const digits = phoneOf(f.q);
  const rows = await q<BookingRow>(
    `${BOOKING_LIST}
      where b.status not in ('held', 'expired')
        and ($1::text is null or b.code ilike $1 or u.name ilike $1 or b.guest_name ilike $1 or v.name ilike $1
             or ($2::text is not null and (u.phone like $2 or b.guest_phone like $2)))
        and case $3
              when 'upcoming' then b.status = 'confirmed' and upper(b.during) > now()
              when 'played' then b.status in ('checked_in', 'completed') or (b.status = 'confirmed' and upper(b.during) <= now())
              when 'cancelled' then b.status = 'cancelled'
              when 'unpaid' then b.status = 'pending'
              else true end
        and ($4::text is null or b.source = $4)
        and ($5::text is null or b.venue_id = $5)
        and ($6::uuid is null or b.user_id = $6)
        and ($7::date is null or b.day >= $7::date)
        and ($8::date is null or b.day <= $8::date)
      order by b.created_at desc limit $9 offset $10`,
    [
      likeOf(f.q),
      digits ? `%${digits}%` : null,
      f.status,
      f.source ?? null,
      f.venueId ?? null,
      f.userId ?? null,
      f.from ?? null,
      f.to ?? null,
      f.size,
      (f.page - 1) * f.size,
    ],
  );
  return { items: rows.map(bookingItem), total: num(rows[0]?.total_rows), page: f.page, size: f.size };
}

export async function getBooking(id: string) {
  const r = await one<BookingRow & { price_lines: unknown; note: string | null; checked_in_at: Date | null; owner_id: string; owner: string }>(
    `${BOOKING_LIST.replace('count(*) over () total_rows', "count(*) over () total_rows, b.price_lines, b.note, b.checked_in_at, v.owner_id, o.name owner")}
       join owners o on o.id = v.owner_id
      where b.id = $1`,
    [id],
  );
  if (!r) throw new ApiError('not_found', 'Booking not found.');
  const payments = await q<PaymentRow>(`${PAYMENT_LIST} where p.booking_id = $1 order by p.created_at`, [id]);
  return {
    ...bookingItem(r),
    owner: { id: r.owner_id, name: r.owner },
    priceLines: r.price_lines,
    note: r.note,
    checkedInAt: r.checked_in_at,
    payments: payments.map(paymentItem),
    history: await historyOf('booking', id),
  };
}

// ── Refunds ─────────────────────────────────────────────────────────────────

type PaymentRow = {
  id: string;
  kind: string;
  amount: string;
  refund_amount: string | null;
  status: string;
  provider: string;
  trx_id: string | null;
  provider_payment_id: string | null;
  created_at: Date;
  updated_at: Date;
  refunded_at: Date | null;
  refund_method: string | null;
  refund_ref: string | null;
  refund_note: string | null;
  booking_id: string;
  code: string;
  venue: string;
  user_id: string | null;
  player: string | null;
  player_phone: string | null;
  total?: string;
};
const paymentItem = (r: PaymentRow) => ({
  id: r.id,
  kind: r.kind,
  amount: num(r.amount),
  refundAmount: r.status === 'refund_required' || r.status === 'refunded' ? num(r.refund_amount ?? r.amount) : null,
  status: r.status,
  provider: r.provider,
  trxId: r.trx_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  refund: r.refunded_at ? { at: r.refunded_at, method: r.refund_method, reference: r.refund_ref, note: r.refund_note } : null,
  /** A bKash refund was started but its answer never came back: check bKash before doing anything. */
  refundStuck: r.status === 'refund_required' && r.refund_method === 'bkash',
  booking: { id: r.booking_id, code: r.code, venue: r.venue },
  player: r.user_id ? { id: r.user_id, name: r.player ?? 'Player', phone: r.player_phone } : null,
});
const PAYMENT_LIST = `
  select p.id, p.kind, p.amount, p.refund_amount, p.status, p.provider, p.trx_id, p.provider_payment_id, p.created_at, p.updated_at,
         p.refunded_at, p.refund_method, p.refund_ref, p.refund_note, b.id booking_id, b.code, v.name venue, p.user_id, u.name player, u.phone player_phone,
         count(*) over () total
    from payments p
    join bookings b on b.id = p.booking_id
    join venues v on v.id = b.venue_id
    left join users u on u.id = p.user_id`;

export const paymentsQuery = z.object({
  q: z.string().trim().max(80).optional(),
  /** paid = money received (also if it was given back later); failed = refused, stopped or run out. */
  state: z.enum(['all', 'paid', 'failed', 'open', 'refunds']).default('all'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ...page,
});
const PAY_STATE = {
  all: null,
  paid: ['completed', 'refund_required', 'refunded'],
  failed: ['failed', 'cancelled'],
  open: ['initiated', 'pending'],
  refunds: ['refund_required', 'refunded'],
};
/** Every payment players started in the app or on the website, newest first. Days are Dhaka's. */
export async function listPayments(f: z.infer<typeof paymentsQuery>) {
  const digits = phoneOf(f.q);
  const rows = await q<PaymentRow>(
    `${PAYMENT_LIST}
      where ($1::text is null or b.code ilike $1 or v.name ilike $1 or u.name ilike $1 or p.trx_id ilike $1 or p.invoice ilike $1 or p.id::text ilike $1
             or ($2::text is not null and u.phone like $2))
        and ($3::text[] is null or p.status = any($3))
        and ($4::date is null or p.created_at >= $4::date::timestamp at time zone 'Asia/Dhaka')
        and ($5::date is null or p.created_at < ($5::date + 1)::timestamp at time zone 'Asia/Dhaka')
      order by p.created_at desc, p.id limit $6 offset $7`,
    [likeOf(f.q), digits ? `%${digits}%` : null, PAY_STATE[f.state], f.from ?? null, f.to ?? null, f.size, (f.page - 1) * f.size],
  );
  return { items: rows.map(paymentItem), total: num(rows[0]?.total), page: f.page, size: f.size };
}

export const refundsQuery = z.object({ state: z.enum(['waiting', 'done']).default('waiting'), ...page });

export async function listRefunds(f: z.infer<typeof refundsQuery>) {
  const rows = await q<PaymentRow>(
    `${PAYMENT_LIST} where p.status = $1 order by ${f.state === 'waiting' ? 'p.updated_at asc' : 'p.refunded_at desc nulls last'} limit $2 offset $3`,
    [f.state === 'waiting' ? 'refund_required' : 'refunded', f.size, (f.page - 1) * f.size],
  );
  const sum = await one<{ n: string; amount: string }>(
    "select count(*) n, coalesce(sum(coalesce(refund_amount, amount)), 0) amount from payments where status = 'refund_required'",
  );
  return {
    items: rows.map(paymentItem),
    total: num(rows[0]?.total),
    page: f.page,
    size: f.size,
    waiting: { count: num(sum?.n), amount: num(sum?.amount) },
    bkashRefunds: bkashEnabled() ? (isSimulated() ? ('simulated' as const) : ('on' as const)) : ('off' as const),
  };
}

export const refundInput = z.object({
  method: z.enum(['bkash', 'manual']),
  /** What the admin saw on screen: the refund is refused if the amount changed since. */
  expectedAmount: z.number().int().positive(),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(300).optional(),
  /** Only for a refund whose bKash answer never came: the admin checked bKash and it went through (or not). */
  confirmStuck: z.boolean().optional(),
});

/**
 * Send money back for a payment marked "refund needed". bKash: TurfSides asks bKash to refund the
 * transaction (simulated on test servers). Manual: finance already sent it some other way and types
 * the transaction ID. Either way the player is told.
 */
export async function refund(by: AdminAuth, id: string, input: z.infer<typeof refundInput>) {
  if (input.method === 'manual' && !input.reference) throw new ApiError('invalid', 'Type the transaction ID of the money you sent.', 'reference');
  // Claim the payment first, so two clicks (or two admins) can never refund it twice.
  const p = await one<PaymentRow>(
    `update payments set refund_method = $2, updated_at = now()
      where id = $1 and status = 'refund_required' and (refund_method is null or $3)
      returning id, kind, amount, refund_amount, status, provider, trx_id, provider_payment_id, created_at, updated_at,
                refunded_at, refund_method, refund_ref, refund_note, booking_id, '' code, '' venue, user_id, null player, null player_phone`,
    [id, input.method, input.confirmStuck === true],
  );
  if (!p) {
    const now = await one<{ status: string; refund_method: string | null }>('select status, refund_method from payments where id = $1', [id]);
    if (!now) throw new ApiError('not_found', 'Payment not found.');
    if (now.status === 'refunded') throw new ApiError('conflict', 'This payment is already refunded.');
    if (now.status === 'refund_required') throw new ApiError('conflict', 'A bKash refund was started for this and its answer never came. Check bKash first.');
    throw new ApiError('conflict', 'This payment doesn’t need a refund.');
  }
  const amount = num(p.refund_amount ?? p.amount);
  const log = (level: 'info' | 'error', code: string, message: string, trxId?: string | null) =>
    recordOps({ kind: 'payment', level, source: 'admin', code, message, paymentId: id, bookingId: p.booking_id, amount, userId: p.user_id ?? undefined, details: { trxId } });
  const release = () => q("update payments set refund_method = null where id = $1 and status = 'refund_required'", [id]);
  if (amount !== input.expectedAmount) {
    await release();
    throw new ApiError('conflict', 'The refund amount changed. Look again before sending it.');
  }

  let reference = input.reference ?? null;
  if (input.method === 'bkash' && !(input.confirmStuck && reference)) {
    if (!bkashEnabled()) {
      await release();
      throw new ApiError('not_configured', 'bKash refunds aren’t set up on this server. Send it by hand and mark it with the transaction ID.');
    }
    if (isSimulated()) reference = `SIM-${p.id.slice(0, 8).toUpperCase()}`;
    else {
      if (!p.provider_payment_id || !p.trx_id) {
        await release();
        throw new ApiError('invalid', 'This payment has no bKash transaction to refund. Send it by hand.');
      }
      let res: { statusCode: string; refundTrxID?: string; statusMessage: string };
      try {
        res = await refundPayment({ paymentID: p.provider_payment_id, trxID: p.trx_id, amountPoisha: amount, reason: input.note || 'Booking cancelled' });
      } catch (e) {
        // No answer: bKash may or may not have sent it. Keep the claim so nobody sends it again blind.
        log('error', 'refund_unknown', 'A refund was asked for and bKash didn’t answer. Check the bKash panel.');
        await audit(actorId(by), 'payment.refund_unknown', 'payment', id, { amount, error: (e as Error).message });
        throw new ApiError('payment_failed', 'bKash didn’t answer. Check the bKash merchant panel before trying again.');
      }
      if (res.statusCode !== '0000' || !res.refundTrxID) {
        await release();
        log('error', 'refund_failed', `bKash refused a refund: ${res.statusMessage || 'no reason given'}`);
        await audit(actorId(by), 'payment.refund_failed', 'payment', id, { amount, bkash: res.statusMessage });
        throw new ApiError('payment_failed', `bKash said no: ${res.statusMessage || 'refund refused'}.`);
      }
      reference = res.refundTrxID;
    }
  }

  const done = await tx(async (c) => {
    const r = await c.query(
      `update payments set status = 'refunded', refunded_at = now(), refund_ref = $2, refund_note = $3, refunded_by = $4,
              refund_amount = coalesce(refund_amount, amount), updated_at = now()
        where id = $1 and status = 'refund_required' returning id`,
      [id, reference, input.note || null, actorId(by)],
    );
    if (!r.rowCount) return false;
    if (p.user_id)
      await c.query("insert into notifications (user_id, kind, title, body) values ($1, 'payment', 'Refund sent', $2)", [
        p.user_id,
        `৳${(amount / 100).toLocaleString('en-US')} is on its way back to you${input.method === 'bkash' ? ' on bKash' : ''}.`,
      ]);
    return true;
  });
  if (!done) throw new ApiError('conflict', 'This payment is already refunded.');
  log('info', 'refunded', input.method === 'bkash' ? 'Refund sent by bKash' : 'Refund sent by hand', reference);
  await audit(actorId(by), 'payment.refund', 'payment', id, { amount, method: input.method, reference, bookingId: p.booking_id });
  await audit(actorId(by), 'payment.refund', 'booking', p.booking_id, { amount, method: input.method });
  // The app notification was written with the refund; this is the email.
  await tellPlayer(p.user_id, {
    inbox: false,
    title: 'Your refund is on its way',
    body: `TurfSides sent your refund of ${taka(amount)}${input.method === 'bkash' ? ' to your bKash' : ''}.`,
    subject: `Refund sent: ${taka(amount)}`,
    rows: [
      ['Amount', taka(amount)],
      ['Sent by', input.method === 'bkash' ? 'bKash' : 'TurfSides'],
      ...(reference ? ([['Reference', reference]] as [string, string][]) : []),
    ],
    note: input.method === 'bkash' ? 'bKash usually shows it within a few minutes.' : undefined,
  });
  const out = await one<PaymentRow>(`${PAYMENT_LIST} where p.id = $1`, [id]);
  return paymentItem(out!);
}

// ── Reported reviews ────────────────────────────────────────────────────────

export const reportsQuery = z.object({ state: z.enum(['open', 'done']).default('open'), ...page });

type ReportRow = {
  id: string;
  venue_id: string;
  venue: string;
  author_name: string;
  author_id: string | null;
  rating: number;
  body: string;
  created_at: Date;
  hidden_at: Date | null;
  reasons: string[];
  reports: string;
  first_at: Date;
  resolved_at: Date | null;
  total: string;
};

export async function listReports(f: z.infer<typeof reportsQuery>) {
  const rows = await q<ReportRow>(
    `select r.id, r.venue_id, v.name venue, r.author_name, r.user_id author_id, r.rating, r.body, r.created_at, r.hidden_at,
            array_agg(distinct p.reason) reasons, count(*) reports, min(p.created_at) first_at, max(p.resolved_at) resolved_at,
            count(*) over () total
       from review_reports p join reviews r on r.id = p.review_id join venues v on v.id = r.venue_id
      group by r.id, v.name
     having ${f.state === 'open' ? 'bool_or(p.resolved_at is null)' : 'bool_and(p.resolved_at is not null)'}
      order by ${f.state === 'open' ? 'min(p.created_at) asc' : 'max(p.resolved_at) desc'}
      limit $1 offset $2`,
    [f.size, (f.page - 1) * f.size],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      venue: { id: r.venue_id, name: r.venue },
      author: { id: r.author_id, name: r.author_name },
      rating: r.rating,
      body: r.body,
      createdAt: r.created_at,
      removed: !!r.hidden_at,
      reasons: r.reasons,
      reports: num(r.reports),
      firstReportedAt: r.first_at,
      decidedAt: r.resolved_at,
    })),
    total: num(rows[0]?.total),
    page: f.page,
    size: f.size,
  };
}

export const decideInput = z.object({ action: z.enum(['remove', 'keep']) });

/** Remove: nobody sees the review and it stops counting. Keep (or put back): everyone sees it. */
export async function decideReport(by: AdminAuth | null, reviewId: string, action: 'remove' | 'keep') {
  const v = await one<{ venue_id: string }>(
    `update reviews set hidden_at = ${action === 'remove' ? 'coalesce(hidden_at, now())' : 'null'} where id = $1 returning venue_id`,
    [reviewId],
  );
  if (!v) throw new ApiError('not_found', 'This review is no longer there.');
  await q('update review_reports set resolved_at = now() where review_id = $1 and resolved_at is null', [reviewId]);
  await Promise.all([cacheDel(reviewsCacheKey(v.venue_id)), invalidateVenue(v.venue_id)]);
  if (by) {
    await audit(actorId(by), `review.${action}`, 'review', reviewId, { venueId: v.venue_id });
    const t = await one<{ owner_id: string; name: string }>('select owner_id, name from venues where id = $1', [v.venue_id]);
    await tellOwner(t?.owner_id, {
      venueId: v.venue_id,
      title: action === 'remove' ? 'Reported review removed' : 'Reported review kept',
      body:
        action === 'remove'
          ? `TurfSides checked a reported review on ${t?.name} and removed it. It no longer shows or counts in your rating.`
          : `TurfSides checked a reported review on ${t?.name}. It follows the rules, so it stays.`,
    });
  }
  return { ok: true, removed: action === 'remove' };
}
