/**
 * TurfSides admin (company back office) API. Money is integer poisha everywhere.
 *
 * Who can call it: a signed-in admin (Authorization: Bearer <admin access token>, from
 * /v1/admin/auth/*), checked against their role on every route; or a script with the X-Admin-Key
 * header (ADMIN_API_KEY), which counts as an owner (optional X-Admin-User names who, for the audit log).
 * Roles: owner = everything; finance = money; support = people, turfs, bookings, reviews, squads.
 *
 *   POST /v1/admin/auth/email/start                   { email } → { ticket } (same answer for any email)
 *   POST /v1/admin/auth/email/verify                  { ticket, code } → { admin, accessToken, refreshToken }
 *   POST /v1/admin/auth/refresh                       { refreshToken } → new tokens (the old one is used up)
 *   POST /v1/admin/auth/logout
 *   GET  /v1/admin/me                                 the signed-in admin
 *   GET  /v1/admin/team                               owner: every admin
 *   POST /v1/admin/team                               owner: add { name, email, role }
 *   PATCH /v1/admin/team/:id                          owner: { name?, role?, disabled? }
 *   GET  /v1/admin/audit?before&adminId&limit         owner: admin activity, newest first
 *   GET  /v1/admin/stats                              counts for the overview (players, partners, turfs, bookings, money, refunds, reports)
 *   GET  /v1/admin/insights?from&to                   the business between two Dhaka days (left out = all time): money, bookings, payments, players, top turfs, busiest hours, day by day
 *   GET  /v1/admin/logs?kind&level&source&hours&q&before&limit   owner: system logs of the last 48 hours, newest first
 *   GET  /v1/admin/logs/summary?hours                 owner: failure rate, crashes, payments, most common problems
 *   GET  /v1/admin/settings · PATCH (owner)            { turfApproval }: new turfs wait for approval before going live
 *   GET  /v1/admin/venues?state&q&ownerId&page&size   turfs (state: live, waiting, held, draft, removed)
 *   GET  /v1/admin/venues/:id                         one turf, its owner, bookings and admin history
 *   POST /v1/admin/venues/:id/approve|hold|release    owner, support: approve; pause (take off the app) { reason }; put back
 *   PATCH /v1/admin/venues/:id                        owner, support: fix its details, price, photos (fields left out stay)
 *   POST /v1/admin/venues/:id/delete                  owner: delete for good { confirm: turf name }
 *   GET  /v1/admin/owners?q&page&size · /owners/:id   partners (turf owners), their turfs and staff
 *   GET  /v1/admin/players?q&state&page&size · /players/:id   players, their bookings and reviews
 *   POST /v1/admin/players/:id/block { reason } · /unblock     owner, support: block sign-in (signs out every device)
 *   POST /v1/admin/owners/:id/block { reason } · /unblock      owner, support: same for a partner
 *   GET  /v1/admin/bookings?q&status&source&venueId&userId&from&to&page&size · /bookings/:id
 *   GET  /v1/admin/reports?state&page&size            reported reviews (open, done)
 *   POST /v1/admin/reports/:reviewId                  owner, support: { action: remove | keep }
 *   GET  /v1/admin/squads?q&state&page&size · /squads/:id   "find players" games and who asked to join
 *   POST /v1/admin/squads/:id/close { reason }        owner, support: no new players (those in stay)
 *   GET  /v1/admin/promos · /v1/admin/offers ?q&state&ownerId&page&size   partners' promo codes and turf offers (view only)
 *
 * Money (owner, finance):
 *   GET  /v1/admin/finance/summary?from&to            platform totals (sales, commission, refunds, payouts, owed now)
 *   GET  /v1/admin/payouts/preview?cutoff&ownerId     what each owner is due before the cutoff (default: last Dhaka midnight), with their turfs
 *   GET  /v1/admin/report?ownerId|venueId             bookings, orders, sales, cancellations, refunds, commission, payouts per period
 *   POST /v1/admin/payouts                            mark one owner paid { ownerId, cutoff?, expectedAmount?, reference?, method?, note? }
 *   POST /v1/admin/payouts/settle-all                 the nightly run: every owner with a positive balance { cutoff?, method?, note? }
 *   GET  /v1/admin/payouts?ownerId&status&from&to     payouts made
 *   GET  /v1/admin/payouts/:id                        one payout and the bookings in it
 *   POST /v1/admin/payouts/:id/void                   undo a payout { reason }: its earnings go back to pending
 *   GET  /v1/admin/owners/:id/balance                 an owner's pending, paid and lifetime totals
 *   GET  /v1/admin/earnings?ownerId&status&payoutId   booking-by-booking earnings
 *   GET  /v1/admin/commission                         commission rates (history)
 *   POST /v1/admin/commission                         set a rate { rateBp, ownerId?, effectiveFrom?, note? }
 *   GET  /v1/admin/commission/rules                   default, partner and turf rules now in force (percent or fixed amount per booking) + history
 *   POST /v1/admin/commission/rules                   owner: { scope: default|partner|turf, id?, kind: percent|amount|inherit, percent?, amount?, note? }
 *   GET  /v1/admin/fees?q&ownerId&page&size · POST    registration fees recorded by hand { ownerId?, payer, amount, paidOn, method, reference?, note? }
 *   POST /v1/admin/fees/:id/void { reason }
 *   GET  /v1/admin/platform-offers?state · POST · PUT /:id · POST /:id/on|off   TurfSides offers (cards, links, TurfSides pays)
 *   POST /v1/admin/platform-offers/image { contentType, size }   presigned upload for a card image
 *   GET  /v1/admin/gateways                           payment gateway settings (secrets never returned, only set/last 4)
 *   PUT  /v1/admin/gateways/:id                       owner: { enabled?, mode?, values?, clear? }
 *   GET  /v1/admin/payments?q&state&from&to&page&size  every payment players started
 *   GET  /v1/admin/refunds?state&page&size            payments to give back (waiting) and given back (done)
 *   POST /v1/admin/refunds/:paymentId                 { method: bkash | manual, expectedAmount, reference?, note?, confirmStuck? }
 */
