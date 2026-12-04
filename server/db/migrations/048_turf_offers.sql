-- Automatic discounts ("offers"): a percent off every player's price, no code needed, on chosen
-- turfs, weekdays, times and dates. Additive only.
--   turf_offers         the owner's offers. venue_ids / weekdays null = all; start_min/end_min
--                       null = all day (a session counts when it starts inside the window).
--   bookings.offer_*    the offer a booked slot got: which one, the percent, and the poisha it took
--                       off (list_price is already the price after the offer).
create table if not exists turf_offers (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references owners(id) on delete cascade,
  name        text not null check (char_length(name) between 2 and 40),
  percent     int not null check (percent between 1 and 90),
  venue_ids   text[],
  weekdays    int[] check (weekdays is null or weekdays <@ array[0,1,2,3,4,5,6]),
  start_min   int check (start_min is null or start_min between 0 and 1440),
  end_min     int check (end_min is null or end_min between 0 and 2880),
  starts_on   date,
  ends_on     date,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  check (starts_on is null or ends_on is null or ends_on >= starts_on),
  check ((start_min is null) = (end_min is null)),
  check (start_min is null or end_min > start_min)
);
create index if not exists turf_offers_owner on turf_offers (owner_id) where active;

alter table bookings add column if not exists offer_id uuid references turf_offers(id) on delete set null;
alter table bookings add column if not exists offer_percent smallint;
alter table bookings add column if not exists offer_discount bigint not null default 0;
