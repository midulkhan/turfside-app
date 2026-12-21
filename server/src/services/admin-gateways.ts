/**
 * Payment gateway settings for the admin team: SSLCommerz, bKash, Nagad, Rocket, Bangla QR.
 *
 * Secrets (passwords, keys) are encrypted here with AES-256-GCM before they reach the database,
 * with a key derived from JWT_SECRET (HKDF, its own label), and are never returned: the admin
 * site only learns "set, ends in 4f2a". Leaving a secret empty on save keeps the stored one;
 * `clear` removes it. Changing JWT_SECRET makes stored secrets unreadable: type them again.
 *
 * These settings don't drive checkout yet; `inUse` says which gateway the app pays through now
 * (bKash, from the API's environment).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import { z } from 'zod';

import { config } from '../config';
import { one, q } from '../db';
import { ApiError } from '../errors';

import { audit, type AdminAuth } from './admin-auth';

type Field = { key: string; label: string; secret?: boolean; multiline?: boolean; hint?: string; optional?: boolean };
type Gateway = { id: GatewayId; name: string; about: string; fields: Field[] };
export type GatewayId = 'sslcommerz' | 'bkash' | 'nagad' | 'rocket' | 'bangla_qr';

/** What each gateway asks for, from its merchant onboarding. */
export const GATEWAYS: Gateway[] = [
  {
    id: 'sslcommerz',
    name: 'SSLCommerz',
    about: 'Cards, mobile banking and net banking in one checkout.',
    fields: [
      { key: 'storeId', label: 'Store ID' },
      { key: 'storePassword', label: 'Store password', secret: true },
    ],
  },
  {
    id: 'bkash',
    name: 'bKash',
    about: 'Tokenized checkout from the bKash merchant panel.',
    fields: [
      { key: 'username', label: 'Username' },
      { key: 'password', label: 'Password', secret: true },
      { key: 'appKey', label: 'App key', secret: true },
      { key: 'appSecret', label: 'App secret', secret: true },
      { key: 'merchantNumber', label: 'Merchant number', optional: true },
    ],
  },
  {
    id: 'nagad',
    name: 'Nagad',
    about: 'Nagad online payment gateway.',
    fields: [
      { key: 'merchantId', label: 'Merchant ID' },
      { key: 'merchantNumber', label: 'Merchant number' },
      { key: 'merchantPrivateKey', label: 'Merchant private key', secret: true, multiline: true, hint: 'The whole key, from -----BEGIN to END-----.' },
      { key: 'nagadPublicKey', label: 'Nagad public key', multiline: true },
    ],
  },
  {
    id: 'rocket',
    name: 'Rocket',
    about: 'Dutch-Bangla Bank Rocket merchant payments.',
    fields: [
      { key: 'merchantId', label: 'Merchant ID' },
      { key: 'merchantNumber', label: 'Merchant number' },
      { key: 'apiUsername', label: 'API username' },
      { key: 'apiPassword', label: 'API password', secret: true },
    ],
  },
  {
    id: 'bangla_qr',
    name: 'Bangla QR',
    about: 'One QR any bank or wallet app can scan. Set up through your bank.',
    fields: [
      { key: 'bank', label: 'Bank' },
      { key: 'merchantId', label: 'Merchant ID' },
      { key: 'terminalId', label: 'Terminal ID', optional: true },
      { key: 'apiKey', label: 'API key', secret: true, optional: true },
    ],
  },
];

// ── Encryption ──

