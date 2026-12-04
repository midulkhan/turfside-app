-- Promo codes, made by turf owners in the TurfSides Partner app and typed by players at checkout.
-- The discount comes off the turf's price (the owner gives it; TurfSides' fee is on what's left).
-- A cart (order) holds at most one code; each slot keeps the part of the discount it got, so the
-- price can be put back when the code is removed or the cart changes.

create table if not exists promo_codes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references owners(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9]{3,20}$'),
  kind text not null check (kind in ('percent', 'amount')),
  -- percent: 1–90; amount: poisha off the cart.
  value int not null check (value > 0),
  venue_ids text[], -- null = all the owner's turfs
  starts_on date,
  ends_on date,
  max_uses int check (max_uses is null or max_uses > 0),
  per_player int not null default 1 check (per_player between 1 and 100),
  min_spend bigint check (min_spend is null or min_spend >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (owner_id, code),
  check (kind <> 'percent' or value <= 90),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

alter table orders add column if not exists promo_id uuid references promo_codes(id) on delete set null;
alter table orders add column if not exists promo_discount bigint not null default 0;
alter table bookings add column if not exists promo_discount bigint not null default 0;
create index if not exists orders_promo_idx on orders(promo_id) where promo_id is not null;
