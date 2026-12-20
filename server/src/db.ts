import { AsyncLocalStorage } from 'node:async_hooks';

import { Client, Pool, types, type PoolClient, type QueryResultRow } from 'pg';

import { config } from './config';
import { ApiError } from './errors';
import { verifiedTls, withoutSslParams } from './lib/db-tls';

// Return BIGINT (money in poisha) as JS numbers. Safe: amounts stay far below 2^53.
types.setTypeParser(20, (v) => Number(v));
// Return DATE as a plain 'YYYY-MM-DD' string (no timezone shifting).
types.setTypeParser(1082, (v) => v);

let pool: Pool | null = null;
/** Statements/transactions sent since start (shown on /health; lets tests prove what is cached). */
export const dbStats = { queries: 0 };
/** Per-request count (sent as x-db-queries outside production, so tests can see what was cached). */
export const requestDb = new AsyncLocalStorage<{ n: number }>();
const counted = () => {
  dbStats.queries++;
  const r = requestDb.getStore();
  if (r) r.n++;
};

export function getPool() {
  if (!config.DATABASE_URL) throw new ApiError('not_configured', 'Database is not configured yet.');
  if (!pool) {
    pool = new Pool({
      connectionString: withoutSslParams(config.DATABASE_URL),
      max: config.DB_POOL_MAX, // shared hosting: keep the pool small
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      statement_timeout: 8_000,
      query_timeout: 10_000,
      ssl: config.DB_SSL ? (config.DB_SSL_VERIFY ? verifiedTls() : { rejectUnauthorized: false }) : undefined,
      application_name: 'turfsides-api',
    });
    pool.on('error', (e) => console.error('pg pool error', e.message));
  }
  return pool;
}

/** Whether the database proves its identity (shown on /health). Checked once, on its own connection. */
export let dbCertificate = 'not checked';
export async function checkDbCertificate() {
  if (!config.DATABASE_URL || !config.DB_SSL) return;
  const c = new Client({ connectionString: withoutSslParams(config.DATABASE_URL), ssl: verifiedTls(), connectionTimeoutMillis: 10_000 });
  c.on('error', () => {});
  try {
    await c.connect();
    dbCertificate = config.DB_SSL_VERIFY ? 'verified' : 'ok (not enforced)';
  } catch (e) {
    dbCertificate = `failed: ${(e as { code?: string }).code ?? ''} ${(e as Error).message}`.slice(0, 160);
  } finally {
    await c.end().catch(() => {});
  }
}

/** Parameterised queries only — never string-concatenate user input into SQL. */
export async function q<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  counted();
  const res = await getPool().query<T>(text, params);
  return res.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

/** Run work in a transaction; rolls back on any error. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  counted();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  await pool?.end();
  pool = null;
}
