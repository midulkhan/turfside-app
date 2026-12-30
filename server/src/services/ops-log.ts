/**
 * System logs for the team (batman → Logs): failed API requests, payments, crashes. Kept 48 hours.
 *
 * Built to never touch the customer side:
 *  - its own schema (`ops`, migration 084), no links to business tables;
 *  - recording only puts a line in memory; a background timer writes many lines in one insert, so no
 *    request ever waits for it, and a failure to write is swallowed;
 *  - the same problem repeating within a minute is one row with a count, a process writes at most
 *    LIMIT_PER_MIN rows a minute, and the table has a ceiling (ops.purge).
 *
 * What is never stored: request bodies, tokens, codes, full addresses (some hold private links).
 * Emails and phone numbers inside error texts are masked.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { getPool, one, q } from '../db';
import { ApiError } from '../errors';

export type OpsKind = 'api' | 'payment' | 'crash';
export type OpsLevel = 'info' | 'warn' | 'error';
export const SOURCES = ['player_app', 'website', 'partner_app', 'partner_web', 'admin', 'server', 'bkash', 'other'] as const;
export type OpsSource = (typeof SOURCES)[number];

type Entry = {
  kind: OpsKind;
  level: OpsLevel;
  source: OpsSource;
  message: string;
  method?: string;
  route?: string;
  status?: number;
  code?: string;
  ms?: number;
  requestId?: string;
  paymentId?: string | null;
  bookingId?: string | null;
  amount?: number;
  userId?: string;
  device?: string;
  version?: string;
  details?: Record<string, unknown>;
};
type Line = Entry & { at: string; times: number };

const MAX_WAITING = 500;
const LIMIT_PER_MIN = 300;
const REPEAT_MS = 60_000;

let waiting: Line[] = [];
/** Repeats of a line already written, counted until their minute is over. */
const repeats = new Map<string, { until: number; extra: Line | null }>();
let minute = { at: 0, n: 0 };
type Traffic = { requests: number; failed: number; serverErrors: number; ms: number };
let traffic = new Map<string, Traffic>();
let trafficAt = Date.now();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Personal details and secrets that can end up in an error text. */
export function mask(s: string) {
  return s
    .replaceAll('\u0000', '')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [token]')
    .replace(/(?<![\w-])(?:\+?880|0)?1[3-9]\d{8}(?![\w-])/g, '[phone]')
    .replace(/([?&](?:token|code|ticket|key|s|sig|password)=)[^&\s#]+/gi, '$1[hidden]');
}
const cut = (s: string | undefined | null, n: number) => (s ? mask(String(s)).slice(0, n) : undefined);

/** Never throws and never waits. */
export function recordOps(e: Entry) {
  try {
    const line: Line = {
      ...e,
      message: cut(e.message, 500) || 'No message',
      route: cut(e.route, 200),
      device: cut(e.device, 120),
      version: cut(e.version, 40),
      details: e.details ? clean(e.details) : undefined,
      at: new Date().toISOString(),
      times: 1,
    };
    // A payment that went through or failed is always its own row; anything else repeating is counted.
    if (e.kind !== 'payment' || e.source === 'bkash') {
      const key = [e.kind, e.source, e.method, line.route, e.status, e.code, line.message].join('|');
      const r = repeats.get(key);
      if (r && Date.now() < r.until) {
        if (r.extra) {
          r.extra.times++;
          r.extra.at = line.at;
        } else r.extra = line;
        return;
      }
      if (r?.extra) push(r.extra);
      if (repeats.size < 2000) repeats.set(key, { until: Date.now() + REPEAT_MS, extra: null });
    }
    push(line);
  } catch {
    /* logging must never break anything */
  }
}
function push(line: Line) {
  const now = Math.floor(Date.now() / 60_000);
  if (minute.at !== now) minute = { at: now, n: 0 };
  // Payments are rare and always kept; the rest is limited.
  if (line.kind !== 'payment' && ++minute.n > LIMIT_PER_MIN) return;
  waiting.push(line);
  if (waiting.length > MAX_WAITING) waiting.shift();
}
/** Texts masked and cut; nested values dropped except plain ones. */
function clean(d: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v == null) continue;
    if (typeof v === 'string') out[k] = cut(v, k === 'stack' || k === 'componentStack' ? 5000 : 400);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

let flushing: Promise<void> | null = null;
/** Write what's waiting. `all`: also the repeats still being counted and this hour's traffic (stopping). */
export async function flushOps(all = false) {
  if (flushing) await flushing;
  flushing = write(all).finally(() => (flushing = null));
  return flushing;
}
async function write(all: boolean) {
  const now = Date.now();
  for (const [k, r] of repeats)
    if (all || now >= r.until) {
      if (r.extra) push(r.extra);
      repeats.delete(k);
    }
  // The pool directly, not q(): this work isn't part of any request, so it isn't counted as one's.
  if (waiting.length) {
    const batch = waiting;
    waiting = [];
    try {
      await getPool().query(
        `insert into ops.logs (at, kind, level, source, method, route, status, code, message, ms, request_id, payment_id, booking_id, amount, user_id, device, version, times, details)
         select x.at, x.kind, x.level, x.source, x.method, x.route, x.status, x.code, x.message, x.ms, x."requestId", x."paymentId", x."bookingId", x.amount, x."userId", x.device, x.version, x.times, x.details
           from jsonb_to_recordset($1::jsonb) as x(at timestamptz, kind text, level text, source text, method text, route text, status int, code text, message text, ms int,
                "requestId" text, "paymentId" uuid, "bookingId" uuid, amount bigint, "userId" uuid, device text, version text, times int, details jsonb)`,
        [JSON.stringify(batch)],
      );
    } catch (e) {
      // Bad data (class 22/23) would fail again: drop it. Otherwise the database is away: try later.
      if (!/^2[23]/.test((e as { code?: string }).code ?? '')) waiting = [...batch, ...waiting].slice(-MAX_WAITING);
    }
  }
  if (traffic.size && (all || now - trafficAt >= 60_000)) {
    const rows = [...traffic].map(([k, t]) => ({ hour: k.split('|')[0], source: k.split('|')[1], ...t }));
    const sent = traffic;
    traffic = new Map();
    trafficAt = now;
    try {
      await getPool().query(
        `insert into ops.traffic as t (hour, source, requests, failed, server_errors, total_ms)
         select x.hour, x.source, x.requests, x.failed, x."serverErrors", x.ms
           from jsonb_to_recordset($1::jsonb) as x(hour timestamptz, source text, requests int, failed int, "serverErrors" int, ms bigint)
         on conflict (hour, source) do update set requests = t.requests + excluded.requests, failed = t.failed + excluded.failed,
           server_errors = t.server_errors + excluded.server_errors, total_ms = t.total_ms + excluded.total_ms`,
        [JSON.stringify(rows)],
      );
    } catch {
      for (const [k, v] of sent) addTraffic(k, v);
    }
  }
}
function addTraffic(key: string, v: Traffic) {
  const t = traffic.get(key);
  if (!t) traffic.set(key, { ...v });
  else {
    t.requests += v.requests;
    t.failed += v.failed;
    t.serverErrors += v.serverErrors;
    t.ms += v.ms;
  }
}

export function startOps() {
  setInterval(() => void flushOps().catch(() => {}), 2000).unref();
}
export async function purgeOps() {
  await getPool().query('select ops.purge()').catch(() => {});
}

// ── Requests ────────────────────────────────────────────────────────────────

const errors = new WeakMap<object, unknown>();
/** Called by the error handler, so the log line can say what went wrong. */
export const noteError = (req: FastifyRequest, err: unknown) => void errors.set(req, err);

const deviceOf = (req: FastifyRequest) => {
  const h = req.headers['x-device'];
  if (typeof h !== 'string') return undefined;
  try {
    return decodeURIComponent(h);
  } catch {
    return h;
  }
};
/** Which app a request came from: the apps name themselves in X-Device, browsers send Origin. */
export function sourceOf(req: FastifyRequest): OpsSource {
  const route = req.routeOptions?.url ?? req.url;
  if (route.startsWith('/v1/admin')) return 'admin';
  if (route.startsWith('/internal')) return 'server';
  if (route.startsWith('/v1/payments/bkash')) return 'bkash';
  const device = deviceOf(req) ?? '';
  if (device.startsWith('TurfSides Owner')) return 'partner_web';
  if (device.startsWith('TurfSides Partner')) return 'partner_app';
  if (route.startsWith('/v1/owner')) return req.headers.origin ? 'partner_web' : 'partner_app';
  if (device.startsWith('Web browser') || /TurfSidesWeb/.test(req.headers['user-agent'] ?? '') || req.headers.origin) return 'website';
  return device ? 'player_app' : 'other';
}

/** Every answered request: counted; the failed ones logged. */
export function noteRequest(req: FastifyRequest, reply: FastifyReply) {
  try {
    if (req.method === 'OPTIONS' || req.method === 'HEAD') return;
    const known = req.routeOptions?.url;
    const path = req.url.split('?')[0]!;
    // Health checks, pictures, and the internet's scanners trying random addresses.
    if (known === '/health' || known === '/' || known?.startsWith('/static') || (!known && !path.startsWith('/v1/'))) return;
    const status = reply.statusCode;
    const source = sourceOf(req);
    const failed = status >= 400 && !routine(status, known);
    const ms = Math.round(reply.elapsedTime);
    if (source !== 'server')
      addTraffic(`${new Date(Math.floor(Date.now() / 3600_000) * 3600_000).toISOString()}|${source}`, { requests: 1, failed: failed ? 1 : 0, serverErrors: status >= 500 ? 1 : 0, ms });
    if (!failed) return;

    const err = errors.get(req);
    const mine = err instanceof ApiError;
    const e = err as (Error & { code?: string }) | undefined;
    const id = (req.params as { id?: string } | undefined)?.id;
    const user = (req as { user?: { userId?: string } }).user?.userId;
    recordOps({
      kind: 'api',
      level: status >= 500 ? 'error' : 'warn',
      source,
      method: req.method,
      route: known ?? path,
      status,
      code: mine ? err.code : status >= 500 ? (e?.code ?? 'internal') : status === 404 ? 'not_found' : status === 429 ? 'rate_limited' : 'invalid',
      message: e?.message ?? `Answered ${status}`,
      ms,
      requestId: req.id,
      userId: user && UUID.test(user) ? user : undefined,
      device: deviceOf(req) ?? req.headers['user-agent'],
      details: {
        field: mine ? err.field : undefined,
        id: id && (UUID.test(id) || /^v_[\w-]{1,40}$/.test(id)) ? id : undefined,
        stack: status >= 500 && !mine ? e?.stack : undefined,
      },
    });
  } catch {
    /* logging must never break anything */
  }
}
/**
 * A 401 is how the apps learn that their 15-minute access token ran out (they refresh and carry on),
 * so it's not a failure, except where someone is signing in.
 */
const routine = (status: number, route?: string) => status === 401 && !(route?.includes('/auth/') && !route.endsWith('/refresh') && !route.endsWith('/logout'));

// ── Crashes ─────────────────────────────────────────────────────────────────

const text = (n: number) => z.string().transform((s) => s.slice(0, n));
export const crashInput = z.object({
  source: z.enum(['player_app', 'website', 'partner_app', 'partner_web']),
  message: text(500),
  stack: text(5000).optional(),
  componentStack: text(3000).optional(),
  /** The screen or page it happened on (without its query). */
  screen: text(200).optional(),
  version: text(40).optional(),
  /** Phone and system, or the browser. */
  device: text(120).optional(),
  /** The app closed or the page couldn't be shown. */
  fatal: z.boolean().default(false),
  /** When it happened, if it's sent later (the next time the app opens). */
  at: z.string().max(40).optional(),
});
export function reportCrash(req: FastifyRequest, c: z.infer<typeof crashInput>) {
  recordOps({
    kind: 'crash',
    level: c.fatal ? 'error' : 'warn',
    source: c.source,
    code: c.fatal ? 'crash' : 'error',
    message: c.message,
    route: c.screen?.split(/[?#]/)[0],
    version: c.version,
    device: c.device ?? deviceOf(req) ?? req.headers['user-agent'],
    details: { stack: c.stack, componentStack: c.componentStack, happenedAt: c.at },
  });
}

// ── Reading them (admin) ────────────────────────────────────────────────────

const KEPT = "at > now() - interval '48 hours'";
export const logsQuery = z.object({
  kind: z.enum(['all', 'api', 'payment', 'crash']).default('all'),
  /** problems = warnings and errors. */
  level: z.enum(['all', 'problems', 'error', 'info']).default('all'),
  source: z.enum(SOURCES).optional(),
  hours: z.coerce.number().int().min(1).max(48).default(48),
  q: z.string().trim().max(100).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
type LogRow = {
  id: number; at: Date; kind: OpsKind; level: OpsLevel; source: OpsSource; method: string | null; route: string | null; status: number | null; code: string | null; message: string;
  ms: number | null; request_id: string | null; payment_id: string | null; booking_id: string | null; amount: number | null; user_id: string | null; device: string | null;
  version: string | null; times: number; details: Record<string, unknown> | null;
};
export async function listLogs(f: z.infer<typeof logsQuery>) {
  const like = f.q ? `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  const rows = await q<LogRow>(
    `select * from ops.logs
      where ${KEPT} and at > now() - make_interval(hours => $1)
        and ($2 = 'all' or kind = $2)
        and ($3 = 'all' or ($3 = 'problems' and level <> 'info') or level = $3)
        and ($4::text is null or source = $4)
        and ($5::text is null or message ilike $5 or route ilike $5 or code ilike $5 or device ilike $5 or request_id ilike $5
             or payment_id::text ilike $5 or booking_id::text ilike $5 or user_id::text ilike $5 or details->>'trxId' ilike $5)
        and ($6::bigint is null or id < $6)
      order by id desc limit $7`,
    [f.hours, f.kind, f.level, f.source ?? null, like, f.before ?? null, f.limit + 1],
  );
  const items = rows.slice(0, f.limit).map((r) => ({
    id: r.id, at: r.at, kind: r.kind, level: r.level, source: r.source, method: r.method, route: r.route, status: r.status, code: r.code, message: r.message, ms: r.ms,
    requestId: r.request_id, paymentId: r.payment_id, bookingId: r.booking_id, amount: r.amount, userId: r.user_id, device: r.device, version: r.version, times: r.times, details: r.details,
  }));
  return { items, next: rows.length > f.limit ? items.at(-1)!.id : null, keptHours: 48 };
}

export const logsSummaryQuery = z.object({ hours: z.coerce.number().int().min(1).max(48).default(24) });
export async function logsSummary({ hours }: z.infer<typeof logsSummaryQuery>) {
  const n = (v: unknown) => Number(v ?? 0);
  const since = `at > now() - make_interval(hours => $1)`;
  const c = await one<Record<string, string>>(
    `select coalesce(sum(times) filter (where kind = 'crash'), 0) crashes,
            coalesce(sum(times) filter (where kind = 'crash' and level = 'error'), 0) fatal,
            count(*) filter (where kind = 'payment' and code = 'paid') paid,
            coalesce(sum(amount) filter (where kind = 'payment' and code = 'paid'), 0) paid_amount,
            count(*) filter (where kind = 'payment' and level <> 'info' and source <> 'bkash') unpaid,
            coalesce(sum(times) filter (where kind = 'payment' and source = 'bkash'), 0) bkash
       from ops.logs where ${since}`,
    [hours],
  );
  const apps = await q<{ source: OpsSource; requests: string; failed: string; server_errors: string; ms: string }>(
    `select source, sum(requests) requests, sum(failed) failed, sum(server_errors) server_errors, sum(total_ms) ms
       from ops.traffic where hour > now() - make_interval(hours => $1) group by source order by sum(requests) desc`,
    [hours],
  );
  const series = await q<{ hour: Date; api: string; payment: string; crash: string }>(
    `select h.hour, coalesce(sum(l.times) filter (where l.kind = 'api'), 0) api, coalesce(sum(l.times) filter (where l.kind = 'payment'), 0) payment,
            coalesce(sum(l.times) filter (where l.kind = 'crash'), 0) crash
       from generate_series(date_trunc('hour', now()) - make_interval(hours => $1 - 1), date_trunc('hour', now()), interval '1 hour') h(hour)
       left join ops.logs l on l.at >= h.hour and l.at < h.hour + interval '1 hour' and l.level <> 'info'
      group by h.hour order by h.hour`,
    [hours],
  );
  const top = await q<{ kind: OpsKind; source: OpsSource; method: string | null; route: string | null; status: number | null; code: string | null; message: string; times: string; last: Date }>(
    `select kind, source, method, route, status, code, (array_agg(message order by id desc))[1] message, sum(times) times, max(at) last
       from ops.logs where ${since} and level <> 'info' group by kind, source, method, route, status, code order by sum(times) desc, max(at) desc limit 8`,
    [hours],
  );
  const sum = (k: 'requests' | 'failed' | 'server_errors' | 'ms') => apps.reduce((t, a) => t + n(a[k]), 0);
  return {
    hours,
    requests: { total: sum('requests'), failed: sum('failed'), serverErrors: sum('server_errors'), avgMs: sum('requests') ? Math.round(sum('ms') / sum('requests')) : null },
    payments: { paid: n(c?.paid), paidAmount: n(c?.paid_amount), notPaid: n(c?.unpaid), bkashErrors: n(c?.bkash) },
    crashes: { total: n(c?.crashes), fatal: n(c?.fatal) },
    apps: apps.map((a) => ({ source: a.source, requests: n(a.requests), failed: n(a.failed), serverErrors: n(a.server_errors), avgMs: n(a.requests) ? Math.round(n(a.ms) / n(a.requests)) : null })),
    series: series.map((s) => ({ hour: s.hour, api: n(s.api), payment: n(s.payment), crash: n(s.crash) })),
    top: top.map((t) => ({ ...t, times: n(t.times) })),
  };
}
