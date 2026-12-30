import { config, isProd } from '../config';
import { one, q, tx } from '../db';
import { ApiError } from '../errors';
import * as bkash from '../lib/bkash';
import { randomToken } from '../lib/crypto';
import { advanceOf, payNow } from '../lib/partial';

import { confirmPool, poolStillFits, startPoolPayment } from './pool-cart';
import { HOLDING, expireUnpaid } from './matches';
import { expireChallenges } from './challenges';
import { refreshDays } from './venues';
import { sendBookingEmails } from './booking-emails';
import { recordOps, type OpsLevel } from './ops-log';

/** One line in the team's system logs (kept 48 hours) for something that happened to a payment. */
const logPayment = (
  p: { id: string; amount?: number; booking_id?: string | null; user_id?: string | null; invoice?: string },
  level: OpsLevel,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) =>
  recordOps({
    kind: 'payment',
    level,
    source: 'server',
    code,
    message,
    paymentId: p.id,
    bookingId: p.booking_id,
    amount: p.amount == null ? undefined : Number(p.amount),
    userId: p.user_id ?? undefined,
    details: { invoice: p.invoice, ...details },
  });

/** Which turf-days an order (or a single booking) covers, for refreshing the slot cache after a change. */
async function daysOf(orderId: string | null, bookingId?: string) {
  return q<{ venueId: string; day: string }>(
    'select distinct venue_id "venueId", day::text from bookings where ' + (orderId ? 'order_id = $1' : 'id = $1'),
    [orderId ?? bookingId],
  );
}

type PaymentRow = {
  id: string;
  kind: 'booking' | 'share';
  match_id: string | null;
  booking_id: string;
  order_id: string | null;
  user_id: string;
  amount: number;
  status: string;
  invoice: string;
  provider_payment_id: string | null;
  created_at: Date;
};

// Time the user has on the bKash page (same as the cart hold).
const PAYMENT_WINDOW_MIN = () => config.HOLD_MINUTES;
const P_COLS = 'id, kind, match_id, booking_id, order_id, user_id, amount, status, invoice, provider_payment_id, created_at';

/**
 * Start (or resume) a bKash payment for a hold. Idempotent per key: retrying after
 * a dropped connection returns the same payment instead of creating a second one.
 */
/** Where the browser goes after bKash: only our own app scheme (and Expo Go links outside production). */
/**
 * Where bKash may send the person back to after paying: the app (`turfsides://…`), or the website's
 * /payment/return page on an origin we own. Origins are compared exactly after parsing (never a prefix:
 * "https://turfsides.com.evil.com" must fail), so this can't be used as an open redirect.
 */
