import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';

import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';

import { friendlyMessage } from './lib/friendly-errors';

import { cached, cacheBackend, cacheStats, pingCache } from './cache';
import { config, isProd, missingConfig } from './config';
import { dbCertificate, dbStats, one, q, requestDb } from './db';
import { schema } from './migrations';
import { ApiError } from './errors';
import { bkashEnabled, isSimulated } from './lib/bkash';
import { safeEqual } from './lib/crypto';
import { addDays, dhakaToday, isDayKey } from './lib/time';
import { deleteObject, headObject, MAX_UPLOAD_BYTES, newKey, pingStorage, presignPut, publicUrl, UPLOAD_TYPES, type UploadType } from './lib/storage';
import { emailState, lastEmailSend } from './lib/email';
import { addPushSource, isExpoToken, kickPush, pushStatus, sentForTests } from './lib/push';
import { pushOwnerNews } from './services/owner-push';
import { actingOwner, staffInvitesForTests, staffMayUse } from './services/owner-staff';
import QRCode from 'qrcode';

import { ipCeiling } from './lib/ip-ceiling';
import { qrLinkOk, verifyAccess, verifyAnyPass } from './lib/tokens';
import { announceDelete, runAccountJobs } from './services/account-grace';
import * as media from './services/media';
import { noticesForTests } from './services/admin-notify';
import { emailsForTests, pdfOf } from './services/booking-emails';
import { payoutAccountEmailsForTests } from './services/owner-payout-account';
import * as addons from './services/addons';
import * as platformOffers from './services/platform-offers';
import * as promos from './services/promos';
import { remindersForTests, sendWalkinReminders } from './services/walkin-reminders';
import * as suggest from './services/suggest';
import * as waitlist from './services/waitlist';
import { TICKET_HEADERS, ticketPage } from './services/ticket-page';
import { pdfName, ticketByToken } from './services/tickets';
import * as account from './services/account';
import { assertSignedIn } from './services/live-sessions';
import * as ownerAccount from './services/owner-account';
import { REVIEW_EMAIL, ensureReviewDemo } from './services/review-demo';
import * as auth from './services/auth';
import * as pwl from './services/passwordless';
import type { Realm } from './services/auth';
import * as bookings from './services/bookings';
import { blockToAdmit, ticketSlots, timesOf, tooEarly } from './services/ticket-groups';
import * as owner from './services/owner';
import * as matches from './services/matches';
import * as challenges from './services/challenges';
import { partnerInterest } from './services/partner-interest';
import * as reviews from './services/reviews';
import * as reviewReports from './services/review-reports';
import * as payments from './services/payments';
import { registerAdminRoutes } from './routes/admin';
import { registerOwnerRoutes } from './routes/owner';
import { registerPoolRoutes } from './routes/pools';
import * as poolCart from './services/pool-cart';
import * as pools from './services/pools';
import { allVenueRows, availabilityFor, daySlots, detail, getVenueRow, getVenueRowCached, haversineKm, photoUrl, refLabel, searchMatch, shareUrl, summary, venueSports } from './services/venues';
import { PAGE_CSP, turfCard, turfPage, venueByCode } from './services/turf-link';
import { matchCard, matchPage } from './services/match-link';
import { crashInput, noteError, noteRequest, reportCrash } from './services/ops-log';

// Partner inbox news goes out as pushes too (the TurfSides Partner app).
addPushSource(pushOwnerNews);

declare module 'fastify' {
  interface FastifyRequest {
    /** `ownerId`: whose turfs a partner account works on (staff act for their owner). `staff`: limited staff, who don't see money. */
    user?: { userId: string; roles: string[]; sessionId: string; realm: Realm; ownerId?: string; staff?: boolean };
  }
}

// ── Validation helpers ──────────────────────────────────────────────────────
const phone10 = z
  .string()
  .transform((v) => {
    let d = v.replace(/\D/g, '');
    if (d.startsWith('880')) d = d.slice(3);
    if (d.startsWith('0')) d = d.slice(1);
    return d;
  })
  .refine((d) => /^1[3-9]\d{8}$/.test(d), 'Enter a valid Bangladesh mobile number.');
const password = z.string().min(8, 'Use at least 8 characters.').max(128);
const email = z.string().trim().toLowerCase().email().max(254);

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const i = r.error.issues[0];
    // In words a person understands, naming the field ("Standard price must be a whole number…").
    throw new ApiError('invalid', i ? friendlyMessage(i, data) : 'Something is missing or not filled in correctly.', i?.path?.length ? i.path.join('.') : undefined);
  }
  return r.data;
}

// "x-device" is a short label the app sends ("iPhone 15 · iOS 18.1"), shown under Signed-in devices.
const deviceLabel = (h: unknown) => {
  if (typeof h !== 'string') return undefined;
  let v = h;
  try {
    v = decodeURIComponent(h); // the app URL-encodes it (header values must be ASCII)
  } catch {
    /* use as sent */
  }
  return v.replace(/[^\p{L}\p{N} .,·()+-]/gu, '').trim().slice(0, 60) || undefined;
};
const meta = (req: FastifyRequest) => ({ ip: req.ip, ua: req.headers['user-agent'], device: deviceLabel(req.headers['x-device']) });
const idem = (req: FastifyRequest) => (typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined);

/** Signing out must always work, so it alone takes a token whose session has already ended. */
const stillSignedIn = async (req: FastifyRequest, realm: Realm) => {
  if (!req.routeOptions.url?.endsWith('/auth/logout')) await assertSignedIn(req.user!.sessionId, realm, req.method);
};

/** A signed-in player (player app token). */
async function requireUser(req: FastifyRequest) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw new ApiError('unauthorized', 'Please sign in.');
  req.user = await verifyAccess(h.slice(7), 'player');
  await stillSignedIn(req, 'player');
}
/** A signed-in turf owner (owner dashboard token; player tokens are refused). */
async function requireOwner(req: FastifyRequest) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw new ApiError('unauthorized', 'Please sign in.');
  req.user = await verifyAccess(h.slice(7), 'owner').catch(() => {
    throw new ApiError('unauthorized', 'Please sign in with your TurfSides Partner account.');
  });
  await stillSignedIn(req, 'owner');
  // Staff work on their owner's turfs: a short list of routes, or nearly all with full access.
  const acting = await actingOwner(req.user.userId);
  req.user = { ...req.user, ownerId: acting.ownerId, staff: acting.access === 'staff' };
  if (acting.access && !staffMayUse(acting.access, req.method, req.routeOptions.url ?? '')) {
    throw new ApiError('forbidden', 'Only the turf owner can do this. Ask them, or sign in with the owner account.');
  }
}
/** Either kind of account (photo uploads). */
async function requireAnyUser(req: FastifyRequest) {
  await requireUser(req).catch(() => requireOwner(req));
}
const signedIn = (realm: Realm) => (realm === 'owner' ? requireOwner : requireUser);
/** For account security: the session is checked right now, for reads too (see live-sessions). */
const liveIn = (realm: Realm) => async (req: FastifyRequest) => {
  await signedIn(realm)(req);
  if (req.method === 'GET') await account.assertLiveSession(req.user!.sessionId, realm); // changes were just checked
};
const requireLiveUser = liveIn('player');
/**
 * Removes an old profile photo from storage unless an account still shows it (owners moved over
 * from player accounts start out sharing the same photo).
 */
async function dropAvatar(key: string) {
  const used = await one('select 1 from users where avatar_key = $1 union all select 1 from owners where avatar_key = $1 limit 1', [key]);
  if (!used) await deleteObject(key).catch(() => {});
}
async function optionalUser(req: FastifyRequest) {
  if (req.headers.authorization?.startsWith('Bearer ')) await requireUser(req).catch(() => undefined);
}

/** No token: a guest. A token: it must be valid (401 otherwise, so the app refreshes it and keeps the player's own view). */
async function userOrGuest(req: FastifyRequest) {
  if (req.headers.authorization?.startsWith('Bearer ')) await requireUser(req);
}

const RADIUS_STEPS = [5, 10, 20, 30];
const STARTED_AT = new Date().toISOString();
const MIN_RESULTS = 5;

