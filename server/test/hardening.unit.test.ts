import { X509Certificate } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { verifiedTls, withoutSslParams } from '../src/lib/db-tls';
import { ipCeiling } from '../src/lib/ip-ceiling';

describe('database connection security', () => {
  it('trusts Supabase’s own root certificate, and checks the server', () => {
    const tls = verifiedTls();
    expect(tls.rejectUnauthorized).toBe(true);
    const ca = new X509Certificate(tls.ca.at(-1)!);
    expect(ca.subject).toContain('Supabase Root 2021 CA');
    expect(ca.fingerprint256).toMatch(/^80:70:25:AD:50:D4:ED:21:/);
    expect(ca.verify(ca.publicKey)).toBe(true);
  });

  it('the address can’t switch the check off', () => {
    expect(withoutSslParams('postgresql://u:p@h:5432/d?sslmode=no-verify')).toBe('postgresql://u:p@h:5432/d');
    expect(withoutSslParams('postgresql://u:p@h/d?sslmode=disable&application_name=x')).toBe('postgresql://u:p@h/d?application_name=x');
    expect(withoutSslParams('postgresql://u:p@h/d')).toBe('postgresql://u:p@h/d');
  });
});

describe('address ceiling', () => {
  it('stops one address at the limit, leaves others alone, and opens again next minute', async () => {
    const ok = ipCeiling(3, 60);
    expect([ok('a'), ok('a'), ok('a'), ok('a')]).toEqual([true, true, true, false]);
    expect(ok('b')).toBe(true);
    await new Promise((r) => setTimeout(r, 90));
    expect(ok('a')).toBe(true);
  });
});
