-- Add-ons: extras an owner sells with a booking (bibs, a match ball, water, a referee), set in the
-- TurfSides Partner app and picked by players at checkout. Paid with the booking; like the
-- price, they go to the owner (after the TurfSides fee).
--
-- The cart keeps what was picked (`orders.addons`, with the name and price at the time), and
-- each slot its own listed price (`list_price`) and share of the add-ons (`addon_amount`), so the
-- cart can be re-priced whenever a slot, an add-on or a promo code changes.

create table if not exists venue_addons (
  id uuid primary key default gen_random_uuid(),
  venue_id text not null references venues(id) on delete cascade,
  name text not null check (length(name) between 2 and 60),
  price bigint not null check (price > 0 and price <= 10000000),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists venue_addons_venue_idx on venue_addons(venue_id, sort);

alter table orders add column if not exists addons jsonb not null default '[]'::jsonb;
alter table bookings add column if not exists list_price bigint;
alter table bookings add column if not exists addon_amount bigint not null default 0;
