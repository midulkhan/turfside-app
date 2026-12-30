import { config, isProd, missingConfig } from './config';
import { buildApp } from './app';
import { checkDbCertificate, closeDb } from './db';
import { ensureCronJobs } from './jobs';
import { startPushLoop } from './lib/push';
import { migrate, schema } from './migrations';
import { reconcile } from './services/payments';
import { relocateFromLinks } from './services/owner';
import { ensureReviewDemo } from './services/review-demo';
import { invalidateVenue } from './services/venues';
import { sendWalkinReminders } from './services/walkin-reminders';
import { runAccountJobs } from './services/account-grace';
import * as media from './services/media';
import { flushOps, purgeOps, recordOps, startOps } from './services/ops-log';

/**
 * A crash of the server itself: note it in the system logs, then stop as Node would anyway (Passenger
 * starts a fresh process). Never waits more than 2 seconds for the note to be written.
 */
const crash = (what: string) => (e: unknown) => {
  console.error(what, e);
  const err = e instanceof Error ? e : new Error(String(e));
  recordOps({ kind: 'crash', level: 'error', source: 'server', code: what, message: err.message || err.name, details: { stack: err.stack } });
  const quit = () => process.exit(1);
  setTimeout(quit, 2000);
  void flushOps(true).then(quit, quit);
};
process.on('uncaughtException', crash('uncaughtException'));
process.on('unhandledRejection', crash('unhandledRejection'));

async function main() {
  const app = await buildApp();

  const missing = missingConfig();
  if (missing.length) app.log.warn({ missing }, 'Some configuration is missing — see /health');

  // Fallback while the process is awake. The reliable schedule is Supabase pg_cron
  // calling POST /internal/reconcile (works even if shared hosting put Node to sleep).
  if (config.DATABASE_URL) {
    setInterval(() => reconcile().catch((e) => app.log.warn(e, 'reconcile failed')), 60_000).unref();
    // Walk-in reminders, about a day before each game (also run by /internal/reconcile).
    setInterval(() => sendWalkinReminders().catch((e) => app.log.warn(e, 'walk-in reminders failed')), 5 * 60_000).unref();
    // Deleted accounts: the reminder 3 days before, then erasing (also run by /internal/reconcile).
    setInterval(() => runAccountJobs().catch((e) => app.log.warn(e, 'account jobs failed')), 60 * 60_000).unref();
    // New photo uploads are optimized in the background; replaced photos' old files deleted a day on.
    // (Live only: tests run the job themselves, and a test storage server is too slow for it in the background.)
    if (isProd) setInterval(() => void media.optimizeNew(5).then(() => media.deleteMoved()).catch((e) => app.log.warn(e, 'media jobs failed')), 2 * 60_000).unref();
  }

  // System logs (services/ops-log): written in the background, deleted after 48 hours. The reliable
  // clean-up is pg_cron; this one covers databases without it.
  if (config.DATABASE_URL) {
    startOps();
    setInterval(() => void purgeOps(), 30 * 60_000).unref();
  }

  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  if (config.DATABASE_URL) startPushLoop(); // news made outside a request (expiries, jobs)

  void checkDbCertificate();

  // Migrate after listening, and keep retrying: if the database is unreachable at
  // start-up (e.g. a firewall), the tables still get created as soon as it's reachable.
  if (config.DATABASE_URL && process.env.AUTO_MIGRATE !== 'false') {
    const run = async (attempt = 1): Promise<void> => {
      try {
        await migrate((m) => app.log.info(m));
        await invalidateVenue(); // drop anything cached while the tables were still empty
        await ensureCronJobs((m) => app.log.info(m)).catch((e) => app.log.warn(e, 'could not schedule jobs'));
        // Turfs saved with a Google Maps link we couldn't read: try them again now (in the background).
        void relocateFromLinks(200).catch((e) => app.log.warn(e, 'relocate from links'));
        // The store-review demo account (playreview@turfsides.com): its draft turf and walk-ins.
        void ensureReviewDemo((m) => app.log.info(m)).catch((e) => app.log.warn(e, 'review demo'));
      } catch (e) {
        const wait = Math.min(15_000 * attempt, 120_000);
        app.log.error(e, `Migration failed — retrying in ${wait / 1000}s`);
        setTimeout(() => void run(attempt + 1), wait).unref();
      }
    };
    void run();
  } else {
    schema.state = 'skipped'; // migrations are run separately (npm run migrate)
  }

  const stop = async () => {
    await app.close().catch(() => {});
    await flushOps(true).catch(() => {});
    await closeDb().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((e) => {
  console.error('Failed to start', e);
  process.exit(1);
});
