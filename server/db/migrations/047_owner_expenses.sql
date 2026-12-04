-- Partner app: what the turf spends (electricity, staff, repairs…), for the daily summary.
-- Additive only. Amounts in poisha. venue_id null = for all the owner's turfs.
create table if not exists owner_expenses (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references owners(id) on delete cascade,
  venue_id    text references venues(id) on delete set null,
  day         date not null,
  category    text not null check (category in ('electricity','staff','maintenance','rent','equipment','refreshments','other')),
  amount      bigint not null check (amount > 0 and amount <= 1000000000),
  note        text check (note is null or char_length(note) <= 200),
  created_by  uuid references owners(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists owner_expenses_owner_day on owner_expenses (owner_id, day);
