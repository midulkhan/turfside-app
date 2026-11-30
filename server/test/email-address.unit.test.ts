import { describe, expect, it } from 'vitest';

import { maskEmail, normalizeEmail } from '../src/lib/email-address';

describe('normalizeEmail', () => {
  it('trims, lower-cases, folds full-width letters and drops invisible characters', () => {
    expect(normalizeEmail('  John.Doe@Gmail.COM ')).toBe('john.doe@gmail.com');
    expect(normalizeEmail('ｊｏｈｎ@gmail.com')).toBe('john@gmail.com');
    expect(normalizeEmail('jo​hn@gmail.com')).toBe('john@gmail.com');
    expect(normalizeEmail('john@gmail.com.')).toBe('john@gmail.com');
  });
  it('turns international domains into their ASCII form', () => {
    expect(normalizeEmail('anna@bücher.de')).toBe('anna@xn--bcher-kva.de');
  });
  it('accepts ordinary addresses, including +tags', () => {
    for (const e of ['a@b.co', 'first.last+turf@outlook.com', "o'neil@example.ie", 'x_y-z@sub.domain.com.bd'])
      expect(normalizeEmail(e)).toBe(e);
  });
  it('refuses anything that is not a plain, deliverable-looking address', () => {
    for (const e of [
      '',
      'plain',
      '@gmail.com',
      'john@',
      'a@b@c.com',
      'john..doe@gmail.com',
      '.john@gmail.com',
      'john.@gmail.com',
      '"quoted"@gmail.com',
      'john@[127.0.0.1]',
      'john@localhost',
      'john@-bad.com',
      'john@bad-.com',
      'john@gmail.c',
      'john@gmail.123',
      'john doe@gmail.com',
      'john@gma il.com',
      `${'a'.repeat(65)}@gmail.com`,
      `a@${'b'.repeat(64)}.com`,
      'john\n@gmail.com,evil@x.com',
    ])
      expect(normalizeEmail(e), e).toBeNull();
    expect(normalizeEmail(123)).toBeNull();
    expect(normalizeEmail('a'.repeat(600))).toBeNull();
  });
});

describe('maskEmail', () => {
  it('hides most of the name', () => {
    expect(maskEmail('minar@gmail.com')).toBe('mi***@gmail.com');
    expect(maskEmail('ab@x.com')).toBe('a*@x.com');
  });
});
