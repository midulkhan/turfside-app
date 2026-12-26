import { z } from 'zod';

/**
 * All configuration comes from environment variables (set them in cPanel →
 * Setup Node.js App → Environment variables). Nothing secret is in the repo.
 * The app starts even when optional services are missing, and /health reports
 * exactly what is not configured yet.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('production'),
  PORT: z.coerce.number().int().default(3000),
  PUBLIC_URL: z.string().url().default('https://api.turfsides.com'),
  APP_SCHEME: z.string().default('turfsides'),
  /** Public website: turf share links are SITE_URL/<short code> (turfsides.com/FDJV346). */
  SITE_URL: z.string().url().default('https://turfsides.com'),
  /**
   * Extra website origins bKash may send people back to (comma-separated, exact origins), e.g.
   * "https://app.turfsides.com" while the website still answers there. SITE_URL and its www. twin are always allowed.
   */
  WEB_ORIGINS: z.string().default(''),
  /** Store pages of the player app (share-link pages, emails). Unset = shown as "coming soon" / left out. */
  ANDROID_STORE_URL: z.string().url().optional(),
  /** Public on the App Store since 21 Dec 2026. */
  IOS_STORE_URL: z.string().url().default('https://apps.apple.com/app/id6849754987'),
  /** The TurfSides Partner app (emails to turf owners and staff). */
  PARTNER_IOS_STORE_URL: z.string().url().default('https://apps.apple.com/app/id6847484656'),
  CORS_ORIGINS: z.string().default('https://turfsides.com,https://www.turfsides.com'),
  TRUST_PROXY: bool.default(true),

  DATABASE_URL: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  DB_SSL: bool.default(true),
  /** Refuse a database that can't prove its identity (lib/db-tls). Only turn off in an emergency; /health shows dbCertificate. */
  DB_SSL_VERIFY: bool.default(true),

  JWT_SECRET: z.string().min(32).optional(),
  PASS_SECRET: z.string().min(32).optional(),
  OTP_SECRET: z.string().min(32).optional(),
  CRON_SECRET: z.string().min(24).optional(),

  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
  /** Key namespace, so tests or a staging API can share one Redis without touching live keys. */
  CACHE_PREFIX: z.string().regex(/^[a-z0-9_:-]{1,20}$/).default('ts:'),
  /**
   * Redis commands one Node process may spend per day on cache reads (writes that keep the
   * cache correct are never skipped). Upstash's free plan is 500K/month ≈ 16K/day in total.
   */
  REDIS_DAILY_BUDGET: z.coerce.number().int().min(100).max(10_000_000).default(14_000),

  SMS_PROVIDER: z.enum(['console', 'http']).default('console'),
  SMS_HTTP_URL: z.string().url().optional(),
  SMS_HTTP_TOKEN: z.string().optional(),
  SMS_SENDER_ID: z.string().optional(),

  /** Email (verification codes) through Sender (sender.net). The token lives only in the host's env. */
  SENDER_API_TOKEN: z.string().optional(),
  /** Unlocks the full /health report for callers outside the server (header X-Health-Token). Unset: only local calls see it. */
  HEALTH_TOKEN: z.string().min(16).optional(),
  /** SMTP (e.g. the noreply@ mailbox on the hosting server). Used instead of Sender when set. */
  /** Optional: Expo access token, only if "Enhanced push security" is on in the EAS project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Test servers: record pushes instead of sending them. */
  PUSH_DRY_RUN: bool,
  /** Test servers: keep booking emails in memory (GET /v1/test/emails) instead of sending them. */
  EMAIL_DRY_RUN: bool,
  /** Refuse sign-ups whose email domain takes no mail (DNS MX check). Unset: on in production only. */
  EMAIL_DOMAIN_CHECK: z.enum(['true', 'false', '1', '0']).optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SENDER_API_URL: z.string().url().default('https://api.sender.net/v2'),
  EMAIL_FROM: z.string().email().default('noreply@turfsides.com'),
  EMAIL_FROM_NAME: z.string().default('TurfSides'),
  /** Where early partner sign-ups from the website are emailed (POST /v1/partners/interest). */
  PARTNER_SIGNUP_EMAIL: z.string().email().default('mnrkhn15@gmail.com'),
  /** Who hears about reported reviews (each email has links to remove or keep the review). */
  REPORTS_EMAIL: z.string().email().default('support@turfsides.com'),

  BKASH_MODE: z.enum(['off', 'simulate', 'sandbox', 'live']).default('off'),
  BKASH_APP_KEY: z.string().optional(),
  BKASH_APP_SECRET: z.string().optional(),
  BKASH_USERNAME: z.string().optional(),
  BKASH_PASSWORD: z.string().optional(),

  // Public values (safe for the app) used for Supabase Realtime slot updates.
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),

  // Cloudflare R2 (S3-compatible) for user photos. Secrets live only in the server environment.
  R2_ENDPOINT: z.string().url().optional(), // https://<account-id>.r2.cloudflarestorage.com
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_PUBLIC_URL: z.string().url().optional(), // public base for reads: https://pub-xxxx.r2.dev or https://cdn.turfsides.com

  // Sign-in / sign-up / code requests per IP per minute. Keep the default in production; tests raise it.
  /** General per-IP ceiling (requests per minute). CI raises it: the whole suite runs from one IP. */
  RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).max(100_000).default(120),
  /** Every request from one address, whatever token or install id it sends. Unset = 10x RATE_LIMIT_PER_MIN. */
  IP_CEILING_PER_MIN: z.coerce.number().int().min(10).max(1_000_000).optional(),
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(10),
  /** Verification codes one IP can request per hour (SMS-abuse guard). Raised only in CI. */
  OTP_IP_LIMIT: z.coerce.number().int().min(1).max(10_000).default(20),
  /** Codes per account per hour, and seconds between codes (raised only for the test server). */
  OTP_PHONE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(6),
  OTP_RESEND_SECONDS: z.coerce.number().int().min(0).max(600).default(30),

  /**
   * Store reviewers' sign-in code (6 digits, random). Set here, it replaces the one in review_logins, so
   * the real code never lives in the repository. Anything that isn't 6 digits is ignored (with a warning).
   */
  REVIEW_CODE: z.string().trim().optional(),

  SERVICE_FEE_POISHA: z.coerce.number().int().min(0).default(0),
  /**
   * The TurfSides business dashboard's key for /v1/admin/* (payouts, commission), sent as the
   * X-Admin-Key header. Unset = the admin API is off. Long and random (at least 32 characters).
   */
  ADMIN_API_KEY: z.string().min(32).optional(),
  /**
   * Emails (comma-separated) that become TurfSides admin owners the first time they ask for a
   * sign-in code, if no admin with that email exists yet. How the first admins get in; after that,
   * owners add people from the admin Team page.
   */
  ADMIN_OWNER_EMAILS: z.string().default(''),
  HOLD_MINUTES: z.coerce.number().int().min(2).max(30).default(5),
  BOOKING_HORIZON_DAYS: z.coerce.number().int().min(1).max(180).default(60),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Print which variable is wrong (never its value) and stop.
  console.error('Invalid environment configuration:', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  process.exit(1);
}

