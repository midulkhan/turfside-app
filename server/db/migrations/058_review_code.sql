-- The store-review account's fixed sign-in code is now 123456 (same hash scheme as 057).
update review_logins
   set code_hash = encode(sha256(convert_to('turfsides-review|123456', 'UTF8')), 'hex')
 where realm = 'owner' and email_canonical = ts_canonical_email('playreview@turfsides.com');
