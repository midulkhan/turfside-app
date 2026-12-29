import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { ApiError } from '../errors';
import { sendWalkinTicket } from '../services/booking-emails';
import * as dash from '../services/owner-dash';
import * as payouts from '../services/payouts';
import { ticketForOwner } from '../services/tickets';
import { qrSvgMarkup } from '../lib/ticket-pdf';
import { resolveLocation } from '../services/geo';
import { deleteOwnerPushToken, saveOwnerPushToken } from '../services/owner-push';
import * as staff from '../services/owner-staff';
import * as customers from '../services/owner-customers';
import { replyInput, replyToReview } from '../services/owner-reviews';
import * as payoutAccount from '../services/owner-payout-account';
import * as promos from '../services/promos';
import * as addons from '../services/addons';
import * as summary from '../services/owner-summary';
import * as offers from '../services/offers';
import * as pools from '../services/pools';
import * as reminders from '../services/walkin-reminders';
import { forOwner as forOwnerTerms } from '../services/partner-terms';

/**
 * Owner dashboard routes (/v1/owner/*, plus the public tournaments list). Registered from
 * app.ts with its own guard and parser so this module has no say over player routes.
 * Each owner query is scoped to the signed-in owner's own turfs inside the service.
 */
type Helpers = {
  requireOwner: (req: FastifyRequest) => Promise<void>;
  parse: <T extends z.ZodType>(schema: T, data: unknown) => z.infer<T>;
  /** Where a request came from (IP, the app's device label). */
  meta: (req: FastifyRequest) => { ip: string; device?: string };
};

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i, 'Not found.');
const venueParam = z.object({ id: z.string().regex(/^v_[A-Za-z0-9_]{1,40}$/, 'Unknown turf.') });

