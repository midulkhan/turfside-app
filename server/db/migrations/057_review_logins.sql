-- App-store review sign-in. Google Play and Apple reviewers can't read our inbox, so one listed
-- account per realm accepts a fixed code instead of an emailed one. Only the hash is kept:
-- sha256('turfsides-review|' || code). The account itself is a normal account with demo data.
create table if not exists review_logins (
  realm text not null check (realm in ('player', 'owner')),
  email_canonical text not null,
  code_hash text not null,
  primary key (realm, email_canonical)
);
alter table review_logins enable row level security;

insert into review_logins (realm, email_canonical, code_hash)
values ('owner', ts_canonical_email('playreview@turfsides.com'), encode(sha256(convert_to('turfsides-review|246810', 'UTF8')), 'hex'))
on conflict (realm, email_canonical) do nothing;