export async function buildApp() {
  const app = Fastify({
    // Behind cPanel's Apache/Passenger on the same machine: believe that one hop about the caller's
    // address, and nothing the caller may have written in front of it.
    trustProxy: config.TRUST_PROXY ? (_addr: string, hop: number) => hop === 0 : false,
    bodyLimit: 32 * 1024,
    logger: {
      level: isProd ? 'info' : 'debug',
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password', 'req.body.newPassword', 'req.body.code', 'req.body.ticket', 'req.body.refreshToken'],
    },
    genReqId: () => Math.random().toString(36).slice(2, 10),
  });

  // One ceiling per address over everything, before any route's own limit (see ip-ceiling).
  const underCeiling = ipCeiling(config.IP_CEILING_PER_MIN ?? config.RATE_LIMIT_PER_MIN * 10);
  app.addHook('onRequest', async (req) => {
    if (!underCeiling(req.ip)) throw new ApiError('rate_limited', 'Too many requests. Slow down a little.');
  });

  // Count this request's database work (the header is left out in production).
  app.addHook('onRequest', (req, _reply, done) => {
    const scope = { n: 0 };
    (req as unknown as { db: typeof scope }).db = scope;
    requestDb.run(scope, done);
  });
  if (!isProd)
    app.addHook('onSend', async (req, reply) => {
      reply.header('x-db-queries', String((req as unknown as { db?: { n: number } }).db?.n ?? 0));
    });

  // Anything that changed data may have written a notification: push it out right away.
  if (config.DATABASE_URL)
    app.addHook('onResponse', async (req, reply) => {
      if (req.method !== 'GET' && reply.statusCode < 400) void kickPush();
    });

  // Failed requests go to the system logs (kept 48 hours; written in the background, after the answer).
  app.addHook('onResponse', async (req, reply) => noteRequest(req, reply));

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'cross-origin' }, // images are loaded by the app
  });
  await app.register(cors, { origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean), methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] });
  await app.register(rateLimit, { max: config.RATE_LIMIT_PER_MIN, timeWindow: '1 minute', keyGenerator: (r) => r.ip });
  // Per signed-in session rather than per IP: many players can share one carrier IP, and rate
  // limiting runs before auth, so the bearer token is the session key. Guests (browsing without
  // an account) send their app install id instead; anything else falls back to the IP. The caller
  // picks these keys, so the address ceiling above is what caps any one address.
  const INSTALL_ID = /^[0-9a-f-]{36}$/i;
  const perSession = (r: { headers: { authorization?: string; 'x-install-id'?: string | string[] }; ip: string }) => {
    if (r.headers.authorization) return r.headers.authorization;
    const id = r.headers['x-install-id'];
    return typeof id === 'string' && INSTALL_ID.test(id) ? `install:${id}` : r.ip;
  };

  app.setErrorHandler((err, req, reply) => {
    noteError(req, err);
    if (err instanceof ApiError) return reply.status(err.status).send({ error: { code: err.code, message: err.message, ...(err.field ? { field: err.field } : {}) } });
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.status(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Slow down a little.' } });
    if (status && status < 500) return reply.status(status).send({ error: { code: 'invalid', message: 'Invalid request.' } });
    req.log.error(err);
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'not_found', message: 'Not found.' } }));

  // ── Health ────────────────────────────────────────────────────────────────
  /** Live slot updates need both the Supabase keys (for the app) and slot_updates in the realtime publication. */
  const realtimeState = async () => {
    const published = await one<{ ok: boolean }>(
      "select exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'slot_updates') ok",
    ).then((r) => !!r?.ok, () => false);
    if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) return published ? 'needs SUPABASE_URL + SUPABASE_ANON_KEY' : 'not_configured';
    return published ? 'ok' : 'slot_updates not in supabase_realtime publication';
  };
  // Public callers get only { status }. The full report (versions of settings, providers, last errors) is for
  // the server itself (deploy checks call it on localhost, with no proxy in between) and for callers with
  // HEALTH_TOKEN in X-Health-Token.
  const healthDetails = (req: FastifyRequest) => {
    const token = req.headers['x-health-token'];
    if (config.HEALTH_TOKEN && typeof token === 'string' && safeEqual(token, config.HEALTH_TOKEN)) return true;
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    return local && !req.headers['x-forwarded-for'] && !req.headers['x-real-ip'] && !req.headers['forwarded'];
  };
  app.get('/health', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!healthDetails(req)) {
      const ok = !config.DATABASE_URL || (await one('select 1 ok').then(() => true, () => false));
      return { status: ok && (schema.state === 'ok' || schema.state === 'skipped') ? 'ok' : 'degraded' };
    }
    const dbQueries = dbStats.queries; // before this check's own queries
    let db = 'not_configured';
    if (config.DATABASE_URL) db = await one('select 1 ok')
        .then(() => 'ok')
        .catch((e: Error & { code?: string; errors?: { code?: string; address?: string; port?: number }[] }) => {
          // Connection failures arrive as an AggregateError with an empty message; show the socket codes instead.
          const inner = e.errors?.map((x) => `${x.code ?? '?'} ${x.address ?? ''}:${x.port ?? ''}`).join(', ');
          return `error: ${(e.message || e.code || inner || 'unknown').slice(0, 120)}${inner && e.message ? ` (${inner})` : ''}`;
        });
    return {
      status: db === 'ok' && (schema.state === 'ok' || schema.state === 'skipped') ? 'ok' : 'degraded',
      env: config.NODE_ENV,
      db,
      dbCertificate,
      schema: schema.state === 'error' ? `error: ${schema.error}` : schema.state,
      cache: `${cacheBackend}:${(await pingCache()) ? 'ok' : 'error'}`,
      cacheStats: { ...cacheStats(), dbQueries },
      storage: await pingStorage(),
      payments: config.BKASH_MODE,
      realtime: db === 'ok' ? await realtimeState() : 'unknown',
      email: await emailState(), // sender:ok once SENDER_API_TOKEN is set and accepted
      emailLastSend: lastEmailSend(),
      push: pushStatus(), // last outbox run: when, how many sent, last error
      missing: missingConfig(),
      startedAt: STARTED_AT, // changes on every restart: shows whether new settings were picked up
      time: new Date().toISOString(),
    };
  });
  app.get('/', async () => ({ name: 'TurfSides API', health: '/health' }));

  // ── Static seed photos (long cache) ───────────────────────────────────────
  const publicDir = join(__dirname, '..', 'public');
  app.get('/static/seed/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    if (!/^[a-z0-9-]+\.webp$/.test(file)) throw new ApiError('not_found', 'Not found.');
    const path = join(publicDir, 'seed', file);
    if (!existsSync(path)) throw new ApiError('not_found', 'Not found.');
    reply.header('Cache-Control', 'public, max-age=604800, immutable').type('image/webp');
    return reply.send(createReadStream(path));
  });

  // Brand images for emails (mail apps fetch them by URL; PNG because Gmail won't show SVG).
  app.get('/static/brand/:file', async (req, reply) => {
    const { file } = req.params as { file: string };
    if (!/^[a-z0-9-]+\.png$/.test(file)) throw new ApiError('not_found', 'Not found.');
    const path = join(publicDir, 'brand', file);
    if (!existsSync(path)) throw new ApiError('not_found', 'Not found.');
    reply.header('Cache-Control', 'public, max-age=86400').type('image/png');
    return reply.send(createReadStream(path));
  });

  // Privacy policy: the website (turfsides.com/privacy) has the one current text. Old links to
  // api.turfsides.com/privacy (store listings, older app builds) are sent there.
  app.get('/privacy', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=3600');
    return reply.redirect(`${config.SITE_URL.replace(/\/+$/, '')}/privacy`, 301);
  });

  // ── Auth and account: players (/v1/auth, /v1/me) and turf owners (/v1/owner/auth, /v1/owner/me) ──
  // Same flows, separate accounts: owners live in `owners`, players in `users` (see 022_owner_accounts).
  const authLimit = { config: { rateLimit: { max: config.AUTH_RATE_LIMIT, timeWindow: '1 minute' } } };
  const challenge = z.string().min(20).max(300);
  const code6 = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.');
  const realms = [
    { realm: 'player' as const, auth: '/v1/auth', me: '/v1/me' },
    { realm: 'owner' as const, auth: '/v1/owner/auth', me: '/v1/owner/me' },
  ];
  for (const { realm, auth: A, me: M } of realms) {
    const guard = signedIn(realm);
    const live = liveIn(realm);

    if (realm === 'player') {
      // Players: passwordless. Every sign-in and sign-up is an emailed 6-digit code bound to a
      // ticket (see services/passwordless.ts). The phone number is collected at sign-up as contact
      // details only; it is never a way to sign in.
      const ticket = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Start again.');
      app.post(`${A}/email/start`, authLimit, async (req) => pwl.signinStart(parse(z.object({ email: z.string().max(512) }), req.body).email, req.ip));
      app.post(`${A}/email/verify`, authLimit, async (req) => {
        const b = parse(z.object({ ticket, code: code6 }), req.body);
        return pwl.signinVerify(b.ticket, b.code, meta(req));
      });
      app.post(`${A}/signup/start`, authLimit, async (req) => {
        const b = parse(z.object({ name: z.string().trim().min(2, 'Enter your full name.').max(80), email: z.string().max(512), phone: phone10 }), req.body);
        return pwl.signupStart(b, req.ip);
      });
      app.post(`${A}/signup/verify`, authLimit, async (req) => {
        const b = parse(z.object({ ticket, code: code6 }), req.body);
        return pwl.signupVerify(b.ticket, b.code, meta(req));
      });
      app.post(`${A}/code/resend`, authLimit, async (req) => pwl.resend(parse(z.object({ ticket }), req.body).ticket, req.ip));
      // Older app versions (password sign-in): ask them to update rather than fail oddly.
      const upgrade = async () => {
        throw new ApiError('upgrade_required', 'Update TurfSides to the latest version to sign in with a code from your email.');
      };
      for (const path of ['/login', '/login/verify', '/login/resend', '/password/reset/start', '/password/reset/verify']) app.post(`${A}${path}`, authLimit, upgrade);
    } else {
      // Owners: the owner app signs in and signs up with an emailed code bound to a ticket, like
      // players (services/passwordless.ts, realm 'owner'). The owner web dashboard still uses the
      // password routes below, so they stay until it moves to codes too.
      const ticket = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Start again.');
      app.post(`${A}/email/start`, authLimit, async (req) => pwl.signinStart(parse(z.object({ email: z.string().max(512) }), req.body).email, req.ip, realm));
      app.post(`${A}/email/verify`, authLimit, async (req) => {
        const b = parse(z.object({ ticket, code: code6 }), req.body);
        return pwl.signinVerify(b.ticket, b.code, meta(req), realm);
      });
      app.post(`${A}/code/resend`, authLimit, async (req) => pwl.resend(parse(z.object({ ticket }), req.body).ticket, req.ip, undefined, realm));
      app.post(`${A}/signup/start`, authLimit, async (req) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        if (body.password === undefined) {
          // Owner app: no password, an emailed code finishes sign-up.
          const b = parse(z.object({ name: z.string().trim().min(2, 'Enter your full name.').max(80), email: z.string().max(512), phone: phone10 }), body);
          return pwl.signupStart(b, req.ip, realm);
        }
        // Web dashboard: mobile number + email + password, code by email. `role` from older apps is ignored.
        const b = parse(z.object({ name: z.string().trim().min(2).max(80), phone: phone10, email, password, role: z.string().optional() }), body);
        return auth.signupStart(b, req.ip, realm);
      });
      app.post(`${A}/signup/verify`, authLimit, async (req) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        if (body.ticket !== undefined) {
          const b = parse(z.object({ ticket, code: code6 }), body);
          return pwl.signupVerify(b.ticket, b.code, meta(req), realm);
        }
        const b = parse(z.object({ phone: phone10, code: code6 }), body);
        return auth.signupVerify(b.phone, b.code, meta(req), realm);
      });
      app.post(`${A}/login`, authLimit, async (req) => {
        const b = parse(z.object({ identifier: z.string().trim().min(3).max(254), password: z.string().min(1).max(128) }), req.body);
        const isEmail = b.identifier.includes('@');
        const ident = isEmail ? { kind: 'email' as const, value: parse(email, b.identifier) } : { kind: 'phone' as const, value: parse(phone10, b.identifier) };
        return auth.login(ident, b.password, meta(req), realm);
      });
      app.post(`${A}/login/verify`, authLimit, async (req) => {
        const b = parse(z.object({ challenge, code: code6 }), req.body);
        return auth.loginVerify(b.challenge, b.code, meta(req), realm);
      });
      app.post(`${A}/login/resend`, authLimit, async (req) => auth.loginResend(parse(z.object({ challenge }), req.body).challenge, req.ip, realm));
    }
    // Per browser/app install, not per IP: the website's sign-in proxy calls this from one server
    // address for every player, so an IP key made everyone share one budget (a 429 signed people
    // out). A refresh token can't be guessed, and the per-address ceiling still caps any one address.
    app.post(`${A}/refresh`, { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
      auth.refresh(parse(z.object({ refreshToken: z.string().min(20).max(200) }), req.body).refreshToken, meta(req), realm),
    );
    app.post(`${A}/logout`, { preHandler: guard }, async (req) => auth.logout(req.user!.sessionId, realm));
    if (realm === 'owner') {
      // Reset by account email (owner dashboard) or by mobile number (player app). The code is
      // emailed either way. An unknown email or number is told so plainly, like sign-up does.
      const resetWho = z.union([z.object({ email }), z.object({ phone: phone10 })]);
      const resetPhone = async (b: { email: string } | { phone: string }) => {
        if (!('email' in b)) return b.phone;
        const phone = await auth.phoneForEmail(b.email, realm);
        if (!phone) throw new ApiError('not_found', 'There’s no TurfSides account with this email.', 'email');
        return phone;
      };
      app.post(`${A}/password/reset/start`, authLimit, async (req) => auth.resetStart(await resetPhone(parse(resetWho, req.body)), req.ip, realm));
      app.post(`${A}/password/reset/check`, authLimit, async (req) => {
        const b = parse(z.intersection(resetWho, z.object({ code: code6 })), req.body);
        return auth.resetCheck(await resetPhone(b), b.code, realm);
      });
      app.post(`${A}/password/reset/verify`, authLimit, async (req) => {
        const b = parse(z.intersection(resetWho, z.object({ code: code6, newPassword: password })), req.body);
        return auth.resetVerify(await resetPhone(b), b.code, b.newPassword, meta(req), realm);
      });
    }

    // Me + account: settings, devices, password, name, phone, photo.
    app.get(M, { preHandler: guard }, async (req) => auth.me(req.user!.userId, realm));
    app.get(`${M}/settings`, { preHandler: guard }, async (req) => account.getSettings(req.user!.userId, realm));
    // Turning two-step sign-in off needs the password, so rate-limit guesses like other sensitive routes.
    // Players have no two-step setting any more (every sign-in is already an emailed code).
    const settingsBody =
      realm === 'owner'
        ? z.object({ notifications: z.boolean().optional(), twoFactor: z.boolean().optional(), password: z.string().max(200).optional() }).strict()
        : z.object({ notifications: z.boolean().optional() }).strict();
    app.put(`${M}/settings`, { preHandler: guard, config: { rateLimit: { max: 20, timeWindow: '15 minutes', keyGenerator: perSession } } }, async (req) =>
      account.updateSettings(req.user!.userId, parse(settingsBody, req.body), realm),
    );
    app.get(`${M}/sessions`, { preHandler: live }, async (req) => account.listSessions(req.user!.userId, req.user!.sessionId, realm));
    app.delete(`${M}/sessions/:id`, { preHandler: live }, async (req) => {
      const id = (req.params as { id: string }).id;
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('not_found', 'That device is already signed out.');
      return account.revokeSession(req.user!.userId, id, realm);
    });
    app.post(`${M}/sessions/revoke-others`, { preHandler: live }, async (req) => account.revokeOtherSessions(req.user!.userId, req.user!.sessionId, realm));
    const sensitive = { preHandler: live, config: { rateLimit: { max: 8, timeWindow: '15 minutes', keyGenerator: perSession } } };
    if (realm === 'owner')
      app.post(`${M}/password`, sensitive, async (req) => {
        const b = parse(z.object({ current: z.string().min(1).max(200), next: password }), req.body);
        return account.changePassword(req.user!.userId, req.user!.sessionId, b.current, b.next, realm);
      });
    app.patch(M, { preHandler: live }, async (req) => {
      const name = z.string().trim().min(2, 'Enter your name.').max(80);
      if (realm === 'owner') return auth.updateProfile(req.user!.userId, parse(z.object({ name }), req.body), realm);
      // Players save name and mobile number together (the number is contact only; no code needed).
      return pwl.updateDetails(req.user!.userId, parse(z.object({ name, phone: phone10.optional() }), req.body));
    });
    if (realm === 'owner') {
      app.post(`${M}/phone/start`, sensitive, async (req) => {
        const b = parse(z.object({ phone: phone10, password: z.string().min(1).max(200) }), req.body);
        return auth.phoneChangeStart(req.user!.userId, b.phone, b.password, req.ip, realm);
      });
      app.post(`${M}/phone/verify`, sensitive, async (req) => {
        const b = parse(z.object({ phone: phone10, code: code6 }), req.body);
        return auth.phoneChangeVerify(req.user!.userId, b.phone, b.code, realm);
      });
      // Owner app: confirm with a code emailed to the account (no password), like players.
      const reauth = z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Request a new code.'), code: code6 });
      app.post(`${M}/confirm/start`, sensitive, async (req) => pwl.reauthStart(req.user!.userId, req.ip, realm));
      app.post(`${M}/confirm/resend`, sensitive, async (req) =>
        pwl.resend(parse(z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Request a new code.') }), req.body).ticket, req.ip, req.user!.userId, realm),
      );
      app.post(`${M}/phone`, sensitive, async (req) => {
        const b = parse(reauth.extend({ phone: phone10 }), req.body);
        return pwl.changePhone(req.user!.userId, b.phone, b.ticket, b.code, realm);
      });
      // Delete account (Apple 5.1.1(v)): confirmed with an emailed code; refused while players or money depend on it.
      app.post(`${M}/delete`, sensitive, async (req) => {
        const b = parse(reauth, req.body);
        await ownerAccount.assertOwnerCanDelete(req.user!.userId); // before using up the code
        await pwl.reauthVerify(req.user!.userId, b.ticket, b.code, realm);
        const wasReview = await one('select 1 from owners where id = $1 and email_canonical = ts_canonical_email($2)', [req.user!.userId, REVIEW_EMAIL]);
        const out = await ownerAccount.deleteOwnerAccount(req.user!.userId, { now: !!wasReview });
        if (!wasReview) await announceDelete('owner', req.user!.userId, out.deleteAfter);
        // The store-review account comes straight back, so the next reviewer can sign in again.
        if (wasReview) void ensureReviewDemo((m) => app.log.info(m)).catch((e) => app.log.warn(e, 'review demo'));
        return out;
      });
    } else {
      // Sensitive changes need a fresh emailed code (a borrowed, unlocked phone isn't enough).
      const reauth = z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Request a new code.'), code: code6 });
      app.post(`${M}/confirm/start`, sensitive, async (req) => pwl.reauthStart(req.user!.userId, req.ip));
      app.post(`${M}/confirm/resend`, sensitive, async (req) =>
        pwl.resend(parse(z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Request a new code.') }), req.body).ticket, req.ip, req.user!.userId),
      );
      app.post(`${M}/phone`, sensitive, async (req) => {
        const b = parse(reauth.extend({ phone: phone10 }), req.body);
        return pwl.changePhone(req.user!.userId, b.phone, b.ticket, b.code);
      });
      app.post(`${M}/delete`, sensitive, async (req) => {
        const b = parse(reauth, req.body);
        await account.assertCanDelete(req.user!.userId); // before using up the code
        await pwl.reauthVerify(req.user!.userId, b.ticket, b.code);
        const out = await account.deleteAccount(req.user!.userId);
        await announceDelete('player', req.user!.userId, out.deleteAfter);
        return out;
      });
    }

    // Profile photo: only keys we issued to this account, and only once the file is really in R2.
    const avatarDir = (id: string) => (realm === 'owner' ? `owner-avatars/${id}/` : `avatars/${id}/`);
    const T = auth.TABLES[realm].users;
    app.put(`${M}/avatar`, { preHandler: guard }, async (req) => {
      const { key } = parse(z.object({ key: z.string().max(200) }), req.body);
      if (!key.startsWith(avatarDir(req.user!.userId))) throw new ApiError('forbidden', 'That photo doesn’t belong to you.');
      const obj = await headObject(key);
      if (!obj) throw new ApiError('invalid', 'The photo hasn’t finished uploading. Try again.');
      if (obj.size > MAX_UPLOAD_BYTES || !obj.type.startsWith('image/')) {
        await deleteObject(key).catch(() => {});
        throw new ApiError('invalid', 'That file isn’t a valid photo.');
      }
      const prev = await one<{ avatar_key: string | null }>(`select avatar_key from ${T} where id = $1`, [req.user!.userId]);
      await q(`update ${T} set avatar_key = $2, updated_at = now() where id = $1`, [req.user!.userId, key]);
      if (prev?.avatar_key && prev.avatar_key !== key) await dropAvatar(prev.avatar_key);
      return auth.me(req.user!.userId, realm);
    });
    app.delete(`${M}/avatar`, { preHandler: guard }, async (req) => {
      const prev = await one<{ avatar_key: string | null }>(
        `update ${T} u set avatar_key = null, updated_at = now() from (select avatar_key from ${T} where id = $1) old where u.id = $1 returning old.avatar_key`,
        [req.user!.userId],
      );
      if (prev?.avatar_key) await dropAvatar(prev.avatar_key);
      return auth.me(req.user!.userId, realm);
    });
  }
  // ── Venues (public; hearts filled in when signed in) ──────────────────────
  // Explore + search. The app debounces, narrows locally and caches, so a person typing sends a
  // handful of requests; 60/min per session only ever stops scripts or runaway loops.
  app.get('/v1/venues/explore', { preHandler: optionalUser, config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    const p = parse(
      z.object({
        lat: z.coerce.number().min(-90).max(90),
        lng: z.coerce.number().min(-180).max(180),
        day: z.string().refine(isDayKey).optional(),
        format: z.enum(['any', '5-a-side', '6-a-side', '7-a-side']).default('any'),
        /** Only turfs that can be booked for this sport. */
        sport: z.enum(['any', 'football', 'cricket', 'badminton']).default('any'),
        floodlit: z.enum(['true', 'false']).optional(),
        q: z.string().trim().max(60).optional(),
        /** Fixed search radius in km (the app's distance slider). Omit for the adaptive 5→30 km search. */
        radius: z.coerce.number().int().min(1).max(50).optional(),
        /** Paging (10 at a time in the app). Without `limit` the old single response (up to 60). */
        cursor: z.coerce.number().int().min(0).max(1000).optional(),
        limit: z.coerce.number().int().min(1).max(30).optional(),
        /** false = the player hasn't chosen a location: popular turfs, no distances, no radius. */
        located: z.enum(['true', 'false']).default('true'),
        /** true = also send `suggested` turfs when there are few or no results (services/suggest.ts). */
        suggest: z.enum(['true', 'false']).default('false'),
      }),
      req.query,
    );
    const located = p.located === 'true';
    const day = p.day ?? dhakaToday();
    // Everything here comes from the cached catalog (memory, re-checked once a minute) and one
    // shared availability read for the day: searching and filtering cost no database queries.
    const lat = p.lat;
    const lng = p.lng;
    const ql = p.q?.toLowerCase();
    const catalog = await allVenueRows();
    const rows = catalog
      .filter((v) => (p.format === 'any' ? true : v.formats.includes(p.format)))
      .filter((v) => (p.sport === 'any' ? true : venueSports(v).includes(p.sport)))
      .filter((v) => (p.floodlit === 'true' ? v.floodlit : true))
      .map((v) => ({ v, m: ql ? searchMatch(v, ql) : { hit: true, exact: false } }))
      .filter((x) => x.m.hit)
      .map(({ v, m }) => ({ v, exact: m.exact, d: haversineKm(lat, lng, v.lat, v.lng) }))
      // A full turf ID match comes first, then nearest.
      .sort((a, b) => Number(b.exact) - Number(a.exact) || (located ? a.d - b.d || Number(b.v.rating) - Number(a.v.rating) : suggest.byPopularity(a.v, b.v)));
    let radiusKm = p.radius ?? RADIUS_STEPS[RADIUS_STEPS.length - 1];
    if (!p.radius) for (const r of RADIUS_STEPS) {
      if (rows.filter((x) => x.d <= r).length >= MIN_RESULTS) {
        radiusKm = r;
        break;
      }
    }
    const matching = rows.filter((x) => x.d <= radiusKm || !!ql || !located);
    const from = p.limit ? (p.cursor ?? 0) : 0;
    const inRange = matching.slice(from, p.limit ? from + p.limit : 60);
    const nextCursor = p.limit && from + p.limit < matching.length ? from + p.limit : null;
    // Few or no results: also the closest turfs that do fit, so the page is never empty. A search
    // only gets them when nothing matched; the list itself always comes first and stays unchanged.
    const place = located ? { lat, lng } : null;
    const short = p.suggest === 'true' && from === 0 && matching.length < (ql ? 1 : MIN_RESULTS);
    const pool = short
      ? suggest.suggestCandidates(catalog, new Set(matching.map((x) => x.v.id)), place, { sport: p.sport, format: p.format, floodlit: p.floodlit === 'true' })
      : null;
    const avail = await availabilityFor([...inRange.map((x) => x.v), ...(pool ? [...pool.more, ...pool.other] : [])], day);
    const card = (v: (typeof catalog)[number]) => summary(v, { ...(place ?? {}), availableToday: avail.get(v.id) ?? false });
    const withAvail = inRange.map(({ v }) => card(v));
    const suggested = pool ? suggest.rankSuggestions(pool, place, avail).map((g) => ({ kind: g.kind, items: g.venues.map(card) })) : undefined;
    const base = {
      radiusKm,
      near: withAvail.filter((x) => (x.distanceKm ?? 0) <= RADIUS_STEPS[0]),
      further: withAvail.filter((x) => (x.distanceKm ?? 0) > RADIUS_STEPS[0]),
      ...(p.limit ? { nextCursor, total: matching.length } : {}),
      ...(suggested ? { suggested } : {}),
    };
    if (!req.user) return base;
    const saved = new Set((await q<{ venue_id: string }>('select venue_id from saved_venues where user_id = $1', [req.user.userId])).map((r) => r.venue_id));
    const mark = (v: { id: string }) => ({ ...v, isSaved: saved.has(v.id) });
    return {
      ...base,
      near: base.near.map(mark),
      further: base.further.map(mark),
      ...(suggested ? { suggested: suggested.map((g) => ({ ...g, items: g.items.map(mark) })) } : {}),
    };
  });

  // Share links: turfsides.com/FDJV346. The app resolves the code to the turf; people without the
  // app (and link-preview bots) get the page at /t/:code, which turfsides.com forwards to.
  app.get('/v1/venues/code/:code', async (req) => {
    const v = await venueByCode((req.params as { code: string }).code);
    if (!v) throw new ApiError('not_found', 'This turf link isn’t active.');
    return { id: v.id, name: v.name, ref: refLabel(v.ref_no), shortCode: v.short_code, shareUrl: shareUrl(v.short_code) };
  });
  // The share card (link previews): a 1200×630 JPEG of the turf. Versioned URL, so cache it long.
  // Any share code: a turf or a player/opponent request (one shared pool of codes).
  app.get('/v1/links/:code', { preHandler: optionalUser }, async (req) => {
    const code = (req.params as { code: string }).code;
    const v = await venueByCode(code);
    if (v) return { kind: 'turf', id: v.id };
    const m = await matches.matchByCode(code);
    if (m) return { kind: 'match', id: m.id };
    throw new ApiError('not_found', 'This link isn’t active.');
  });
  app.get('/t/:code/card.jpg', async (req, reply) => {
    const code = (req.params as { code: string }).code;
    const v = await venueByCode(code);
    const m = v ? null : await matches.matchByCode(code);
    if (!v && !m) return reply.redirect(`${config.PUBLIC_URL.replace(/\/+$/, '')}/static/brand/og-default.png`);
    try {
      const jpg = v ? await turfCard(v) : await matchCard(m!);
      return reply.header('Cache-Control', 'public, max-age=604800, immutable').type('image/jpeg').send(jpg);
    } catch (e) {
      req.log.warn({ err: e }, 'share card failed');
      return reply.redirect(`${config.PUBLIC_URL.replace(/\/+$/, '')}/static/brand/og-default.png`);
    }
  });
  app.get('/t/:code', async (req, reply) => {
    const code = (req.params as { code: string }).code;
    const v = await venueByCode(code);
    const m = v ? null : await matches.matchByCode(code);
    const page = m ? matchPage(m) : turfPage(v, code);
    reply.code(page.status).header('Content-Security-Policy', PAGE_CSP).header('Cache-Control', 'public, max-age=300').type('text/html; charset=utf-8');
    return page.html;
  });

  // ── Ticket links: api.turfsides.com/ticket/<23-character token> ──────────────────────────
  // The page and its PDF. The PDF is built on each request and never stored. Tight per-IP limits:
  // a token can't be guessed anyway, and this keeps anyone from trying.
  const ticketLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  app.get('/ticket/:token', ticketLimit, async (req, reply) => {
    const t = await ticketByToken((req.params as { token: string }).token);
    const page = ticketPage(t);
    reply.code(page.status).headers(TICKET_HEADERS).type('text/html; charset=utf-8');
    return page.html;
  });
  app.get('/ticket/:token/:file', ticketLimit, async (req, reply) => {
    const { token, file } = req.params as { token: string; file: string };
    const t = /\.pdf$/i.test(file) ? await ticketByToken(token) : null;
    if (!t?.pass) throw new ApiError('not_found', 'This ticket isn’t available.');
    const pdf = await pdfOf([t]);
    reply.headers({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
    reply.header('Content-Disposition', `inline; filename="${pdfName(t.code)}"`).type('application/pdf');
    return reply.send(pdf);
  });

  app.get('/v1/venues/:id', { preHandler: optionalUser }, async (req) => {
    const { id } = req.params as { id: string };
    const v = await getVenueRowCached(id);
    const saved = req.user ? !!(await one('select 1 from saved_venues where user_id = $1 and venue_id = $2', [req.user.userId, id])) : false;
    return { ...detail(v, saved), version: v.version };
  });

  app.get('/v1/venues/:id/slots', { preHandler: optionalUser }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { day, fresh, v: since } = parse(
      z.object({
        day: z.string().refine(isDayKey, 'Invalid date.'),
        fresh: z.literal('1').optional(),
        /** Transaction id from the realtime event: the answer must include that change. */
        v: z.string().regex(/^\d{1,20}$/).optional(),
      }),
      req.query,
    );
    const venue = await getVenueRowCached(id);
    reply.header('Cache-Control', 'no-store');
    // `fresh` / `v` are accepted from older apps but no longer matter: every answer is live.
    void fresh;
    void since;
    const slots = await daySlots(venue, day, req.user?.userId);
    // turfVersion: the app re-fetches the turf's details only when this differs from its copy.
    return { venueId: id, day, slots, fetchedAt: Date.now(), turfVersion: venue.version };
  });

  // Public reviews, plus (signed in) whether you can review this turf and your own review.
  // A review is posted once and is final (no edit or delete).
  // Waitlist: hear when a booked time frees up (a push, then it's first come, first served).
  const venueOf = (req: FastifyRequest) => parse(z.object({ id: z.string().regex(/^v_[A-Za-z0-9_]{1,40}$/, 'Turf not found.') }), req.params).id;
  app.put('/v1/venues/:id/waitlist', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    waitlist.joinWaitlist(req.user!.userId, venueOf(req), parse(waitlist.waitInput, req.body)),
  );
  app.delete('/v1/venues/:id/waitlist', { preHandler: requireUser }, async (req) =>
    waitlist.leaveWaitlist(req.user!.userId, venueOf(req), parse(waitlist.waitInput, { ...(req.query as object), start: Number((req.query as { start?: string }).start) })),
  );
  app.get('/v1/me/waitlist', { preHandler: requireUser }, async (req) =>
    waitlist.myWaitlist(req.user!.userId, parse(z.object({ venueId: z.string().max(60).optional() }), req.query).venueId),
  );

  // The turf's promo codes (to copy at checkout) and the extras it sells. Live: codes start, end and
  // run out on their own, and extras change without a turf save, so this is never cached.
  app.get('/v1/venues/:id/deals', async (req) => {
    const { id } = req.params as { id: string };
    await getVenueRow(id); // 404 for unknown or hidden turfs
    const [codes, extras] = await Promise.all([promos.venuePromos(id), addons.venueAddons(id)]);
    return { promos: codes, extras: extras.map((x) => ({ name: x.name, price: x.price })) };
  });

  // TurfSides offers (admin-made): the cards for the app and website, and one offer by its link
  // code (turfsides.com/o/<CODE>). Apply at checkout with PUT /v1/holds/:id/promo { code }.
  app.get('/v1/offers', async () => platformOffers.featured());
  app.get('/v1/offers/:code', async (req) => platformOffers.byCode(parse(z.object({ code: z.string().max(20) }), req.params).code));

  app.get('/v1/venues/:id/reviews', { preHandler: optionalUser }, async (req) => {
    const { id } = req.params as { id: string };
    await getVenueRow(id); // 404 for unknown turfs
    const pub = await reviews.publicReviews(id);
    if (!req.user) return { ...pub, canReview: false, mine: null };
    const [state, reported] = await Promise.all([reviews.myReviewState(req.user.userId, id), reviewReports.reportedBy(req.user.userId, id)]);
    return { ...pub, items: pub.items.filter((r) => !reported.has(r.id)), ...state };
  });
  app.post('/v1/venues/:id/reviews/:reviewId/report', { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    const { id, reviewId } = req.params as { id: string; reviewId: string };
    const { reason } = parse(z.object({ reason: z.enum(['abuse', 'spam', 'false', 'other']) }), req.body);
    return reviewReports.reportReview(req.user!.userId, id, reviewId, reason);
  });
  // The link in the report email: look, then remove or keep (signed link, no account needed).
  const reportLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  app.get('/review-report/:id/:sig', reportLimit, async (req, reply) => {
    const { id, sig } = req.params as { id: string; sig: string };
    const page = await reviewReports.reportPage(id, sig);
    reply.code(page.status).headers(reviewReports.REPORT_PAGE_HEADERS).type('text/html; charset=utf-8');
    return page.html;
  });
  app.post('/review-report/:id/:sig', reportLimit, async (req, reply) => {
    const { id, sig } = req.params as { id: string; sig: string };
    const act = parse(z.object({ do: z.enum(['remove', 'keep']) }), req.query).do;
    const page = await reviewReports.reportPage(id, sig, act);
    reply.code(page.status).headers(reviewReports.REPORT_PAGE_HEADERS).type('text/html; charset=utf-8');
    return page.html;
  });
  app.put('/v1/venues/:id/reviews/mine', { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    const { id } = req.params as { id: string };
    await getVenueRow(id);
    const b = parse(z.object({ rating: z.number().int().min(1).max(5), text: z.string().trim().max(1000).default('') }), req.body);
    return reviews.saveReview(req.user!.userId, id, b);
  });

  app.get('/v1/me/saved', { preHandler: requireUser }, async (req) => {
    const ids = await q<{ venue_id: string }>('select venue_id from saved_venues where user_id = $1 order by created_at desc', [req.user!.userId]);
    const rows = await allVenueRows();
    return ids.map((s) => rows.find((r) => r.id === s.venue_id)).filter(Boolean).map((v) => summary(v!, { saved: true }));
  });
  app.put('/v1/me/saved/:venueId', { preHandler: requireUser }, async (req) => {
    const { venueId } = req.params as { venueId: string };
    await getVenueRow(venueId);
    await q('insert into saved_venues (user_id, venue_id) values ($1,$2) on conflict do nothing', [req.user!.userId, venueId]);
    return { venueId, isSaved: true };
  });
  app.delete('/v1/me/saved/:venueId', { preHandler: requireUser }, async (req) => {
    const { venueId } = req.params as { venueId: string };
    await q('delete from saved_venues where user_id = $1 and venue_id = $2', [req.user!.userId, venueId]);
    return { venueId, isSaved: false };
  });
  // ── Owner: turfs (owner app; also handy for demo data from Postman) ────────
  const venueId = (req: FastifyRequest) => parse(z.object({ id: z.string().regex(/^v_[A-Za-z0-9_]{1,40}$/, 'Unknown turf.') }), req.params).id;
  app.get('/v1/owner/venues', { preHandler: requireOwner }, async (req) => owner.listOwnerVenues(req.user!.ownerId!));
  app.get('/v1/owner/venues/archived', { preHandler: requireOwner }, async (req) => owner.listArchivedVenues(req.user!.ownerId!));
  app.get('/v1/owner/venues/:id', { preHandler: requireOwner }, async (req) => owner.getOwnerVenue(req.user!.ownerId!, venueId(req)));
  app.post('/v1/owner/venues', { preHandler: requireOwner, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    owner.createVenue(req.user!.ownerId!, parse(owner.venueInput, req.body)),
  );
  app.put('/v1/owner/venues/:id', { preHandler: requireOwner }, async (req) => owner.updateVenue(req.user!.ownerId!, venueId(req), parse(owner.venueInput, req.body)));
  app.put('/v1/owner/venues/:id/booking-pause', { preHandler: requireOwner }, async (req) =>
    owner.setBookingPause(req.user!.ownerId!, venueId(req), parse(owner.bookingPauseInput, req.body)),
  );
  app.put('/v1/owner/venues/:id/advance', { preHandler: requireOwner }, async (req) =>
    owner.setAdvance(req.user!.ownerId!, venueId(req), parse(owner.advanceInput, req.body)),
  );
  app.delete('/v1/owner/venues/:id', { preHandler: requireOwner }, async (req) => owner.removeVenue(req.user!.ownerId!, venueId(req)));
  // Owner dashboard: bookings, day sheet, closures, stats, reviews, tournaments, inbox.
  registerOwnerRoutes(app, { requireOwner, parse, meta });
  registerPoolRoutes(app, parse);
  registerAdminRoutes(app, { parse });

  // ── Photo uploads (Cloudflare R2, direct from the app) ──────────────────────
  app.post('/v1/uploads', { preHandler: requireAnyUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const b = parse(
      z.object({
        purpose: z.enum(['avatar', 'venue']),
        contentType: z.enum(Object.keys(UPLOAD_TYPES) as [UploadType, ...UploadType[]]),
        size: z.number().int().min(1).max(MAX_UPLOAD_BYTES, 'Photos must be under 5 MB.'),
      }),
      req.body,
    );
    // Turf photos are for owners only; each user uploads under their own prefix.
    if (b.purpose === 'venue' && req.user!.realm !== 'owner') throw new ApiError('forbidden', 'Only turf owners can upload turf photos.');
    const dir = b.purpose === 'venue' ? 'venues' : req.user!.realm === 'owner' ? 'owner-avatars' : 'avatars';
    const key = newKey(`${dir}/${req.user!.userId}`, b.contentType);
    // publicUrl: where the photo will be served from (owner dashboards put it in the turf's photos).
    return { key, ...(await presignPut(key, b.contentType, b.size)), publicUrl: publicUrl(key) };
  });

  // ── Saved locations ─────────────────────────────────────────────────────────
  const MAX_PLACES = 20;
  const round3 = (n: number) => Math.round(n * 1000) / 1000; // ~100 m: never store a precise position
  const placeBody = z.object({
    label: z.string().trim().min(1, 'Give this location a name.').max(30),
    name: z.string().trim().min(1).max(80),
    city: z.string().trim().max(80).default(''),
    address: z.string().trim().max(200).default(''),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  });
  type PlaceRow = { id: string; label: string; name: string; city: string; address: string; lat: number; lng: number; created_at: Date };
  const placeOut = (r: PlaceRow) => ({ id: r.id, label: r.label, name: r.name, city: r.city, address: r.address, lat: r.lat, lng: r.lng, createdAt: new Date(r.created_at).getTime() });
  const PLACE_COLS = 'id, label, name, city, address, lat, lng, created_at';

  app.get('/v1/me/places', { preHandler: requireUser }, async (req) =>
    (await q<PlaceRow>(`select ${PLACE_COLS} from user_places where user_id = $1 order by created_at`, [req.user!.userId])).map(placeOut),
  );
  app.post('/v1/me/places', { preHandler: requireUser }, async (req) => {
    const b = parse(placeBody, req.body);
    const n = await one<{ n: number }>('select count(*)::int n from user_places where user_id = $1', [req.user!.userId]);
    if ((n?.n ?? 0) >= MAX_PLACES) throw new ApiError('conflict', `You can save up to ${MAX_PLACES} locations. Delete one first.`);
    const r = await one<PlaceRow>(
      `insert into user_places (user_id, label, name, city, address, lat, lng) values ($1,$2,$3,$4,$5,$6,$7) returning ${PLACE_COLS}`,
      [req.user!.userId, b.label, b.name, b.city, b.address, round3(b.lat), round3(b.lng)],
    );
    return placeOut(r!);
  });
  app.put('/v1/me/places/:id', { preHandler: requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const b = parse(placeBody, req.body);
    const r = await one<PlaceRow>(
      `update user_places set label = $3, name = $4, city = $5, address = $6, lat = $7, lng = $8, updated_at = now()
        where id = $1 and user_id = $2 returning ${PLACE_COLS}`,
      [id, req.user!.userId, b.label, b.name, b.city, b.address, round3(b.lat), round3(b.lng)],
    );
    if (!r) throw new ApiError('not_found', 'Location not found.');
    return placeOut(r);
  });
  app.delete('/v1/me/places/:id', { preHandler: requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await q('delete from user_places where id = $1 and user_id = $2', [id, req.user!.userId]);
    return { ok: true };
  });

  // "Play there again" on the home page: turfs they've played at, with the next free times near their usual hour.
  app.get('/v1/me/play-again', { preHandler: requireUser }, async (req) => ({
    items: (await suggest.playAgain(req.user!.userId)).map(({ v, lastPlayed, times }) => ({
      venue: { id: v.id, name: v.name, area: v.area, photo: v.photos?.[0] ? photoUrl(v.photos[0]) : null },
      lastPlayed,
      times: times.map((s) => ({ id: s.id, day: s.day, start: s.start, end: s.end, price: s.price, ...(s.offer ? { offer: s.offer } : {}) })),
    })),
  }));

  app.get('/v1/me/bookings', { preHandler: requireUser }, async (req) => {
    const p = parse(
      z.object({
        filter: z.enum(['all', 'open', 'closed']).default('all'),
        cursor: z.coerce.number().int().min(0).max(5000).optional(),
        limit: z.coerce.number().int().min(1).max(30).optional(),
      }),
      req.query,
    );
    // Walk-ins booked with their email (before they signed up) show here too.
    await bookings.claimWalkins(req.user!.userId);
    // Without `limit`: the old full list (older app builds).
    return p.limit ? bookings.pageBookings(req.user!.userId, p.filter, p.cursor ?? 0, p.limit) : bookings.listBookings(req.user!.userId);
  });
  // ── Push: this phone's Expo push token (one per device, tied to this login) ──
  app.put('/v1/me/push-token', { preHandler: requireUser }, async (req) => {
    const b = parse(z.object({ token: z.string().max(200).refine(isExpoToken, 'Not a push token.'), platform: z.enum(['ios', 'android']) }), req.body);
    await q(
      `insert into push_tokens (token, user_id, session_id, platform) values ($1, $2, $3, $4)
       on conflict (token) do update set user_id = excluded.user_id, session_id = excluded.session_id,
         platform = excluded.platform, updated_at = now()`,
      [b.token, req.user!.userId, req.user!.sessionId, b.platform],
    );
    return { ok: true };
  });
  app.delete('/v1/me/push-token', { preHandler: requireUser }, async (req) => {
    const b = parse(z.object({ token: z.string().max(200) }), req.body ?? {});
    await q('delete from push_tokens where token = $1 and user_id = $2', [b.token, req.user!.userId]);
    return { ok: true };
  });
  if (config.EMAIL_DRY_RUN && config.NODE_ENV !== 'production') {
    app.get('/v1/test/emails', async () => ({ sent: emailsForTests, partner: [...staffInvitesForTests, ...payoutAccountEmailsForTests], reminders: remindersForTests, reports: reviewReports.reportEmailsForTests, notices: noticesForTests }));
    // Run the every-minute jobs now (reminders), instead of waiting for the schedule.
    app.post('/v1/test/run-jobs', async () => ({ reminders: await sendWalkinReminders() }));
    // Deleted accounts as if `days` from now (reminders, erasing).
    app.post('/v1/test/media-jobs', async (req) => {
      const fresh = !!(req.body as { fresh?: boolean } | null)?.fresh; // treat new uploads as old enough
      media.setSettleForTests(fresh ? 0 : 60 * 60_000);
      return { optimized: await media.optimizeNew(50, fresh ? 0 : 60_000), moved: await media.deleteMoved() };
    });
    app.post('/v1/test/account-jobs', async (req) => runAccountJobs(new Date(Date.now() + Number((req.body as { days?: number } | null)?.days ?? 0) * 86400_000)));
  }

  if (config.PUSH_DRY_RUN && config.NODE_ENV !== 'production') {
    app.get('/v1/test/pushes', async () => {
      await kickPush();
      return { sent: sentForTests };
    });
  }

  // Newest first. Without `limit` it returns the latest 50 (what older app versions expect).
  // Paged: `?limit=10`, then `&before=<cursor of the last item>` for the next page. Each item carries
  // its `cursor` (exact timestamp + id), so pages never skip or repeat rows created in the same instant.
  app.get('/v1/me/notifications', { preHandler: requireUser }, async (req) => {
    const { limit, before } = parse(
      z.object({
        limit: z.coerce.number().int().min(1).max(50).optional(),
        before: z.string().regex(/^[^|]{10,40}\|[0-9a-f-]{36}$/, 'Invalid cursor.').optional(),
      }),
      req.query,
    );
    const [at, id] = before ? before.split('|') : [null, null];
    const rows = await q<{ id: string; kind: string; title: string; body: string; read_at: Date | null; created_at: Date; data: Record<string, unknown> | null; cursor: string }>(
      `select id, kind, title, body, read_at, created_at, data,
              to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || id cursor
         from notifications
        where user_id = $1 and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
        order by created_at desc, id desc limit $4`,
      [req.user!.userId, at, id, limit ?? 50],
    );
    return rows.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      read: !!n.read_at,
      at: new Date(n.created_at).getTime(),
      data: n.data ?? undefined,
      cursor: n.cursor,
    }));
  });
  // Opening the notifications list marks everything in it read (the bell's dot goes).
  app.post('/v1/me/notifications/read', { preHandler: requireUser }, async (req) => {
    const r = await q<{ n: number }>(
      'with u as (update notifications set read_at = now() where user_id = $1 and read_at is null returning 1) select count(*)::int n from u',
      [req.user!.userId],
    );
    return { ok: true, marked: r[0]?.n ?? 0 };
  });
  app.get('/v1/me/requests', { preHandler: requireUser }, async (req) => {
    const rows = await q<{ id: string; kind: string; venue_name: string; area: string; day: string; start_min: number; end_min: number; spots_total: number; spots_filled: number; share: number; status: string }>(
      `select r.id, 'posted' kind, v.name venue_name, v.area, b.day::text, b.start_min, b.end_min, r.spots_total, r.spots_filled, r.share, r.status
         from player_requests r join bookings b on b.id = r.booking_id join venues v on v.id = b.venue_id where r.user_id = $1
       union all
       select r.id, 'joined', v.name, v.area, b.day::text, b.start_min, b.end_min, r.spots_total, r.spots_filled, r.share, m.status
         from player_request_members m join player_requests r on r.id = m.request_id join bookings b on b.id = r.booking_id join venues v on v.id = b.venue_id
        where m.user_id = $1
       order by day desc limit 100`,
      [req.user!.userId],
    );
    return rows.map((r) => ({ id: r.id, kind: r.kind, venueName: r.venue_name, area: r.area, day: r.day, start: r.start_min, end: r.end_min, spotsTotal: r.spots_total, spotsFilled: r.spots_filled, sharePerPlayer: r.share, status: r.status }));
  });

  // ── Find players (matches) ────────────────────────────────────────────────
  const matchId = (req: FastifyRequest) => parse(z.object({ id: z.string().uuid() }), req.params).id;
  const level = z.enum(['casual', 'regular', 'competitive']);
  // Games are public to read (lists and one game; guests never see names, photos or numbers). Every
  // action (join, pay, challenge, host, manage) needs an account (docs/WEBSITE-GUIDE.md §3.1).
  const publicRead = { preHandler: userOrGuest, config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: perSession } } };
  app.get('/v1/matches', publicRead, async (req) => {
    const p = parse(
      z.object({
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
        nearby: z.enum(['true', 'false']).optional(),
        day: z.string().refine(isDayKey, 'Invalid date.').optional(),
        cursor: z.coerce.number().int().min(0).max(10_000).optional(),
        limit: z.coerce.number().int().min(1).max(20).optional(),
        // 'players' (default, and all older apps know) or 'opponent' (teams looking for a game).
        type: z.enum(['players', 'opponent']).optional(),
      }),
      req.query,
    );
    return matches.feed(req.user?.userId ?? null, { ...p, nearby: p.nearby === 'true' });
  });
  // Explicit agreement to share your phone number in a squad (organiser ⇄ paid players only).
  const sharePhone = z.literal(true, { message: 'Agree to share your phone number to continue.' });
  app.get('/v1/matches/:id', publicRead, async (req) => matches.getMatch(req.user?.userId ?? null, matchId(req)));
  app.post('/v1/matches', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    matches.createMatch(
      req.user!.userId,
      parse(
        z
          .object({
            bookingId: z.string().uuid(),
            title: z.string().trim().min(2).max(60).optional(),
            level,
            type: z.enum(['players', 'opponent']).default('players'),
            // Players posts: how many spots. Opponent posts: the host's team and the split.
            openSpots: z.number().int().min(1).max(29).optional(),
            teamName: z.string().trim().min(2, 'Give your team a name.').max(40).optional(),
            opponentPercent: z.union([z.literal(50), z.literal(40), z.literal(30)]).optional(),
            sharePhone,
            contactPhone: phone10.optional(),
          })
          .refine((b) => b.type === 'opponent' || b.openSpots !== undefined, { message: 'Choose how many spots to open.', path: ['openSpots'] })
          .refine((b) => b.type !== 'opponent' || !!b.teamName, { message: 'Give your team a name.', path: ['teamName'] }),
        req.body,
      ),
    ),
  );
  app.get('/v1/matches/joined', { preHandler: requireUser }, async (req) => matches.joined(req.user!.userId));
  app.get('/v1/matches/mine', { preHandler: requireUser }, async (req) => matches.mine(req.user!.userId));
  app.get('/v1/matches/:id/manage', { preHandler: requireUser }, async (req) => matches.manage(req.user!.userId, matchId(req)));
  app.patch('/v1/matches/:id', { preHandler: requireUser }, async (req) =>
    matches.updateMatch(req.user!.userId, matchId(req), parse(z.object({ title: z.string().trim().min(2).max(60).optional(), paused: z.boolean().optional() }), req.body)),
  );
  app.post('/v1/matches/:id/requests/:userId/:decision', { preHandler: requireUser }, async (req) => {
    const { userId, decision } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid(), decision: z.enum(['accept', 'decline']) }), req.params);
    return matches.decide(req.user!.userId, matchId(req), userId, decision === 'accept');
  });
  app.post('/v1/matches/:id/join', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    matches.requestToJoin(
      req.user!.userId,
      matchId(req),
      parse(
        z.object({
          position: z.enum(['any', 'goalkeeper', 'defender', 'midfielder', 'forward']).default('any'),
          level: level.default('casual'),
          spots: z.number().int().min(1).max(29).default(1),
          sharePhone,
          contactPhone: phone10.optional(),
          // Challenging an opponent post: your team's name and how many players you bring.
          teamName: z.string().trim().min(2, 'Give your team a name.').max(40).optional(),
          teamSize: z.number().int().min(1).max(15).optional(),
        }),
        req.body ?? {},
      ),
    ),
  );
  app.delete('/v1/matches/:id/join', { preHandler: requireUser }, async (req) => matches.withdraw(req.user!.userId, matchId(req)));
  // A confirmed player asks the organiser for more spots (more friends coming), or takes the ask back.
  app.post('/v1/matches/:id/more', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    matches.askMoreSpots(req.user!.userId, matchId(req), parse(z.object({ spots: z.number().int().min(1).max(29) }), req.body ?? {}).spots),
  );
  app.delete('/v1/matches/:id/more', { preHandler: requireUser }, async (req) => matches.cancelMoreSpots(req.user!.userId, matchId(req)));
  app.post('/v1/matches/:id/pay', { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    const { returnUrl } = parse(z.object({ returnUrl: z.string().max(300).optional() }), req.body ?? {});
    return payments.startSharePayment(req.user!.userId, matchId(req), idem(req) ?? '', returnUrl);
  });

  // ── Early partner sign-ups (the website's lock page) ──────────────────────
  // No account needed: emails the turf name and phone to the team. Strictly limited per address.
  app.post('/v1/partners/interest', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) =>
    partnerInterest(
      parse(
        z.object({
          turfName: z.string().trim().min(2, 'Enter your turf name.').max(80),
          phone: phone10,
          page: z.string().max(300).optional(),
        }),
        req.body,
      ),
    ),
  );

  // ── Find an opponent without a booking (open challenges) ─────────────────
  // A host asks for an opponent with a turf, a day and a time range, then books once a team is
  // accepted and links the booking, which turns it into a normal opponent game (see services/challenges).
  const challengeId = (req: FastifyRequest) => parse(z.object({ id: z.string().uuid() }), req.params).id;
  const rangeMin = z.number().int().min(0).max(2880);
  app.get('/v1/challenges', publicRead, async (req) => {
    const p = parse(
      z.object({
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
        nearby: z.enum(['true', 'false']).optional(),
        day: z.string().refine(isDayKey, 'Invalid date.').optional(),
        cursor: z.coerce.number().int().min(0).max(10_000).optional(),
        limit: z.coerce.number().int().min(1).max(20).optional(),
      }),
      req.query,
    );
    return challenges.feed(req.user?.userId ?? null, { ...p, nearby: p.nearby === 'true' });
  });
  app.get('/v1/challenges/mine', { preHandler: requireUser }, async (req) => challenges.mine(req.user!.userId));
  app.get('/v1/challenges/answered', { preHandler: requireUser }, async (req) => challenges.answered(req.user!.userId));
  app.get('/v1/challenges/:id', publicRead, async (req) => challenges.get(req.user?.userId ?? null, challengeId(req)));
  app.get('/v1/challenges/:id/answers', { preHandler: requireUser }, async (req) => challenges.answers(req.user!.userId, challengeId(req)));
  app.post('/v1/challenges', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    challenges.open(
      req.user!.userId,
      parse(
        z.object({
          venueId: z.string().min(1).max(64),
          day: z.string().refine(isDayKey, 'Invalid date.'),
          from: rangeMin,
          to: rangeMin,
          sport: z.enum(['football', 'cricket', 'badminton']).optional(),
          format: z.string().max(20).optional(),
          level,
          teamName: z.string().trim().min(2, 'Give your team a name.').max(40),
          // 50 = the other team pays half the turf, 0 = the host pays it all.
          opponentPercent: z.union([z.literal(50), z.literal(0)]).default(50),
          sharePhone,
          contactPhone: phone10.optional(),
        }),
        req.body,
      ),
    ),
  );
  app.post('/v1/challenges/:id/answer', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    challenges.challenge(
      req.user!.userId,
      challengeId(req),
      parse(
        z.object({
          teamName: z.string().trim().min(2, 'Give your team a name.').max(40),
          teamSize: z.number().int().min(1).max(15),
          level: level.default('casual'),
          sharePhone,
          contactPhone: phone10.optional(),
        }),
        req.body ?? {},
      ),
    ),
  );
  app.delete('/v1/challenges/:id/answer', { preHandler: requireUser }, async (req) => challenges.withdraw(req.user!.userId, challengeId(req)));
  app.post('/v1/challenges/:id/answers/:userId/:decision', { preHandler: requireUser }, async (req) => {
    const { userId, decision } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid(), decision: z.enum(['accept', 'decline']) }), req.params);
    return challenges.decide(req.user!.userId, challengeId(req), userId, decision === 'accept');
  });
  app.delete('/v1/challenges/:id', { preHandler: requireUser }, async (req) => challenges.cancel(req.user!.userId, challengeId(req)));
  app.post('/v1/challenges/:id/booking', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) =>
    challenges.link(req.user!.userId, challengeId(req), parse(z.object({ bookingId: z.string().uuid() }), req.body ?? {}).bookingId),
  );

  const promoLimit = { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } };
  // ── Holds & checkout ──────────────────────────────────────────────────────
  app.post('/v1/holds', { preHandler: requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    // One cart per player: a new selection replaces the old cart. `slotId` (single) is still accepted.
    const body = parse(
      z.union([
        z.object({ slotIds: z.array(z.string().max(80)).min(1).max(bookings.MAX_SLOTS_PER_ORDER) }),
        z.object({ slotId: z.string().max(80) }),
      ]),
      req.body,
    );
    const ids = 'slotIds' in body ? body.slotIds : [body.slotId];
    return bookings.createHold(req.user!.userId, ids, idem(req), req.headers.origin ? 'web' : 'app');
  });
  app.get('/v1/holds/:id', { preHandler: requireUser }, async (req) => bookings.getHold(req.user!.userId, (req.params as { id: string }).id));
  /** Leaving checkout without paying frees the slots for everyone straight away. */
  app.delete('/v1/holds/:id/slots/:slotId', { preHandler: requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    const { id, slotId } = req.params as { id: string; slotId: string };
    return bookings.removeHoldSlot(req.user!.userId, id, slotId);
  });
  app.delete('/v1/holds/:id', { preHandler: requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    return bookings.releaseHold(req.user!.userId, id);
  });
  // The turf's swimming pool in the same checkout: one hold, one payment, one QR code. The reply is the re-priced cart.
  app.put('/v1/holds/:id/pool', promoLimit, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await poolCart.setCartPool(req.user!.userId, id, parse(poolCart.cartPoolInput, req.body ?? {}));
    return bookings.getHold(req.user!.userId, id);
  });
  app.delete('/v1/holds/:id/pool', promoLimit, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await poolCart.removeCartPool(req.user!.userId, id);
    return bookings.getHold(req.user!.userId, id);
  });
  app.get('/v1/me/holds', { preHandler: requireUser }, async (req) => bookings.listHolds(req.user!.userId));
  // A turf's promo code on the cart (one at a time; the reply is the re-priced cart).
  app.put('/v1/holds/:id/promo', promoLimit, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await promos.applyPromo(req.user!.userId, id, parse(promos.codeInput, req.body ?? {}).code);
    return bookings.getHold(req.user!.userId, id);
  });
  // Extras (bibs, a ball…) on the cart: the full pick each time; the reply is the re-priced cart.
  app.put('/v1/holds/:id/addons', promoLimit, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await promos.setCartAddons(req.user!.userId, id, parse(promos.addonsInput, req.body ?? {}).items);
    return bookings.getHold(req.user!.userId, id);
  });
  app.delete('/v1/holds/:id/promo', promoLimit, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await promos.removePromo(req.user!.userId, id);
    return bookings.getHold(req.user!.userId, id);
  });

  app.post('/v1/payments', { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    const { holdId, returnUrl, note, mode, expectedAmount } = parse(
      z.object({
        holdId: z.string().uuid(),
        returnUrl: z.string().max(300).optional(),
        // A note for the turf (e.g. "bringing our own bibs"); the owner sees it with the booking.
        note: z.string().trim().max(300, 'Keep your note under 300 characters.').optional(),
        // 'partial': pay the turf's amount per slot now, the rest at the turf. Older apps send nothing: full.
        mode: z.enum(['full', 'partial']).optional(),
        // The amount (poisha) the pay button showed; a changed cart is refused instead of charged.
        expectedAmount: z.number().int().positive().optional(),
      }),
      req.body,
    );
    return payments.startPayment(req.user!.userId, holdId, idem(req) ?? '', returnUrl, note || undefined, mode ?? 'full', expectedAmount);
  });
  app.get('/v1/payments/:id', { preHandler: requireUser }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    return payments.paymentStatus(req.user!.userId, id);
  });

  /** bKash redirects the user's browser here. We verify server-side, then hand back to the app. */
  const backToApp = async (reply: FastifyReply, paymentId: string, status: string) => {
    const r = await one<{ url: string | null }>("select last_response->>'returnUrl' url from payments where id = $1", [paymentId]).catch(() => null);
    const base = payments.safeReturnUrl(r?.url ?? undefined) ?? `${config.APP_SCHEME}://payment-return`;
    const sep = base.includes('?') ? '&' : '?';
    return reply.redirect(`${base}${sep}paymentId=${encodeURIComponent(paymentId)}&status=${encodeURIComponent(status)}`, 302);
  };

  app.get('/v1/payments/bkash/callback', async (req, reply) => {
    const { paymentID, status } = parse(z.object({ paymentID: z.string().max(100), status: z.enum(['success', 'failure', 'cancel']) }), req.query);
    const p = await one<{ id: string }>('select id from payments where provider_payment_id = $1', [paymentID]);
    if (!p) throw new ApiError('not_found', 'Payment not found.');
    // Nor is "cancel" or "failure": bKash is asked before the payment is closed.
    if (status !== 'success') return backToApp(reply, p.id, await payments.closeUnpaid(p.id, status));
    // The query-string "success" is NOT trusted: finalize() executes & verifies with bKash.
    const r = await payments.finalize(p.id).catch(() => ({ status: 'pending' }));
    return backToApp(reply, p.id, r.status);
  });

  if (isSimulated()) {
    // Fake checkout page for end-to-end testing without bKash credentials. Disabled in production.
    app.get('/v1/payments/simulate/:id', async (req, reply) => {
      const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
      const p = await one<{ amount: number; status: string }>('select amount, status from payments where id = $1', [id]);
      if (!p) throw new ApiError('not_found', 'Payment not found.');
      // form-action must also allow the app schemes: browsers apply it to the redirect after submit.
      reply.header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${config.APP_SCHEME}: exp: exps: ${[...payments.webOrigins()].join(' ')}`).type('text/html');
      return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Simulated bKash</title>
<body style="font-family:system-ui;background:#FFF1F7;display:grid;place-items:center;min-height:100vh;margin:0">
<form method="post" style="background:#fff;padding:28px;border-radius:24px;text-align:center;max-width:320px">
<h2 style="color:#E2136E;margin:0 0 6px">bKash (simulated)</h2><p>Test payment of <b>৳${(p.amount / 100).toLocaleString('en-IN')}</b>. No real money moves.</p>
<button name="action" value="pay" style="background:#E2136E;color:#fff;border:0;border-radius:999px;padding:14px 28px;font-size:16px">Pay</button>
<button name="action" value="cancel" style="background:none;border:0;margin-left:8px;font-size:16px">Cancel</button></form></body>`;
    });
    app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_r, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));
    app.post('/v1/payments/simulate/:id', async (req, reply) => {
      const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
      // approve: paid at bKash, but our server hasn't heard yet. silent: bKash stops answering (until paid).
      const { action } = parse(z.object({ action: z.enum(['pay', 'cancel', 'approve', 'silent']) }), req.body);
      if (action === 'cancel') return backToApp(reply, id, await payments.closeUnpaid(id, 'cancel'));
      if (action === 'approve' || action === 'silent') {
        await q("update payments set last_response = coalesce(last_response, '{}'::jsonb) || $2::jsonb where id = $1 and status = 'pending'", [
          id,
          JSON.stringify(action === 'approve' ? { simApproved: true, simSilent: false } : { simSilent: true }),
        ]);
        return { ok: true };
      }
      await q("update payments set last_response = coalesce(last_response, '{}'::jsonb) || '{\"simApproved\": true, \"simSilent\": false}'::jsonb where id = $1 and status = 'pending'", [id]);
      const r = await payments.finalize(id);
      return backToApp(reply, id, r.status);
    });
  }

  // ── Bookings ──────────────────────────────────────────────────────────────

  /**
   * The entry-pass QR as an image, for the confirmation email (mail apps won't show inline images).
   * The link is signed per booking, so only the email can open it; the QR is the same signed pass
   * the app shows, built fresh. A cancelled or finished booking gets a "no longer valid" image.
   */
  app.get('/v1/passes/:id/qr.png', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { s } = (req.query ?? {}) as { s?: string };
    if (!/^[0-9a-f-]{36}$/i.test(id) || !qrLinkOk(id, s)) throw new ApiError('not_found', 'Not found.');
    const b = await one<{ user_id: string | null }>('select user_id from bookings where id = $1', [id]);
    const t = b?.user_id ? await bookings.getBooking(b.user_id, id).catch(() => null) : null;
    reply.header('Cache-Control', 'private, max-age=300').header('X-Robots-Tag', 'noindex');
    if (!t?.passToken) return reply.type('image/png').send(createReadStream(join(publicDir, 'brand', 'email-pass-void.png')));
    const png = await QRCode.toBuffer(t.passToken, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 512, color: { dark: '#161B1DFF', light: '#FFFFFFFF' } });
    return reply.type('image/png').send(png);
  });
  app.get('/v1/bookings/:id', { preHandler: requireUser }, async (req) => bookings.getBooking(req.user!.userId, (req.params as { id: string }).id));
  app.post('/v1/bookings/:id/cancel', { preHandler: requireUser }, async (req) => bookings.cancelBooking(req.user!.userId, (req.params as { id: string }).id));

  /**
   * Owner scanner (admin app). A pass is checked against the database every time: the QR's
   * signature proves it's ours, the booking row says whether it's still good (cancelled,
   * already used, another venue's). verify = show the ticket; check-in = admit the player.
   */
  const passLookup = async (token: string, ownerId: string) => {
    const pass = verifyAnyPass(token);
    if (!pass) throw new ApiError('invalid', 'This pass is not valid or has expired.');
    const where = 'bookingId' in pass ? 'b.id = $1' : 'b.code = $1';
    const b = await one<{ id: string; code: string; status: string; day: string; start_min: number; end_min: number; total: number; venue_id: string; owner_id: string; name: string; phone: string }>(
      `select b.id, b.code, b.status, b.day::text, b.start_min, b.end_min, b.total, b.venue_id, v.owner_id,
              coalesce(case when b.source = 'walkin' then b.guest_name end, u.name, b.guest_name) as name,
              coalesce(case when b.source = 'walkin' then regexp_replace(b.guest_phone, '^\\+880', '') end, u.phone, b.guest_phone) as phone
         from bookings b join venues v on v.id = b.venue_id left join users u on u.id = b.user_id where ${where}`,
      ['bookingId' in pass ? pass.bookingId : pass.code],
    );
    if (!b || b.owner_id !== ownerId) throw new ApiError('forbidden', 'This pass is for another venue.');
    // One pass is the whole booking (every slot paid together, gaps and all). The gate admits one
    // time block at a time: the earliest one that isn't over yet.
    const slots = await ticketSlots(b.id);
    const ids = slots.map((s) => s.id);
    const admit = blockToAdmit(slots);
    const live = slots.filter((s) => s.status !== 'cancelled');
    const times = timesOf(live.length ? live : slots);
    const at = admit.block.length ? { day: admit.block[0]!.day, start_min: admit.block[0]!.start, end_min: admit.block.at(-1)!.end } : {};
    const status = b.status === 'cancelled' ? 'cancelled' : admit.state === 'ok' ? 'confirmed' : admit.state === 'used' ? 'checked_in' : b.status === 'confirmed' ? 'expired' : b.status;
    // Partial payments: what reception still has to collect for the whole ticket.
    const m = await one<{ total: string; paid: string; partial: boolean }>(
      `select sum(total) total, sum(case when source = 'walkin' then total else coalesce(paid_online, total) end) paid, bool_or(pay_mode = 'partial') partial
         from bookings where id = any($1::uuid[])`,
      [ids],
    );
    // Walk-ins are paid at the counter: an advance, then the rest (orders.paid_amount; null = all).
    const w = await one<{ total: string; paid: string; partial: boolean }>(
      `select o.total, coalesce(o.paid_amount, o.total) paid, o.paid_amount is not null partial
         from bookings b join orders o on o.id = b.order_id where b.id = $1 and b.source = 'walkin'`,
      [b.id],
    );
    const money = w
      ? { total: Number(w.total), paid: Number(w.paid), partial: w.partial }
      : { total: Number(m?.total ?? b.total), paid: Number(m?.paid ?? b.total), partial: !!m?.partial };
    // A pass for a later day (or later today) can't be used yet.
    const early = admit.state === 'ok' ? tooEarly(admit.block) : null;
    // The swimming pool on the same ticket (taka, as on /v1/owner/pool-bookings; let them in there).
    const o = await one<{ order_id: string | null }>('select order_id from bookings where id = $1', [b.id]);
    const pool = (await pools.poolOnTicket(ownerId, o?.order_id ?? null)).filter((x) => x.status !== 'cancelled').map((x) => ({ ...x, earning: null }));
    return { b: { ...b, ...at, status, times, ...money }, admit, early, pool, ticket: 'ticket' in pass ? pass.ticket : null };
  };
  const passView = (b: { id: string; code: string; status: string; day: string; start_min: number; end_min: number; times: { day: string; start: number; end: number }[]; total: number; paid: number; partial: boolean; venue_id: string; name: string; phone: string }) => ({
    bookingId: b.id,
    code: b.code,
    status: b.status, // confirmed = can check in; checked_in = already used; cancelled/expired = refuse
    venueId: b.venue_id,
    day: b.day,
    // The time this scan is for (the block the gate admits now); `times` lists the whole booking.
    start: b.start_min,
    end: b.end_min,
    times: b.times,
    paid: b.paid,
    /** Partial payments: the ticket's price and what to collect at the gate (poisha). */
    total: b.total,
    dueAtVenue: Math.max(0, b.total - b.paid),
    payMode: b.partial ? 'partial' : 'full',
    holder: { name: b.name, phone: b.phone },
  });
  const tokenBody = z.object({ token: z.string().max(1200) });

  // Scanning passes at the gate: turf owners only (owner sign-in).
  app.post('/v1/passes/verify', { preHandler: requireOwner }, async (req) => {
    const { b, early, pool, ticket } = await passLookup(parse(tokenBody, req.body).token, req.user!.ownerId!);
    // `early`: the ticket is good but not for now (ok stays false so no app offers a check-in).
    return { ok: b.status === 'confirmed' && !early, booking: passView(b), pool, ticket, ...(early ? { early } : {}) };
  });

  app.post('/v1/passes/check-in', { preHandler: requireOwner }, async (req) => {
    const { b, admit, early, pool, ticket } = await passLookup(parse(tokenBody, req.body).token, req.user!.ownerId!);
    if (early && b.status !== 'cancelled') throw new ApiError('conflict', early.message);
    // Admit the current time block only: the same QR works again for the booking's later times.
    const done = admit.ids.length && b.status !== 'cancelled'
      ? await one<{ n: number }>(
          `with u as (update bookings set status = 'checked_in', checked_in_at = now() where id = any($1::uuid[]) and status = 'confirmed' returning id),
                a as (insert into audit_log (actor_id, action, entity, entity_id) select $2, 'booking.check_in', 'booking', id from u returning 1)
           select count(*)::int n from u`,
          [admit.ids, req.user!.userId],
        )
      : null;
    if (!done?.n)
      throw new ApiError(
        'conflict',
        b.status === 'cancelled' ? 'This booking is cancelled.' : admit.state === 'used' ? 'This pass was already used.' : admit.state === 'over' ? 'This booking is over.' : 'This booking is cancelled or no longer valid.',
      );
    return { ok: true, code: b.code, booking: passView({ ...b, status: 'checked_in' }), pool, ticket };
  });

  // ── Internal jobs (called by Supabase pg_cron + pg_net every minute) ───────
  app.post('/internal/reconcile', async (req) => {
    const secret = req.headers['x-cron-secret'];
    if (!config.CRON_SECRET || typeof secret !== 'string' || !safeEqual(secret, config.CRON_SECRET)) throw new ApiError('unauthorized', 'Unauthorized.');
    const out = await payments.reconcile();
    await kickPush(); // anything that piled up while the process was asleep
    await sendWalkinReminders().catch(() => 0); // walk-in games about a day away
    await runAccountJobs().catch(() => undefined); // deleted accounts: reminders, then erase what's due
    await media.deleteMoved().catch(() => 0); // old files of replaced photos, a day on
    await media.optimizeNew(2).catch(() => 0); // new uploads, a couple at a time
    // A few turfs whose Google Maps link couldn't be read yet (in the background; never blocks the job).
    void owner.relocateFromLinks(5).catch(() => undefined);
    return out;
  });

  // Crash reports from the apps and websites, for the team's system logs. No account needed (a crash can
  // happen before sign-in), so nothing in it is trusted: it is cut to size and only ever shown as text.
  app.post('/v1/crash-reports', { config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: perSession } } }, async (req) => {
    reportCrash(req, parse(crashInput, req.body));
    return { ok: true };
  });

  app.get('/v1/config', async () => ({
    paymentsEnabled: bkashEnabled(),
    horizonDays: config.BOOKING_HORIZON_DAYS,
    horizonEnd: addDays(dhakaToday(), config.BOOKING_HORIZON_DAYS),
    /** How long a player's checkout holds the slots (minutes). */
    holdMinutes: config.HOLD_MINUTES,
    // Public realtime settings: the anon key can only read slot_updates (see migration 003).
    realtime: config.SUPABASE_URL && config.SUPABASE_ANON_KEY ? { url: config.SUPABASE_URL, anonKey: config.SUPABASE_ANON_KEY, table: 'slot_updates', matchTable: 'match_updates' } : null,
  }));

  return app;
}
