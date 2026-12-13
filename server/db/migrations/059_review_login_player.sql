-- Store review sign-in for the player app too (057 added the owner one). Same reviewer email and the
-- same fixed code (123456), same hash scheme: sha256('turfsides-review|' || code). The account itself
-- is made on start by services/review-demo.ts; it is a normal player account with no real data.
insert into review_logins (realm, email_canonical, code_hash)
values ('player', ts_canonical_email('playreview@turfsides.com'), encode(sha256(convert_to('turfsides-review|123456', 'UTF8')), 'hex'))
on conflict (realm, email_canonical) do nothing;
