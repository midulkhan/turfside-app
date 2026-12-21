-- Deleting an account waits before anything is erased: 30 days for a player, 90 for a partner.
-- Meanwhile the account is signed out everywhere and gets no news; signing in again restores it.
-- When the time is up the nightly job erases the personal data as before ("Deleted user" /
-- "Deleted partner"; bookings, payments and the ledger keep pointing at the anonymous record).
alter table users add column if not exists delete_after timestamptz;
alter table users add column if not exists delete_reminded_at timestamptz;
alter table users add column if not exists notify_before_delete boolean;
alter table owners add column if not exists delete_after timestamptz;
alter table owners add column if not exists delete_reminded_at timestamptz;
alter table owners add column if not exists notify_before_delete boolean;
create index if not exists users_delete_after_idx on users(delete_after) where delete_after is not null;
create index if not exists owners_delete_after_idx on owners(delete_after) where delete_after is not null;

-- A partner's turfs closed with the account. If they come back, the turfs return as drafts that
-- TurfSides reviews again before they go live (needs_review), whatever the approval setting.
alter table venues add column if not exists closed_with_account boolean not null default false;
alter table venues add column if not exists needs_review boolean not null default false;

create or replace function venues_review_gate() returns trigger language plpgsql as $$
begin
  if new.status = 'published' then
    if new.admin_hold_at is not null then
      new.status := 'pending';
    elsif new.approved_at is null then
      if new.needs_review or coalesce((select value = 'true'::jsonb from platform_settings where key = 'turf_approval'), false) then
        new.status := 'pending';
      else
        new.approved_at := now();
      end if;
    end if;
  end if;
  if new.approved_at is not null then
    new.needs_review := false;
  end if;
  return new;
end $$;
