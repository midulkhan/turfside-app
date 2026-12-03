-- Owners can sign in and sign up with an emailed one-time code too (same flow as players, 033).
-- The owner web dashboard still signs in with a password, so existing owner passwords are kept;
-- accounts made with a code simply have none.
--
-- `owners.email_canonical`: the key an owner account is found by, kept in step by a trigger
-- (ts_canonical_email() comes from 033).

alter table owners alter column password_hash drop not null;
alter table owners add column if not exists email_canonical text;

drop trigger if exists owners_email_canonical on owners;
create trigger owners_email_canonical before insert or update of email on owners
  for each row execute function users_email_canonical();

update owners set email_canonical = ts_canonical_email(email) where email is not null;

do $$
begin
  if not exists (
    select 1 from owners where email_canonical is not null and deleted_at is null
     group by email_canonical having count(*) > 1
  ) then
    create unique index if not exists owners_email_canonical_key on owners(email_canonical) where deleted_at is null and email_canonical is not null;
  else
    raise notice 'owners: duplicate canonical emails exist; using a non-unique index';
    create index if not exists owners_email_canonical_idx on owners(email_canonical) where deleted_at is null;
  end if;
end $$;

-- auth_codes (033) points user_id at players. Owner codes point at the owner account instead.
alter table auth_codes add column if not exists owner_id uuid references owners(id) on delete cascade;
alter table auth_codes drop constraint if exists auth_codes_account_realm;
alter table auth_codes add constraint auth_codes_account_realm
  check ((realm = 'player' and owner_id is null) or (realm = 'owner' and user_id is null));
create index if not exists auth_codes_owner_idx on auth_codes(owner_id) where owner_id is not null;
