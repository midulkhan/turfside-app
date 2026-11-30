import { promises as dns } from 'node:dns';
import { domainToASCII } from 'node:url';

/**
 * Email addresses as account keys.
 *
 * `normalizeEmail` turns what a person typed into one exact form, or null if it isn't a real,
 * deliverable-looking address:
 *  - Unicode NFKC (full-width "ｊｏｈｎ" → "john"), invisible characters removed, trimmed, lower-cased
 *  - the domain converted to its ASCII (punycode) form, so "bücher.de" and "xn--bcher-kva.de" match
 *  - strict syntax: an unquoted dot-atom local part (≤ 64), LDH domain labels (≤ 63), a real TLD,
 *    ≤ 254 in total. No quoted locals, comments or IP literals: legal on paper, only ever abuse here.
 *
 * Finding the account is a second step done in Postgres (`ts_canonical_email`, see migration 033):
 * provider rules for dots and "+tags" so one inbox is one account. Keep that rule in the database so
 * the stored column and the lookup can never disagree.
 */
const INVISIBLE = /[\u0000-\u001F\u007F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g;
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const TLD = /^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 512) return null;
  const s = raw.normalize('NFKC').replace(INVISIBLE, '').trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1 || at === s.length - 1) return null;
  const local = s.slice(0, at);
  let domain = s.slice(at + 1).replace(/\.$/, '');
  if (local.length > 64 || !LOCAL.test(local)) return null;
  domain = domainToASCII(domain);
  if (!domain || domain.length > 253) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || !TLD.test(labels[labels.length - 1])) return null;
  const out = `${local}@${domain}`;
  return out.length <= 254 ? out : null;
}

/** "mi****@gmail.com" for showing where a code went without spelling out the address. */
export function maskEmail(e: string) {
  const at = e.lastIndexOf('@');
  const user = e.slice(0, at);
  const keep = user.length <= 2 ? 1 : 2;
  return `${user.slice(0, keep)}${'*'.repeat(Math.max(1, Math.min(6, user.length - keep)))}@${e.slice(at + 1)}`;
}

/**
 * Can this domain receive mail at all? (RFC 5321: MX records, else the A/AAAA fallback; a "null MX"
 * (RFC 7505) says explicitly that it can't.) Used at sign-up so typos like "gmial.con" are caught
 * before an account is tied to an inbox nobody owns. A DNS outage or timeout never blocks anyone:
 * only a definite "this domain doesn't exist / takes no mail" does. Answers are cached for an hour.
 */
const domainCache = new Map<string, { ok: boolean; at: number }>();
const TTL = 3600_000;
const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);
const definitelyMissing = (e: unknown) => ['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes((e as { code?: string }).code ?? '');

export async function domainAcceptsMail(domain: string): Promise<boolean> {
  const hit = domainCache.get(domain);
  if (hit && Date.now() - hit.at < TTL) return hit.ok;
  let ok = true;
  try {
    const mx = await withTimeout(dns.resolveMx(domain), 3000);
    ok = mx.some((r) => r.exchange && r.exchange !== '.');
  } catch (e) {
    if (!definitelyMissing(e)) return true; // DNS trouble: don't block a real person
    try {
      const a = await withTimeout(Promise.any([dns.resolve4(domain), dns.resolve6(domain)]), 3000);
      ok = a.length > 0;
    } catch (e2) {
      const errs = (e2 as AggregateError).errors ?? [e2];
      if (!errs.every(definitelyMissing)) return true;
      ok = false;
    }
  }
  if (domainCache.size > 5000) domainCache.clear();
  domainCache.set(domain, { ok, at: Date.now() });
  return ok;
}