import { createHash, timingSafeEqual } from 'node:crypto';

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { config } from '../config';
import { ApiError } from '../errors';
import * as adminAuth from '../services/admin-auth';
import * as gateways from '../services/admin-gateways';
import * as money from '../services/admin-money';
import * as platformOffers from '../services/platform-offers';
import * as report from '../services/admin-report';
import * as people from '../services/admin-people';
import * as squads from '../services/admin-squads';
import type { AdminAuth, AdminRole } from '../services/admin-auth';
import * as payouts from '../services/payouts';
import * as turfs from '../services/admin-turfs';
import { taka, tellOwner } from '../services/admin-notify';
import * as media from '../services/media';
import * as terms from '../services/partner-terms';
import * as insights from '../services/admin-insights';
import * as ops from '../services/ops-log';

declare module 'fastify' {
  interface FastifyRequest {
    admin?: AdminAuth;
  }
}

type Parse = <T extends z.ZodType>(schema: T, data: unknown) => z.infer<T>;
const digest = (s: string) => createHash('sha256').update(s).digest();

/** Tell the partner their money was sent. */
async function tellPaid(p: { ownerId: string; amount: number; bookings: number; method: string; reference: string | null; note?: string | null; receiptUrl?: string | null } | null) {
  if (!p) return;
  await tellOwner(p.ownerId, {
    title: `Payout sent: ${taka(p.amount)}`,
    body: `TurfSides sent you ${taka(p.amount)} for ${p.bookings} booking${p.bookings === 1 ? '' : 's'}.${p.note ? ` Note: ${p.note}` : ''}`.slice(0, 500),
    rows: [
      ['Amount', taka(p.amount)],
      ['Bookings', String(p.bookings)],
      ['Sent by', p.method],
      ...(p.reference ? ([['Reference', p.reference]] as [string, string][]) : []),
      ...(p.note ? ([['Note', p.note]] as [string, string][]) : []),
    ],
    note: p.receiptUrl ? 'Open the receipt with the button below. See every booking in this payout in your dashboard, under Payouts.' : 'See every booking in this payout in your dashboard, under Payouts.',
    ...(p.receiptUrl ? { button: { href: p.receiptUrl, label: 'View receipt' } } : {}),
  });
}