export function registerOwnerRoutes(app: FastifyInstance, { requireOwner, parse, meta }: Helpers) {
  const owner = { preHandler: requireOwner };
  // Writes: generous for a person clicking around, tight enough to stop a runaway script.
  const write = { preHandler: requireOwner, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

  // Map picker: a pasted Google Maps link (or coordinates) → the exact point. No Google API.
  app.post('/v1/owner/geo/resolve', { preHandler: requireOwner, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) =>
    resolveLocation(parse(z.object({ text: z.string().trim().min(3).max(2000) }), req.body).text),
  );
  /** Whose turfs: the owner (staff act for theirs). */
  const me = (req: FastifyRequest) => req.user!.ownerId ?? req.user!.userId;
  /** The person signed in (their own phone, their own staff list). */
  const self = (req: FastifyRequest) => req.user!.userId;
  const id = (req: FastifyRequest) => parse(z.object({ id: uuid }), req.params).id;

  // Push: this phone's Expo push token (one per device, tied to this sign-in).
  app.put('/v1/owner/push-token', write, async (req) => {
    const b = parse(z.object({ token: z.string().max(200).regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/, 'Not a push token.'), platform: z.enum(['ios', 'android']) }), req.body);
    await saveOwnerPushToken(self(req), req.user!.sessionId, b.token, b.platform);
    return { ok: true };
  });
  app.delete('/v1/owner/push-token', write, async (req) => {
    await deleteOwnerPushToken(self(req), parse(z.object({ token: z.string().max(200) }), req.body ?? {}).token);
    return { ok: true };
  });

  // Staff: who I am (owner or staff, and for whom); the owner adds and removes staff and sets their access.
  const staffAccess = z.enum(['staff', 'full']);
  app.get('/v1/owner/role', owner, async (req) => staff.role(self(req)));
  app.get('/v1/owner/staff', owner, async (req) => staff.listStaff(self(req)));
  app.post('/v1/owner/staff', { preHandler: requireOwner, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) =>
    staff.addStaff(self(req), parse(z.object({ name: z.string().trim().min(2, 'Enter their name.').max(80), email: z.string().trim().email('Enter a valid email.').max(254), access: staffAccess.default('staff') }), req.body)),
  );
  app.patch('/v1/owner/staff/:id', write, async (req) => staff.setStaffAccess(self(req), id(req), parse(z.object({ access: staffAccess }), req.body).access));
  app.delete('/v1/owner/staff/:id', write, async (req) => staff.removeStaff(self(req), id(req)));

  // Overview
  app.get('/v1/owner/stats', owner, async (req) => {
    const f = parse(dash.statsQuery, req.query);
    // `pool`: the swimming pool's own money and people over the same days (null = no pool). Not in `current`.
    const [s, pool] = await Promise.all([dash.stats(me(req), f), dash.venueScope(me(req), f.venueId).then((v) => pools.poolTotals(v, f.from, f.to))]);
    return { ...s, pool };
  });
  app.get('/v1/owner/calendar', owner, async (req) => {
    const p = parse(z.object({ venueId: z.string().max(60).optional(), month: z.string().max(7) }), req.query);
    return dash.calendar(me(req), p.venueId, p.month);
  });

  // Earnings and payouts (amounts in poisha). Balance is for all the owner's turfs.
  app.get('/v1/owner/earnings', owner, async (req) => {
    const f = parse(payouts.earningsQuery, req.query);
    return payouts.ownerEarnings(me(req), f, await dash.venueScope(me(req), f.venueId));
  });
  // What TurfSides set for this partner: free start, walk-in limit and charge, and where they stand.
  app.get('/v1/owner/terms', owner, async (req) => forOwnerTerms(me(req)));
  app.get('/v1/owner/earnings/entries', owner, async (req) => payouts.ownerEntries(me(req), parse(payouts.entriesQuery, req.query)));
  // Where payouts are sent (owners only; every change is emailed to them).
  app.get('/v1/owner/payout-account', owner, async (req) => payoutAccount.getPayoutAccount(me(req)));
  // Changing where the money goes needs the emailed code (ticket + code in the body).
  const payoutCtx = (req: FastifyRequest) => ({ actorId: req.user!.userId, ip: req.ip, device: meta(req).device });
  app.put('/v1/owner/payout-account', write, async (req) =>
    payoutAccount.setPayoutAccount(me(req), parse(payoutAccount.payoutAccountInput, req.body), {
      ...payoutCtx(req),
      ...parse(payoutAccount.payoutConfirm, req.body),
    }),
  );
  app.delete('/v1/owner/payout-account', write, async (req) => payoutAccount.removePayoutAccount(me(req), payoutCtx(req)));
  app.get('/v1/owner/payout-account/history', owner, async (req) => payoutAccount.payoutAccountHistory(me(req)));
  app.get('/v1/owner/payouts', owner, async (req) => payouts.ownerPayouts(me(req), parse(payouts.payoutsQuery, req.query)));
  app.get('/v1/owner/payouts/:id', owner, async (req) => payouts.ownerPayout(me(req), id(req)));

  // Bookings
  // Staff (without full access) see bookings without what the owner earns from them.
  const forStaff = <B extends { earning?: unknown; pool?: unknown }>(req: FastifyRequest, b: B): B =>
    req.user!.staff ? { ...b, earning: undefined, ...(Array.isArray(b.pool) ? { pool: b.pool.map((p) => ({ ...p, earning: null })) } : {}) } : b;
  // Turf and swimming pool bookings in one list (the dashboard's Bookings page).
  app.get('/v1/owner/bookings/all', owner, async (req) => {
    const r = await pools.listAllBookings(me(req), parse(pools.allBookingsQuery, req.query));
    return { ...r, items: (r.items as { earning?: unknown; pool?: unknown }[]).map((b) => forStaff(req, b)) };
  });
  app.get('/v1/owner/bookings', owner, async (req) => {
    const r = await dash.listBookings(me(req), parse(dash.bookingQuery, req.query));
    return { ...r, items: r.items.map((b) => forStaff(req, b)) };
  });
  app.get('/v1/owner/bookings/:id', owner, async (req) => {
    const b = forStaff(req, await dash.getBooking(me(req), id(req)));
    // The refund a cancel would make now (owners only: staff don't see money).
    // `pool`: the swimming pool booked with it (empty when there's none).
    const [refundIfCancelled, pool] = await Promise.all([
      req.user!.staff || b.status !== 'confirmed' ? null : dash.refundIfCancelled(me(req), id(req)),
      pools.poolOnTicket(me(req), b.orderId),
    ]);
    return forStaff(req, { ...b, refundIfCancelled, pool });
  });
  app.post('/v1/owner/bookings', write, async (req) => {
    // The app sends an Idempotency-Key: a retry after a timeout gets the walk-in it already made.
    const key = req.headers['idempotency-key'];
    const body = parse(dash.walkinInput, req.body);
    const r = await dash.createWalkin(me(req), body, req.user!.userId, typeof key === 'string' ? key : undefined);
    return { ...r, bookings: r.bookings.map((b) => forStaff(req, b)) };
  });
  // Edit a booking the owner added (walk-in / phone). App bookings can't be edited.
  app.patch('/v1/owner/bookings/:id', write, async (req) =>
    forStaff(req, await dash.updateWalkin(me(req), id(req), parse(dash.walkinEditInput, req.body), req.user!.userId)),
  );
  // Move any booking (walk-in or paid online) to another free session; the player is told.
  app.post('/v1/owner/bookings/:id/move', write, async (req) =>
    forStaff(req, await dash.moveBooking(me(req), id(req), parse(dash.moveInput, req.body), req.user!.userId)),
  );
  // The pool booked with it is cancelled too, unless the partner keeps it (then it costs the normal price).
  app.post('/v1/owner/bookings/:id/cancel', write, async (req) =>
    pools.cancelTurf(
      me(req),
      id(req),
      parse(z.object({ reason: z.string().trim().max(200).default(''), pool: z.enum(['cancel', 'keep']).default('cancel') }), req.body ?? {}),
      req.user!.userId,
    ),
  );
  app.post('/v1/owner/bookings/:id/check-in', write, async (req) => forStaff(req, await dash.checkIn(me(req), id(req), req.user!.userId)));
  app.post('/v1/owner/bookings/:id/no-show', write, async (req) => {
    const body = parse(z.object({ noShow: z.boolean().default(true) }), req.body ?? {});
    return forStaff(req, await dash.markNoShow(me(req), id(req), body.noShow, req.user!.userId));
  });
  // Walk-in reminders (email, and SMS when set up) about a day before each game: on or off.
  app.get('/v1/owner/walkin-settings', owner, async (req) => reminders.getReminderSetting(me(req)));
  app.put('/v1/owner/walkin-settings', write, async (req) =>
    reminders.setReminderSetting(me(req), parse(z.object({ reminders: z.boolean() }), req.body).reminders),
  );
  // A walk-in's money taken at the counter (an advance, then the rest).
  app.post('/v1/owner/bookings/:id/collect', write, async (req) => {
    const body = parse(dash.collectInput, req.body ?? {});
    const key = req.headers['idempotency-key'];
    return forStaff(req, await dash.collectPayment(me(req), id(req), body.amount, { due: body.due, actorId: req.user!.userId, key: typeof key === 'string' ? key : undefined }));
  });
  // Customers: everyone who booked the owner's turfs, with a private note and tag.
  const ckey = (req: FastifyRequest) => (req.params as { key: string }).key;
  app.get('/v1/owner/customers', owner, async (req) => customers.listCustomers(me(req), parse(customers.customerQuery, req.query)));
  app.get('/v1/owner/customers/:key', owner, async (req) => customers.getCustomer(me(req), ckey(req)));
  app.put('/v1/owner/customers/:key/note', write, async (req) =>
    customers.setCustomerNote(me(req), ckey(req), parse(customers.customerNoteInput, req.body ?? {})),
  );
  // A regular weekly booking: cancel every week from today on.
  app.post('/v1/owner/series/:id/cancel', write, async (req) =>
    dash.cancelSeries(me(req), id(req), parse(z.object({ reason: z.string().trim().max(200).default('') }), req.body ?? {}).reason, req.user!.userId),
  );

  // A day's sessions with who has them (never cached: live, like player slots)
  app.get('/v1/owner/venues/:id/day', owner, async (req) => {
    const v = parse(venueParam, req.params).id;
    const sheet = await dash.daySheet(me(req), v, parse(z.object({ day: dash.dayKey }), req.query).day);
    return req.user!.staff ? { ...sheet, sessions: sheet.sessions.map((s) => ({ ...s, booking: s.booking && forStaff(req, s.booking) })) } : sheet;
  });

  // Closures
  app.get('/v1/owner/venues/:id/blocks', owner, async (req) => {
    const p = parse(z.object({ from: dash.dayKey, to: dash.dayKey }), req.query);
    return dash.listBlocks(me(req), parse(venueParam, req.params).id, p.from, p.to);
  });
  // A booking's ticket: the QR players show at reception (the same pass as their app) and the
  // ticket link. Walk-ins can have the ticket emailed again (e.g. after fixing the address).
  app.get('/v1/owner/bookings/:id/ticket', owner, async (req) => {
    const t = await ticketForOwner(me(req), id(req));
    return { code: t.code, status: t.status, url: t.url, email: t.email, pass: t.pass || null, qrSvg: t.pass ? qrSvgMarkup(t.pass, 240) : null };
  });
  app.post('/v1/owner/bookings/:id/ticket/send', { preHandler: requireOwner, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const t = await ticketForOwner(me(req), id(req));
    if (t.source !== 'walkin') throw new ApiError('forbidden', 'App bookings already have their ticket in the player’s app.');
    if (!t.pass) throw new ApiError('conflict', 'This booking has no valid ticket any more.');
    if (!t.email) throw new ApiError('invalid', 'Add the customer’s email first (Edit).');
    const sent = await sendWalkinTicket([t.id]);
    if (!sent) throw new ApiError('internal', 'We couldn’t send the email. Try again in a moment.');
    return { sent: true, to: t.email };
  });
  app.post('/v1/owner/blocks', write, async (req) => dash.createBlocks(me(req), parse(dash.blockInput, req.body)));
  app.delete('/v1/owner/blocks/:id', write, async (req) => dash.deleteBlock(me(req), id(req)));

  // Reviews
  app.get('/v1/owner/reviews', owner, async (req) => {
    const p = parse(
      z.object({ venueId: z.string().max(60).optional(), cursor: z.coerce.number().int().min(0).max(100_000).default(0) }),
      req.query,
    );
    return dash.listReviews(me(req), p.venueId, p.cursor);
  });

  // Offers: automatic discounts, no code needed (owners only).
  app.get('/v1/owner/offers', owner, async (req) => offers.listOffers(me(req)));
  app.post('/v1/owner/offers', write, async (req) => offers.createOffer(me(req), parse(offers.offerInput, req.body)));
  app.put('/v1/owner/offers/:id', write, async (req) => offers.editOffer(me(req), id(req), parse(offers.offerInput, req.body)));
  app.patch('/v1/owner/offers/:id', write, async (req) => offers.updateOffer(me(req), id(req), parse(offers.offerPatch, req.body ?? {})));
  app.delete('/v1/owner/offers/:id', write, async (req) => offers.deleteOffer(me(req), id(req)));

  // The daily summary (owners only).
  app.get('/v1/owner/summary', owner, async (req) => {
    const f = parse(summary.rangeQuery, req.query);
    const [s, pool] = await Promise.all([
      summary.dailySummary(me(req), f),
      dash.venueScope(me(req), f.venueId).then((v) => pools.poolTotals(v, f.from, f.to ?? f.from)),
    ]);
    return { ...s, pool };
  });

  // Extras sold with a booking, per turf (owners only).
  app.get('/v1/owner/venues/:id/addons', owner, async (req) => addons.listAddons(me(req), parse(venueParam, req.params).id));
  app.post('/v1/owner/venues/:id/addons', write, async (req) => addons.createAddon(me(req), parse(venueParam, req.params).id, parse(addons.addonInput, req.body)));
  app.patch('/v1/owner/addons/:id', write, async (req) => addons.updateAddon(me(req), id(req), parse(addons.addonPatch, req.body ?? {})));
  app.delete('/v1/owner/addons/:id', write, async (req) => addons.deleteAddon(me(req), id(req)));

  // Swimming pool: its settings (owners), its day, bookings and closed times.
  app.get('/v1/owner/pools', owner, async (req) => pools.poolVenues(me(req)));
  app.get('/v1/owner/venues/:id/pool', owner, async (req) => pools.getPool(me(req), parse(venueParam, req.params).id));
  app.put('/v1/owner/venues/:id/pool', write, async (req) => pools.savePool(me(req), parse(venueParam, req.params).id, parse(pools.poolInput, req.body), req.user!.userId));
  app.get('/v1/owner/venues/:id/pool/day', owner, async (req) => {
    const d = await pools.poolDay(me(req), parse(venueParam, req.params).id, parse(z.object({ day: dash.dayKey }), req.query).day);
    return { ...d, sessions: d.sessions.map((s) => ({ ...s, bookings: s.bookings.map((b) => forStaff(req, b)) })) };
  });
  app.get('/v1/owner/venues/:id/pool/closures', owner, async (req) => {
    const p = parse(z.object({ from: dash.dayKey, to: dash.dayKey }), req.query);
    return pools.listPoolClosures(me(req), parse(venueParam, req.params).id, p.from, p.to);
  });
  app.post('/v1/owner/venues/:id/pool/closures', write, async (req) =>
    pools.createPoolClosure(me(req), parse(venueParam, req.params).id, parse(pools.poolClosureInput, req.body), req.user!.userId),
  );
  app.delete('/v1/owner/pool-closures/:id', write, async (req) => pools.deletePoolClosure(me(req), id(req), req.user!.userId));
  const idemKey = (req: FastifyRequest) => {
    const key = req.headers['idempotency-key'];
    return typeof key === 'string' ? key : undefined;
  };
  app.post('/v1/owner/pool-bookings', write, async (req) =>
    forStaff(req, await pools.createPoolBooking(me(req), parse(pools.poolBookingInput, req.body), req.user!.userId, idemKey(req))),
  );
  app.get('/v1/owner/pool-bookings/:id', owner, async (req) => forStaff(req, await pools.getPoolBooking(me(req), id(req))));
  app.patch('/v1/owner/pool-bookings/:id', write, async (req) =>
    pools.updatePoolBooking(me(req), id(req), parse(pools.poolBookingPatch, req.body), req.user!.userId),
  );
  app.post('/v1/owner/pool-bookings/:id/cancel', write, async (req) =>
    pools.cancelPoolBooking(me(req), id(req), parse(pools.poolCancelInput, req.body ?? {}), req.user!.userId),
  );
  app.post('/v1/owner/pool-bookings/:id/check-in', write, async (req) =>
    forStaff(req, await pools.poolCheckIn(me(req), id(req), parse(z.object({ came: z.number().int().min(0).max(500).optional() }), req.body ?? {}).came, req.user!.userId)),
  );
  app.post('/v1/owner/pool-bookings/:id/collect', write, async (req) => {
    const body = parse(dash.collectInput, req.body ?? {});
    return forStaff(req, await pools.poolCollect(me(req), id(req), body.amount, { due: body.due, actorId: req.user!.userId, key: idemKey(req) }));
  });

  // Promo codes players type at checkout (owners only).
  app.get('/v1/owner/promos', owner, async (req) => promos.listPromos(me(req)));
  app.post('/v1/owner/promos', write, async (req) => promos.createPromo(me(req), parse(promos.promoInput, req.body)));
  app.put('/v1/owner/promos/:id', write, async (req) => promos.editPromo(me(req), id(req), parse(promos.promoInput, req.body)));
  app.patch('/v1/owner/promos/:id', write, async (req) => promos.updatePromo(me(req), id(req), parse(promos.promoPatch, req.body ?? {})));
  app.delete('/v1/owner/promos/:id', write, async (req) => promos.deletePromo(me(req), id(req)));

  // The turf's public reply under a review (empty text removes it).
  app.put('/v1/owner/reviews/:id/reply', write, async (req) => replyToReview(me(req), id(req), parse(replyInput, req.body ?? {}).text));

  // Tournaments
  app.get('/v1/owner/tournaments', owner, async (req) =>
    dash.listTournaments(me(req), parse(z.object({ venueId: z.string().max(60).optional() }), req.query).venueId),
  );
  app.get('/v1/owner/tournaments/:id', owner, async (req) => dash.getTournament(me(req), id(req)));
  app.post('/v1/owner/tournaments', write, async (req) => dash.saveTournament(me(req), parse(dash.tournamentInput, req.body)));
  app.put('/v1/owner/tournaments/:id', write, async (req) => dash.saveTournament(me(req), parse(dash.tournamentInput, req.body), id(req)));
  app.delete('/v1/owner/tournaments/:id', write, async (req) => dash.deleteTournament(me(req), id(req)));
  app.post('/v1/owner/tournaments/:id/teams', write, async (req) => dash.saveTeam(me(req), id(req), parse(dash.teamInput, req.body)));
  app.put('/v1/owner/tournaments/:id/teams/:teamId', write, async (req) => {
    const p = parse(z.object({ id: uuid, teamId: uuid }), req.params);
    return dash.saveTeam(me(req), p.id, parse(dash.teamInput, req.body), p.teamId);
  });
  app.delete('/v1/owner/tournaments/:id/teams/:teamId', write, async (req) => {
    const p = parse(z.object({ id: uuid, teamId: uuid }), req.params);
    return dash.deleteTeam(me(req), p.id, p.teamId);
  });

  // Inbox
  app.get('/v1/owner/notifications', owner, async (req) => {
    const inbox = await dash.notifications(me(req), 40, self(req));
    // Partner app versions up to 1.0.1 crash on a kind they don't know. Newer ones send x-inbox: 2;
    // the older ones get TurfSides' notices as 'tournament' (labelled "Team"), which they can show.
    const oldApp = /^TurfSides(%20| )Partner/i.test(String(req.headers['x-device'] ?? '')) && !req.headers['x-inbox'];
    return oldApp ? { ...inbox, items: inbox.items.map((i) => (i.kind === 'turfsides' ? { ...i, kind: 'tournament' } : i)) } : inbox;
  });
  app.post('/v1/owner/notifications/seen', write, async (req) => dash.markNotificationsSeen(self(req)));

  // Public: a turf's upcoming tournaments (players; the app can show them later).
  app.get('/v1/venues/:id/tournaments', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) =>
    dash.publicTournaments(parse(venueParam, req.params).id),
  );
}