/** Poisha → "৳1,500", or "৳1,562.50" when there are poisha. */
const bdt = (poisha: number) => {
  const t = poisha / 100;
  return `৳${t.toLocaleString('en-IN', { minimumFractionDigits: t % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
};

export const webOrigins = () => {
  const site = new URL(config.SITE_URL);
  const www = new URL(site.href);
  www.hostname = site.hostname.startsWith('www.') ? site.hostname.slice(4) : `www.${site.hostname}`;
  const extra = config.WEB_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => {
    try {
      return [new URL(s).origin];
    } catch {
      return [];
    }
  });
  return new Set([site.origin, www.origin, ...extra]);
};

export function safeReturnUrl(url?: string) {
  if (!url || url.length > 300) return null;
  if (url.startsWith(`${config.APP_SCHEME}://`) || (!isProd && /^exps?:\/\//.test(url))) return url;
  try {
    const u = new URL(url);
    if (u.username || u.password || u.hash) return null;
    if (u.pathname !== '/payment/return' || !webOrigins().has(u.origin)) return null;
    if (isProd && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * `expected`: the amount (poisha) the app showed on the pay button. When sent and the cart now costs
 * something else (an extra or promo changed while the player slid), nothing starts.
 */
export async function startPayment(
  userId: string,
  holdId: string,
  idemKey: string,
  returnUrl?: string,
  note?: string,
  mode: 'full' | 'partial' = 'full',
  expected?: number,
) {
  if (!bkash.bkashEnabled()) throw new ApiError('not_configured', 'Payments are not available yet.');
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(idemKey)) throw new ApiError('invalid', 'Missing or invalid Idempotency-Key header.');

  const existing = await one<{ id: string }>('select id from payments where idempotency_key = $1', [idemKey]);
  if (existing) return replay(existing.id, userId);

  const created = await tx(async (c): Promise<PaymentRow | { replay: string }> => {
    const o = (
      await c.query<{ id: string; status: string; total: number; hold_expires_at: Date }>(
        'select id, status, total, hold_expires_at from orders where id = $1 and user_id = $2 for update',
        [holdId, userId],
      )
    ).rows[0];
    if (!o) throw new ApiError('not_found', 'Your hold was not found. Please pick the slot again.');
    // The same request twice at once: the other one may have got here first while we waited for the lock.
    const twin = (await c.query<{ id: string }>('select id from payments where idempotency_key = $1', [idemKey])).rows[0];
    if (twin) return { replay: twin.id };
    if (o.status !== 'held' || new Date(o.hold_expires_at) < new Date()) throw new ApiError('hold_expired', 'Your hold expired. Please pick the slot again.');
    const slots = (await c.query<{ id: string; total: string }>("select id, total from bookings where order_id = $1 and status = 'held' order by day, start_min", [o.id])).rows;
    const first = slots[0];
    if (!first) throw new ApiError('hold_expired', 'Your hold expired. Please pick the slot again.');
    // The turf's own setting, read fresh (the owner may have changed it while the player was at checkout).
    const adv = advanceOf(
      (await c.query<{ advance_enabled: boolean; advance_per_slot: string }>('select v.advance_enabled, v.advance_per_slot from venues v join orders o on o.venue_id = v.id where o.id = $1', [o.id])).rows[0] ?? {},
    );
    if (mode === 'partial' && !adv.enabled)
      throw new ApiError('invalid', 'This turf now takes full payment only. Please choose Full payment.');
    // Partial only makes a difference when a slot costs more than the per-slot amount; otherwise it's a full payment.
    const slotPartial = mode === 'partial' && slots.some((x) => Number(x.total) > adv.perSlot);
    // The swimming pool in the cart: paid now, or at the turf with the rest when the player pays part.
    const pool = await startPoolPayment(c, o.id, () => mode === 'partial');
    const partial = slotPartial || (mode === 'partial' && pool.total > 0);
    // What the order costs beyond its slots (the service fee, when there is one) is paid now too.
    const fee = Math.max(0, Number(o.total) - pool.total - slots.reduce((t, x) => t + Number(x.total), 0));
    const amount = slots.reduce((t, x) => t + payNow(Number(x.total), partial ? 'partial' : 'full', adv.perSlot), 0) + pool.now + fee;
    if (expected != null && expected !== amount)
      throw new ApiError('conflict', `Your total is now ${bdt(amount)}. Check it and slide again.`);
    const invoice = `TS${Date.now().toString(36).toUpperCase()}${randomToken(3).toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    const p = (
      await c.query<PaymentRow>(
        `insert into payments (booking_id, order_id, user_id, amount, status, idempotency_key, invoice) values ($1,$2,$3,$4,'initiated',$5,$6)
         returning ${P_COLS}`,
        [first.id, o.id, userId, amount, idemKey, invoice],
      )
    ).rows[0];
    // Keep every slot in the order locked while the user is on the bKash page.
    await c.query("update orders set status = 'pending', hold_expires_at = now() + make_interval(mins => $2) where id = $1", [o.id, PAYMENT_WINDOW_MIN()]);
    await c.query("update bookings set status = 'pending', hold_expires_at = now() + make_interval(mins => $2) where order_id = $1 and status = 'held'", [o.id, PAYMENT_WINDOW_MIN()]);
    // The customer's note goes on every slot of the order (or is cleared if they removed it).
    await c.query('update bookings set note = $2 where order_id = $1', [o.id, note ?? null]);
    // How each slot is paid: all of it now, or the turf's amount now and the rest at the turf.
    await c.query(
      `update bookings set pay_mode = $2, paid_online = case when $2 = 'partial' then least(total, $3) else total end where order_id = $1`,
      [o.id, partial ? 'partial' : 'full', adv.perSlot],
    );
    return p;
  });
  if ('replay' in created) return replay(created.replay, userId);
  const payment = created;
  // The hold now lasts the whole payment window: without this, a cached copy would show
  // the slots free when the original hold time passes.
  await refreshDays(await daysOf(payment.order_id, payment.booking_id));

  return openCheckout(payment, userId, returnUrl, async () => {
    // Couldn't reach bKash: release back to a held state so the user can retry with a new key.
    await tx(async (c) => {
      await c.query("update orders set status = 'held' where id = $1 and status = 'pending'", [payment.order_id]);
      await c.query("update bookings set status = 'held' where order_id = $1 and status = 'pending'", [payment.order_id]);
    });
  });
}

/**
 * The answer for a request key that already made a payment. If bKash is still being asked for its
 * page, wait for it: answering without the link would leave the player with nothing to pay on.
 */
async function replay(paymentId: string, userId: string) {
  for (let tries = 0; ; tries++) {
    const p = await one<{ user_id: string; status: string; checkout_url: string | null }>(
      "select user_id, status, last_response->>'bkashURL' checkout_url from payments where id = $1",
      [paymentId],
    );
    if (!p || p.user_id !== userId) throw new ApiError('conflict', 'This request key was already used.');
    if (p.status !== 'initiated' || p.checkout_url || tries >= 40) return { paymentId, checkoutUrl: p.checkout_url };
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Create the bKash payment (or the simulated one) for a payment row; `onFail` undoes local state. */
async function openCheckout(payment: PaymentRow, userId: string, returnUrl: string | undefined, onFail: () => Promise<void>) {
  try {
    let paymentID: string;
    let bkashURL: string;
    if (bkash.isSimulated()) {
      paymentID = `SIM${payment.id.replaceAll('-', '').slice(0, 16)}`;
      bkashURL = `${config.PUBLIC_URL}/v1/payments/simulate/${payment.id}`;
    } else {
      const user = await one<{ phone: string }>('select phone from users where id = $1', [userId]);
      ({ paymentID, bkashURL } = await bkash.createPayment({
        amountPoisha: payment.amount,
        invoice: payment.invoice,
        payerReference: `0${user?.phone ?? ''}`,
        callbackURL: `${config.PUBLIC_URL}/v1/payments/bkash/callback`,
      }));
    }
    await q(
      "update payments set provider_payment_id = $2, status = 'pending', last_response = jsonb_build_object('bkashURL', $3::text, 'returnUrl', $4::text), updated_at = now() where id = $1",
      [payment.id, paymentID, bkashURL, safeReturnUrl(returnUrl)],
    );
    logPayment(payment, 'info', 'started', 'bKash checkout opened');
    return { paymentId: payment.id, checkoutUrl: bkashURL };
  } catch (e) {
    logPayment(payment, 'error', 'not_opened', `bKash checkout didn’t open: ${(e as Error).message}`);
    await q("update payments set status = 'failed', updated_at = now() where id = $1", [payment.id]);
    await onFail();
    throw e;
  }
}

/** Retired: joining a squad or challenging a team has no payment in the app any more. */
export async function startSharePayment(userId: string, matchId: string, idemKey: string, returnUrl?: string) {
  // Squads and opponents pay the host at the turf now; nothing is paid in the app. Older apps
  // that still offer "Pay" get this message (accepting already confirmed them).
  void userId; void matchId; void idemKey; void returnUrl;
  throw new ApiError('forbidden', "No payment needed: you're confirmed once the host accepts. Pay your share to the host at the turf.");
}

/** A share payment went through: put the player in the squad (or flag a refund if the spot is gone). */
async function settleShare(p: PaymentRow, result: bkash.ExecRes) {
  return tx(async (c) => {
    const locked = (await c.query<{ status: string }>('select status from payments where id = $1 for update', [p.id])).rows[0];
    if (locked.status === 'completed') return { status: 'confirmed', matchId: p.match_id };
    await c.query("update payments set status = 'completed', trx_id = $2, last_response = last_response || $3::jsonb, updated_at = now() where id = $1", [
      p.id,
      result.trxID,
      JSON.stringify({ trxID: result.trxID, transactionStatus: result.transactionStatus }),
    ]);
    await c.query("insert into ledger_entries (payment_id, booking_id, kind, amount, note) values ($1,$2,'charge',$3,'bKash share')", [p.id, p.booking_id, p.amount]);
    const r = (
      await c.query<{ user_id: string; spots_total: number; status: string; title: string; type: string }>(
        'select user_id, spots_total, status, title, type from player_requests where id = $1 for update',
        [p.match_id],
      )
    ).rows[0];
    const m = (
      await c.query<{ status: string; spots: number }>('select status, spots from player_request_members where request_id = $1 and user_id = $2 for update', [p.match_id, p.user_id])
    ).rows[0];
    // Everyone else's paid or still-held spots (their holds are protected while they pay too).
    const othersTaken = (
      await c.query<{ n: number }>(`select coalesce(sum(m.spots), 0)::int n from player_request_members m where m.request_id = $1 and m.user_id <> $2 and (m.status = 'paid' or ${HOLDING})`, [
        p.match_id,
        p.user_id,
      ])
    ).rows[0].n;
    const paidOthers = (
      await c.query<{ n: number }>("select coalesce(sum(spots), 0)::int n from player_request_members where request_id = $1 and status = 'paid' and user_id <> $2", [p.match_id, p.user_id])
    ).rows[0].n;
    const mine = m?.spots ?? 1;
    // Still theirs if they were accepted (a checkout started inside the window keeps the spots
    // held, so a late landing is fine), the amount matches, and the spots are still free.
    const ok =
      !!r && r.status !== 'cancelled' && (m?.status === 'accepted' || m?.status === 'expired') && othersTaken + mine <= r.spots_total;
    if (!ok) {
      await c.query("update payments set status = 'refund_required' where id = $1", [p.id]);
      await c.query("insert into audit_log(action, entity, entity_id, data) values ('payment.share_refund', 'payment', $1, $2)", [p.id, JSON.stringify({ matchId: p.match_id })]);
      await c.query(
        "insert into notifications (user_id, kind, title, body, data) values ($1, 'match', 'Spot no longer available', 'Your payment arrived after the spot was gone. A full refund is on its way.', $2)",
        [p.user_id, JSON.stringify({ type: 'match_refund', matchId: p.match_id })],
      );
      return { status: 'refund_required', matchId: p.match_id };
    }
    await c.query("update player_request_members set status = 'paid', paid_at = now(), payment_id = $3 where request_id = $1 and user_id = $2", [p.match_id, p.user_id, p.id]);
    await c.query("update player_requests set spots_filled = $2, status = case when $2 >= spots_total and status = 'open' then 'full' else status end, updated_at = now() where id = $1", [
      p.match_id,
      paidOthers + mine,
    ]);
    const who = (await c.query<{ name: string }>('select name from users where id = $1', [p.user_id])).rows[0]?.name ?? 'A player';
    const amount = bdt(p.amount);
    const opponent = r.type === 'opponent';
    const team = opponent
      ? ((await c.query<{ team_name: string | null }>('select team_name from player_request_members where request_id = $1 and user_id = $2', [p.match_id, p.user_id])).rows[0]
          ?.team_name ?? who)
      : who;
    await c.query("insert into notifications (user_id, kind, title, body, data) values ($1, 'match', $2, $3, $4)", [
      p.user_id,
      opponent ? 'Game on!' : "You're in the squad",
      opponent ? `${amount} via bKash. Your team is confirmed for "${r.title}".` : `${amount} via bKash. See you on the pitch.`,
      JSON.stringify({ type: 'match_paid', matchId: p.match_id }),
    ]);
    await c.query("insert into notifications (user_id, kind, title, body, data) values ($1, 'match', $2, $3, $4)", [
      r.user_id,
      opponent ? 'Opponent confirmed' : 'A player paid',
      opponent ? `${team} paid and will play you in "${r.title}".` : `${who} paid and joined "${r.title}".`,
      JSON.stringify({ type: 'match_member_paid', matchId: p.match_id }),
    ]);
    return { status: 'confirmed', matchId: p.match_id };
  });
}

/**
 * Executes and verifies the payment with bKash, then confirms the booking.
 * Safe to call any number of times (callback, app polling, reconciliation job):
 * the payment row is locked and a completed payment is never processed twice.
 */
/**
 * `status`: confirmed | pending | failed, the values every app version knows. Paid but the slot or
 * spot was gone (the money goes back): status `failed` as before, plus `refund` (pending = on its
 * way, done = sent back) for apps that read it. A pending answer says why in `check`: `unpaid` =
 * bKash says it wasn't paid, `unknown` = bKash couldn't be asked or its answer didn't match (never
 * treat that as unpaid).
 */
export type Finalized = { status: string; refund?: 'pending' | 'done'; bookingId?: string; kind?: 'share'; matchId?: string; check?: 'unpaid' | 'unknown' };

/** A payment's stored status as the app sees it. */
const shown = (status: string): Pick<Finalized, 'status' | 'refund'> =>
  status === 'initiated'
    ? { status: 'pending' }
    : status === 'refund_required'
      ? { status: 'failed', refund: 'pending' }
      : status === 'refunded'
        ? { status: 'failed', refund: 'done' }
        : { status: 'failed' };

export async function finalize(paymentId: string): Promise<Finalized> {
  const p = await one<PaymentRow>(`select ${P_COLS} from payments where id = $1`, [paymentId]);
  if (!p) return { status: 'failed' };
  if (p.status === 'completed') return p.kind === 'share' ? { status: 'confirmed', kind: 'share', matchId: p.match_id ?? undefined } : { status: 'confirmed', bookingId: p.booking_id };
  if (p.status !== 'pending' || !p.provider_payment_id) return shown(p.status);

  // 1) Ask bKash (outside the DB transaction: network calls never hold row locks).
  let result: bkash.ExecRes;
  // Only a successful status answer from bKash naming a state that isn't Completed proves it wasn't
  // paid. Error answers, missing fields or no answer leave it unknown (never failed).
  let unpaid = false;
  if (bkash.isSimulated()) {
    const sim = await one<{ approved: boolean; silent: boolean }>(
      "select (last_response->>'simApproved')::boolean approved, (last_response->>'simSilent')::boolean silent from payments where id = $1",
      [p.id],
    );
    if (sim?.silent) return { status: 'pending', check: 'unknown' }; // tests: bKash isn't answering
    if (!sim?.approved) return { status: 'pending', check: 'unpaid' };
    result = { paymentID: p.provider_payment_id, trxID: `SIMTRX${p.id.slice(0, 8)}`, transactionStatus: 'Completed', amount: bkash.toTaka(p.amount), statusCode: '0000', statusMessage: 'Successful', merchantInvoiceNumber: p.invoice };
  } else {
    // A failed execute (already executed, or a network error) falls back to asking for the status;
    // if that fails too the error goes up: the payment's state is unknown, not failed.
    result = await bkash.executePayment(p.provider_payment_id).catch(() => bkash.queryPayment(p.provider_payment_id!));
    if (result.transactionStatus !== 'Completed') {
      const status = await bkash.queryPayment(p.provider_payment_id); // already executed, or not yet authorised?
      if (status.transactionStatus === 'Completed') result = status;
      else unpaid = bkash.isDefinitelyUnpaid(status);
    }
  }

  const ok =
    result.transactionStatus === 'Completed' &&
    bkash.fromTaka(result.amount ?? '0') === p.amount &&
    (!result.merchantInvoiceNumber || result.merchantInvoiceNumber === p.invoice) &&
    !!result.trxID;
  if (!ok) {
    if (result.transactionStatus !== 'Completed') return { status: 'pending', check: unpaid ? 'unpaid' : 'unknown' };
    // bKash took money but the amount or invoice doesn't match ours: keep it open for a person to check.
    const first = await q(
      `insert into audit_log(action, entity, entity_id, data) select 'payment.mismatch', 'payment', $1, $2
        where not exists (select 1 from audit_log where action = 'payment.mismatch' and entity_id = $1) returning id`,
      [p.id, JSON.stringify({ trxID: result.trxID, amount: result.amount, invoice: result.merchantInvoiceNumber })],
    );
    if (first.length)
      logPayment(p, 'error', 'mismatch', 'bKash took money, but the amount or invoice doesn’t match ours. Check it by hand.', { trxId: result.trxID, bkashAmount: result.amount });
    return { status: 'pending', check: 'unknown' };
  }

  if (p.kind === 'share') {
    const r = await settleShare(p, result);
    return { ...(r.status === 'refund_required' ? shown('refund_required') : { status: r.status }), kind: 'share', matchId: r.matchId ?? undefined };
  }

  // 2) Record it atomically.
  const out = await tx(async (c) => {
    const locked = (await c.query<{ status: string }>('select status from payments where id = $1 for update', [p.id])).rows[0];
    if (locked.status === 'completed') return { status: 'confirmed', bookingId: p.booking_id };
    // Every slot of the order (older payments cover a single booking).
    const slots = (
      await c.query<{ id: string; status: string; venue_id: string; day: string }>(
        p.order_id
          ? 'select id, status, venue_id, day::text from bookings where order_id = $1 order by day, start_min for update'
          : 'select id, status, venue_id, day::text from bookings where id = $1 for update',
        [p.order_id ?? p.booking_id],
      )
    ).rows;
    const ids = slots.map((x) => x.id);
    await c.query("update payments set status = 'completed', trx_id = $2, last_response = last_response || $3::jsonb, updated_at = now() where id = $1", [
      p.id,
      result.trxID,
      JSON.stringify({ trxID: result.trxID, transactionStatus: result.transactionStatus }),
    ]);
    await c.query("insert into ledger_entries (payment_id, booking_id, kind, amount, note) values ($1,$2,'charge',$3,'bKash')", [p.id, p.booking_id, p.amount]);

    // Turf and pool are one booking: if the pool filled up after the hold ran out, all of it goes back.
    const fits = !p.order_id || (await poolStillFits(c, p.order_id));
    let confirmed = fits && slots.length > 0 && slots.every((x) => x.status === 'pending' || x.status === 'held');
    if (fits && !confirmed && slots.length && slots.every((x) => ['pending', 'held', 'expired'].includes(x.status))) {
      // Paid after the hold ran out: re-confirm only if every slot is still free (all or nothing).
      await c.query('savepoint late');
      try {
        await c.query("update bookings set status = 'confirmed' where id = any($1::uuid[])", [ids]);
        confirmed = true;
      } catch {
        await c.query('rollback to savepoint late');
      }
    }
    if (confirmed) {
      const poolDue = p.order_id ? await confirmPool(c, p.order_id) : null;
      await c.query("update bookings set status = 'confirmed', confirmed_at = now(), hold_expires_at = null where id = any($1::uuid[])", [ids]);
      const due = Number(
        (await c.query<{ due: string }>('select coalesce(sum(total - coalesce(paid_online, total)), 0) due from bookings where id = any($1::uuid[])', [ids])).rows[0].due,
      ) + (poolDue ?? 0);
      if (p.order_id) await c.query("update orders set status = 'confirmed', confirmed_at = now(), hold_expires_at = null where id = $1", [p.order_id]);
      await c.query(
        "insert into notifications (user_id, kind, title, body, data) values ($1, 'payment', 'Payment received', $2, $3)",
        [
          p.user_id,
          `${bdt(p.amount)} via bKash. ${ids.length > 1 ? `Your ${ids.length} slots${poolDue == null ? '' : ' and swimming pool'} are` : poolDue == null ? 'Your booking is' : 'Your turf and swimming pool are'} confirmed.${
            due > 0 ? ` Pay the remaining ${bdt(due)} at the turf.` : ''
          }`,
          // Opens the ticket in the app and on the website.
          p.booking_id ? JSON.stringify({ bookingId: p.booking_id }) : null,
        ],
      );
    } else {
      // Never double-book: money is flagged for refund and support is notified via the audit log.
      await c.query("update payments set status = 'refund_required' where id = $1", [p.id]);
      if (!fits) await c.query("update bookings set status = 'expired' where id = any($1::uuid[]) and status in ('pending', 'held')", [ids]);
      if (p.order_id) await c.query("update orders set status = 'expired' where id = $1 and status <> 'confirmed'", [p.order_id]);
      await c.query("insert into audit_log(action, entity, entity_id, data) values ('payment.late_refund', 'payment', $1, $2)", [p.id, JSON.stringify({ bookingIds: ids, orderId: p.order_id })]);
      await c.query(
        "insert into notifications (user_id, kind, title, body, data) values ($1, 'payment', 'Slot no longer available', 'Your payment arrived after the slot was taken. A full refund is on its way.', $2)",
        [p.user_id, p.booking_id ? JSON.stringify({ bookingId: p.booking_id }) : null],
      );
    }
    return { status: confirmed ? 'confirmed' : 'refund_required', bookingId: p.booking_id, days: slots.map((x) => [x.venue_id, x.day] as const), fresh: confirmed };
  });
  // `days` is only there when this call settled it, so each payment is logged once.
  if ('days' in out) {
    if (out.status === 'confirmed') logPayment(p, 'info', 'paid', 'Payment received, booking confirmed', { trxId: result.trxID });
    else logPayment(p, 'error', 'paid_too_late', 'Paid, but the slot was already gone. A refund is due.', { trxId: result.trxID });
  }
  if ('days' in out && out.days) await refreshDays(out.days.map(([venueId, day]) => ({ venueId, day })));
  // Confirmation emails (player + turf owner): only from the call that confirmed it, in the background.
  if ('fresh' in out && out.fresh) void sendBookingEmails(p.id);
  return { ...(out.status === 'refund_required' ? shown('refund_required') : { status: out.status }), bookingId: out.bookingId };
}

/**
 * bKash sent the browser back with "cancel" or "failure". Anyone can open that link, so it proves
 * nothing: bKash is asked first. Only a payment it says wasn't taken is closed. If it was paid, the
 * booking is confirmed; if bKash can't say, the payment stays pending and reconcile() keeps asking.
 * Returns the status to send back to the app.
 */
export async function closeUnpaid(paymentId: string, status: 'cancel' | 'failure') {
  const r: Finalized = await finalize(paymentId).catch(() => ({ status: 'pending', check: 'unknown' as const }));
  if (r.status === 'confirmed') return 'confirmed';
  if (r.status === 'pending' && r.check !== 'unpaid') return 'pending';
  if (r.status === 'pending') await abandon(paymentId, status === 'cancel' ? 'cancelled' : 'failed');
  return status;
}

/** Close a payment known to be unpaid (see closeUnpaid) and free the slot again for a retry. */
async function abandon(paymentId: string, status: 'cancelled' | 'failed') {
  const touched = await tx(async (c) => {
    const p = (await c.query<{ booking_id: string; order_id: string | null; status: string; kind: string; amount: number; user_id: string | null; invoice: string }>('select booking_id, order_id, status, kind, amount, user_id, invoice from payments where id = $1 for update', [paymentId])).rows[0];
    if (!p || p.status !== 'pending') return null;
    await c.query('update payments set status = $2, updated_at = now() where id = $1', [paymentId, status]);
    if (p.kind === 'share') return null; // the spot stays reserved until its own deadline
    if (p.order_id) {
      await c.query("update orders set status = 'held', hold_expires_at = least(hold_expires_at, now() + interval '5 minutes') where id = $1 and status = 'pending'", [p.order_id]);
      await c.query("update bookings set status = 'held', hold_expires_at = least(hold_expires_at, now() + interval '5 minutes') where order_id = $1 and status = 'pending'", [p.order_id]);
    } else {
      await c.query("update bookings set status = 'held', hold_expires_at = least(hold_expires_at, now() + interval '5 minutes') where id = $1 and status = 'pending'", [p.booking_id]);
    }
    return p;
  });
  if (touched) {
    logPayment({ id: paymentId, ...touched }, 'warn', status, status === 'cancelled' ? 'The player stopped at bKash without paying' : 'bKash refused the payment');
    await refreshDays(await daysOf(touched.order_id, touched.booking_id));
  }
}

export async function paymentStatus(userId: string, paymentId: string) {
  const p = await one<{ id: string; status: string; booking_id: string; kind: string; match_id: string | null }>(
    'select id, status, booking_id, kind, match_id from payments where id = $1 and user_id = $2',
    [paymentId, userId],
  );
  if (!p) throw new ApiError('not_found', 'Payment not found.');
  if (p.status === 'completed') return p.kind === 'share' ? { status: 'confirmed', kind: 'share', matchId: p.match_id } : { status: 'confirmed', bookingId: p.booking_id };
  if (p.status === 'pending') {
    const { check: _check, ...r } = await finalize(p.id);
    return r;
  }
  return shown(p.status);
}

/** Scheduled job: settle pending payments whose callback was missed, and release expired holds. */
export async function reconcile() {
  const pending = await q<{ id: string; expired: boolean; booking_id: string; order_id: string | null; kind: string; amount: number; user_id: string | null; invoice: string }>(
    `select p.id, p.kind, p.booking_id, p.order_id, p.amount, p.user_id, p.invoice,
            case when p.kind = 'share' then p.created_at < now() - interval '20 minutes'
                 else coalesce(o.hold_expires_at, b.hold_expires_at) < now() - interval '2 minutes' end as expired
       from payments p join bookings b on b.id = p.booking_id left join orders o on o.id = p.order_id
      where p.status = 'pending' and p.created_at < now() - interval '1 minute' order by p.updated_at limit 25`,
  );
  let settled = 0;
  for (const p of pending) {
    const r: Finalized = await finalize(p.id).catch(() => ({ status: 'pending', check: 'unknown' as const }));
    if (r.status === 'confirmed') settled++;
    else if (r.status !== 'pending' || !p.expired) continue;
    else if (r.check !== 'unpaid') {
      // bKash couldn't say (or said something odd): the money may have been taken, so the payment
      // stays pending and is asked again on later runs (oldest-checked first); a late success is
      // confirmed if the slots are still free, else refunded. The slots are let go meanwhile.
      const firstTime = await tx(async (c) => {
        await c.query('update payments set updated_at = now() where id = $1', [p.id]);
        const noted = await c.query(
          `insert into audit_log(action, entity, entity_id, data) select 'payment.unresolved', 'payment', $1, '{}'::jsonb
            where not exists (select 1 from audit_log where action = 'payment.unresolved' and entity_id = $1) returning id`,
          [p.id],
        );
        if (p.kind === 'share') return noted.rowCount;
        if (p.order_id) {
          await c.query("update orders set status = 'expired' where id = $1 and status = 'pending'", [p.order_id]);
          await c.query("update bookings set status = 'expired' where order_id = $1 and status = 'pending'", [p.order_id]);
        } else {
          await c.query("update bookings set status = 'expired' where id = $1 and status = 'pending'", [p.booking_id]);
        }
        return noted.rowCount;
      });
      if (firstTime) logPayment(p, 'error', 'unknown', 'bKash can’t say whether this was paid. We keep asking; the slot was let go.');
      if (p.kind !== 'share') await refreshDays(await daysOf(p.order_id, p.booking_id));
    } else if (p.kind === 'share') {
      await q("update payments set status = 'failed', updated_at = now() where id = $1 and status = 'pending'", [p.id]);
    } else if (p.expired) {
      await tx(async (c) => {
        await c.query("update payments set status = 'failed', updated_at = now() where id = $1 and status = 'pending'", [p.id]);
        if (p.order_id) {
          await c.query("update orders set status = 'expired' where id = $1 and status = 'pending'", [p.order_id]);
          await c.query("update bookings set status = 'expired' where order_id = $1 and status = 'pending'", [p.order_id]);
        } else {
          await c.query("update bookings set status = 'expired' where id = $1 and status = 'pending'", [p.booking_id]);
        }
      });
      logPayment(p, 'warn', 'expired', 'The time to pay ran out and nothing was paid');
      await refreshDays(await daysOf(p.order_id, p.booking_id));
    }
  }
  const released = (await one<{ n: number }>('select release_expired_holds() n'))?.n ?? 0;
  const spots = await expireUnpaid();
  const requests = await expireChallenges();
  return { checked: pending.length, settled, releasedHolds: released, releasedSpots: spots, expiredRequests: requests };
}