export function registerAdminRoutes(app: FastifyInstance, { parse }: { parse: Parse }) {
  const keyOk = (key: unknown) => !!config.ADMIN_API_KEY && typeof key === 'string' && timingSafeEqual(digest(key), digest(config.ADMIN_API_KEY));
  /** Signed-in admin (or the key, as an owner) with one of these roles. */
  const allow =
    (...roles: AdminRole[]) =>
    async (req: FastifyRequest) => {
      const h = req.headers.authorization;
      if (typeof h === 'string' && h.startsWith('Bearer ')) req.admin = await adminAuth.authenticate(h.slice(7));
      else if (req.headers['x-admin-key'] !== undefined) {
        if (!config.ADMIN_API_KEY) throw new ApiError('not_configured', 'The admin API is not set up on this server.');
        if (!keyOk(req.headers['x-admin-key'])) throw new ApiError('unauthorized', 'Admin key missing or wrong.');
        const who = req.headers['x-admin-user'];
        req.admin = { adminId: 'key', name: typeof who === 'string' && who.trim() ? who.trim().slice(0, 60) : 'Admin key', email: '', role: 'owner', sessionId: null };
      } else throw new ApiError('unauthorized', 'Please sign in.');
      if (roles.length && !roles.includes(req.admin.role)) throw new ApiError('forbidden', 'Your admin role can’t do this.');
    };
  /** Who did it, for payouts' own records: the admin's email, or the key's X-Admin-User name. */
  const actor = (req: FastifyRequest) => {
    const a = req.admin!;
    return a.sessionId ? `admin:${a.email}` : `admin${a.name !== 'Admin key' ? `:${a.name}` : ''}`;
  };
  const limits = { read: { max: 120, timeWindow: '1 minute' }, write: { max: 30, timeWindow: '1 minute' } };
  const R = (...roles: AdminRole[]) => ({ preHandler: allow(...roles), config: { rateLimit: limits.read } });
  const W = (...roles: AdminRole[]) => ({ preHandler: allow(...roles), config: { rateLimit: limits.write } });
  const id = (req: FastifyRequest) => parse(z.object({ id: z.string().uuid('Not found.') }), req.params).id;
  const meta = (req: FastifyRequest) => ({ ip: req.ip, ua: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined });
  const authLimit = { config: { rateLimit: { max: config.AUTH_RATE_LIMIT, timeWindow: '1 minute' } } };
  const role = z.enum(adminAuth.ADMIN_ROLES);

  // ── Sign-in ──
  app.post('/v1/admin/auth/email/start', authLimit, async (req) => adminAuth.signinStart(parse(z.object({ email: z.string().max(512) }), req.body).email, req.ip));
  app.post('/v1/admin/auth/email/verify', authLimit, async (req) => {
    const b = parse(z.object({ ticket: z.string().min(20).max(100), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.') }), req.body);
    return adminAuth.signinVerify(b.ticket, b.code, meta(req));
  });
  app.post('/v1/admin/auth/refresh', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) =>
    adminAuth.refresh(parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body).refreshToken, meta(req)),
  );
  app.post('/v1/admin/auth/logout', R(), async (req) => {
    if (req.admin!.sessionId) await adminAuth.logout(req.admin!.sessionId);
    return { ok: true };
  });
  app.get('/v1/admin/me', R(), async (req) =>
    req.admin!.sessionId ? adminAuth.me(req.admin!.adminId) : { id: null, name: req.admin!.name, email: null, role: 'owner', disabled: false, lastSeenAt: null, createdAt: null },
  );

  // ── Team (owners) ──
  app.get('/v1/admin/team', R('owner'), async () => adminAuth.listTeam());
  app.post('/v1/admin/team', W('owner'), async (req) =>
    adminAuth.addAdmin(req.admin!, parse(z.object({ name: z.string().trim().min(2).max(80), email: z.string().max(512), role }), req.body)),
  );
  app.patch('/v1/admin/team/:id', W('owner'), async (req) =>
    adminAuth.updateAdmin(
      req.admin!,
      id(req),
      parse(
        z
          .object({ name: z.string().trim().min(2).max(80).optional(), role: role.optional(), disabled: z.boolean().optional() })
          .refine((b) => b.name !== undefined || b.role !== undefined || b.disabled !== undefined, 'Nothing to change.'),
        req.body,
      ),
    ),
  );
  app.get('/v1/admin/audit', R('owner'), async (req) =>
    adminAuth.auditLog(
      parse(
        z.object({ before: z.coerce.number().int().positive().optional(), adminId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
        req.query,
      ),
    ),
  );

  // ── Overview, settings ──
  app.get('/v1/admin/stats', R(), async (req) => {
    const s = await turfs.stats();
    // Support sees counts, not money.
    if (req.admin!.role === 'support')
      return { ...s, paidThisWeek: null, money: { ...s.money, commission: null, paidInApp: null, registrationFees: null, paidToPartners: null } };
    return s;
  });
  // The business over any dates, next to the same length of time before. Support sees counts, not money.
  app.get('/v1/admin/insights', R(), async (req) => insights.insights(parse(insights.insightsQuery, req.query), req.admin!.role !== 'support'));
  // System logs (failed requests, payments, crashes; kept 48 hours): owners only, they hold error details.
  app.get('/v1/admin/logs', R('owner'), async (req) => ops.listLogs(parse(ops.logsQuery, req.query)));
  app.get('/v1/admin/logs/summary', R('owner'), async (req) => ops.logsSummary(parse(ops.logsSummaryQuery, req.query)));
  app.get('/v1/admin/settings', R(), async () => turfs.getSettings());
  app.patch('/v1/admin/settings', W('owner'), async (req) => turfs.setSettings(req.admin!, parse(turfs.settingsInput, req.body)));

  // ── Turfs and partners (everyone reads; owner and support change) ──
  const vid = (req: FastifyRequest) => parse(z.object({ id: z.string().min(3).max(40) }), req.params).id;
  app.get('/v1/admin/venues', R(), async (req) => turfs.listVenues(parse(turfs.venuesQuery, req.query)));
  app.get('/v1/admin/venues/:id', R(), async (req) => turfs.getVenue(vid(req)));
  app.post('/v1/admin/venues/:id/approve', W('owner', 'support'), async (req) => turfs.approveVenue(req.admin!, vid(req)));
  app.post('/v1/admin/venues/:id/hold', W('owner', 'support'), async (req) => turfs.holdVenue(req.admin!, vid(req), parse(turfs.holdInput, req.body).reason));
  app.post('/v1/admin/venues/:id/release', W('owner', 'support'), async (req) => turfs.releaseVenue(req.admin!, vid(req)));
  // Photo gallery: every stored photo and where it's used; delete unused, optimize, replace.
  app.get('/v1/admin/media', R('owner', 'support'), async (req) => media.gallery(parse(media.galleryQuery, req.query)));
  app.post('/v1/admin/media/delete', W('owner', 'support'), async (req) => media.deleteUnused(req.admin!, parse(media.keysInput, req.body).keys));
  app.post('/v1/admin/media/optimize', W('owner', 'support'), async (req) => media.optimizeOne(req.admin!, parse(media.optimizeInput, req.body).key));
  // The new file is the raw request body (image/jpeg, image/png or image/webp); ?key= is the photo it replaces.
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: media.REPLACE_MAX_BYTES }, (_req, body, done) => done(null, body));
  app.post('/v1/admin/media/replace', { ...W('owner', 'support'), bodyLimit: media.REPLACE_MAX_BYTES }, async (req) => {
    const { key } = parse(media.optimizeInput, req.query);
    if (!Buffer.isBuffer(req.body)) throw new ApiError('invalid', 'Send the photo as image/jpeg, image/png or image/webp.');
    return media.replace(req.admin!, key, new Uint8Array(req.body));
  });
  app.patch('/v1/admin/venues/:id', W('owner', 'support'), async (req) => turfs.editVenue(req.admin!, vid(req), parse(turfs.editInput, req.body)));
  app.post('/v1/admin/venues/:id/delete', W('owner'), async (req) => turfs.deleteVenue(req.admin!, vid(req), parse(turfs.deleteInput, req.body).confirm));
  app.get('/v1/admin/owners', R(), async (req) => turfs.listOwners(parse(turfs.ownersQuery, req.query)));
  app.get('/v1/admin/owners/:id', R(), async (req) => turfs.getOwner(id(req)));
  // Partner terms: free start for new partners; walk-in limit and charge. Defaults, then per partner.
  app.get('/v1/admin/partner-terms', R(), async () => terms.getDefaults());
  app.put('/v1/admin/partner-terms', W('owner', 'finance'), async (req) => terms.setDefaults(req.admin!, parse(terms.defaultsInput, req.body)));
  app.get('/v1/admin/owners/:id/terms', R(), async (req) => terms.getPartner(id(req)));
  app.put('/v1/admin/owners/:id/terms', W('owner', 'finance'), async (req) => terms.setPartner(req.admin!, id(req), parse(terms.partnerInput, req.body)));
  app.get('/v1/admin/partner-terms/overview', R(), async () => terms.overview());
  app.put('/v1/admin/partner-terms/presets', W('owner', 'finance'), async (req) => terms.setPresets(req.admin!, parse(terms.presetsInput, req.body)));
  app.get('/v1/admin/venues/:id/terms', R(), async (req) => terms.getTurf(vid(req)));
  app.put('/v1/admin/venues/:id/terms', W('owner', 'finance'), async (req) => terms.setTurf(req.admin!, vid(req), parse(terms.partnerInput, req.body)));

  // ── Money (owner, finance) ──
  const M = ['owner', 'finance'] as const;
  app.get('/v1/admin/finance/summary', R(...M), async (req) => payouts.adminSummary(parse(payouts.summaryQuery, req.query)));
  app.get('/v1/admin/payouts/preview', R(...M), async (req) => {
    const p = await payouts.previewPayouts(parse(payouts.previewQuery, req.query));
    const turfs = await report.turfsByOwner(p.owners.map((o) => o.ownerId));
    return { ...p, owners: p.owners.map((o) => ({ ...o, turfs: turfs.get(o.ownerId) ?? [] })) };
  });
  app.get('/v1/admin/report', R(...M), async (req) => report.report(parse(report.reportQuery, req.query)));
  // A photo of the transfer, sent before marking paid (raw image body; ?ownerId=). Returns its URL.
  app.post('/v1/admin/payouts/receipt', { ...W(...M), bodyLimit: media.REPLACE_MAX_BYTES }, async (req) => {
    const { ownerId } = parse(z.object({ ownerId: z.string().uuid() }), req.query);
    if (!Buffer.isBuffer(req.body)) throw new ApiError('invalid', 'Send the receipt as image/jpeg, image/png or image/webp.');
    return media.uploadReceipt(req.admin!, ownerId, new Uint8Array(req.body));
  });
  app.post('/v1/admin/payouts', W(...M), async (req) => {
    const r = await payouts.settle(parse(payouts.settleInput, req.body), actor(req));
    await tellPaid(r.payout);
    return r;
  });
  app.post('/v1/admin/payouts/settle-all', W(...M), async (req) => {
    const r = await payouts.settleAll(parse(payouts.settleAllInput, req.body ?? {}), actor(req));
    for (const x of r.results) if (x.paid) await tellPaid(x.payout);
    return r;
  });
  app.get('/v1/admin/payouts', R(...M), async (req) => payouts.adminPayouts(parse(payouts.adminPayoutsQuery, req.query)));
  app.get('/v1/admin/payouts/:id', R(...M), async (req) => payouts.adminPayout(id(req)));
  app.post('/v1/admin/payouts/:id/void', W(...M), async (req) => {
    const reason = parse(payouts.voidInput, req.body).reason;
    const r = await payouts.voidPayout(id(req), reason, actor(req));
    await tellOwner(r.ownerId, {
      title: 'A payout was undone',
      body: `TurfSides undid the payout of ${taka(r.amount)}. Reason: ${reason}. Those bookings count as not paid out again.`,
      rows: [
        ['Amount', taka(r.amount)],
        ['Reason', reason],
      ],
    });
    return r;
  });
  app.get('/v1/admin/owners/:id/balance', R(...M), async (req) => payouts.adminOwnerBalance(id(req)));
  app.get('/v1/admin/earnings', R(...M), async (req) => payouts.adminEntries(parse(payouts.adminEntriesQuery, req.query)));
  app.get('/v1/admin/commission', R(...M), async () => payouts.listRates());
  // Commission changes what every owner earns: owners only.
  app.post('/v1/admin/commission', W('owner'), async (req) => payouts.setRate(parse(payouts.rateInput, req.body), actor(req)));
  app.get('/v1/admin/commission/rules', R(...M), async () => money.getRules());
  app.post('/v1/admin/commission/rules', W('owner'), async (req) => money.setRule(req.admin!, parse(money.ruleInput, req.body)));
  app.get('/v1/admin/fees', R(...M), async (req) => money.listFees(parse(money.feesQuery, req.query)));
  app.post('/v1/admin/fees', W(...M), async (req) => money.addFee(req.admin!, parse(money.feeInput, req.body)));
  app.post('/v1/admin/fees/:id/void', W(...M), async (req) => money.voidFee(req.admin!, id(req), parse(people.reasonInput, req.body).reason));
  app.get('/v1/admin/platform-offers', R(), async (req) => platformOffers.adminList(parse(platformOffers.listQuery, req.query)));
  app.post('/v1/admin/platform-offers', W(...M), async (req) => platformOffers.createOffer(req.admin!, parse(platformOffers.offerInput, req.body)));
  app.post('/v1/admin/platform-offers/image', W(...M), async (req) => platformOffers.presignImage(parse(platformOffers.uploadInput, req.body)));
  app.put('/v1/admin/platform-offers/:id', W(...M), async (req) => platformOffers.updateOffer(req.admin!, id(req), parse(platformOffers.offerInput, req.body)));
  app.post('/v1/admin/platform-offers/:id/on', W(...M), async (req) => platformOffers.setActive(req.admin!, id(req), true));
  app.post('/v1/admin/platform-offers/:id/off', W(...M), async (req) => platformOffers.setActive(req.admin!, id(req), false));
  app.get('/v1/admin/gateways', R(...M), async () => gateways.listGateways());
  app.put('/v1/admin/gateways/:id', W('owner'), async (req) => gateways.saveGateway(req.admin!, parse(z.object({ id: z.string().max(20) }), req.params).id, parse(gateways.gatewayInput, req.body)));
  app.get('/v1/admin/payments', R(...M), async (req) => people.listPayments(parse(people.paymentsQuery, req.query)));
  app.get('/v1/admin/refunds', R(...M), async (req) => people.listRefunds(parse(people.refundsQuery, req.query)));
  app.post('/v1/admin/refunds/:id', W(...M), async (req) => people.refund(req.admin!, id(req), parse(people.refundInput, req.body)));

  // ── People, bookings, reported reviews ──
  const S: AdminRole[] = ['owner', 'support'];
  app.get('/v1/admin/players', R(), async (req) => people.listPlayers(parse(people.playersQuery, req.query)));
  app.get('/v1/admin/players/:id', R(), async (req) => people.getPlayer(id(req)));
  app.post('/v1/admin/players/:id/block', W(...S), async (req) => people.block(req.admin!, 'player', id(req), parse(people.reasonInput, req.body).reason));
  app.post('/v1/admin/players/:id/unblock', W(...S), async (req) => people.unblock(req.admin!, 'player', id(req)));
  app.post('/v1/admin/owners/:id/block', W(...S), async (req) => people.block(req.admin!, 'owner', id(req), parse(people.reasonInput, req.body).reason));
  app.post('/v1/admin/owners/:id/unblock', W(...S), async (req) => people.unblock(req.admin!, 'owner', id(req)));
  app.get('/v1/admin/bookings', R(), async (req) => people.listBookings(parse(people.bookingsQuery, req.query)));
  app.get('/v1/admin/bookings/:id', R(), async (req) => people.getBooking(id(req)));
  app.get('/v1/admin/reports', R(), async (req) => people.listReports(parse(people.reportsQuery, req.query)));
  app.post('/v1/admin/reports/:id', W(...S), async (req) => people.decideReport(req.admin!, id(req), parse(people.decideInput, req.body).action));
  app.get('/v1/admin/squads', R(), async (req) => squads.listSquads(parse(squads.squadsQuery, req.query)));
  app.get('/v1/admin/squads/:id', R(), async (req) => squads.getSquad(id(req)));
  app.post('/v1/admin/squads/:id/close', W(...S), async (req) => squads.closeSquad(req.admin!, id(req), parse(squads.closeInput, req.body).reason));
  app.get('/v1/admin/promos', R(), async (req) => squads.listPromos(parse(squads.promosQuery, req.query)));
  app.get('/v1/admin/offers', R(), async (req) => squads.listOffers(parse(squads.promosQuery, req.query)));
}
