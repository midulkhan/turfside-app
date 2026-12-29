-- Swimming pool at a turf. It has its own times and its own limit of people, apart from the pitch,
-- so pool bookings live in their own table (`bookings` keeps one booking per time on a pitch).
--   pools          one per turf: the two fixed prices per person (alone, or with a turf booking and
--                  for how many people), how many fit, and its times. Money in poisha.
--   pool_packages  turf + pool for one price, e.g. 1 turf session and 14 swimmers for 3,500.
--   pool_bookings  who's coming. order_id = the turf ticket it goes with (same day), if any.
--   pool_closures  days or hours the pool is closed.
-- Additive only.
create table if not exists pools (
  venue_id     text primary key references venues(id) on delete cascade,
  active       boolean not null default true,
  price        bigint not null check (price > 0),
  turf_price   bigint check (turf_price is null or (turf_price >= 0 and turf_price <= price)),
  turf_limit   int check (turf_limit is null or turf_limit between 1 and 500),
  capacity     int not null check (capacity between 1 and 500),
  open_min     int not null check (open_min between 0 and 1439),
  close_min    int not null check (close_min > open_min and close_min <= 2880),
  session_min  int not null check (session_min between 15 and 360),
  break_min    int not null default 0 check (break_min between 0 and 240),
  weekdays     int[] not null default '{0,1,2,3,4,5,6}' check (weekdays <@ array[0,1,2,3,4,5,6]),
  photos       text[] not null default '{}',
  rules        text[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists pool_packages (
  id          uuid primary key default gen_random_uuid(),
  venue_id    text not null references pools(venue_id) on delete cascade,
  name        text not null check (char_length(name) between 2 and 40),
  price       bigint not null check (price > 0),
  people      int not null check (people between 1 and 500),
  turf_slots  int not null default 1 check (turf_slots between 1 and 6),
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  -- Taken off the list by the partner; bookings made with it keep pointing here.
  removed_at  timestamptz
);
create index if not exists pool_packages_venue_idx on pool_packages (venue_id, sort) where removed_at is null;

create table if not exists pool_bookings (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,
  venue_id         text not null references venues(id),
  day              date not null,
  start_min        int not null,
  end_min          int not null check (end_min > start_min),
  during           tstzrange not null,
  people           int not null check (people between 1 and 500),
  -- What they paid for: the pool alone, the lower price with a turf booking, or a package.
  kind             text not null check (kind in ('pool', 'turf', 'package')),
  -- How many of them count toward the turf booking's limit at the lower price.
  turf_people      int not null default 0 check (turf_people between 0 and people),
  order_id         uuid references orders(id) on delete set null,
  package_id       uuid references pool_packages(id) on delete set null,
  package_name     text,
  -- A package is one price for turf and pool, charged on the turf's ticket (one payment, one
  -- balance): package_total = that price plus any extra people, `total` here is 0. turf_list = the
  -- turf sessions' own price, which the ticket goes back to if only the pool is cancelled.
  package_total    bigint,
  turf_list        bigint,
  price_lines      jsonb not null,
  total            bigint not null check (total >= 0),
  -- Null = paid in full (like walk-in orders).
  paid_amount      bigint check (paid_amount is null or paid_amount >= 0),
  pay_method       text,
  status           text not null check (status in ('held', 'pending', 'confirmed', 'cancelled', 'expired')),
  hold_expires_at  timestamptz,
  -- How many have gone in, and when the first did.
  came             int not null default 0 check (came between 0 and people),
  checked_in_at    timestamptz,
  source           text not null default 'walkin' check (source in ('app', 'web', 'walkin')),
  user_id          uuid references users(id) on delete set null,
  guest_name       text,
  guest_phone      text,
  note             text,
  created_by       uuid references owners(id) on delete set null,
  created_at       timestamptz not null default now(),
  confirmed_at     timestamptz,
  cancelled_at     timestamptz,
  cancel_reason    text
);
create index if not exists pool_bookings_day_idx on pool_bookings (venue_id, day);
create index if not exists pool_bookings_time_idx on pool_bookings using gist (during);
create index if not exists pool_bookings_order_idx on pool_bookings (order_id) where order_id is not null;

create table if not exists pool_closures (
  id          uuid primary key default gen_random_uuid(),
  venue_id    text not null references pools(venue_id) on delete cascade,
  from_day    date not null,
  to_day      date not null check (to_day >= from_day),
  -- Null = the whole day.
  start_min   int check (start_min is null or start_min between 0 and 2880),
  end_min     int check (end_min is null or end_min between 0 and 2880),
  reason      text,
  created_by  uuid references owners(id) on delete set null,
  created_at  timestamptz not null default now(),
  check ((start_min is null) = (end_min is null)),
  check (start_min is null or end_min > start_min)
);
create index if not exists pool_closures_idx on pool_closures (venue_id, to_day);

-- The turf booking is cancelled (by the player, the partner or TurfSides, from any app): the pool
-- that went with it that day is cancelled too, unless people already went in or it's over. A partner
-- who keeps the pool detaches it first (services/pools.ts), so this finds nothing.
create or replace function cancel_pool_with_turf() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update pool_bookings p set status = 'cancelled', cancelled_at = now(), cancel_reason = 'The turf booking was cancelled.'
   where p.order_id = new.order_id and p.day = new.day and p.status in ('held', 'pending', 'confirmed')
     and p.came = 0 and upper(p.during) > now()
     and not exists (select 1 from bookings b where b.order_id = new.order_id and b.day = new.day and b.status not in ('cancelled', 'expired'));
  return null;
end $$;
drop trigger if exists bookings_cancel_pool on bookings;
create trigger bookings_cancel_pool after update of status on bookings for each row
  when (new.status = 'cancelled' and old.status is distinct from 'cancelled' and new.order_id is not null)
  execute function cancel_pool_with_turf();

alter table pools enable row level security;
alter table pool_packages enable row level security;
alter table pool_bookings enable row level security;
alter table pool_closures enable row level security;
