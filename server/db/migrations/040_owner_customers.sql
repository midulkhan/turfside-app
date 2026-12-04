-- The partner app's customer list: a private note and tag the owner keeps on a customer
-- (regular, VIP, do-not-book…). Customers themselves are worked out from bookings; `customer_key`
-- is the last 10 digits of their phone, else their email, else their player id.

create table if not exists owner_customer_notes (
  owner_id uuid not null references owners(id) on delete cascade,
  customer_key text not null,
  note text not null default '',
  tag text check (tag in ('regular', 'vip', 'blocked')),
  updated_at timestamptz not null default now(),
  primary key (owner_id, customer_key)
);