export const config = parsed.data;
export const isProd = config.NODE_ENV === 'production';
export const emailDomainCheck = config.EMAIL_DOMAIN_CHECK ? ['true', '1'].includes(config.EMAIL_DOMAIN_CHECK) : isProd;

if (isProd && config.BKASH_MODE === 'simulate') {
  console.error('BKASH_MODE=simulate is not allowed when NODE_ENV=production.');
  process.exit(1);
}

/** What is missing, for /health and startup logs. */
export function missingConfig() {
  const missing: string[] = [];
  if (!config.DATABASE_URL) missing.push('DATABASE_URL');
  if (!config.JWT_SECRET) missing.push('JWT_SECRET');
  if (!config.PASS_SECRET) missing.push('PASS_SECRET');
  if (!config.OTP_SECRET) missing.push('OTP_SECRET');
  if (!config.CRON_SECRET) missing.push('CRON_SECRET');
  if (!config.UPSTASH_REDIS_REST_URL) missing.push('UPSTASH_REDIS_REST_URL (optional: using in-memory cache)');
  if (config.SMS_PROVIDER === 'http' && !config.SMS_HTTP_URL) missing.push('SMS_HTTP_URL');
  if (!config.SENDER_API_TOKEN && !(config.SMTP_HOST && config.SMTP_PASS)) missing.push('SMTP_HOST/SMTP_PASS or SENDER_API_TOKEN (verification emails disabled)');
  if ((config.BKASH_MODE === 'sandbox' || config.BKASH_MODE === 'live') && !(config.BKASH_APP_KEY && config.BKASH_APP_SECRET && config.BKASH_USERNAME && config.BKASH_PASSWORD))
    missing.push('BKASH_* credentials');
  const r2 = (['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_URL'] as const).filter((k) => !config[k]);
  if (r2.length) missing.push(`${r2.join(', ')} (photo uploads disabled)`);
  return missing;
}
