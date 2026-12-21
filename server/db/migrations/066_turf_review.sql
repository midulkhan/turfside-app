-- Admin control of turfs: approval before a new turf goes live, and an admin hold (take a live turf
-- off the app). Both use status 'pending', which every player query already treats as not live.
--
--  - `venues.approved_at`: set once TurfSides has approved the turf. Every turf that exists now counts
--    as approved, so nothing that is live today changes.
--  - `venues.admin_hold_at/_reason`: an admin took the turf off. The owner can't publish it again
--    until an admin releases it.
--  - `platform_settings.turf_approval`: when on, a turf that was never approved waits as 'pending'
--    when its owner publishes it. Off (the default): publishing approves it at once, as before.
--
-- A trigger applies the rules, so no code path (owner app, owner web, scripts) can skip them.

alter table venues add column if not exists approved_at timestamptz;
alter table venues add column if not exists admin_hold_at timestamptz;
alter table venues add column if not exists admin_hold_reason text check (admin_hold_reason is null or length(admin_hold_reason) <= 300);
update venues set approved_at = coalesce(first_published_at, created_at) where approved_at is null;

create table if not exists platform_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table platform_settings enable row level security;
insert into platform_settings (key, value) values ('turf_approval', 'false'::jsonb) on conflict (key) do nothing;

create or replace function venues_review_gate() returns trigger language plpgsql as $$
begin
  if new.status = 'published' then
    if new.admin_hold_at is not null then
      new.status := 'pending';
    elsif new.approved_at is null then
      if coalesce((select value = 'true'::jsonb from platform_settings where key = 'turf_approval'), false) then
        new.status := 'pending';
      else
        new.approved_at := now();
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists venues_review_gate on venues;
create trigger venues_review_gate before insert or update of status, approved_at, admin_hold_at on venues
  for each row execute function venues_review_gate();

create index if not exists venues_waiting_idx on venues(created_at) where status = 'pending';