let key: Buffer | null = null;
const secretKey = () => {
  if (key) return key;
  if (!config.JWT_SECRET) throw new ApiError('not_configured', 'This server can’t store secrets: JWT_SECRET is not set.');
  key = Buffer.from(hkdfSync('sha256', config.JWT_SECRET, 'turfsides', 'payment-gateway-secrets/v1', 32));
  return key;
};
const seal = (plain: string) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', secretKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
};
/** For the code that will use these when a gateway is wired into checkout. Null if unreadable. */
export const open = (sealed: string): string | null => {
  try {
    const [v, iv, body, tag] = sealed.split('.');
    if (v !== 'v1' || !iv || !body || !tag) return null;
    const d = createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
};

// ── Read ──

type Row = { id: GatewayId; enabled: boolean; mode: 'sandbox' | 'live'; fields: Record<string, string>; secrets: Record<string, { v: string; end: string }>; updated_at: Date; by_name: string | null };

const out = (g: Gateway, r: Row) => {
  const missing = g.fields.filter((f) => !f.optional && !(f.secret ? r.secrets[f.key] : r.fields[f.key])).map((f) => f.label);
  return {
    id: g.id,
    name: g.name,
    about: g.about,
    enabled: r.enabled,
    mode: r.mode,
    /** The app pays through this one now (bKash, set in the API's environment). */
    inUse: g.id === 'bkash' && config.BKASH_MODE !== 'off' ? config.BKASH_MODE : null,
    fields: g.fields.map((f) => ({
      key: f.key,
      label: f.label,
      secret: !!f.secret,
      multiline: !!f.multiline,
      optional: !!f.optional,
      hint: f.hint ?? null,
      value: f.secret ? null : (r.fields[f.key] ?? ''),
      /** Secrets only: stored, and its last 4 characters. */
      set: f.secret ? !!r.secrets[f.key] : undefined,
      endsWith: f.secret ? (r.secrets[f.key]?.end ?? null) : undefined,
    })),
    ready: missing.length === 0,
    missing,
    updatedAt: r.updated_at,
    updatedBy: r.by_name,
  };
};

const SELECT = `select g.id, g.enabled, g.mode, g.fields, g.secrets, g.updated_at, a.name by_name
                  from payment_gateways g left join admins a on a.id = g.updated_by`;

export async function listGateways() {
  const rows = await q<Row>(SELECT);
  const by = new Map(rows.map((r) => [r.id, r]));
  return {
    items: GATEWAYS.map((g) =>
      out(g, by.get(g.id) ?? { id: g.id, enabled: false, mode: 'sandbox', fields: {}, secrets: {}, updated_at: new Date(0), by_name: null }),
    ),
  };
}

// ── Save ──

export const gatewayInput = z.object({
  enabled: z.boolean().optional(),
  mode: z.enum(['sandbox', 'live']).optional(),
  /** Plain fields and new secret values; an empty secret keeps the stored one. */
  values: z.record(z.string().max(40), z.string().max(8000)).default({}),
  /** Secret keys to remove. */
  clear: z.array(z.string().max(40)).max(10).default([]),
});

export async function saveGateway(by: AdminAuth, id: string, s: z.infer<typeof gatewayInput>) {
  const g = GATEWAYS.find((x) => x.id === id);
  if (!g) throw new ApiError('not_found', 'Payment gateway not found.');
  const known = new Map(g.fields.map((f) => [f.key, f]));
  for (const k of [...Object.keys(s.values), ...s.clear]) if (!known.has(k)) throw new ApiError('invalid', `Unknown field: ${k}.`, k);

  const r = (await one<Row>(`${SELECT} where g.id = $1`, [id]))!;
  const fields = { ...r.fields };
  const secrets = { ...r.secrets };
  const changed: string[] = [];
  for (const [k, raw] of Object.entries(s.values)) {
    const f = known.get(k)!;
    const v = f.multiline ? raw.trim() : raw.trim().replace(/\s+/g, ' ');
    if (f.secret) {
      if (!v) continue;
      secrets[k] = { v: seal(v), end: v.length >= 8 ? v.slice(-4) : '' };
      changed.push(k);
    } else if ((fields[k] ?? '') !== v) {
      if (v) fields[k] = v;
      else delete fields[k];
      changed.push(k);
    }
  }
  for (const k of s.clear) {
    if (secrets[k]) {
      delete secrets[k];
      changed.push(k);
    }
  }
  const enabled = s.enabled ?? r.enabled;
  const mode = s.mode ?? r.mode;
  const next = out(g, { ...r, fields, secrets, enabled, mode });
  if (enabled && !next.ready) throw new ApiError('invalid', `Fill in ${next.missing.join(', ')} before turning ${g.name} on.`);

  await q('update payment_gateways set enabled = $2, mode = $3, fields = $4, secrets = $5, updated_at = now(), updated_by = $6 where id = $1', [
    id,
    enabled,
    mode,
    JSON.stringify(fields),
    JSON.stringify(secrets),
    by.sessionId ? by.adminId : null,
  ]);
  // Names of what changed only: never values.
  await audit(by.sessionId ? by.adminId : null, 'gateway.save', 'gateway', id, { enabled, mode, changed });
  return out(g, (await one<Row>(`${SELECT} where g.id = $1`, [id]))!);
}
