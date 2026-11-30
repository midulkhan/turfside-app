-- Players sign in and sign up with an emailed one-time code; no passwords (owner accounts unchanged).
--
-- 1. `users.email_canonical`: the key an account is found by. Mail providers deliver several
--    spellings of one address to the same inbox (Gmail ignores dots and "+tags"; Outlook, iCloud,
--    Proton and Fastmail ignore "+tags"; everyone ignores case). Matching on the canonical form
--    means "J.Ohn+turf@Gmail.com" finds john@gmail.com's account (the code still goes to the
--    address the person registered), and the same inbox can't open a second account.
--    Kept in step by a trigger, so no code path can forget it.
-- 2. `auth_codes`: one row per code flow (sign-in, sign-up, re-confirm), bound to a random ticket
--    held by the device that asked. Only an HMAC of the code and a SHA-256 of the ticket are stored.
-- 3. `users.password_hash` becomes optional (new accounts have none). Old hashes are wiped: nothing
--    reads them any more, and a stored hash is only something to leak.

create or replace function ts_canonical_email(e text) returns text
language sql immutable parallel safe as $$
  with p as (
    select lower(btrim(e)) addr
  ), s as (
    select split_part(addr, '@', 1) loc,
           -- everything after the LAST @ (local parts can't contain @ in what we accept anyway)
           regexp_replace(addr, '^.*@', '') dom
      from p where addr like '%_@_%'
  ), d as (
    select loc, case when dom = 'googlemail.com' then 'gmail.com' else dom end dom from s
  )
  select case
    when dom = 'gmail.com'
      then replace(split_part(loc, '+', 1), '.', '') || '@' || dom
    when dom in ('outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com',
                 'proton.me', 'protonmail.com', 'pm.me', 'fastmail.com', 'fastmail.fm')
      then split_part(loc, '+', 1) || '@' || dom
    else loc || '@' || dom
  end from d
$$;

alter table users add column if not exists email_canonical text;

create or replace function users_email_canonical() returns trigger language plpgsql as $$
begin
  new.email_canonical := case when new.email is null then null else ts_canonical_email(new.email) end;
  return new;
end $$;
drop trigger if exists users_email_canonical on users;
create trigger users_email_canonical before insert or update of email on users
  for each row execute function users_email_canonical();

update users set email_canonical = ts_canonical_email(email) where email is not null;

-- Unique among live accounts. If old data already has two accounts on one inbox, keep a plain
-- index (sign-in then opens the oldest) rather than fail the deploy; new duplicates are refused
-- in code either way.
do $$
begin
  if not exists (
    select 1 from users where email_canonical is not null and deleted_at is null
     group by email_canonical having count(*) > 1
  ) then
    create unique index if not exists users_email_canonical_key on users(email_canonical) where deleted_at is null and email_canonical is not null;
  else
    raise notice 'users: duplicate canonical emails exist; using a non-unique index';
    create index if not exists users_email_canonical_idx on users(email_canonical) where deleted_at is null;
  end if;
end $$;

alter table users alter column password_hash drop not null;
update users set password_hash = null where password_hash is not null;

create table if not exists auth_codes (
  id uuid primary key default gen_random_uuid(),
  realm text not null default 'player' check (realm in ('player', 'owner')),
  purpose text not null check (purpose in ('signin', 'signup', 'reauth')),
  email_canonical text not null,          -- who it's for (limits are counted per inbox)
  user_id uuid references users(id) on delete cascade,  -- signin/reauth: the account
  ticket_hash text not null unique,       -- sha256 of the random ticket the device holds
  code_hash text not null,                -- HMAC(OTP_SECRET, ticket + code), never the code
  payload jsonb,                          -- signup: name, email, phone (no secrets)
  attempts int not null default 0,        -- wrong guesses against the current code
  sends int not null default 1,           -- codes sent on this ticket (first + resends)
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists auth_codes_email_idx on auth_codes(email_canonical, created_at desc);
create index if not exists auth_codes_user_idx on auth_codes(user_id) where user_id is not null;

-- Two-step sign-in is gone for players: every sign-in is already an emailed code.
update users set two_factor = false where two_factor;
